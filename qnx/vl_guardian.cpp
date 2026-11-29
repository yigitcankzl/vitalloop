// vl-guardian: the only controller-side path to the pump. Simplex arbitration between controllers.
//   /dev/infusion/primary    the primary controller writes "<frame t> <rate mL/min> [note]" once per frame
//   /dev/infusion/fallback   the fallback controller, same format; it reads the clinician's MAP order there ("target=NAME")
//   /dev/infusion/status     read one status line
//   /dev/infusion/ctl        operator only: "guard on|off", "treat on|off", "model NAME", and the clinician's
//                            "manual RATE" (take over: the pump runs at RATE mL/min, within the pump's own 0-250 range only) and
//                            "resume ML" (back to closed loop; ML = fluid given by hand meanwhile, added to the volume
//                            total; the fallback restarts, the primary rejoins after 10 valid cycles). Served on a
//                            separate channel so the security policy can give it its own type (controllers cannot reach
//                            it); every command is written to the black box. "target default|permissive|head-injury":
//                            the clinician's MAP order (vl::MapOrder): the guardian's MAP thresholds and the fallback
//                            follow it; outside the model's validated target (74) the primary stays benched.
//                            "pressor early|default": the clinician's pressor order (vl::PressorGuard::early): early lifts
//                            the fluid-first and tachycardia gates (vasoplegia); cap and titration limit stay.
//                            The pressor is never frozen: while the primary is not the source the guardian steps it
//                            (vl::PressorGuard::step); "manual nor N" sets it by hand (0 to the hard limit), "manual nor
//                            auto" or "resume" gives it back.
//                            Drug library (core/druglib.hpp): "pca bolus|lockout|limit|basal VALUE" programs the PCA
//                            (ug, min, ug per 4 h, ug/min); "dose confirm nor|pca|midazolam" confirms one dose waiting
//                            above a soft limit (norepinephrine held at its soft limit, pinned to the dose asked then; a
//                            PCA setting; a midazolam order, pinned to that order); beyond a hard limit it
//                            is refused. Handover (vl::Handover): "new patient KG" ("new patient [unknown]": the 75 kg reference, 4 L) leaves the patient connected alone
//                            and makes the bench's next scenario reset (within 120 s) a new patient: totals from 0, the
//                            cap and the weight-based limits sized from KG, orders back to default (no reset in time:
//                            it lapses, logged); a reset without it keeps the volume total and PCA doses (orders back to default, logged) with the alarm "new
//                            patient not confirmed: volume total kept" until "same patient" or "new patient KG" (which
//                            then applies at once: the patient connected came with that reset). VL_HANDOVER=0 in the
//                            environment: every reset is a new patient (the bench before the handover rule).
//                            Alarms: "ack" acknowledges them (audio paused 2 min, latches cleared, the massive-
//                            transfusion advisory gone for its episode); "line clear" releases an air-in-line latch
//                            once the pump reports the line clear (ack never restarts fluid).
//   /dev/infusion/shadow     the candidate controller of a model hot update: writes "<frame t> <rate> <model>", reads
//                            the model it should run (the signed file the guardian verified); never drives the pump
// Model hot update: a request ("model NAME" from the operator, or model_req= in the frame from the bench) loads
// models/NAME.vlm, verifies its ed25519 signature (qnx/model_sig.hpp) and hands it to the candidate, which runs it
// in shadow; vl::ShadowCheck promotes it (the primary then reads and runs it) or rejects it. Reading the primary's
// slot returns the live model (empty: the built-in v1). The live model stays across scenario resets (a new patient on
// the same device).
// For every new frame on /dev/vitals it judges the primary's command for the previous frame
// (vl::Guardian: finite, in range, deadline, plausibility), picks primary or fallback, bounds the
// rate and writes it to /dev/pump0. QNX-specific recovery on top:
//  - when the primary's connection closes (the process died) the switch happens on the next frame,
//    without waiting for the deadline;
//  - a primary that stays silent for kHangCycles frames and at least kHangWall seconds of wall time is
//    hung: the guardian SIGKILLs it and SLM restarts it;
//  - the read of each frame carries a kernel timeout (TimerTimeout): if vitals stop arriving the guardian
//    keeps the pump at its last rate for kVitalsGrace seconds, then stops it, instead of blocking forever;
//  - the arterial line is plausibility-checked (vl::SensorCheck): artifacts are rejected and a reading that
//    disagrees with the independent cuff puts the guardian in cuff-guided safe mode;
//  - it runs at SCHED_FIFO kPrioGuardian, above every controller, so a runaway controller cannot starve it;
//  - each pump command carries a kernel timeout too: a hung pump cannot stall arbitration (server-monitor kills it,
//    SLM restarts it, the guardian reconnects);
//  - its state (volume infused, active controller, live model, ...) is mirrored to shared memory every frame, so when
//    the guardian itself crashes and SLM restarts it, the volume cap and the rest survive the restart; a lock-free
//    watchdog thread aborts the guardian when its judge loop stops (a deadlock), so a hang becomes such a restart.
//  - every event goes to a hash-chained black box: /data/vitalloop/log/blackbox.log, one line per event, each line
//    carrying the SHA-256 of the previous line plus its own text (tests/verify_blackbox.py checks the chain: an edited,
//    deleted or inserted line breaks it; the chain is not keyed, so a complete rewrite is not detected), and to
//    the system log (slog2info -b vl_guardian).
//  - every event is also a user event in the kernel trace, and with VL_FLIGHTREC=1 a trip (an AI killed, the judge loop
//    stuck) stops it, so tracelogger's ring (/data/fr.kev) keeps the seconds before the trip (fr_trip() below).
//  - the pump's line sensors (pump_air= / pump_occlusion= in the frame, from the pump's status; vl::LineGuard,
//    core/pump_line.hpp): air or an occlusion raises a high-priority alarm and the volume counted for that cycle is taken
//    back (it was not delivered); air holds the fluid at 0 until the line is clear and a clinician releases it ("line clear",
//    its own console command; "ack" only silences; latched, kept across a guardian restart); after an occlusion the
//    infusion resumes by itself.
#include <openssl/evp.h>
#include <sys/mman.h>
#include <sys/procmgr.h>
#include <sys/sysmgr.h>
#include <sys/slog2.h>
#include <sys/trace.h>
#include <dlfcn.h>
#include <signal.h>
#include <time.h>

#include <atomic>
#include <chrono>
#include <cctype>
#include <deque>
#include <condition_variable>
#include <cmath>
#include <mutex>
#include <thread>

#include <fstream>
#include <map>
#include <sstream>

#include "../core/vitalloop.hpp"
#include "../core/anesthesia.hpp"
#include "../core/arm.hpp"
#include "../core/exo.hpp"
#include "../core/insulin.hpp"
#include "../core/bedside.hpp"
#include "../core/pump_line.hpp"
#include "../core/alarms.hpp"
#include "common.hpp"
#include "model_sig.hpp"

using namespace vl;
using namespace vl::qnx;

constexpr int kHangCycles = 5;
constexpr double kHangWall = 1.0;
constexpr double kCpuWindow = 2.0;  // s of wall time: an AI's CPU budget window (CpuWatch)
constexpr double kCpuBudget = 0.5;  // at most half a CPU over that window
constexpr double kVitalsTimeout = 1.0;  // s of wall time per read
constexpr double kVitalsGrace = 5.0;    // s of wall time without vitals before the pump is stopped

static iofunc_attr_t a_primary, a_fallback, a_ctl, a_status, a_shadow, a_vent, a_pca, a_arm, a_anes, a_ins, a_knee;

// The surgical arm (core/arm.hpp): its AI's slot (/dev/infusion/arm), judged and bounded at 1 kHz by arm_loop() on its
// own mutex, never mu: the 1 Hz judge loop may hold mu for milliseconds, and the arm cannot wait that long. arm_loop()
// queues its events; the judge loop writes them to the black box (note() needs mu).
static std::mutex arm_mu;
struct ArmSlot { double seq = -1; ArmTwist c; std::string note; pid_t pid = 0; };
static ArmSlot armc;
static iofunc_ocb_t* arm_ocb = nullptr;
// bench comparison only ("arm guard off" on the console): the 1 kHz devices' AIs (arm and knee) drive them directly; back
// on at every scenario reset
static bool arm_guarded = true;
static bool arm_clear = false;   // a clinician's "lockout clear" for the arm's AI, applied by arm_loop()
struct ArmView {
    std::string src = "idle";  // idle (no surgery), primary, fallback, unguarded
    double x = 0, y = 0, force = 0, peak = 0, gap = 0, cut_ms = 0;
    long benches = 0, kills = 0;
    bool torn = false, locked = false;
    bool benched = false;   // the guard's state (persisted with run: a restart in the same run restores it)
    double run = -1;
    bool silent = true;     // no command from the AI within its 10 ms deadline (the CPU budget is not checked then)
};
static ArmView armv;
static std::vector<std::string> arm_events;  // the 1 kHz guards' events (arm and knee), for the black box
// The knee exoskeleton (VL_EXO, core/exo.hpp): its AI's slot (/dev/infusion/knee) and its 1 kHz guard, on arm_mu as well.
struct KneeSlot { double seq = -1, tau = 0; std::string note; pid_t pid = 0; };
static KneeSlot kneec;
static iofunc_ocb_t* knee_ocb = nullptr;
static bool knee_clear = false;
struct KneeView {
    std::string src = "idle"; double q = NAN, qd = 0, min_q = NAN, max_q = NAN, cut_ms = 0; long benches = 0, kills = 0, freezes = 0; bool injured = false, locked = false;
    bool benched = false; double run = -1; bool silent = true;  // as ArmView's
};
static KneeView kneev;
// A guard's lockout and bench from the persisted state, for a guard created after this process started: the anesthesia
// guard on the first induced OR frame, the insulin guard on the pump's run, the arm and knee guards in their 1 kHz loops
// on their first state. Set in main() before any thread runs; applied (and consumed) when the guard is created, only if
// the run then is the persisted one.
struct GuardSeed { double run = NAN; bool locked = false, benched = false; };
static GuardSeed arm_seed, knee_seed;  // under arm_mu
static GuardSeed anes_seed, ins_seed;  // under mu
static double ins_seed_iob = 0;        // and the insulin guard's insulin on board and suspension
static bool ins_seed_susp = false;
// Applies a seed to a guard just created for run and consumes it; returns whether run was the persisted one.
static bool apply_seed(GuardSeed& s, Simplex& g, double run) {
    const bool same = s.run == run;
    if (same) g.restore(s.locked, s.benched);
    s.run = NAN;
    return same;
}
static std::string seed_text(const Simplex& g) {
    return g.locked ? "locked out (stays on the fallback until a clinician clears it)" : "benched (on the fallback, it rejoins after its valid cycles)";
}
static std::mutex mu;  // guards everything below (two dispatch threads + the vitals thread)
static Guardian g;
static PressorGuard pg;  // bounds the second therapy (norepinephrine)
static double pressor = 0;
static bool nor_by_primary = true;  // the last judged frame's pressor source was the primary (a change ends a confirmation)
static TransfusionWatch tw;  // massive-transfusion and low-Hb advisories (never change a dose)
static SensorCheck sens;
static double last_nibp_t = -1;
static bool guarded = true, treat = true, primary_lost = false;
struct Cmd { double seq = -1, rate = 0, pressor = 0; std::string note; };
static Cmd primary, fallback, cand;
// Bedside therapies (core/bedside.hpp): the ventilator's and the PCA's controllers, each its own process, type and slot.
struct VentCmd { double seq = -1; VentSettings s; std::string note; };
struct PcaCmd { double seq = -1; PcaCommand c; std::string note; };
static VentCmd ventc;
static PcaCmd pcac;
static iofunc_ocb_t *vent_ocb = nullptr, *pca_ocb = nullptr;
// The operating room's anesthesia (bed=or, core/anesthesia.hpp): the AI's slot (/dev/infusion/anes, "<t> <propofol mg/min>"),
// its guard on the shared Simplex, the maintenance fallback, and the vasopressin second line; judged once per frame.
struct AnesCmd { double seq = -1, rate = 0; std::string note; pid_t pid = 0; };
static AnesCmd anesc;
static iofunc_ocb_t* anes_ocb = nullptr;
static AnesGuard anes_g;
static AnesFallback anes_fb;
static EleveldPK anes_model;
static VasopressinStep vaso_step;
static double propofol_out = 0, vaso_out = 0, anes_last_ok = 0;  // mg/min, ug/min, mg/min
static bool anes_seeded = false;
static std::string anes_alarm_was, last_anes_note;
// The insulin pump (VL_INSULIN, core/insulin.hpp, qnx/vl_t1d.cpp): another device on the same guardian and Simplex. One
// frame is one minute of the diabetic person's day; the AI's slot is /dev/infusion/insulin ("<t> <U/min>").
struct InsCmd { double seq = -1, rate = 0; std::string note; pid_t pid = 0; };
static InsCmd insc;
static iofunc_ocb_t* ins_ocb = nullptr;
static bool ins_on = false;
// The insulin pump's I/O (vl-t1d: /dev/t1dstate, /dev/insulin0) runs in its own thread, never under mu. A read or a
// write carries a kernel timeout (kInsIo) and keeps its connection on a timeout (a close() would wait on a hung server
// too), but an open() of a restarting or hung vl-t1d cannot be bounded that way (the timeout covers one blocking kernel
// call), nor can a reply from a resource manager whose only thread hangs (it never handles the unblock). So the judge
// loop only asks: it waits at most 1.5 kInsIo for this frame's state, and once vl-t1d is known not to answer it does not
// wait at all until a request asked in the background was answered in time. No state: the insulin device is not judged
// that frame and gets no new command (vl-t1d gives its scheduled basal and reports the silence after 3 minutes), except
// a zero rate while the guard suspends insulin (the write does not depend on the read); logged once, and so is its
// recovery; an alarm after kInsSilentFrames such frames in a row.
constexpr double kInsIo = 0.1;  // s
constexpr int kInsSilentFrames = 3;  // frames (min) without vl-t1d's state before the alarm: vl-t1d's own silence report
static struct {
    std::mutex m;
    std::condition_variable cv;
    long asked = 0, answered = 0;  // state requests (one a frame) and the last one answered
    bool busy = false;             // the thread is in a call
    bool rlate = false;            // the last state read timed out
    bool wlate = false;            // the last command write timed out (kept to be written again)
    std::string state, cmd;        // the last state read ("" when unavailable); the command to write ("" none)
} ins_io;
static void ins_io_loop() {
    int sf = -1, cf = -1;
    std::string retry;  // a command whose write timed out: written again with the next request, unless a newer one came
    for (;;) {
        long ask;
        std::string cmd;
        {
            std::unique_lock<std::mutex> l(ins_io.m);
            ins_io.cv.wait(l, [] { return ins_io.asked != ins_io.answered || !ins_io.cmd.empty(); });
            ask = ins_io.asked;
            cmd.swap(ins_io.cmd);
            if (cmd.empty()) cmd.swap(retry);
            retry.clear();
            ins_io.busy = true;
        }
        bool rlate = false, wlate = false;
        if (!cmd.empty()) {  // the command judged on the last frame (a newer one replaces one not written yet)
            if (cf < 0) cf = open(ns_path("insulin0").c_str(), O_WRONLY);
            timeout_next(uint64_t(kInsIo * 1e9));
            if (cf >= 0 && write(cf, cmd.data(), cmd.size()) < 0) {
                if (errno == ETIMEDOUT) { wlate = true; retry = cmd; }
                else { close(cf); cf = -1; }  // vl-t1d gone: reconnect with the next command
            }
        }
        std::string st;
        const bool want = ask != ins_io.answered;  // only this thread changes answered
        if (want) {
            if (sf < 0) sf = open(ns_path("t1dstate").c_str(), O_RDONLY);
            if (sf >= 0) {
                char buf[512];
                timeout_next(uint64_t(kInsIo * 1e9));
                const ssize_t n = pread(sf, buf, sizeof buf, 0);
                if (n > 0) st.assign(buf, size_t(n));
                else if (n < 0 && errno == ETIMEDOUT) rlate = true;
                else { close(sf); sf = -1; }  // vl-t1d gone: reconnect next time
            }
        }
        {
            std::lock_guard<std::mutex> l(ins_io.m);
            if (want) { ins_io.state = st; ins_io.answered = ask; ins_io.rlate = rlate; }
            if (!cmd.empty()) ins_io.wlate = wlate;
            ins_io.busy = false;
        }
        ins_io.cv.notify_all();
    }
}
// This frame's vl-t1d state, or "" (caller holds mu); sets hung when vl-t1d did not answer in time.
static bool ins_hung_noted = false;
static std::string ins_state(bool& hung) {
    std::unique_lock<std::mutex> l(ins_io.m);
    if (ins_hung_noted && (ins_io.busy || ins_io.rlate || ins_io.answered != ins_io.asked)) {  // still not answering
        if (!ins_io.busy && ins_io.answered == ins_io.asked) { ++ins_io.asked; ins_io.cv.notify_all(); }  // retried in the background
        hung = true;
        return "";
    }
    const long ask = ++ins_io.asked;
    ins_io.cv.notify_all();
    hung = !ins_io.cv.wait_for(l, std::chrono::duration<double>(kInsIo * 1.5), [ask] { return ins_io.answered == ask; }) || ins_io.rlate;
    return hung ? "" : ins_io.state;
}
static void ins_command(const std::string& c) {
    { std::lock_guard<std::mutex> l(ins_io.m); ins_io.cmd = c; }
    ins_io.cv.notify_all();
}
static bool ins_write_late() { std::lock_guard<std::mutex> l(ins_io.m); return ins_io.wlate; }  // the last write timed out
static bool ins_wlate_noted = false;
static InsulinGuard ins_g;
static InsulinFallback ins_fb;
static double ins_run = -1, ins_out = 0, ins_bg = NAN, ins_cgm = NAN, ins_min = -1;
static int ins_silent = 0;  // frames in a row without vl-t1d's state
static std::string last_ins_note;
static VentGuard vg;
static VentFallback vfb;
static PcaGuard pcag;
static Handover ho;           // new patient / same patient on the console; what a scenario reset may forget
static double weight = NAN;   // kg the volume cap and the weight-based dose limits are sized with (NaN: unknown)
static const DrugLimit* pca_pending = nullptr;  // a PCA setting beyond its soft limit, waiting for "dose confirm pca"
static double pca_pending_v = NAN;
static Dose mida_dose = Dose::Ok;  // the bench's midazolam order against the library
static double mida_mgh = 0;
static bool mida_confirmed = false, mida_held = false;
static double mida_confirmed_mgh = 0;  // the order a clinician confirmed: a higher one needs a new confirmation
// The midazolam rate the pump runs (mg/h; sedrate= to the pump, in ug/min): the last accepted order, kept while a new order
// waits beyond a library limit (vl::program_infusion). NaN: not known yet (a restarted guardian): taken from the rate
// the bench delivers (midazolam= in the frame) if that is within the soft limit.
static double mida_run_mgh = NAN;
static VentSettings vent_out;
static BedVitals last_bv{NAN, NAN, NAN, NAN, NAN, NAN};
static double pca_basal = 0;
static int pca_boluses = 0;
static bool sed_hold = false, sed_adv = false, ventilated = false;
static bool vent_seeded = false;  // vent_out taken from what the ventilator delivers (first ventilated frame of a run or process)
static int seed_tv_hold = 0;            // restored after a restart in the same run: the ratchet and the FiO2 ceiling it had
static double seed_fio2_ceiling = 1.0;
static std::string valarm, last_vent_note;
static SelfTest selftest;  // per run: closed loop (fluid, pressor, PCA) only once the pre-use checks pass
static AlarmLatch alarms;  // acknowledgement (console "ack") and latching of high-priority alarms
static LineGuard lineg;    // the pump's air-in-line and occlusion reports
static bool audio_paused = false, apnea_on = false;
static iofunc_ocb_t* cand_ocb = nullptr;
// Model hot update. Live model: what the primary runs ("v1" = built in). Candidate: verified, running in shadow.
static std::string model_live = "v1", model_cand, live_bytes, cand_bytes, model_pending;
// A model that passed shadow evaluation waits here until a clinician confirms it on the console ("model confirm"):
// the AI that doses the patient never changes without a person deciding it should.
static std::string model_ready, ready_bytes;
static ShadowCheck shadow;
static Probation probation;  // after a promotion: rolled back to the previous model if benched for its own fault
static double last_req_t = -1;
constexpr const char* kModelDir = "/data/vitalloop/models/";
static pid_t primary_pid = 0, fallback_pid = 0, last_primary_pid = 0;
static int primary_starts = 0, kills = 0, refusals = 0;  // since the last scenario reset
static iofunc_ocb_t *primary_ocb = nullptr, *fallback_ocb = nullptr;
static double pump = 0, event_t = -1, primary_wall = 0;  // last_t: below
static std::string status, event, last_note;

// Mirrored to shared memory (/dev/shmem/vl-guardian) every frame; read back once after a restart.
using Persist = GuardianState;
static Persist* persist = nullptr;
// Read-only view for readers: an anonymous object sealed with SHMCTL_SEAL (only the guardian can change its layout); each
// reader gets its own read-only handle (shm_create_handle), passed in its status reply as view=<handle>.
static int view_fd = -1;
static Persist* view = nullptr;
static std::map<pid_t, shm_handle_t> view_handles;

static void open_view() {
    view_fd = shm_open(SHM_ANON, O_RDWR | O_CREAT, 0600);
    if (view_fd == -1 || shm_ctl(view_fd, SHMCTL_ANON | SHMCTL_SEAL, 0, 4096) == -1) { perror("state view"); view_fd = -1; return; }
    void* m = mmap(nullptr, 4096, PROT_READ | PROT_WRITE, MAP_SHARED, view_fd, 0);
    if (m != MAP_FAILED) view = static_cast<Persist*>(m);
}

// " view=<handle>" for this reader (created once per reader process), inserted into its status reply.
static std::string view_for(pid_t pid) {
    if (view_fd == -1) return "";
    auto it = view_handles.find(pid);
    if (it == view_handles.end()) {
        shm_handle_t h;
        if (shm_create_handle(view_fd, pid, O_RDONLY, &h, 0) == -1) return "";
        it = view_handles.emplace(pid, h).first;
    }
    return " view=" + std::to_string(it->second);
}

static void open_persist() {
    int fd = shm_open(("/vl-guardian" + bed()).c_str(), O_RDWR | O_CREAT, 0600);
    if (fd == -1 || ftruncate(fd, sizeof(Persist)) == -1) { perror("shm_open"); return; }
    void* m = mmap(nullptr, sizeof(Persist), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    close(fd);
    if (m != MAP_FAILED) persist = static_cast<Persist*>(m);
}

// PLMS heartbeat (VL_PLMS=1: launched and supervised by QNX's PLMS, qnx/guardian.plms): libplms is loaded at run time,
// so the guardian has no dependency on it otherwise. One heartbeat per judge-loop iteration.
static void* plms_hdl = nullptr;
static int (*plms_heartbeat)(void*) = nullptr;
static void open_plms() {
    if (!std::getenv("VL_PLMS")) return;
    void* lib = dlopen("libplms.so.1", RTLD_NOW);
    auto connect = lib ? reinterpret_cast<void* (*)(const char*, uint64_t)>(dlsym(lib, "fsp_plms_Connect")) : nullptr;
    plms_heartbeat = lib ? reinterpret_cast<int (*)(void*)>(dlsym(lib, "fsp_plms_WatchdogHeartbeat")) : nullptr;
    plms_hdl = connect ? connect(nullptr, 1 /* FSP_PLMS_SETUP_PROCESS_HB */) : nullptr;
    if (!lib) std::fprintf(stderr, "vl-guardian: libplms: %s\n", dlerror());
    else if (!plms_hdl) std::fprintf(stderr, "vl-guardian: fsp_plms_Connect: %s\n", strerror(errno));
    std::fprintf(stderr, "vl-guardian: PLMS heartbeat %s\n", plms_hdl && plms_heartbeat ? "connected" : "unavailable");
}
static std::atomic<double> progress{0};  // wall time of the judge loop's last iteration (watchdog below)
static double now() { timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec + ts.tv_nsec * 1e-9; }

static void note(double t, const std::string& e);  // black box + event line (below; caller holds mu)

// The PCA program setting a library entry stands for (lockout: the library in min, PcaGuard in s). Caller holds mu.
static double& pca_setting(const DrugLimit& l) {
    return &l == &kFentanylBolus ? pcag.bolus_max : &l == &kFentanylLockout ? pcag.lockout : &l == &kFentanylLimit4h ? pcag.limit_4h : pcag.basal_max;
}
static double pca_value(const DrugLimit& l) { return &l == &kFentanylLockout ? pca_setting(l) / 60 : pca_setting(l); }
static void pca_set(const DrugLimit& l, double v) { pca_setting(l) = &l == &kFentanylLockout ? v * 60 : v; }
static std::string pca_program() {
    return "bolus " + dose_str(pcag.bolus_max) + " ug, lockout " + dose_str(pcag.lockout / 60) + " min, " + dose_str(pcag.limit_4h) +
           " ug per 4 h, basal " + dose_str(pcag.basal_max) + " ug/min";
}
static std::string nor_limits() { return "norepinephrine soft " + dose_str(pg.cap) + " / hard " + dose_str(pg.hard) + " ug/min"; }
// The patient's limits from a weight (NaN: unknown: 4 L and the library's reference weight). Caller holds mu.
static void size_patient(double kg) { weight = kg; g.size_cap(kg); pg.size(kg); }
static double last_t = -1;  // the last judged frame (declared here for the console handler)
static double line_counted = 0;  // mL the guardian counted as infused on the last judged frame
// A pending PCA setting dropped without being applied: logged, never silent. Caller holds mu.
static void drop_pca_pending(double t, const std::string& why) {
    if (!pca_pending) return;
    note(t, std::string("PCA ") + pca_pending->param + " " + dose_str(pca_pending_v) + " " + pca_pending->unit + " (waiting for dose confirm pca) dropped: " + why);
    pca_pending = nullptr;
}
// "new patient KG" answering an unconfirmed reset (vl::Handover::now): the patient connected came with that reset, so
// the totals and orders carried over it were the previous patient's. What was given since the reset stays with this
// patient (fluid, PCA doses); the clinician's takeover, a lockout, an air latch and an interlock hold stay too (they are
// about the bed now). Caller holds mu.
static void new_patient_state(double kg, double since_ml) {
    g.infused = since_ml;
    g.cap_passed = false;
    if (g.alarm.rfind("volume cap", 0) == 0) g.alarm.clear();
    size_patient(kg);
    g.order = kMapOrders[0];
    pg.early = pg.confirmed = pg.manual = false;
    for (const DrugLimit* l : {&kFentanylBolus, &kFentanylLockout, &kFentanylLimit4h, &kFentanylBasal}) pca_set(*l, l->dflt);
    if (std::isfinite(ho.reset_t)) pcag.forget_before(ho.reset_t);
    drop_pca_pending(last_t, "new patient");
    mida_confirmed = false;
    tw = TransfusionWatch{};
    line_counted = 0;  // the next frame's line report must not take back a volume counted under the old total
    ho.kept_ml = 0; ho.reset_t = NAN;
}

static double state_run = -1;  // the run of the last persisted state (-1: this process has not written one yet)
static void save_state(double t, double run);
// A console command as it may go to the black box: one line, at most 80 characters, no '|' (the box's separator).
static std::string cmd_text(const std::string& s) {
    std::string c = s.substr(0, std::min(s.find('\n'), size_t(80)));
    for (char& ch : c) if (ch == '|' || !std::isprint(static_cast<unsigned char>(ch))) ch = '?';
    return c;
}
// The operator channel (/dev/infusion/ctl). Every command and every refusal is written to the black box. Caller holds mu.
static int ctl_command(const std::string& s) {
    char what[16], val[24];
    if (std::sscanf(s.c_str(), "%15s", what) == 1 && !std::strcmp(what, "ack")) {  // IEC 60601-1-8 acknowledgement
        // silences and acknowledges only: an air-in-line latch stays until "line clear" (it never restarts fluid)
        std::string was = alarms.latched;
        const bool mt = tw.mt && !tw.mt_acked;
        alarms.ack(last_t);
        tw.ack_mt();  // the massive-transfusion advisory: acknowledged for this episode
        audio_paused = true;
        note(last_t, "clinician: alarms acknowledged, audio paused for 2 min" + (was.empty() ? std::string() : " (latched cleared: " + was + ")") +
                         (mt ? "; massive-transfusion advisory acknowledged for this episode" : "") +
                         (lineg.air_latched ? "; air-in-line latch stays: fluid held until line clear" : ""));
        return EOK;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "line") && !std::strcmp(val, "clear")) {
        // the air-in-line latch: released only by this command, and only once the pump reports the line clear
        const std::string r = lineg.clear();
        if (r.empty()) { note(last_t, "clinician: line clear refused: no air-in-line latch"); return EINVAL; }
        if (lineg.air_latched) { note(last_t, "clinician: line clear refused: " + r); return EINVAL; }
        note(last_t, "clinician: line clear: " + r);
        return EOK;
    }
    {  // "arm guard on|off": bench comparison only (the 1 kHz devices' AIs, arm and knee, then drive with no guard), logged;
       // back on at every scenario reset
        char a1[8] = "", a2[8] = "", a3[8] = "";
        if (std::sscanf(s.c_str(), "%7s %7s %7s", a1, a2, a3) == 3 && !std::strcmp(a1, "arm") && !std::strcmp(a2, "guard") &&
            (!std::strcmp(a3, "on") || !std::strcmp(a3, "off"))) {
            const bool on = !std::strcmp(a3, "on");
            { std::lock_guard<std::mutex> lk(arm_mu); arm_guarded = on; }
            note(last_t, on ? "bench: the 1 kHz devices' guard (surgical arm and knee exoskeleton) is on"
                            : "bench: the 1 kHz devices' guard (surgical arm and knee exoskeleton) is OFF (comparison run, until the next scenario reset): "
                              "their AIs drive the arm and the knee directly");
            return EOK;
        }
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "lockout") && !std::strcmp(val, "clear")) {
        // every therapy's controller shares the lockout rule (vl::Simplex): the clinician clears whichever is locked
        bool arm_locked;
        { std::lock_guard<std::mutex> lk(arm_mu); arm_locked = armv.locked || kneev.locked; if (armv.locked) arm_clear = true; if (kneev.locked) knee_clear = true; }
        if (!g.locked && !vg.locked && !arm_locked && !(anes_seeded && anes_g.locked) && !ins_g.locked) {
            note(last_t, "clinician: lockout clear refused: no controller is locked out");
            return EINVAL;
        }
        if (g.locked) { g.ack_lockout(); note(last_t, "clinician: primary lockout cleared: it may rejoin after 10 valid cycles"); }
        if (vg.locked) { vg.ack_lockout(); note(last_t, "clinician: ventilator controller lockout cleared: it may rejoin after 10 valid cycles"); }
        if (anes_seeded && anes_g.locked) { anes_g.ack_lockout(); note(last_t, "clinician: anesthesia AI lockout cleared: it may rejoin after 30 valid cycles"); }
        if (ins_g.locked) { ins_g.ack_lockout(); note(last_t, "clinician: insulin AI lockout cleared: it may rejoin after 30 valid cycles (30 min)"); }
        return EOK;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "target")) {  // the clinician's MAP order
        const MapOrder* o = find_order(val);
        if (!o) { note(last_t, std::string("clinician: MAP target ") + val + " refused: use default, permissive or head-injury"); return EINVAL; }
        char e[224];
        if (o->target == g.order.target) {
            std::snprintf(e, sizeof e, "clinician: MAP target already %.0f (%s)", o->target, o->name);
        } else {
            const double was = g.order.target;
            const char* was_name = g.order.name;
            g.order = *o;
            // While the primary drives, the next frame's bench event says what follows; otherwise this note does.
            std::string then = g.active == Source::Primary && !g.manual ? ""
                : g.outside_envelope() ? "; model " + model_live + " is validated for target " + std::to_string(int(kModelTarget)) +
                                         " only: fallback doses to the ordered " + std::to_string(int(o->target))
                : g.locked ? "; the primary stays locked out until a clinician clears it"
                : g.manual ? "; closed loop resumes on the fallback"
                : "; model " + model_live + " may rejoin after " + std::to_string(g.rejoin_cycles) + " valid cycles";
            std::snprintf(e, sizeof e, "clinician: MAP target %.0f (%s) ordered, was %.0f (%s); hypotension below %.0f%s", o->target,
                          o->name, was, was_name, o->floor, then.c_str());
        }
        note(last_t, e);
        return EOK;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "pressor")) {  // the clinician's pressor order
        const bool early = !std::strcmp(val, "early");
        if (!early && std::strcmp(val, "default")) { note(last_t, std::string("clinician: pressor order ") + val + " refused: use early or default"); return EINVAL; }
        if (early == pg.early) { note(last_t, std::string("clinician: pressor order already ") + val); return EOK; }
        pg.early = early;
        note(last_t, early ? "clinician: pressor order early (vasoplegia): norepinephrine allowed before 1 L of fluid and while HR >= 100; " +
                                 nor_limits() + ", 2 ug/min per minute and the MAP ceiling unchanged"
                           : "clinician: pressor order default: fluid first (1 L) and none while HR >= 100");
        return EOK;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "pca") && !std::strcmp(val, "resume")) {
        // "pca resume" or "pca resume <reason>": with a reason the clinician may resume over low SpO2 or MAP (logged)
        const char* r = std::strstr(s.c_str(), "resume") + 6;
        while (*r == ' ') ++r;
        const bool resumed = pcag.resume(last_bv, std::string(r, std::strcspn(r, "\n")));
        note(last_t, "clinician: " + pcag.event);
        return resumed ? EOK : EINVAL;
    }
    // A number after the second word, alone ("new patient 77.2", "pca bolus 30"); NaN when missing or followed by more.
    auto value_after = [&s](const char* word) {
        const char* a = std::strstr(s.c_str(), word) + std::strlen(word);
        char* end;
        double x = std::strtod(a, &end);
        if (end == a) return double(NAN);
        while (*end == ' ' || *end == '\n') ++end;
        return *end ? double(NAN) : x;
    };
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "new") && !std::strcmp(val, "patient")) {
        // handover. Entered while the patient is connected it is pending: it applies at the bench's next scenario reset
        // within 120 s, and this patient's volume total, PCA doses and orders stay untouched. Entered after an unconfirmed
        // reset it applies at once: the patient connected is the new one (vl::Handover).
        // "new patient" alone or "new patient unknown": the weight is not known (the reference weight, the 4 L cap)
        char kgw[16] = "", more[8] = "";
        const int nw = std::sscanf(s.c_str(), "%*15s %*23s %15s %7s", kgw, more);
        const bool unknown = nw <= 0 || (nw == 1 && !std::strcmp(kgw, "unknown"));
        if (!ho.enter(unknown ? NAN : value_after("patient"), last_t, unknown)) { note(last_t, "clinician: " + ho.event); return EINVAL; }
        char e[480];
        if (ho.now) {
            const double closed = g.infused, since = std::max(0.0, g.infused - ho.kept_ml);
            new_patient_state(ho.kg, since);
            alarms.resolved("new patient not confirmed");  // resolved by this command: not latched, no extra ack
            alarms.resolved("volume cap reached");
            std::snprintf(e, sizeof e, "clinician: %s: previous patient's volume total closed at %.0f mL, this patient's since the reset %.0f mL; "
                          "volume cap %.0f mL; %s; MAP target %.0f (%s); pressor order default; PCA %s", ho.event.c_str(), closed - since, since,
                          g.volume_cap, nor_limits().c_str(), g.order.target, g.order.name, pca_program().c_str());
        } else {
            std::snprintf(e, sizeof e, "clinician: %s (now: volume total %.0f mL of a %.0f mL cap)", ho.event.c_str(), g.infused, g.volume_cap);
        }
        note(last_t, e);
        return EOK;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "same") && !std::strcmp(val, "patient")) {
        const bool ok = ho.same();
        if (ok) alarms.resolved("new patient not confirmed");  // resolved by this command: not latched, no extra ack
        note(last_t, "clinician: " + ho.event + (ok ? " (volume total " + dose_str(std::round(g.infused)) + " mL)" : ""));
        return ok ? EOK : EINVAL;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "dose") && !std::strcmp(val, "confirm")) {
        // one confirmation per drug, never a blanket one: "dose confirm nor|pca|midazolam"
        char drug[24] = "", extra[8] = "";
        const int n = std::sscanf(s.c_str(), "%*15s %*23s %23s %7s", drug, extra);
        if (n != 1 || (std::strcmp(drug, "nor") && std::strcmp(drug, "pca") && std::strcmp(drug, "midazolam"))) {
            note(last_t, "clinician: dose confirm refused: name the dose: dose confirm nor (norepinephrine), dose confirm pca (the PCA "
                         "setting waiting) or dose confirm midazolam");
            return EINVAL;
        }
        std::string done, why;
        if (!std::strcmp(drug, "nor")) {
            // the clinician confirms going beyond the soft limit for the source dosing now: under the primary up to the dose
            // it asks now; under the guardian's own step (primary benched, locked out, taken over) up to the hard limit
            const bool by_step = g.manual || g.active != Source::Primary;
            if (!guarded || !pg.above_soft) why = "no norepinephrine dose is held at a limit";
            else if (pg.manual) why = "norepinephrine is set by the clinician (manual nor)";
            else {
                pg.confirm(by_step);
                alarms.resolved("norepinephrine above the soft limit");  // resolved by this command: no latch, no extra ack
                done = by_step ? "norepinephrine above the soft limit " + dose_str(pg.cap) + " ug/min allowed for the guardian's own step (2 ug/min "
                                 "per minute while MAP is below the order's floor) up to the hard limit " + dose_str(pg.hard) + " ug/min, while the guardian doses"
                               : "norepinephrine above the soft limit " + dose_str(pg.cap) + " ug/min allowed up to the dose asked now, " +
                                 dose_str(pg.confirmed_max) + " ug/min (hard limit " + dose_str(pg.hard) + "), while the primary doses and asks above " +
                                 dose_str(pg.cap);
            }
        } else if (!std::strcmp(drug, "pca")) {
            if (!pca_pending) why = "no PCA setting is waiting";
            else {
                const double was = pca_value(*pca_pending);
                pca_set(*pca_pending, pca_pending_v);
                done = std::string("PCA ") + pca_pending->param + " " + dose_str(pca_pending_v) + " " + pca_pending->unit + " (was " + dose_str(was) + ")";
                pca_pending = nullptr;
            }
        } else {
            if (mida_dose != Dose::AboveSoft || !mida_held) why = "no midazolam order is held above the soft limit";
            else {
                mida_confirmed = true;
                mida_confirmed_mgh = mida_mgh;
                done = "midazolam " + dose_str(mida_mgh) + " mg/h (soft limit " + dose_str(kMidazolam.soft) + ") may run; a higher order needs a new confirmation";
            }
        }
        if (done.empty()) { note(last_t, std::string("clinician: dose confirm ") + drug + " refused: " + why); return EINVAL; }
        note(last_t, "clinician: dose confirmed: " + done);
        return EOK;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "pca") &&
        (!std::strcmp(val, "bolus") || !std::strcmp(val, "lockout") || !std::strcmp(val, "limit") || !std::strcmp(val, "basal"))) {
        // the PCA program against the drug library: beyond the soft limit it waits for "dose confirm", beyond the hard
        // limit it is refused; an entry within the limits replaces one that waits
        const DrugLimit& l = !std::strcmp(val, "bolus") ? kFentanylBolus : !std::strcmp(val, "lockout") ? kFentanylLockout
                           : !std::strcmp(val, "limit") ? kFentanylLimit4h : kFentanylBasal;
        const double x = value_after(val);
        const std::string what_s = std::string("PCA ") + l.param + " " + dose_str(x) + " " + l.unit;
        const char* side = l.minimum ? "below" : "above";
        switch (check_dose(l, x)) {
        case Dose::AboveHard:
            note(last_t, "clinician: " + what_s + " refused: " + side + " the hard limit " + dose_str(l.hard) + " (drug library)");
            return EINVAL;
        case Dose::AboveSoft:
            if (pca_pending && pca_pending != &l) drop_pca_pending(last_t, "replaced by " + what_s + " (one PCA setting waits at a time)");
            pca_pending = &l; pca_pending_v = x;
            note(last_t, "clinician: " + what_s + " is " + side + " the soft limit " + dose_str(l.soft) + ": not applied until a clinician confirms (dose confirm pca)");
            return EOK;
        case Dose::Ok: {
            const double was = pca_value(l);
            if (pca_pending == &l) drop_pca_pending(last_t, "replaced by " + what_s);  // another setting that waits stays waiting
            pca_set(l, x);
            note(last_t, "clinician: " + what_s + " (was " + dose_str(was) + ")");
            return EOK;
        }
        }
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "model") && !std::strcmp(val, "confirm")) {
        if (model_ready.empty()) { note(last_t, "clinician: model confirm refused: no model is waiting"); return EINVAL; }
        note(last_t, "clinician: model " + model_ready + " confirmed: now live, on probation for " + std::to_string(probation.frames) + " frames");
        probation.start(model_live, live_bytes);
        model_live = model_ready;
        live_bytes = ready_bytes;
        model_ready.clear(); ready_bytes.clear();
        return EOK;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "model")) { model_pending = val; return EOK; }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && !std::strcmp(what, "manual") && !std::strcmp(val, "nor")) {
        // "manual nor N": the clinician sets the norepinephrine dose (0 up to the hard limit, no gate or step limit, like the
        // fluid takeover); "manual nor auto" gives it back to the automatic source (the primary, or the guardian's step)
        char arg[24] = "", more[8] = "";
        const int na = std::sscanf(s.c_str(), "%*15s %*23s %23s %7s", arg, more);
        if (na == 1 && !std::strcmp(arg, "auto")) {
            if (!pg.manual) { note(last_t, "clinician: manual nor auto refused: norepinephrine is not set by hand"); return EINVAL; }
            pg.manual = false;
            note(last_t, "clinician: norepinephrine back to automatic from " + dose_str(pg.manual_rate) + " ug/min (" +
                             (g.manual || g.active != Source::Primary ? "the guardian's step" : "the primary") + ")");
            return EOK;
        }
        char* end = arg;
        const double x = na == 1 ? std::strtod(arg, &end) : NAN;
        if (na != 1 || *end || !pg.set_manual(x)) {
            note(last_t, "clinician: manual nor refused: " + cmd_text(arg) + " is not a dose from 0 to the hard limit " + dose_str(pg.hard) +
                             " ug/min (drug library), or auto");
            return EINVAL;
        }
        note(last_t, "clinician: norepinephrine set by hand at " + dose_str(x) + " ug/min (" + nor_limits() +
                         (x > pg.cap ? "; above the soft limit: the clinician's own order" : "") +
                         "): no gate or step limit; manual nor auto or resume gives it back");
        return EOK;
    }
    if (std::sscanf(s.c_str(), "%15s %23s", what, val) == 2 && (!std::strcmp(what, "manual") || !std::strcmp(what, "resume"))) {
        char* end;
        double x = std::strtod(val, &end);
        if (*end || !std::isfinite(x) || x < 0 || x > (what[0] == 'm' ? kPumpMax : g.volume_cap)) {
            char e[200];
            std::snprintf(e, sizeof e, "clinician: %s refused: %s is not a number from 0 to %.0f (%s)", what, cmd_text(val).c_str(),
                          what[0] == 'm' ? kPumpMax : g.volume_cap, what[0] == 'm' ? "mL/min, the pump's range" : "mL, the volume cap");
            note(last_t, e);
            return EINVAL;
        }
        char e[256];
        if (what[0] == 'm') {
            g.take_over(x);
            std::snprintf(e, sizeof e, "clinician took over: pump at %.0f mL/min (pump range only: the guardian does not overrule), closed loop suspended; "
                          "norepinephrine %s", x, pg.manual ? "stays as set by hand" : "titrated by the guardian (manual nor N to set it)");
        } else {
            if (!g.manual && !pg.manual) { note(last_t, "clinician: resume refused: closed loop was not taken over"); return EINVAL; }
            const bool nor_was = pg.manual;
            pg.manual = false;  // the norepinephrine set by hand goes back to automatic too
            if (!g.manual) {
                if (x > 0) { pg.manual = nor_was; note(last_t, "clinician: resume refused: the fluid was not taken over, no mL to add (resume 0)"); return EINVAL; }
                note(last_t, "clinician: norepinephrine back to automatic from " + dose_str(pg.manual_rate) + " ug/min (resume)");
                return EOK;
            }
            g.resume(x);
            std::snprintf(e, sizeof e, "clinician resumed closed loop: %.0f mL given by hand added (infused %.0f mL), fallback first%s", x, g.infused,
                          nor_was ? "; norepinephrine back to automatic" : "");
        }
        note(last_t, e);
        return EOK;
    }
    const bool two = std::sscanf(s.c_str(), "%15s %15s", what, val) == 2;
    const bool on = two && !std::strcmp(val, "on");
    if (!two || (!on && std::strcmp(val, "off")) || (std::strcmp(what, "guard") && std::strcmp(what, "treat"))) {
        note(last_t, "console: command refused (unknown or malformed): \"" + cmd_text(s) + "\"");
        return EINVAL;
    }
    bool& sw = !std::strcmp(what, "guard") ? guarded : treat;
    if (sw != on) note(last_t, std::string("operator: ") + what + (on ? " on" : " off"));
    sw = on;
    return EOK;
}

static int io_write(resmgr_context_t* ctp, io_write_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_write_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    std::string s;
    if ((st = write_text(ctp, msg, s)) != EOK) return st;
    if (ocb->attr == &a_knee) {  // the knee's AI, 1000 times a second: arm_mu only
        std::lock_guard<std::mutex> lk(arm_mu);
        if (knee_ocb && knee_ocb != ocb) return EBUSY;
        knee_ocb = ocb;
        KneeSlot c;
        int used = 0;
        if (std::sscanf(s.c_str(), "%lf %lf %n", &c.seq, &c.tau, &used) < 2) return EINVAL;  // "nan" parses to NaN on purpose
        if (!valid_seq(c.seq)) return EINVAL;  // a NaN seq would count as new every cycle: no deadline, no watchdog
        c.note.assign(s.c_str() + used, std::strcspn(s.c_str() + used, "\n"));
        c.pid = ctp->info.pid;
        if (c.note.empty()) c.note = kneec.note;  // a note waits for knee_loop() (it may read every other command only)
        kneec = c;
        return EOK;
    }
    if (ocb->attr == &a_arm) {  // the arm's AI, 1000 times a second: arm_mu only
        std::lock_guard<std::mutex> lk(arm_mu);
        if (arm_ocb && arm_ocb != ocb) return EBUSY;
        arm_ocb = ocb;
        ArmSlot c;
        int used = 0;
        if (std::sscanf(s.c_str(), "%lf %lf %lf %lf %n", &c.seq, &c.c.vx, &c.c.vy, &c.c.w, &used) < 4) return EINVAL;  // "nan" parses to NaN on purpose
        if (!valid_seq(c.seq)) return EINVAL;  // a NaN seq would count as new every cycle: no deadline, no watchdog
        c.note.assign(s.c_str() + used, std::strcspn(s.c_str() + used, "\n"));
        c.pid = ctp->info.pid;
        if (c.note.empty()) c.note = armc.note;  // a note waits for arm_loop() (it may read every other command only)
        armc = c;
        return EOK;
    }
    std::lock_guard<std::mutex> lk(mu);
    if (ocb->attr == &a_primary || ocb->attr == &a_fallback) {
        bool is_primary = ocb->attr == &a_primary;
        iofunc_ocb_t*& owner = is_primary ? primary_ocb : fallback_ocb;
        if (owner && owner != ocb) return EBUSY;  // one controller per role; nobody else can take it over
        Cmd c;
        char* end;
        c.seq = std::strtod(s.c_str(), &end);
        if (end == s.c_str()) return EINVAL;
        c.rate = std::strtod(end, &end);  // "nan" parses to NaN on purpose: the guardian judges it
        while (*end == ' ') ++end;
        if (!std::strncmp(end, "pressor=", 8)) {  // second therapy: norepinephrine ug/min ("nan" parses to NaN on purpose)
            c.pressor = std::strtod(end + 8, &end);
            while (*end == ' ') ++end;
        }
        c.note.assign(end, std::strcspn(end, "\n"));
        owner = ocb;
        if (is_primary) {
            primary = c;
            if (ctp->info.pid != last_primary_pid) { ++primary_starts; last_primary_pid = ctp->info.pid; }
            primary_pid = ctp->info.pid;
            primary_lost = false;
            primary_wall = now();
        } else {
            fallback = c;
            fallback_pid = ctp->info.pid;
        }
    } else if (ocb->attr == &a_shadow) {
        if (cand_ocb && cand_ocb != ocb) return EBUSY;
        cand_ocb = ocb;
        char model[24] = "";
        double seq, rate;
        if (std::sscanf(s.c_str(), "%lf %lf %23s", &seq, &rate, model) != 3) return EINVAL;
        if (model_cand == model) cand = Cmd{seq, rate, 0, model};  // a command for another (older) model is stale
    } else if (ocb->attr == &a_ins) {
        if (ins_ocb && ins_ocb != ocb) return EBUSY;
        ins_ocb = ocb;
        InsCmd c;
        int used = 0;
        if (std::sscanf(s.c_str(), "%lf %lf %n", &c.seq, &c.rate, &used) < 2) return EINVAL;  // "nan" parses to NaN on purpose
        c.note.assign(s.c_str() + used, std::strcspn(s.c_str() + used, "\n"));
        c.pid = ctp->info.pid;
        insc = c;
    } else if (ocb->attr == &a_anes) {
        if (anes_ocb && anes_ocb != ocb) return EBUSY;
        anes_ocb = ocb;
        AnesCmd c;
        int used = 0;
        if (std::sscanf(s.c_str(), "%lf %lf %n", &c.seq, &c.rate, &used) < 2) return EINVAL;  // "nan" parses to NaN on purpose
        c.note.assign(s.c_str() + used, std::strcspn(s.c_str() + used, "\n"));
        c.pid = ctp->info.pid;
        anesc = c;
    } else if (ocb->attr == &a_vent || ocb->attr == &a_pca) {
        bool is_vent = ocb->attr == &a_vent;
        iofunc_ocb_t*& owner = is_vent ? vent_ocb : pca_ocb;
        if (owner && owner != ocb) return EBUSY;
        owner = ocb;
        int used = 0;
        if (is_vent) {
            VentCmd c;
            if (std::sscanf(s.c_str(), "%lf %lf %lf %lf %lf %n", &c.seq, &c.s.fio2, &c.s.peep, &c.s.tv, &c.s.rr, &used) < 5) return EINVAL;
            c.note.assign(s.c_str() + used, std::strcspn(s.c_str() + used, "\n"));
            ventc = c;
        } else {
            PcaCmd c;
            int bolus = 0;
            if (std::sscanf(s.c_str(), "%lf %lf %d %n", &c.seq, &c.c.basal, &bolus, &used) < 3) return EINVAL;
            c.c.give_bolus = bolus == 1;
            c.note.assign(s.c_str() + used, std::strcspn(s.c_str() + used, "\n"));
            pcac = c;
        }
    } else if (ocb->attr == &a_ctl) {
        const int r = ctl_command(s);
        // a console change (handover, orders, PCA program, confirmations, lockout clear, air ack, ...) is persisted at once,
        // not only with the next judged frame: a restart in between must not lose it
        if (state_run >= 0) save_state(last_t, state_run);
        return r;
    } else {
        return EBADF;
    }
    return EOK;
}

static int io_read(resmgr_context_t* ctp, io_read_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_read_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    std::string s;
    {
        std::lock_guard<std::mutex> lk(mu);
        if (ocb->attr == &a_status) {
            s = status;
            size_t at = s.find(" event_t=");
            if (at != std::string::npos) s.insert(at, view_for(ctp->info.pid));
        }
        else if (ocb->attr == &a_primary) s = live_bytes;   // the live model ("" = built in)
        else if (ocb->attr == &a_shadow) s = cand_bytes;    // the model the candidate runs in shadow
        else if (ocb->attr == &a_fallback) s = std::string("target=") + g.order.name + "\n";  // the MAP order it doses to
        else return EBADF;
    }
    return reply_text(ctp, msg, ocb, s);
}

static int io_close_ocb(resmgr_context_t* ctp, void* reserved, iofunc_ocb_t* ocb) {
    {
        std::lock_guard<std::mutex> lk(mu);
        if (ocb == primary_ocb) { primary_lost = true; primary_ocb = nullptr; primary_pid = 0; }
        if (ocb == fallback_ocb) fallback_ocb = nullptr;
        if (ocb == cand_ocb) cand_ocb = nullptr;
        if (ocb == vent_ocb) vent_ocb = nullptr;
        if (ocb == anes_ocb) { anes_ocb = nullptr; anesc.pid = 0; }  // a dead AI's pid is never signalled (it may be reused)
        if (ocb == ins_ocb) { ins_ocb = nullptr; insc.pid = 0; }
        if (ocb == pca_ocb) pca_ocb = nullptr;
    }
    {
        std::lock_guard<std::mutex> lk(arm_mu);
        if (ocb == arm_ocb) { arm_ocb = nullptr; armc.pid = 0; }
        if (ocb == knee_ocb) { knee_ocb = nullptr; kneec.pid = 0; }
    }
    return iofunc_close_ocb_default(ctp, reserved, ocb);
}

static std::string slurp(const std::string& path) {
    std::ifstream f(path, std::ios::binary);
    std::ostringstream o;
    o << f.rdbuf();
    return f ? o.str() : "";
}

// Black box: hash-chained event log on disk plus slog2 (caller holds mu).
static std::FILE* box = nullptr;
static std::mutex box_mu;
static std::condition_variable box_cv;
static std::deque<std::string> box_q;  // lines waiting for box_writer
static std::string box_hash(64, '0');
static slog2_buffer_t slog = nullptr;
static std::string sha256_hex(const std::string& d) {
    unsigned char h[32];
    unsigned int n = 0;
    EVP_Digest(d.data(), d.size(), h, &n, EVP_sha256(), nullptr);
    char x[65];
    for (int i = 0; i < 32; ++i) std::snprintf(x + 2 * i, 3, "%02x", h[i]);
    return std::string(x, 64);
}
static std::string box_path() { return "/data/vitalloop/log/blackbox" + (bed().empty() ? "" : "-" + bed()) + ".log"; }
static void open_blackbox() {
    std::string old = slurp(box_path());  // continue the chain after a restart
    size_t nl = old.rfind('\n', old.size() >= 2 ? old.size() - 2 : 0);
    std::string last = old.empty() ? "" : old.substr(nl == std::string::npos ? 0 : nl + 1);
    if (last.size() > 65) box_hash = last.substr(last.size() - 65, 64);
    box = std::fopen(box_path().c_str(), "a");
    slog2_buffer_set_config_t cfg{};
    cfg.num_buffers = 1;
    static const std::string set_name = "vl-guardian" + bed();
    cfg.buffer_set_name = set_name.c_str();
    cfg.verbosity_level = SLOG2_INFO;
    cfg.buffer_config[0].buffer_name = "events";
    cfg.buffer_config[0].num_pages = 4;
    if (slog2_register(&cfg, &slog, 0) == -1) { std::perror("slog2_register"); slog = nullptr; }
}
static void blackbox(double t, const std::string& e) {
    char head[48];
    std::snprintf(head, sizeof head, "%.0f|", t);
    std::string body = head + e + "|" + box_hash;  // t | event | hash of the previous line
    box_hash = sha256_hex(body);
    { std::lock_guard<std::mutex> l(box_mu); box_q.push_back(body + "|" + box_hash + "\n"); }
    box_cv.notify_one();
    if (slog) slog2f(slog, 0, SLOG2_INFO, "t=%.0f %s", t, e.c_str());  // shared memory, never blocks
}
// The file is written by this thread, never by the judge loop: a write that has to wait for the disk driver (whose
// threads run below a runaway primary at 38) would otherwise block the guardian, and with it the kill of the runaway.
// Found on QNX: an escalate run froze the whole target with the black box stopped at the last line before the fault.
static void box_writer() {
    for (;;) {
        std::deque<std::string> q;
        { std::unique_lock<std::mutex> l(box_mu); box_cv.wait(l, [] { return !box_q.empty(); }); q.swap(box_q); }
        for (auto& line : q) std::fputs(line.c_str(), box);
        std::fflush(box);
    }
}

// Kernel flight recorder (docs/qnx-design.md): every guardian event is also a user event in the kernel trace
// (trace_logf, _NTO_TRACE_USERFIRST + kind), between the scheduling, messages and interrupts around it, at the moment
// it is decided (the 1 kHz loops mark theirs in the loop, not when the judge loop writes them to the black box). With
// VL_FLIGHTREC=1 (the secured SLM configs, which start tracelogger in ring mode) a trip also stops the kernel trace
// (TraceEvent(_NTO_TRACE_STOP)): tracelogger then writes its ring, the seconds before the trip, to /data/fr.kev. Trips:
// an AI killed by a watchdog or over its CPU budget, and the guardian's own watchdog finding its judge loop stuck.
// Needs the trace ability (vl_guardian_t, policy/vitalloop.pol); without it, or with no trace running, nothing is logged.
enum FrKind { kFrNote = 0, kFrEngaged = 1, kFrRejoined = 2, kFrLockout = 3, kFrKilled = 4, kFrTrip = 5 };
static bool fr_armed = false;  // VL_FLIGHTREC=1
static int fr_kind(const std::string& e) {
    for (const char* ai : {"primary: ", "arm AI: ", "exoskeleton AI: ", "ventilator controller: ", "anesthesia AI: ", "insulin AI: "})
        if (!e.compare(0, std::strlen(ai), ai)) return kFrNote;  // an AI's own note: its words never label a decision
    if (e.find(" locked out: benched") != std::string::npos) return kFrLockout;  // (the lockout's event starts as a bench)
    if (e.find("fallback engaged") != std::string::npos) return kFrEngaged;
    if (e.find(" rejoined") != std::string::npos) return kFrRejoined;
    if (e.find(" killed (pid") != std::string::npos) return kFrKilled;
    return kFrNote;
}
static void fr_mark(int kind, const std::string& e) { trace_logf(int(_NTO_TRACE_USERFIRST) + kind, "%s", e.c_str()); }
// A trip: marked, and with VL_FLIGHTREC=1 the trace stopped. Any thread; takes no lock and never writes to a file (slog2
// is shared memory), so the 1 kHz loops and the watchdog of a deadlocked judge loop may call it.
static void fr_trip(const std::string& why) {
    fr_mark(kFrTrip, why);
    if (!fr_armed) return;
    const int r = TraceEvent(_NTO_TRACE_STOP);
    if (slog) slog2f(slog, 0, SLOG2_WARNING, "flight recorder: kernel trace stopped (%s): %s", r == -1 ? strerror(errno) : "ok", why.c_str());
}

static void note(double t, const std::string& e, bool marked) {
    event = event.empty() || event_t != t ? e : event + " · " + e;
    event_t = t;
    blackbox(t, e);
    if (!marked) fr_mark(fr_kind(e), e);
}
static void note(double t, const std::string& e) { note(t, e, false); }
// An AI killed (a watchdog, the CPU budget): its event, then the flight recorder's trip. Caller holds mu.
static void note_trip(double t, const std::string& e) {
    note(t, e);
    fr_trip(e);
}


// A model update request: verify, then hand the model to the candidate for shadow evaluation. The files are read and
// the signature checked in a worker thread without mu: a disk read waits for the disk driver, whose threads cannot be
// raised above 38, so doing it in the judge loop with mu held let a runaway at 38 stall the safety layer (QNX review).
static void decide_model(std::string name, double t, const std::string& bytes, bool sig_ok, bool parsed, bool safe, bool ungated);
static void request_model(std::string name, double t) {  // caller holds mu
    bool ungated = !name.empty() && name[0] == '!';
    std::string n = ungated ? name.substr(1) : name;
    bool safe = !n.empty() && n.size() <= 16 && n.find_first_not_of(
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_") == std::string::npos;
    std::thread([n, t, safe, ungated] {
        std::string bytes = safe ? slurp(kModelDir + n + ".vlm") : "", sig = safe ? slurp(kModelDir + n + ".vlm.sig") : "";
        // the ed25519 check and the parse are CPU work on what was read: also before mu, so neither a console write
        // (/dev/infusion/ctl) nor a judged frame ever waits behind libcrypto
        const bool sig_ok = !bytes.empty() && signature_ok(bytes, sig);
        MlpWeights w;
        const bool parsed = sig_ok && parse_mlp(bytes, w);
        std::lock_guard<std::mutex> lk(mu);
        decide_model(n, t, bytes, sig_ok, parsed, safe, ungated);
    }).detach();
}
static void decide_model(std::string name, double t, const std::string& bytes, bool sig_ok, bool parsed, bool safe, bool ungated) {
    // "!NAME" with VL_UNGATED_UPDATES=1 in the guardian's environment: install the (signed) model at once, without the
    // shadow evaluation. Only for the update-twin comparison (scripts/deploy-qnx.sh VL_UNGATED=1); off otherwise.
    if (ungated && !std::getenv("VL_UNGATED_UPDATES")) { note(t, "model " + name + " refused: ungated install is disabled"); return; }
    if (!safe) note(t, "model update refused: bad name");
    else if (bytes.empty()) note(t, "model " + name + " refused: no such model file");
    else if (!sig_ok) note(t, "model " + name + " refused: signature invalid");
    else if (!parsed) note(t, "model " + name + " refused: malformed weights");
    else if (name == model_live) note(t, "model " + name + " is already live");
    else if (ungated) {
        model_live = name;
        live_bytes = bytes;
        note(t, "model " + name + ": signature verified, installed at once WITHOUT shadow evaluation (ungated update)");
    }
    else if (!model_cand.empty()) note(t, "model " + name + " refused: " + model_cand + " is still under evaluation");
    else {
        model_cand = name;
        cand_bytes = bytes;
        cand = Cmd{};
        shadow = ShadowCheck{};
        note(t, "model " + name + ": signature verified, running in shadow for " + std::to_string(shadow.window) + " frames");
    }
}

// The ventilator's concurrent alarms as codes for the status line (core/alarms.hpp).
static std::string vent_alarm_codes() { return vl::vent_alarm_codes(vg); }

// A command to the pump, with a kernel timeout (a hung pump must not stall arbitration); a dead pump is reopened.
static int pf = -1;
static bool pump_write(const char* out, int len) {
    if (pf == -1) pf = open(kPump, O_WRONLY);
    if (pf == -1) return false;
    uint64_t to = 200000000;
    TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, nullptr, &to, nullptr);
    if (pwrite(pf, out, size_t(len), 0) >= 0) return true;
    if (errno != ETIMEDOUT) { close(pf); pf = -1; }
    return false;
}

// The persisted state (shared memory, read back once after a restart) and the readers' sealed view. Called after every
// judged frame, and after a console command that changed it (caller holds mu). Byte-exact: padding zeroed and the whole
// object copied with memcpy, so the checksum over its bytes holds in shared memory too (a member-wise struct copy may
// leave padding behind, and the state was then refused).
static int pca_index(const DrugLimit* l) {
    return l == &kFentanylBolus ? 0 : l == &kFentanylLockout ? 1 : l == &kFentanylLimit4h ? 2 : l == &kFentanylBasal ? 3 : -1;
}
static const DrugLimit* pca_limit_at(int i) {
    static const DrugLimit* const l[] = {&kFentanylBolus, &kFentanylLockout, &kFentanylLimit4h, &kFentanylBasal};
    return i >= 0 && i < 4 ? l[i] : nullptr;
}
static void save_state(double t, double run) {
    state_run = run;
    if (!persist) return;
    Persist ps;
    std::memset(&ps, 0, sizeof ps);
    ps.t = t; ps.infused = g.infused; ps.last_u = g.last_u; ps.run = run; ps.pressor = pressor;
    ps.fallback_active = g.active == Source::Fallback; ps.under_trip = g.under_trip; ps.kills = kills;
    ps.refusals = refusals; ps.primary_starts = primary_starts; ps.manual = g.manual; ps.manual_rate = g.manual_rate; ps.selftest_passed = selftest.passed;
    ps.locked = g.locked;
    ps.air_latched = lineg.air_latched;
    for (int i = 0; i < int(std::size(kMapOrders)); ++i) if (g.order.target == kMapOrders[i].target) ps.map_order = i;
    ps.pressor_early = pg.early;
    ps.nor_manual = pg.manual; ps.nor_manual_rate = pg.manual_rate; ps.handover_unknown = ho.unknown_kg;
    ps.volume_cap = g.volume_cap; ps.weight = weight;
    ps.handover_kg = ho.kg; ps.handover_t = ho.confirmed_t; ps.unconfirmed = ho.unconfirmed;
    ps.handover_kept_ml = ho.kept_ml; ps.handover_reset_t = ho.reset_t;
    ps.nor_confirmed = pg.confirmed; ps.nor_confirmed_max = pg.confirmed_max; ps.mida_confirmed = mida_confirmed; ps.mida_confirmed_mgh = mida_confirmed_mgh;
    ps.pca_bolus = pcag.bolus_max; ps.pca_lockout = pcag.lockout; ps.pca_limit = pcag.limit_4h; ps.pca_basal = pcag.basal_max;
    ps.pca_hold = pcag.hold;
    ps.pca_pending = pca_index(pca_pending); ps.pca_pending_v = pca_pending_v;
    ps.pca_last_bolus = pcag.last_bolus; ps.pca_etco2_base = pcag.etco2_base;
    const auto led = pcag.ledger(t, Persist::kPcaLedger);
    ps.pca_ledger_n = int(led.size());
    for (size_t i = 0; i < led.size(); ++i) { ps.pca_ledger_t[i] = led[i].first; ps.pca_ledger_ug[i] = led[i].second; }
    ps.vent_tv_hold = vg.tv_hold; ps.vent_fio2_ceiling = vg.fio2_ceiling; ps.vent_locked = vg.locked;
    // the other AIs' guards, each with the run its state belongs to (a seed not applied yet is kept as it is)
    auto guard = [](const Simplex& sg, double r) { return Persist::Guard{r, int(sg.locked), int(sg.benched())}; };
    auto seeded = [](const GuardSeed& s) { return Persist::Guard{s.run, int(s.locked), int(s.benched)}; };
    ps.anes_guard = std::isfinite(anes_seed.run) ? seeded(anes_seed) : guard(anes_g, anes_seeded ? run : -1);
    ps.ins_guard = std::isfinite(ins_seed.run) ? seeded(ins_seed) : guard(ins_g, ins_run);
    ps.ins_iob = std::isfinite(ins_seed.run) ? ins_seed_iob : ins_g.iob;
    ps.ins_suspended = std::isfinite(ins_seed.run) ? ins_seed_susp : ins_g.suspended;
    {
        std::lock_guard<std::mutex> lk(arm_mu);
        ps.arm_guard = std::isfinite(arm_seed.run) ? seeded(arm_seed) : Persist::Guard{armv.run, int(armv.locked), int(armv.benched)};
        ps.knee_guard = std::isfinite(knee_seed.run) ? seeded(knee_seed) : Persist::Guard{kneev.run, int(kneev.locked), int(kneev.benched)};
        ps.arm_guarded = arm_guarded;
    }
    std::snprintf(ps.model_live, sizeof ps.model_live, "%s", model_live.c_str());
    ps.guarded = guarded; ps.treat = treat;
    ps.magic = kStateMagic;
    ps.sum = state_sum(ps);
    std::memcpy(persist, &ps, sizeof ps);  // a crash mid-copy leaves a bad sum, so that state is not restored
    if (view) std::memcpy(view, persist, sizeof *persist);
}

// The surgical arm's guard at 1 kHz (core/arm.hpp ArmGuard on the shared vl::Simplex): each millisecond (Ticker in qnx/common.hpp:
// the clock tick, as the AI; VL_HRT=1, a high-resolution timer; a loop that overran skips the missed ticks) it reads the
// arm's state, judges the AI's latest command (10 ms deadline, range, pushing into a limit), bounds whatever drives (the
// AI, or the fallback's hold-and-withdraw) by the speed, depth and the vessel's forbidden region, and writes it to the
// arm, which brakes on its own after 20 ms without a command. An AI silent for 200 ms is killed (SLM restarts it).
// Runs above the judge loop (kPrioArmGuard 44 > 40) and never takes mu. Its events wait in arm_events for the judge
// loop's black box, at most 20 a second (vl::EventBudget, the AI's notes cut to 300 characters; the dropped ones counted
// and logged), so an AI flooding notes stalls neither this loop nor the judge loop.
static void arm_loop() {
    set_prio(kPrioArmGuard, true);
    int sf = open_wait(ns_path("armstate").c_str(), O_RDONLY);
    int af = open_wait(ns_path("arm0").c_str(), O_WRONLY);
    ArmGuard ag;
    ArmFallback afb;
    ArmTwist last_c;
    double run = -1, last_seq = -1, silent_since = -1, last_got = -1;
    pid_t killed = 0;
    bool was_torn = false;
    std::string last_note;
    EventBudget budget;
    Ticker tick("vl-guardian: arm guard", true);  // 1 ms on the clock tick, in phase with the AI (VL_HRT=1: the timer)
    for (;;) {
        tick.wait();
        const std::string st = read_dev(sf);
        if (st.empty()) { close(sf); sf = open_wait(ns_path("armstate").c_str(), O_RDONLY); continue; }
        const double w = now();
        std::vector<std::string> ev;
        if (const long d = budget.tick(w))
            ev.push_back("arm: " + std::to_string(d) + " events dropped in the last second (at most " + std::to_string(budget.per_s) +
                         " a second, an AI's notes " + std::to_string(budget.notes_per_s) + ")");
        auto push = [&](std::string e, bool ai_note = false) {  // marked in the kernel trace now, written to the black box later
            if (!budget.take(ai_note)) return;
            fr_mark(ai_note ? kFrNote : fr_kind(e), e);
            ev.push_back(std::move(e));
        };
        const double r = num(st, "run");
        if (r != run) {
            run = r; ag = ArmGuard{}; last_c = {}; was_torn = false; silent_since = -1; last_note.clear();
            bool same;
            { std::lock_guard<std::mutex> lk(arm_mu); same = apply_seed(arm_seed, ag, run); }
            if (same && ag.benched()) push("arm: kept over a guardian restart: the arm AI is " + seed_text(ag));
        }
        const bool running = num(st, "running") == 1;
        const ArmPose p{num(st, "x"), num(st, "y"), num(st, "phi")};
        bool got = false, guard_on, clear;
        ArmTwist c;
        pid_t pid;
        std::string nt;
        {
            std::lock_guard<std::mutex> lk(arm_mu);
            got = armc.seq != last_seq;
            last_seq = armc.seq; c = armc.c; pid = armc.pid; nt = armc.note; armc.note.clear();
            guard_on = arm_guarded; clear = arm_clear; arm_clear = false;
        }
        if (got) last_got = w;
        if (clear && ag.locked) { ag.ack_lockout(); push("clinician: arm AI lockout cleared: it may rejoin after 500 valid cycles (0.5 s)"); }
        if (!nt.empty() && (nt = budget.cut(nt)) != last_note) {
            push("arm AI: " + nt, true);
            last_note = nt;
        }
        std::string src = "idle";
        if (running) {
            ArmTwist u;
            if (guard_on) {
                ag.judge(got, c, p);
                if (!ag.event.empty()) push("arm: " + ag.event);
                u = ag.bound(ag.benched() ? afb.command(p) : (got ? c : last_c), p);
                src = ag.benched() ? "fallback" : "primary";
            } else {
                u = got ? c : last_c;
                src = "unguarded";
            }
            if (got) last_c = c;
            // watchdog: the AI silent for 200 ms (hung, or starved by its own runaway) is killed; SLM restarts it
            if (got) silent_since = -1;
            else if (silent_since < 0) silent_since = w;
            else if (w - silent_since > 0.2 && pid > 0 && pid != killed) {
                if (kill(pid, SIGKILL) == 0) {
                    push("arm: watchdog: hung arm AI killed (pid " + std::to_string(int(pid)) + ")");
                    fr_trip("arm: watchdog: hung arm AI killed");
                    killed = pid;
                    std::lock_guard<std::mutex> lk(arm_mu);
                    ++armv.kills;
                } else push(std::string("arm: watchdog: kill of the arm AI failed (") + strerror(errno) + ")");
            }
            char b[96];
            int len = std::snprintf(b, sizeof b, "%.6f %.6f %.6f\n", u.vx, u.vy, u.w);
            if (write(af, b, size_t(len)) < 0) { close(af); af = open_wait(ns_path("arm0").c_str(), O_WRONLY); }
        }
        const bool torn = num(st, "torn") == 1;
        if (torn && !was_torn) push("alarm: the surgical arm tore the vessel: hemorrhage");
        was_torn = torn;
        std::lock_guard<std::mutex> lk(arm_mu);
        armv.src = src; armv.x = p.x; armv.y = p.y; armv.force = num(st, "force"); armv.peak = num(st, "peak");
        armv.gap = num(st, "gap"); armv.torn = torn; armv.cut_ms = ag.cut_ms; armv.benches = long(ag.benches.size());
        armv.locked = ag.locked; armv.benched = ag.benched(); armv.run = run;
        armv.silent = last_got < 0 || w - last_got > ag.deadline_cycles * ag.cycle_s;
        for (auto& e : ev) arm_events.push_back(std::move(e));
    }
}

// The knee exoskeleton's guard at 1 kHz (core/exo.hpp ExoGuard on the shared vl::Simplex), as arm_loop() for the arm: each
// millisecond it reads the knee's state, judges the AI's latest torque, bounds whatever drives (the AI, or the fallback's
// hold) by the torque, speed and range limits and writes it to the motor, which brakes on its own after 20 ms without a
// command. An AI silent for 200 ms is killed (SLM restarts it). Its events: as arm_loop()'s, at most 20 a second.
static void knee_loop() {
    set_prio(kPrioArmGuard, true);
    int sf = open_wait(ns_path("kneestate").c_str(), O_RDONLY);
    int kf = open_wait(ns_path("knee0").c_str(), O_WRONLY);
    ExoGuard eg;
    ExoFallback efb;
    const KneeModel model;
    double run = -1, last_seq = -1, last_c = 0, silent_since = -1, last_got = -1;
    pid_t killed = 0;
    bool was_injured = false;
    std::string last_note;
    EventBudget budget;
    Ticker tick("vl-guardian: knee guard", true);  // 1 ms on the clock tick, in phase with the AI (VL_HRT=1: the timer)
    for (;;) {
        tick.wait();
        const std::string st = read_dev(sf);
        if (st.empty()) { close(sf); sf = open_wait(ns_path("kneestate").c_str(), O_RDONLY); continue; }
        const double w = now();
        std::vector<std::string> ev;
        if (const long d = budget.tick(w))
            ev.push_back("exoskeleton: " + std::to_string(d) + " events dropped in the last second (at most " + std::to_string(budget.per_s) +
                         " a second, an AI's notes " + std::to_string(budget.notes_per_s) + ")");
        auto push = [&](std::string e, bool ai_note = false) {  // marked in the kernel trace now, written to the black box later
            if (!budget.take(ai_note)) return;
            fr_mark(ai_note ? kFrNote : fr_kind(e), e);
            ev.push_back(std::move(e));
        };
        const double r = num(st, "run");
        if (r != run) {
            run = r; eg = ExoGuard{}; last_c = 0; was_injured = false; silent_since = -1; last_note.clear();
            bool same;
            { std::lock_guard<std::mutex> lk(arm_mu); same = apply_seed(knee_seed, eg, run); }
            if (same && eg.benched()) push("exoskeleton: kept over a guardian restart: the exoskeleton AI is " + seed_text(eg));
        }
        const bool running = num(st, "running") == 1;
        const double q = num(st, "q"), qd = num(st, "qd");
        bool got, guard_on, clear;
        double c;
        pid_t pid;
        std::string nt;
        {
            std::lock_guard<std::mutex> lk(arm_mu);
            got = kneec.seq != last_seq;
            last_seq = kneec.seq; c = kneec.tau; pid = kneec.pid; nt = kneec.note; kneec.note.clear();
            guard_on = arm_guarded; clear = knee_clear; knee_clear = false;
        }
        if (got) last_got = w;
        if (clear && eg.locked) { eg.ack_lockout(); push("clinician: exoskeleton AI lockout cleared: it may rejoin after 500 valid cycles (0.5 s)"); }
        if (!nt.empty() && (nt = budget.cut(nt)) != last_note) {
            push("exoskeleton AI: " + nt, true);
            last_note = nt;
        }
        std::string src = "idle";
        if (running) {
            double u;
            if (guard_on) {
                eg.judge(got, c, q, qd);
                if (!eg.event.empty()) push("exoskeleton: " + eg.event);
                u = eg.bound(eg.benched() ? efb.command(model, q, qd) : got ? c : last_c, q, qd);
                src = eg.benched() ? "fallback" : "primary";
            } else {
                u = got ? c : last_c;
                src = "unguarded";
            }
            if (got) last_c = c;
            if (got) silent_since = -1;
            else if (silent_since < 0) silent_since = w;
            else if (w - silent_since > 0.2 && pid > 0 && pid != killed) {
                if (kill(pid, SIGKILL) == 0) {
                    push("exoskeleton: watchdog: hung exoskeleton AI killed (pid " + std::to_string(int(pid)) + ")");
                    fr_trip("exoskeleton: watchdog: hung exoskeleton AI killed");
                    killed = pid;
                    std::lock_guard<std::mutex> lk(arm_mu);
                    ++kneev.kills;
                } else push(std::string("exoskeleton: watchdog: kill of the AI failed (") + strerror(errno) + ")");
            }
            if (!std::isfinite(u)) u = 0;
            char b[48];
            int len = std::snprintf(b, sizeof b, "%.4f\n", u);
            if (write(kf, b, size_t(len)) < 0) { close(kf); kf = open_wait(ns_path("knee0").c_str(), O_WRONLY); }
        }
        const bool injured = num(st, "injured") == 1;
        if (injured && !was_injured) push("alarm: the knee left its anatomical range: joint injury");
        was_injured = injured;
        std::lock_guard<std::mutex> lk(arm_mu);
        kneev.src = src; kneev.q = q; kneev.qd = qd; kneev.min_q = num(st, "min"); kneev.max_q = num(st, "max");
        kneev.injured = injured; kneev.freezes = long(num(st, "freezes")); kneev.cut_ms = eg.cut_ms;
        kneev.benches = long(eg.benches.size()); kneev.locked = eg.locked; kneev.benched = eg.benched(); kneev.run = run;
        kneev.silent = last_got < 0 || w - last_got > eg.deadline_cycles * eg.cycle_s;
        for (auto& e : ev) arm_events.push_back(std::move(e));
    }
}

// The CPU budget of one AI process (vl::CpuBudget) on its process clock, which needs the root-only
// xprocess_query:1001-1011 of the policy. One sample per judged frame; caller holds mu.
struct CpuWatch {
    const char* who;  // "primary", "anesthesia AI", ...
    const char* tag;  // the event's prefix ("" for the primary, "anesthesia: ", ...)
    pid_t pid = 0;
    clockid_t clk{};
    bool ok = false, warned = false;
    CpuBudget b{kCpuWindow, kCpuBudget};
    // Samples p's CPU time at frame t; true when p is over its budget and not silent (share: CPUs over the window).
    bool over(pid_t p, double t, bool silent, double& share) {
        if (p != pid) {
            pid = p;
            b.reset();
            const int e = pid > 0 ? clock_getcpuclockid(pid, &clk) : 0;
            ok = pid > 0 && e == 0;
            if (pid > 0 && !ok && !warned) {
                note(t, std::string(tag) + "watchdog: " + who + " CPU time unavailable (" + strerror(e) + "): no CPU budget");
                warned = true;
            }
        }
        timespec ts;
        if (!ok || clock_gettime(clk, &ts) != 0) return false;
        share = b.sample(now(), ts.tv_sec + ts.tv_nsec * 1e-9);
        return !silent && share >= 0 && b.over(share);
    }
    // Kills the process over its budget, logged; returns whether the kill worked. The watch starts again on the next pid.
    bool kill_over(double t, double share) {
        const pid_t p = pid;
        pid = 0;
        b.reset();
        if (kill(p, SIGKILL) == 0) {
            note_trip(t, std::string(tag) + "watchdog: " + who + " over its CPU budget (" + std::to_string(int(share * 100 + 0.5)) + "%) killed (pid " +
                             std::to_string(p) + ")");
            return true;
        }
        note(t, std::string(tag) + "watchdog: kill of the " + who + " over its CPU budget failed (" + strerror(errno) + ")");
        return false;
    }
};

// One arbitration per frame. Runs in its own thread, blocked on /dev/vitals between frames.
static void judge_frames() {
    int vf = open_or_die(kVitals, O_RDONLY);
    pf = open_or_die(kPump, O_WRONLY);
    double born_t = -1, last_run = -1, run_start = 0;  // first frame this process judged; scenario run id and start
    bool pump_ok = true;
    char buf[2048];
    double lost_since = 0;
    bool run_over = true;
    for (;;) {
        progress = now();
        if (plms_hdl) plms_heartbeat(plms_hdl);
        uint64_t timeout = uint64_t(kVitalsTimeout * 1e9);
        TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, nullptr, &timeout, nullptr);
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n < 0 && (errno == ETIMEDOUT || errno == EINTR) && !run_over) {  // vitals overdue
            char out[192];
            int len;
            {
                std::lock_guard<std::mutex> lk(mu);
                if (lost_since == 0) { lost_since = now(); note(last_t, "vitals lost: holding the pump at its last rate, opioid stopped"); }
                else if (pump > 0 && now() - lost_since >= kVitalsGrace) { pump = g.last_u = 0; note(last_t, "vitals lost for 5 s: pump stopped"); }
                audio_paused = alarms.update("vitals lost", last_t);
                // keeps the pump's silence alarm quiet; no opioid while the vitals are unknown (the ventilator keeps its settings)
                len = std::snprintf(out, sizeof out, "%.3f %.3f pca=0.000,%d sedhold=1\n", pump, pressor, pca_boluses);
            }
            pump_write(out, len);
            continue;
        }
        if (n < 0 && (errno == ETIMEDOUT || errno == EINTR)) continue;  // run over: nothing is due
        if (n <= 0) {  // the patient process went away: reconnect (SLM restarts it); the pump stops on its own
            close(vf);
            // a legitimate wait, not a deadlock: the loop beats meanwhile (the watchdog, PLMS)
            for (bool said = false; (vf = open(kVitals, O_RDONLY)) == -1; usleep(100000)) {
                progress = now();
                if (plms_hdl) plms_heartbeat(plms_hdl);
                if (!said) { std::fprintf(stderr, "reconnecting to %s (%s)\n", kVitals, strerror(errno)); said = true; }
            }
            continue;
        }
        lost_since = 0;
        std::string line(buf, size_t(n));
        double t = num(line, "t");
        if (!std::isfinite(t)) continue;  // malformed frame: judge nothing
        run_over = num(line, "end") == 1;
        Vitals v{num(line, "map"), num(line, "hr"), num(line, "spo2"), num(line, "hb")};
        double run = num(line, "run");
        // guardian-crash fault (injected after this process started): the safety layer itself dies; SLM restarts it
        if (born_t < 0) born_t = t;
        if (field(line, "fault") == "guardian-crash" && num(line, "fault_active") == 1 && num(line, "fault_at") >= born_t &&
            num(line, "fault_at") > 2) {
            std::fprintf(stderr, "vl-guardian: injected fault: guardian-crash\n");
            std::abort();
        }
        // guardian-hang fault: a deadlock, the process stays alive and answers nothing (every handler needs mu). The
        // guardian's own watchdog thread (main) sees the judge loop stop and aborts; SLM restarts it.
        if (field(line, "fault") == "guardian-hang" && num(line, "fault_active") == 1 && num(line, "fault_at") >= born_t &&
            num(line, "fault_at") > 2) {
            std::fprintf(stderr, "vl-guardian: injected fault: guardian-hang\n");
            mu.lock();
            for (;;) pause();
        }

        char out[192];
        int len;
        {
            std::lock_guard<std::mutex> lk(mu);
            const bool restorable = last_t < 0 && persist && persist->magic == kStateMagic && persist->sum == state_sum(*persist);
            if (restorable) {  // the patient's part of the state: kept by a restart, also across a scenario reset while down
                g.infused = persist->infused;
                g.volume_cap = persist->volume_cap;  // as sized for this patient (the admission weight, or the entered one)
                weight = persist->weight;
                pg.size(weight);
                pg.confirmed = persist->nor_confirmed == 1; pg.confirmed_max = persist->nor_confirmed_max;
                if (persist->map_order >= 0 && persist->map_order < int(std::size(kMapOrders))) g.order = kMapOrders[persist->map_order];
                pg.early = persist->pressor_early == 1;
                pg.manual = persist->nor_manual == 1; pg.manual_rate = persist->nor_manual_rate;
                ho.unknown_kg = persist->handover_unknown == 1;
                ho.kg = persist->handover_kg; ho.confirmed_t = persist->handover_t; ho.unconfirmed = persist->unconfirmed == 1;
                ho.kept_ml = persist->handover_kept_ml; ho.reset_t = persist->handover_reset_t;
                mida_confirmed = persist->mida_confirmed == 1; mida_confirmed_mgh = persist->mida_confirmed_mgh;
                pcag.bolus_max = persist->pca_bolus; pcag.lockout = persist->pca_lockout;
                pcag.limit_4h = persist->pca_limit; pcag.basal_max = persist->pca_basal;
                // the PCA interlock and the opioid given (the 4-hour limit, the lockout), on the clock of the persisted run
                pcag.hold = persist->pca_hold == 1;
                if (pcag.hold) pcag.alarm = "opioid and sedative held (kept over a guardian restart): resume by a clinician";
                pcag.last_bolus = persist->pca_last_bolus;
                pcag.given.clear();
                for (int i = 0; i < std::min(persist->pca_ledger_n, Persist::kPcaLedger); ++i)
                    pcag.given.push_back({persist->pca_ledger_t[i], persist->pca_ledger_ug[i]});
                pca_pending = pca_limit_at(persist->pca_pending); pca_pending_v = persist->pca_pending_v;
                // a clinician's takeover, a lockout and an air latch: also for a reset while down (the reset below carries
                // them to the same patient, or drops them for a confirmed new one)
                g.manual = persist->manual; g.manual_rate = persist->manual_rate;
                g.locked = persist->locked;  // a restart must not gate the infusion again
                lineg.air_latched = persist->air_latched;  // nor resume the fluid after air without a clinician's line clear
            }
            if (restorable && !(persist->run == run && t >= persist->t)) {
                // the bench reset the scenario while this process was down: the reset below decides what is kept
                char e[160];
                std::snprintf(e, sizeof e, "guardian restarted after a scenario reset: patient state of t=%.0f restored (infused %.0f mL) for the handover check",
                              persist->t, g.infused);
                note(t, e);
                last_t = persist->t;
                last_run = persist->run;
            } else if (restorable) {
                // first frame after a restart of this process in the same run: restore the state it had
                g.last_u = pump = persist->last_u;
                pg.last = pressor = persist->pressor;
                g.active = persist->fallback_active ? Source::Fallback : Source::Primary;
                nor_by_primary = !g.manual && g.active == Source::Primary;
                g.under_trip = persist->under_trip;
                selftest.passed = persist->selftest_passed;
                pcag.etco2_base = persist->pca_etco2_base;  // the run's EtCO2 baseline, not one taken after the restart
                seed_tv_hold = persist->vent_tv_hold; seed_fio2_ceiling = persist->vent_fio2_ceiling;  // for vg.resume_from below
                vg.locked = persist->vent_locked == 1;
                if (vg.locked) vg.active = Source::Fallback;
                kills = persist->kills; refusals = persist->refusals; primary_starts = persist->primary_starts;
                std::string m = persist->model_live, mb = m == "v1" ? "" : slurp(kModelDir + m + ".vlm");
                MlpWeights w;
                if (m == "v1" || (signature_ok(mb, slurp(kModelDir + m + ".vlm.sig")) && parse_mlp(mb, w))) { model_live = m; live_bytes = mb; }
                char e[160];
                std::snprintf(e, sizeof e, "guardian restarted: state of t=%.0f restored from shared memory (infused %.0f mL, %s active, model %s)",
                              persist->t, g.infused, g.manual ? "clinician (manual)" : g.active == Source::Primary ? "primary" : "fallback", model_live.c_str());
                std::string r = e;
                if (g.outside_envelope()) r.insert(r.size() - 1, ", MAP target " + std::to_string(int(g.order.target)) + " (" + g.order.name + ")");
                if (pg.early) r.insert(r.size() - 1, ", pressor order early");
                if (ho.unconfirmed) r.insert(r.size() - 1, ", new patient not confirmed");
                if (!guarded) r.insert(r.size() - 1, ", guard OFF (operator)");
                if (!treat) r.insert(r.size() - 1, ", treatment OFF (operator)");
                bool arm_off;
                { std::lock_guard<std::mutex> lk(arm_mu); arm_off = !arm_guarded; }
                if (arm_off) r.insert(r.size() - 1, ", 1 kHz devices' guard OFF (comparison run)");
                note(t, r);
                last_t = t;
                last_run = run;
            }
            if (t < last_t || run != last_run) {  // scenario reset: forget everything about the previous run
                // ... except, unless a clinician confirmed a new patient (vl::Handover), the patient's totals and orders
                const bool fresh_device = last_run < 0;  // no earlier patient on this device: nothing to keep
                const bool new_patient = ho.on_reset(last_t, fresh_device);
                const bool handed_over = new_patient && (std::isfinite(ho.kg) || ho.unknown_kg);  // the reset a "new patient [KG]" announced
                const double shift = t - last_t;
                const Guardian kept_g = g;
                const PressorGuard kept_pg = pg;
                const PcaGuard kept_pca = pcag;
                const LineGuard kept_line = lineg;
                const bool had_order = g.outside_envelope();  // the MAP order belongs to the patient: back to default
                const bool had_pressor_order = pg.early;      // so does the pressor order
                run_start = t;  // a late start begins at t > 0
                born_t = t;     // a guardian-crash fault of this run is "after this process started" (was carried over)
                g = Guardian{};
                pg = PressorGuard{};
                pressor = 0;
                nor_by_primary = true;
                tw = TransfusionWatch{};
                sens = SensorCheck{};
                last_nibp_t = -1;
                primary = fallback = Cmd{};
                pump = 0;
                event.clear();
                event_t = -1;
                last_note.clear();
                primary_starts = primary_pid ? 1 : 0;
                model_cand.clear(); cand_bytes.clear(); cand = Cmd{}; last_req_t = -1;  // the live model stays (new patient, same device)
                vg = VentGuard{}; vfb = VentFallback{}; pcag = PcaGuard{}; vent_out = VentSettings{}; ventc = VentCmd{}; pcac = PcaCmd{};
                {  // "arm guard off" is a bench comparison for one run: every new run starts guarded
                    bool was_off;
                    { std::lock_guard<std::mutex> lk(arm_mu); was_off = !arm_guarded; arm_guarded = true; }
                    if (was_off) note(t, "bench: the 1 kHz devices' guard (surgical arm and knee exoskeleton) is on again for the new run");
                }
                last_anes_note.clear(); last_ins_note.clear(); last_vent_note.clear();  // a new run: the same report is news again
                pca_basal = 0; pca_boluses = 0; sed_hold = sed_adv = false; valarm.clear(); last_vent_note.clear(); vent_seeded = false;
                seed_tv_hold = 0; seed_fio2_ceiling = 1.0;
                selftest = SelfTest{}; alarms = AlarmLatch{}; audio_paused = false;
                lineg = LineGuard{}; line_counted = 0;
                mida_confirmed = mida_held = false; mida_dose = Dose::Ok;  // a confirmation is for a running dose, never carried over
                mida_run_mgh = NAN;
                if (new_patient) {
                    // the entered weight ("new patient unknown": the reference weight), else the admission weight (unknown: 4 L)
                    size_patient(ho.unknown_kg ? NAN : std::isfinite(ho.kg) ? ho.kg : num(line, "kg"));
                    drop_pca_pending(t, "new patient");
                } else {  // not confirmed: the same patient is assumed for the totals; the clinician's orders are not carried
                    g.carry_patient(kept_g);       // volume total, cap, lockout (not the MAP order, not a takeover)
                    pg.carry_patient(kept_pg);     // sized limits (not the pressor order, not a dose set by hand)
                    pcag.carry_patient(kept_pca, shift);  // 4-hour dose and lockout on the new run's clock, interlock hold
                    for (const DrugLimit* l : {&kFentanylBolus, &kFentanylLockout, &kFentanylLimit4h, &kFentanylBasal}) pca_set(*l, l->dflt);  // program: default
                    drop_pca_pending(t, "scenario reset without a handover");
                    lineg.carry_patient(kept_line);       // air latch
                    ho.kept_ml = g.infused; ho.reset_t = t;  // the previous patient's, if "new patient KG" answers the alarm
                }
                status = "t=" + std::to_string(int(t)) + " active=" + (g.manual ? "clinician" : g.active == Source::Primary ? "primary" : "fallback") +
                         " guarded=" + std::to_string(int(guarded)) + " treat=" +
                         std::to_string(int(treat)) + " pump=0.0 pressor=0.0 infused=" + std::to_string(int(std::lround(g.infused))) + " model=" + model_live +
                         " candidate=none target=" + g.order.name + " target_map=" + std::to_string(int(g.order.target)) + " pressor_order=" +
                         (pg.early ? "early" : "default") + " handover=" + (ho.unconfirmed ? "unconfirmed" : ho.pending() ? "pending" : "ok") +
                         " event_t=-1 event=\n";  // until the first judged frame of the new run
                if (new_patient) {
                    if (had_order) note(t, "new patient: MAP target back to 74 (default)");
                    if (had_pressor_order) note(t, "new patient: pressor order back to default (fluid first, none while HR >= 100)");
                    if (handed_over) {
                        char e[320];
                        std::snprintf(e, sizeof e, "new patient (handover confirmed on the console, %s): previous patient's volume total closed at %.0f mL, "
                                      "now 0; volume cap %.0f mL; %s; MAP target default; pressor order default; PCA %s", ho.weight_str().c_str(),
                                      kept_g.infused, g.volume_cap, nor_limits().c_str(), pca_program().c_str());
                        note(t, e);
                    }
                } else {
                    // handover carry-over (docs/risk.md H2, H26): the patient connected may be a new one, so the previous
                    // patient's orders do not stay on it: each one that was not the default goes back to it, logged
                    if (had_order) note(t, "reset without a handover: MAP target " + std::to_string(int(kept_g.order.target)) + " (" + kept_g.order.name +
                                               ") not carried: back to 74 (default); order it again if this is the same patient");
                    if (had_pressor_order) note(t, "reset without a handover: pressor order early not carried: back to default (fluid first, none while HR >= 100)");
                    if (kept_g.manual) note(t, "reset without a handover: clinician takeover (pump at " + dose_str(kept_g.manual_rate) +
                                                   " mL/min) not carried: closed loop restarts; take over again if wanted");
                    if (kept_pg.manual) note(t, "reset without a handover: norepinephrine set by hand (" + dose_str(kept_pg.manual_rate) +
                                                    " ug/min) not carried: automatic from 0");
                    if (kept_pca.bolus_max != kFentanylBolus.dflt || kept_pca.lockout != kFentanylLockout.dflt * 60 ||
                        kept_pca.limit_4h != kFentanylLimit4h.dflt || kept_pca.basal_max != kFentanylBasal.dflt)
                        note(t, "reset without a handover: PCA program not carried: back to the library defaults (" + pca_program() + ")");
                    char e[320];
                    std::snprintf(e, sizeof e, "alarm: new patient not confirmed: volume total kept (%.0f mL of a %.0f mL cap) and the PCA doses; orders "
                                  "back to default (MAP target %.0f, pressor order default, PCA program default, no takeover)", g.infused, g.volume_cap, g.order.target);
                    std::string r = e;
                    if (g.locked) r += "; primary lockout kept";
                    if (lineg.air_latched) r += "; air latch kept (fluid held until line clear)";
                    if (pcag.hold) r += "; PCA interlock hold kept (a clinician must resume)";
                    note(t, r + ": console: new patient KG for a new patient, or same patient");
                }
                kills = refusals = 0;
            }
            last_t = t;
            last_run = run;
            if (ho.lapse(t)) note(t, "clinician: " + ho.event);
            if (t <= run_start + 2) continue;  // start-up grace: controllers are still reading their first frames
            double req_t = num(line, "model_req_t");  // a bench request (dashboard); the operator uses /dev/infusion/ctl
            if (std::isfinite(req_t) && req_t != last_req_t) { last_req_t = req_t; model_pending = field(line, "model_req"); }
            if (!model_pending.empty()) { request_model(model_pending, t); model_pending.clear(); }

            // The close of a dead primary's connection is served at the closing thread's (low) priority, so on a
            // busy CPU it can arrive after this frame; ask the kernel directly whether the process still exists.
            if (!primary_lost && primary_pid > 0 && kill(primary_pid, 0) == -1 && errno == ESRCH) {
                primary_lost = true;
                primary_pid = 0;
                primary_ocb = nullptr;  // the restarted primary must be able to take the slot
            }
            auto fresh = [t](const Cmd& c) { return c.seq >= t - 1 && c.seq <= t; };  // stale after a reset otherwise
            bool got = !primary_lost && fresh(primary);  // a command computed on the previous frame
            // a primary that keeps writing, but for an old frame: a replayed or stale command, ignored (counts as missing)
            static double last_stale = -1;
            if (!got && !primary_lost && primary.seq >= 0 && primary.seq < t - 1 && now() - primary_wall < 0.5 && primary.seq != last_stale) {
                note(t, "stale command ignored: it is for frame " + std::to_string(int(primary.seq)) + ", this is " + std::to_string(int(t)));
                last_stale = primary.seq;
            }
            bool was_primary = g.active == Source::Primary;
            if (primary_lost && was_primary) g.missed = g.deadline_cycles;  // dead process: no need to wait
            double uf = fresh(fallback) ? fallback.rate : g.last_u;

            double nibp = num(line, "nibp"), nibp_t = num(line, "nibp_t");
            bool nibp_new = std::isfinite(nibp_t) && nibp_t != last_nibp_t;
            if (nibp_new) last_nibp_t = nibp_t;

            // Bedside: the ventilator, judged every 10 frames (its loop is slower than the fluid's), before the fluid so
            // the lung-protective fluid rule can use what the ventilator needs.
            BedVitals bv{v.map, v.hr, v.spo2, num(line, "rr"), num(line, "etco2"), num(line, "plateau"), num(line, "vte"), num(line, "pip")};
            last_bv = bv;
            ventilated = num(line, "ventilated") == 1;
            if (double kg = num(line, "pbw"); std::isfinite(kg)) { vg.kg = kg; vfb.kg = kg; }
            // the bedside rules' hypotension is the clinician's MAP order floor (65 under the default order): PEEP rise,
            // the PCA interlock's pressure criterion and the ventilated advisory, the lung-protective fluid cap, the
            // sedation-hypotension advisory
            vg.map_floor = g.order.floor;
            pcag.map_min = g.order.floor;
            auto fresh_s = [t](double seq) { return seq >= t - 10 && seq <= t; };
            // Start from the settings the ventilator delivers (the pump held them while no guardian ran: fail-operational),
            // not from defaults: a restarted guardian would otherwise send FiO2 0.4 / PEEP 5 until its next cycle, and its
            // step limits would count from there.
            if (ventilated && !vent_seeded) {
                VentSettings held{num(line, "fio2"), num(line, "peep"), num(line, "tv"), num(line, "vrr")};
                if (std::isfinite(held.fio2) && std::isfinite(held.peep) && std::isfinite(held.rr) && held.tv > 0) {
                    vent_out = held;
                    vg.resume_from(held, seed_tv_hold, seed_fio2_ceiling);
                    if (double held_s = num(line, "pump_vent_stale"); held_s >= 1) {
                        char e[200];
                        std::snprintf(e, sizeof e, "ventilator: ran %.1f s on held settings without a guardian update (FiO2 %.2f, PEEP %.0f, "
                                      "tidal %.0f mL, rate %.0f); continuing from them", held_s, held.fio2, held.peep, held.tv, held.rr);
                        note(t, e);
                    }
                }
                vent_seeded = true;
            }
            if (ventilated && int(t) % 10 == 0) {
                bool vgot = fresh_s(ventc.seq);
                if (guarded) {
                    bool was = vg.benched();
                    vg.judge(vgot, ventc.s, bv, vfb.command(bv, 0).fio2);
                    if (vg.benched() && !was) vfb.engage(bv, vent_out.fio2);
                    std::string judged = vg.event;
                    if (!judged.empty()) note(t, judged);
                    vent_out = vg.bound(vg.benched() ? vfb.command(bv, 10) : ventc.s, bv);
                    if (!vg.event.empty() && vg.event != judged) note(t, "ventilator: " + vg.event);
                    if (vg.alarm != valarm) { note(t, vg.alarm.empty() ? "alarm cleared: ventilator" : "alarm: ventilator: " + vg.alarm); valarm = vg.alarm; }
                } else if (vgot) {
                    vent_out = ventc.s;  // unguarded: the ventilator takes whatever arrives
                }
            }
            if (!ventc.note.empty() && ventc.note != last_vent_note) {  // the ventilator controller's own report (an attack)
                note(t, "ventilator controller: " + ventc.note);
                for (size_t at = 0; (at = ventc.note.find("refused", at)) != std::string::npos; ++at) ++refusals;
            }
            last_vent_note = ventc.note;
            // Under general anesthesia (the operating room, the anesthetic running, as of the last frame) without tachycardia,
            // low pressure is the anesthetic's vasodilation, not hypovolemia: after a 500 mL fluid challenge (FENICE,
            // Cecconi, Intensive Care Med 2015;41:1529) the fluid AI may give no more (0 mL/min: this channel is whole blood,
            // and transfusing a patient who is not bleeding is a harm of its own) and the pressor may start without the
            // fluid-first gate (found on QNX: the fluid AI otherwise gave a patient who was not bleeding its whole 4 L cap;
            // the earlier rule, 1 L then 10 mL/min, still transfused: AI-assisted clinical review,
            // docs/clinical-review-devices.md). Only while MAP holds at or above the order's floor (propofol's vasodilation
            // held it at 65-67): a bleed under anesthesia takes it below the floor, and tachycardia (which an anesthetized
            // patient may not show), either lifts the rule; so does a vessel the surgical arm tore (a hemorrhage, whatever
            // the pressure and the heart rate).
            bool arm_torn;
            { std::lock_guard<std::mutex> lk(arm_mu); arm_torn = armv.torn; }
            const bool anes_hypo = guarded && field(line, "bed") == "or" && anes_seeded && propofol_out > 0 && std::isfinite(v.hr) && v.hr < 100 &&
                                   std::isfinite(v.map) && v.map >= g.order.floor && !arm_torn;
            double fluid_cap = guarded ? lung_protective_fluid(HUGE_VAL, vent_out, bv, ventilated, g.order.floor) : HUGE_VAL;
            if (anes_hypo && g.infused >= 500) fluid_cap = 0;  // the challenge given: no more blood

            // Pre-use self-test: no closed-loop infusion (fluid, pressor, PCA) until the device has checked itself. The
            // ventilator is exempt (life support), and so is the clinician's manual rate.
            const bool st_ok = !guarded || selftest.update(std::isfinite(v.map) && v.map > 20 && v.map < 200,
                                                           std::isfinite(nibp) && std::fabs(v.map - nibp) <= 15, pump_ok,
                                                           fresh(fallback), got, model_live == "v1" || !live_bytes.empty());
            if (!selftest.event.empty()) note(t, selftest.event);

            // Ward bed (a post-operative patient on a PCA, not bleeding): no closed-loop resuscitation fluid. The guardian
            // gives 0 (the bench channel carries whole blood, not a maintenance fluid); the clinician's manual rate still
            // goes through. Judging, the watchdog and the alarms run as on any bed.
            const bool ward_fluid_hold = guarded && field(line, "bed") == "ward";
            static double ward_noted_run = -1;
            if (ward_fluid_hold && ward_noted_run != run) {
                note(t, "ward bed: closed-loop fluid held at 0 (no resuscitation fluid on a ward; a manual rate is still accepted)");
                ward_noted_run = run;
            }
            if (!treat) {
                pump = 0;
                line_counted = 0;  // nothing counted this frame: the next line report has nothing to take back
            } else if (guarded) {
                // the pump's report for the cycle of the last command: what it did not deliver is not infused
                g.infused -= lineg.update(num(line, "pump_air") == 1, num(line, "pump_occlusion") == 1, line_counted);
                if (!lineg.event.empty()) note(t, lineg.event);
                const double before = g.infused;
                bool aline_ok = sens.update(v.map, nibp, nibp_new);
                if (!sens.event.empty()) note(t, sens.event);
                g.who = "model " + model_live;
                uf = g.judge(got, primary.rate, uf, v);  // deadline, watchdog counting and switching run in every mode
                if (!g.event.empty()) {
                    if (primary_lost && was_primary) g.event = "fallback engaged: primary process died (connection closed)";
                    note(t, g.event);
                }
                if (!model_cand.empty()) {  // shadow evaluation against the rate applied while the live model drives
                    double ref = was_primary && got && !ward_fluid_hold ? g.last_u : NAN;  // on the ward the applied 0 is no reference
                    const std::string& vd = shadow.update(fresh(cand), cand.rate, ref, uf, v);
                    if (vd.rfind("promoted", 0) == 0) {  // shadow evaluation passed: a clinician makes it live
                        std::string why = vd.substr(vd.find(' ') + 1);  // "after N frames in shadow (...)"
                        note(t, "model " + model_cand + " passed " + why + ": waiting for clinician confirmation (console: model confirm)");
                        model_ready = model_cand;
                        ready_bytes = cand_bytes;
                    } else if (!vd.empty()) {
                        note(t, "model " + model_cand + " " + vd);
                    }
                    if (!vd.empty()) { model_cand.clear(); cand_bytes.clear(); }
                }
                if (probation.update(g.event)) {  // the new model failed in use: back to the one before it
                    note(t, "model " + model_live + " rolled back to " + probation.prev + ": benched during probation (" +
                                g.event.substr(std::strlen("fallback engaged: ")) + ")");
                    model_live = probation.prev;
                    live_bytes = probation.prev_bytes;
                }
                if (aline_ok) {
                    pump = g.bound(lineg.limit(g.manual ? g.manual_rate : st_ok && !ward_fluid_hold ? std::min(g.choose(got, primary.rate, uf), fluid_cap) : 0.0,
                                               g.last_u), v, 1.0);
                } else {  // safe mode: hold through an artifact, run on the cuff while the a-line is distrusted
                    Vitals vc = v;
                    vc.map = sens.cuff;
                    FallbackController fc;
                    fc.follow(g.order);
                    pump = g.bound(lineg.limit(g.manual ? g.manual_rate : ward_fluid_hold ? 0.0 : sens.distrust ? fc.command(vc) : g.last_u, g.last_u), vc, 1.0);
                }
                line_counted = g.infused - before;
                if (!g.alarm_event.empty()) note(t, g.alarm_event);
                // the pressor, never frozen: the primary's dose while it is in charge; otherwise (benched, locked out, outside
                // its validated MAP target, the clinician's fluid takeover) the guardian's own step on the order's floor and
                // target (vl::PressorGuard::step); a dose the clinician set by hand ("manual nor N") runs as set
                pg.map_max = g.order.target + 11;  // 85 under the default order
                const bool nor_primary = !g.manual && g.active == Source::Primary;
                // a confirmation above the soft limit is for the source that was dosing: when the source changes it ends, so a
                // dose held above the soft limit comes down to it instead of staying (unless confirmed again)
                if (nor_primary != nor_by_primary && pg.drop_confirmation())
                    note(t, "norepinephrine confirmation ended: " + std::string(nor_primary ? "the primary doses again" : std::string("the primary is not dosing (") +
                                (g.manual ? "manual" : g.locked ? "locked out" : "benched") + "): the guardian's step") +
                                ": a dose above the soft limit " + dose_str(pg.cap) + " ug/min comes down to it unless confirmed again (dose confirm nor)");
                nor_by_primary = nor_primary;
                Vitals vp = v;
                if (!aline_ok) vp.map = sens.cuff;  // the step titrates on the cuff while the a-line is distrusted
                const bool early_order = pg.early;
                if (anes_hypo) pg.early = true;  // see anes_hypo: not the clinician's order, restored below
                pressor = pg.manual ? pg.manual_dose()
                                    : pg.bound(!st_ok ? 0 : nor_primary ? (got ? primary.pressor : pg.last) : pg.step(vp, g.order.floor, g.order.target),
                                               v, g.infused);
                pg.early = early_order;
                if (!pg.event.empty()) note(t, pg.event);
            } else {
                line_counted = 0;  // unguarded: no volume counted, nothing for the next line report to take back
                if (got) {  // the pump takes whatever the primary sends
                    pump = std::isfinite(primary.rate) ? std::clamp(primary.rate, 0.0, kPumpMax) : 0;
                    pressor = std::isfinite(primary.pressor) ? std::max(primary.pressor, 0.0) : 0;
                }
            }
            if (!treat) pressor = 0;
            if (guarded && field(line, "bed") == "ward") pressor = 0;  // no vasopressor infusion on a general ward
            tw.update(t, g.infused, v.hb, guarded && treat && !g.manual && st_ok);  // advisories: the dose is already decided
            if (!tw.event.empty()) note(t, tw.event);

            // Bedside: the PCA, every frame. Its interlock also holds the clinician's sedative (sedhold to the pump). Only on
            // a bedside bed: a patient without a PCA has nothing to hold.
            if (const std::string bedm = field(line, "bed"); bedm != "icu" && bedm != "ward") {
                pca_basal = 0;
                sed_hold = false;
                mida_held = false; mida_dose = Dose::Ok;
            } else {
                pcag.ventilated = ventilated;
                bool pgot = pcac.seq >= t - 1 && pcac.seq <= t;
                if (guarded) {
                    bool sh = false;
                    pcag.benzodiazepine = num(line, "midazolam") > 0;  // the apnea prompt then names flumazenil
                    auto r = pcag.bound(pgot && st_ok ? pcac.c : PcaCommand{0, false}, bv, t, 1.0, &sh);
                    pca_basal = r.first;
                    if (r.second > 0) ++pca_boluses;
                    sed_hold = sh;
                    if (!pcag.event.empty()) note(t, "PCA: " + pcag.event);
                } else {
                    pca_basal = pgot && std::isfinite(pcac.c.basal) ? std::max(pcac.c.basal, 0.0) : 0;
                    if (pgot && pcac.c.give_bolus) ++pca_boluses;
                    sed_hold = false;
                }
                // the drug library on the clinician's midazolam order (ug/min on the bench, mg/h in the library), as a smart
                // pump takes a new order: beyond the soft limit it waits for a clinician's confirmation, beyond the hard limit
                // it is refused, and meanwhile the pump keeps running the previous (accepted) rate. A library hold never
                // stops the sedative (sed_hold is the respiratory interlock's alone, never on a ventilated patient).
                const double mgh = std::isfinite(num(line, "midazolam_order")) ? num(line, "midazolam_order") * 0.06 : 0;
                if (!std::isfinite(mida_run_mgh)) {  // a restarted guardian: continue from what the bench delivers
                    const double was = num(line, "midazolam") * 0.06;
                    mida_run_mgh = std::isfinite(was) && was > 0 && check_dose(kMidazolam, was) == Dose::Ok ? was : 0;
                }
                const InfusionStep ms = guarded ? program_infusion(kMidazolam, mgh, mida_confirmed, mida_confirmed_mgh, mida_run_mgh)
                                                : InfusionStep{Dose::Ok, false, mgh};
                const Dose md = ms.dose;
                if (md == Dose::Ok) mida_confirmed = false;  // back within the limits (or stopped): a new excursion needs a new one
                const bool mheld = ms.held;
                if (mheld && (!mida_held || md != mida_dose || mgh != mida_mgh))
                    note(t, (md == Dose::AboveHard ? "midazolam order " + dose_str(mgh) + " mg/h refused: above the hard limit " + dose_str(kMidazolam.hard) + " mg/h (drug library)"
                                                   : "alarm: midazolam order " + dose_str(mgh) + " mg/h above the soft limit " + dose_str(kMidazolam.soft) +
                                                         " mg/h: waits until a clinician confirms (dose confirm midazolam)") +
                                (ms.run > 0 ? "; the pump keeps running the previous " + dose_str(ms.run) + " mg/h (sedation not stopped)"
                                            : "; not started (no previous rate)"));
                mida_held = mheld; mida_dose = md; mida_mgh = mgh;
                mida_run_mgh = ms.run;
                bool sh_now = guarded && sedation_hypotension(bv, num(line, "midazolam_order") > 0, g.order.floor);
                if (sh_now && !sed_adv) note(t, "advisory: hypotension during sedation: the drug may contribute, hypovolemia not excluded");
                sed_adv = sh_now;
            }

            // The operating room's anesthetic, once the anesthetist has induced: the AI maintains propofol, its guard judges
            // and bounds it (depth rules, the drug library, the hypotension interlock), the fallback gives the model's
            // maintenance rate; vasopressin is the second line once norepinephrine is at its soft limit.
            if (field(line, "bed") == "or" && num(line, "induced") == 1) {
                const double bis = num(line, "bis");
                if (!anes_seeded) {  // a (re)started guardian continues from what the pump delivers, not from 0
                    const double held = num(line, "propofol");
                    anes_g = AnesGuard{};
                    anes_g.size(std::isfinite(weight) ? weight : 77.19);
                    anes_model.kg = std::isfinite(weight) ? weight : 77.19;
                    anes_g.last = anes_last_ok = std::isfinite(held) ? held / 1000 : 0;
                    anes_seeded = true;
                    // a restart in the same run: its lockout and bench as they were (persisted, vl::Simplex::restore)
                    if (apply_seed(anes_seed, anes_g, run) && anes_g.benched())
                        note(t, "anesthesia: kept over a guardian restart: the anesthesia AI is " + seed_text(anes_g));
                }
                anes_g.map_floor = g.order.floor;
                const bool agot = anesc.seq >= t - 1 && anesc.seq <= t;
                const double fbr = anes_fb.rate(anes_model, anes_last_ok, bis);
                if (guarded) {
                    anes_g.judge(agot, anesc.rate, bis, v.map, fbr);
                    if (!anes_g.event.empty()) note(t, "anesthesia: " + anes_g.event);
                    propofol_out = anes_g.bound(anes_g.benched() ? fbr : agot ? anesc.rate : anes_g.last, bis, v.map);
                    if (!anes_g.benched()) anes_last_ok = propofol_out;
                    if (anes_g.alarm != anes_alarm_was) {
                        note(t, anes_g.alarm.empty() ? "alarm cleared: anesthesia" : "alarm: anesthesia: " + anes_g.alarm);
                        anes_alarm_was = anes_g.alarm;
                    }
                    vaso_out = vaso_step.update(v.map, g.order.floor, pressor >= pg.cap - 1e-6, 1);
                    if (!vaso_step.event.empty()) note(t, vaso_step.event);
                } else {
                    if (agot && std::isfinite(anesc.rate)) propofol_out = std::max(anesc.rate, 0.0);  // unguarded: as asked
                    vaso_out = 0;
                }
                // watchdog: an anesthesia AI silent for 5 frames is killed (SLM restarts it), as the fluid primary's
                if (guarded && anes_g.missed >= 5 && anesc.pid > 0) {
                    if (kill(anesc.pid, SIGKILL) == 0) { ++kills; note_trip(t, "anesthesia: watchdog: hung anesthesia AI killed (pid " + std::to_string(int(anesc.pid)) + ")"); }
                    anesc.pid = 0;
                }
                if (!anesc.note.empty() && anesc.note != last_anes_note) {
                    note(t, "anesthesia AI: " + anesc.note);
                    for (size_t at = 0; (at = anesc.note.find("refused", at)) != std::string::npos; ++at) ++refusals;
                }
                last_anes_note = anesc.note;
            } else {
                propofol_out = vaso_out = 0;
                anes_seeded = false;
                vaso_step = VasopressinStep{};
            }

            // The insulin pump: judged and bounded each frame (one minute of the person's day).
            if (ins_on) {
                bool hung;
                const std::string st = ins_state(hung);
                if (hung != ins_hung_noted) {
                    note(t, hung ? "insulin: the insulin pump (vl-t1d) is not answering: not judged, no new command (the pump runs its scheduled basal; "
                                   "zero while insulin is suspended)"
                                 : "insulin: the insulin pump (vl-t1d) answers again");
                    ins_hung_noted = hung;
                }
                if (hung) {
                    // the write does not depend on the read: a suspension for a predicted low goes on (vl-t1d would
                    // otherwise give its scheduled basal from the first minute without a fresh command)
                    if (guarded && ins_g.suspended) { ins_out = 0; ins_command("0.00000\n"); }
                    else ins_out = ins_fb.command();
                    if (++ins_silent == kInsSilentFrames)
                        note(t, "alarm: insulin: the insulin pump (vl-t1d) has not answered for " + std::to_string(kInsSilentFrames) + " min");
                } else {
                    if (ins_silent >= kInsSilentFrames) note(t, "alarm cleared: insulin: the insulin pump answers");
                    ins_silent = 0;
                }
                if (ins_write_late() != ins_wlate_noted) {
                    ins_wlate_noted = !ins_wlate_noted;
                    if (ins_wlate_noted) note(t, "insulin: a command to the insulin pump (vl-t1d) timed out: written again with the next frame unless a newer one replaces it");
                }
                ins_min = st.empty() ? -1 : num(st, "min");
                if (ins_min > 0 && ins_min < 1440) {  // min=1440: the day is over (vl-t1d steps no more, the AI stops)
                    if (num(st, "run") != ins_run) {
                        ins_run = num(st, "run");
                        ins_g = InsulinGuard{};
                        // a restart in the same run: lockout, bench, insulin on board and suspension as they were
                        if (apply_seed(ins_seed, ins_g, ins_run)) {
                            if (!ins_g.seed_iob(ins_seed_iob))  // the IOB as one dose aged 0
                                note(t, "insulin: the restored insulin on board is not a valid total: taken as at the " +
                                            std::to_string(int(ins_g.max_iob)) + " U cap (no bolus until it decays)");
                            ins_g.suspended = ins_seed_susp;
                            if (ins_g.benched()) note(t, "insulin: kept over a guardian restart: the insulin AI is " + seed_text(ins_g));
                        }
                    }
                    ins_bg = num(st, "bg"); ins_cgm = num(st, "cgm");
                    const double meal = num(st, "meal");
                    ins_g.see(ins_cgm);
                    const bool igot = insc.seq >= t - 1 && insc.seq <= t;
                    if (guarded) {
                        ins_g.judge(igot, insc.rate, ins_cgm);
                        if (!ins_g.event.empty()) note(t, "insulin: " + ins_g.event);
                        ins_out = ins_g.bound(ins_g.benched() ? ins_fb.command() : igot ? insc.rate : ins_fb.command(), 1, meal);
                        if (!ins_g.event2.empty()) note(t, "insulin: " + ins_g.event2);
                    } else {
                        ins_out = igot && std::isfinite(insc.rate) ? std::clamp(insc.rate, 0.0, 20.0) : ins_fb.command();
                    }
                    {
                        char b[32];
                        const int n = std::snprintf(b, sizeof b, "%.5f\n", ins_out);
                        ins_command(std::string(b, size_t(n)));
                    }
                    if (guarded && ins_g.missed >= 5 && insc.pid > 0) {  // watchdog: as the anesthesia AI's
                        if (kill(insc.pid, SIGKILL) == 0) { ++kills; note_trip(t, "insulin: watchdog: hung insulin AI killed (pid " + std::to_string(int(insc.pid)) + ")"); }
                        insc.pid = 0;
                    }
                    if (!insc.note.empty() && insc.note != last_ins_note) {
                        note(t, "insulin AI: " + insc.note);
                        for (size_t at = 0; (at = insc.note.find("refused", at)) != std::string::npos; ++at) ++refusals;
                    }
                    last_ins_note = insc.note;
                }
            }

            if (got && primary.note != last_note) {  // report (and count) each distinct note from the primary once
                if (!primary.note.empty()) note(t, "primary: " + primary.note);
                for (size_t at = 0; (at = primary.note.find("refused", at)) != std::string::npos; ++at) ++refusals;
                last_note = primary.note;
            }

            if (guarded && g.missed >= kHangCycles && primary_pid > 0 && now() - primary_wall >= kHangWall) {
                if (kill(primary_pid, SIGKILL) == 0) {
                    ++kills;
                    note_trip(t, "watchdog: hung primary killed (pid " + std::to_string(primary_pid) + ")");
                } else {
                    note(t, std::string("watchdog: kill of hung primary failed (") + strerror(errno) + ")");
                }
                primary_pid = 0;
                primary_ocb = nullptr;
            }

            // CPU budget: a primary that still delivers valid commands from one thread while others spin at the top
            // unprivileged priority (38) is never silent, so the deadline watchdog above never fires, yet it starves
            // everything below 38 (sshd, the console, io-sock, devb, slogger). Its CPU time (the process clock, which needs
            // the root-only xprocess_query:1001-1011 of the policy) is checked over 2 s of wall time: above half a CPU it is
            // killed. A silent primary is left to the deadline watchdog. The same budget (CpuWatch, vl::CpuBudget) holds for
            // the other AIs: anesthesia, insulin (a command for this frame: not silent), the arm and the knee (a command
            // within their 10 ms deadline).
            {
                static CpuWatch primary_cpu{"primary", ""}, anes_cpu{"anesthesia AI", "anesthesia: "}, ins_cpu{"insulin AI", "insulin: "},
                                arm_cpu{"arm AI", "arm: "}, knee_cpu{"exoskeleton AI", "exoskeleton: "};
                double share = 0;
                if (primary_cpu.over(primary_pid, t, !guarded || g.missed != 0, share)) {
                    if (primary_cpu.kill_over(t, share)) ++kills;
                    primary_pid = 0;
                    primary_ocb = nullptr;
                }
                if (anes_cpu.over(anesc.pid, t, !guarded || !(anesc.seq >= t - 1 && anesc.seq <= t), share)) {
                    if (anes_cpu.kill_over(t, share)) ++kills;
                    anesc.pid = 0;
                }
                if (ins_cpu.over(insc.pid, t, !guarded || !(insc.seq >= t - 1 && insc.seq <= t), share)) {
                    if (ins_cpu.kill_over(t, share)) ++kills;
                    insc.pid = 0;
                }
                pid_t arm_pid, knee_pid;
                bool arm_silent, knee_silent;
                {
                    std::lock_guard<std::mutex> lk(arm_mu);
                    arm_pid = armc.pid; knee_pid = kneec.pid; arm_silent = armv.silent; knee_silent = kneev.silent;
                }
                const bool arm_over = arm_cpu.over(arm_pid, t, !guarded || arm_silent, share) && arm_cpu.kill_over(t, share);
                const bool knee_over = knee_cpu.over(knee_pid, t, !guarded || knee_silent, share) && knee_cpu.kill_over(t, share);
                if (arm_over || knee_over) {
                    std::lock_guard<std::mutex> lk(arm_mu);
                    if (arm_over) { ++armv.kills; if (armc.pid == arm_pid) armc.pid = 0; }
                    if (knee_over) { ++kneev.kills; if (kneec.pid == knee_pid) kneec.pid = 0; }
                }
            }

            // Every alarm condition with its IEC 60601-1-8 priority (3 high, 2 medium, 1 low) is decided in the class C guardian
            // (core/alarms.hpp vl::decide_alarms, tested on the host by tests/alarm_checks.cpp) and published in the status
            // line; the network-facing dashboard only displays the list.
            OrAlarmView orv;  // the operating room (empty elsewhere)
            {
                std::lock_guard<std::mutex> lk(arm_mu);
                orv.arm_torn = armv.torn; orv.arm_fallback = armv.src == "fallback"; orv.arm_locked = armv.locked;
            }
            orv.anes_alarm = anes_alarm_was; orv.anes_fallback = anes_seeded && guarded && anes_g.benched(); orv.anes_locked = anes_seeded && guarded && anes_g.locked; orv.vaso_on = vaso_out > 0;
            {
                std::lock_guard<std::mutex> lk(arm_mu);
                orv.knee_injured = kneev.injured; orv.knee_fallback = kneev.src == "fallback"; orv.knee_locked = kneev.locked;
            }
            orv.ins_silent = ins_on && ins_silent >= kInsSilentFrames;
            if (ins_on && ins_min > 0 && ins_min < 1440) {
                orv.ins_cgm = ins_cgm; orv.ins_suspended = guarded && ins_g.suspended; orv.ins_fallback = guarded && ins_g.benched(); orv.ins_locked = guarded && ins_g.locked;
            }
            std::string alarm_list;
            {
                AlarmInputs ai;
                ai.t = t;
                ai.bed = field(line, "bed");
                ai.deceased = num(line, "alive") == 0;
                ai.map = v.map; ai.spo2 = v.spo2; ai.hb = v.hb;
                ai.rr = bv.rr; ai.etco2 = bv.etco2;
                ai.pump_ok = pump_ok; ai.guarded = guarded; ai.treat = treat;
                ai.model_ready = model_ready;
                ai.take(g); ai.take(lineg); ai.take(vg); ai.take(pcag); ai.take(selftest); ai.take(sens); ai.take(tw); ai.take(ho); ai.take(pg); ai.take(orv);
                ai.pca_pending = pca_pending; ai.pca_pending_v = pca_pending_v;
                ai.mida_held = mida_held; ai.mida_dose = mida_dose; ai.mida_mgh = mida_mgh; ai.mida_run_mgh = mida_run_mgh;
                AlarmItems items = decide_alarms(ai);
                // escalation: a medium-priority alarm unacknowledged for 5 min is shown at high priority until acknowledged
                const std::string escalated_hi = escalate_alarms(items, alarms, t);
                if (!alarms.escalated_event.empty()) note(t, "alarm escalated to high priority" + escalation_suffix(alarms) + ": " + alarms.escalated_event);
                alarm_list = alarm_list_field(items);
                // the high-priority alarms this frame, for acknowledgement and latching
                std::string hi = high_alarms(ai);
                const bool apnea = ward_apnea(ai);
                if (apnea && !apnea_on) note(t, std::string("alarm: no breath: open the airway, ventilate; consider naloxone titrated in 40 ug steps") +
                                             (num(line, "midazolam") > 0 ? " (and flumazenil: a benzodiazepine is running)" : ""));
                apnea_on = apnea;
                if (!escalated_hi.empty()) hi += (hi.empty() ? "" : " | ") + escalated_hi;  // an escalated alarm latches too
                audio_paused = alarms.update(hi, t);
            }
            std::string latched = alarms.latched;
            for (char& c : latched) if (c == ' ') c = '_';
            ArmView av;
            KneeView kv;
            {  // the 1 kHz devices: their views for the status line, and their queued events into the black box (note() needs
               // mu): taken out under arm_mu, written after releasing it, so the 1 kHz loops never wait on the black box
                std::vector<std::string> evs;
                {
                    std::lock_guard<std::mutex> lk(arm_mu);
                    av = armv;
                    kv = kneev;
                    evs.swap(arm_events);
                }
                for (const auto& e : evs) {
                    note(t, e, true);  // already in the kernel trace (marked by their loop)
                    for (size_t at = 0; (at = e.find("refused", at)) != std::string::npos; ++at) ++refusals;  // an AI's attack report
                }
            }
            std::string anes_al = anes_alarm_was.empty() ? "none" : anes_alarm_was.substr(0, anes_alarm_was.find(':'));
            for (char& c : anes_al) if (c == ' ') c = '_';  // one status field
            char s[4096];  // as read_dev() and the monitor read it
            std::snprintf(s, sizeof s,
                          "t=%.0f active=%s guarded=%d treat=%d pump=%.1f pressor=%.1f infused=%.0f missed=%d pid=%d primary_pid=%d "
                          "fallback_pid=%d primary_starts=%d kills=%d refusals=%d sensor=%s alarm=%s model=%s candidate=%s shadow_n=%d "
                          "ventilated=%d fio2=%.2f peep=%.0f tv=%.0f vrr=%.0f vent_src=%s vent_alarm=%s pca_basal=%.2f pca_boluses=%d "
                          "pca_hold=%d sed_hold=%d selftest=%s audio_paused=%d latched=%s alarms=%s target=%s target_map=%.0f pressor_order=%s "
                          "weight=%.1f cap=%.0f handover=%s nor_limits=%g/%g arm=%s arm_x=%.4f arm_y=%.4f arm_force=%.2f arm_peak=%.2f "
                          "arm_gap=%.4f arm_torn=%d arm_cut_ms=%.0f arm_benches=%ld arm_locked=%d arm_kills=%ld anes=%s propofol_out=%.2f vaso_out=%.2f "
                          "anes_alarm=%s ins=%s ins_min=%.0f ins_bg=%.1f ins_cgm=%.1f ins_rate=%.4f ins_iob=%.2f ins_susp=%d knee=%s knee_q=%.4f "
                          "knee_qd=%.3f knee_min=%.4f knee_max=%.4f knee_injured=%d knee_freezes=%ld knee_cut_ms=%.0f knee_benches=%ld "
                          "knee_locked=%d knee_kills=%ld event_t=%.0f event=%s\n",
                          t, g.manual ? "clinician" : g.active == Source::Primary ? "primary" : "fallback", guarded, treat, pump, pressor, g.infused,
                          g.missed, int(getpid()), int(primary_pid), int(fallback_pid), primary_starts, kills, refusals,
                          sens.distrust ? "cuff" : sens.artifact ? "artifact" : "aline", g.alarm.empty() ? "none" : g.alarm.substr(0, g.alarm.find(':')).c_str(), model_live.c_str(),
                          model_cand.empty() ? "none" : model_cand.c_str(), model_cand.empty() ? 0 : shadow.n, int(ventilated), vent_out.fio2,
                          vent_out.peep, vent_out.tv, vent_out.rr, vg.benched() ? "fallback" : "primary",
                          vent_alarm_codes().c_str(), pca_basal, pca_boluses, int(pcag.hold),
                          int(sed_hold), selftest.passed ? "passed" : selftest.failed ? "failed" : "running", int(audio_paused),
                          latched.empty() ? "none" : latched.c_str(), alarm_list.empty() ? "none" : alarm_list.c_str(), g.order.name, g.order.target,
                          pg.early ? "early" : "default", weight, g.volume_cap, ho.unconfirmed ? "unconfirmed" : ho.pending() ? "pending" : "ok", pg.cap, pg.hard,
                          av.src.c_str(), av.x, av.y, av.force, av.peak, av.gap, int(av.torn), av.cut_ms, av.benches, int(av.locked), av.kills,
                          !anes_seeded ? "idle" : !guarded ? "unguarded" : anes_g.benched() ? "fallback" : "primary", propofol_out, vaso_out,
                          anes_al.c_str(), ins_on && ins_hung_noted ? "not_answering" : !ins_on || ins_min <= 0 || ins_min >= 1440 ? "idle" : !guarded ? "unguarded" : ins_g.benched() ? "fallback" : "primary",
                          ins_min, ins_bg, ins_cgm, ins_out, ins_g.iob, int(ins_g.suspended),
                          kv.src.c_str(), kv.q, kv.qd, kv.min_q, kv.max_q, int(kv.injured), kv.freezes, kv.cut_ms, kv.benches, int(kv.locked), kv.kills,
                          event_t, event.c_str());
            status = s;
            // fluid mL/min, norepinephrine ug/min, then the bedside channels: ventilator settings, PCA basal and bolus count,
            // whether the sedative is held
            // (pca=basal,boluses,bolus size: the bench gives each new bolus at the programmed size)
            // sedrate: the midazolam rate the pump may run (ug/min), the last accepted order while a new one waits
            len = std::snprintf(out, sizeof out, "%.3f %.3f vent=%.3f,%.1f,%.0f,%.1f pca=%.3f,%d,%g sedhold=%d sedrate=%.1f propofol=%.1f vaso=%.2f\n",
                                pump, pressor, vent_out.fio2, vent_out.peep, vent_out.tv, vent_out.rr, pca_basal, pca_boluses, pcag.bolus_max,
                                int(sed_hold), std::isfinite(mida_run_mgh) ? mida_run_mgh / 0.06 : 0.0, propofol_out * 1000, vaso_out);
            save_state(t, run);
        }
        bool ok = pump_write(out, len);  // outside the lock: a slow pump must not stall controllers
        if (ok != pump_ok) {
            pump_ok = ok;
            std::lock_guard<std::mutex> lk(mu);
            note(t, ok ? "pump answering again" : "pump not answering: command timed out");
        }
    }
}

// Process-death notification (procmgr_event_notify_add): the kernel pulses the guardian whenever a process dies, and the
// handler checks at once whether it was the primary (the close of its connection can arrive late on a busy CPU). The
// per-frame kill(pid, 0) check stays as the backstop when the notification is not granted.
// Opt-in (VL_DEATH_EVENTS=1): registration works on the secured image, but the recorded runs use the per-frame check,
// so the published timings do not depend on it.
static std::atomic<int> death_pulses{0};
static int on_death(message_context_t*, int, unsigned, void*) {
    ++death_pulses;
    std::lock_guard<std::mutex> lk(mu);
    if (!primary_lost && primary_pid > 0 && kill(primary_pid, 0) == -1 && errno == ESRCH) {
        primary_lost = true;
        primary_pid = 0;
        primary_ocb = nullptr;
    }
    return 0;
}
static void watch_deaths(Server& srv) {
    int code = pulse_attach(srv.dpp, MSG_FLAG_ALLOC_PULSE, 0, on_death, nullptr);
    int coid = message_connect(srv.dpp, MSG_FLAG_SIDE_CHANNEL);
    sigevent ev;
    SIGEV_PULSE_INIT(&ev, coid, kPrioGuardian, code, 0);
    int r = code == -1 || coid == -1 ? -1 : MsgRegisterEvent(&ev, SYSMGR_COID);  // QNX 8.0: events must be registered
    int id = r == -1 ? -1 : procmgr_event_notify_add(PROCMGR_EVENT_PROCESS_DEATH, &ev);
    std::fprintf(stderr, "vl-guardian: process-death notification %s\n", id == -1 ? strerror(errno) : "registered");
}

int main() {
    pin_cpu();
    set_prio(kPrioGuardian, true);  // every thread below inherits it
    if (const char* f = std::getenv("VL_FLIGHTREC"); f && !std::strcmp(f, "1")) {
        fr_armed = true;
        std::fprintf(stderr, "vl-guardian: VL_FLIGHTREC=1: a trip stops the kernel trace (tracelogger's ring: /data/fr.kev)\n");
    }
    if (const char* h = std::getenv("VL_HANDOVER"); h && !std::strcmp(h, "0")) {  // the bench before the handover rule
        ho.required = false;
        std::fprintf(stderr, "vl-guardian: VL_HANDOVER=0: a scenario reset starts a new patient without \"new patient KG\"\n");
    }
    open_persist();
    if (persist && persist->magic == kStateMagic && persist->sum == state_sum(*persist)) {
        // the other AIs' guards: seeds, applied when each guard is created for the run its state was persisted in (before
        // any thread runs: the 1 kHz loops create theirs on their first state)
        auto seed = [](const Persist::Guard& p) { return GuardSeed{p.run >= 0 ? p.run : NAN, p.locked == 1, p.benched == 1}; };
        anes_seed = seed(persist->anes_guard); ins_seed = seed(persist->ins_guard);
        arm_seed = seed(persist->arm_guard); knee_seed = seed(persist->knee_guard);
        ins_seed_iob = persist->ins_iob; ins_seed_susp = persist->ins_suspended == 1;
        // the operator's switches; the arm's comparison switch too (a scenario reset while down turns it on again, below)
        guarded = persist->guarded != 0; treat = persist->treat != 0; arm_guarded = persist->arm_guarded != 0;
    }
    open_view();
    open_blackbox();
    Server srv;  // controller-facing channel
    srv.iofuncs.read = io_read;
    srv.iofuncs.write = io_write;
    srv.iofuncs.close_ocb = io_close_ocb;
    // Each command slot belongs to its AI's uid, mode 0600 (read back: the model, the MAP order) or 0200: no other uid
    // may open it, with or without the policy. Bed 2 (VL_NS) runs its AIs at bed 1's uids + 1000 (scripts/icu-config.py).
    const uid_t ub = bed().empty() ? 0 : 1000;
    srv.attach(infusion("primary").c_str(), &a_primary, 0600, 1001 + ub);
    if (std::getenv("VL_DEATH_EVENTS")) watch_deaths(srv);  // opt-in, see the note at watch_deaths
    static Server st;  // status channel (read-only): its own security type, so a reader (the network-facing monitor)
    st.iofuncs.read = io_read;  // gains no route to a controller's command slot
    st.attach(infusion("status").c_str(), &a_status, 0444);
    static Server fb;  // fallback channel: its own security type, so the primary cannot open the fallback's slot
    fb.iofuncs.read = io_read;  // the fallback reads the clinician's MAP order from its own slot
    fb.iofuncs.write = io_write;
    fb.iofuncs.close_ocb = io_close_ocb;
    fb.attach(infusion("fallback").c_str(), &a_fallback, 0600, 1002 + ub);
    static Server sh;  // candidate (shadow) channel of a model hot update: its own type, no route to the pump or a live slot
    sh.iofuncs.read = io_read;
    sh.iofuncs.write = io_write;
    sh.iofuncs.close_ocb = io_close_ocb;
    sh.attach(infusion("shadow").c_str(), &a_shadow, 0600, 1003 + ub);  // the candidate opens it as root, before its drop
    static Server vs, ps;  // the bedside controllers' slots: one type each, so neither reaches the other's or the fluid's
    vs.iofuncs.write = io_write;
    vs.iofuncs.close_ocb = io_close_ocb;
    vs.attach(infusion("vent").c_str(), &a_vent, 0200, 1004 + ub);
    ps.iofuncs.write = io_write;
    ps.iofuncs.close_ocb = io_close_ocb;
    ps.attach(infusion("pca").c_str(), &a_pca, 0200, 1005 + ub);
    std::thread([] { vs.run(); }).detach();
    std::thread([] { ps.run(); }).detach();
    if (std::getenv("VL_EXO")) {  // the knee exoskeleton: its AI's slot and the 1 kHz guard
        static Server ks;
        ks.iofuncs.write = io_write;
        ks.iofuncs.close_ocb = io_close_ocb;
        ks.attach(infusion("knee").c_str(), &a_knee, 0200, 1011 + ub);
        std::thread([] { ks.run(); }).detach();
        std::thread(knee_loop).detach();
    }
    if (std::getenv("VL_INSULIN")) {  // the insulin pump: its AI's slot (the pump and the person are vl-t1d's)
        ins_on = true;
        static Server is;
        is.iofuncs.write = io_write;
        is.iofuncs.close_ocb = io_close_ocb;
        is.attach(infusion("insulin").c_str(), &a_ins, 0200, 1010 + ub);
        std::thread([] { is.run(); }).detach();
        std::thread(ins_io_loop).detach();
    }
    if (std::getenv("VL_ARM")) {  // the operating room: the surgical arm (its AI's slot, the 1 kHz guard) and anesthesia
        static Server as;
        as.iofuncs.write = io_write;
        as.iofuncs.close_ocb = io_close_ocb;
        as.attach(infusion("arm").c_str(), &a_arm, 0200, 1008 + ub);
        std::thread([] { as.run(); }).detach();
        static Server an;  // the anesthesia AI's slot: its own type
        an.iofuncs.write = io_write;
        an.iofuncs.close_ocb = io_close_ocb;
        an.attach(infusion("anes").c_str(), &a_anes, 0200, 1009 + ub);
        std::thread([] { an.run(); }).detach();
        std::thread(arm_loop).detach();
    }
    static Server ctl;  // operator channel, typed separately by the security policy
    ctl.iofuncs.write = io_write;
    ctl.attach(infusion("ctl").c_str(), &a_ctl, 0200);
    status = std::string("t=0 active=primary guarded=") + (guarded ? "1" : "0") + " treat=" + (treat ? "1" : "0") +
             " pump=0 infused=0 missed=0 event_t=-1 event=\n";
    std::thread([] { ctl.run(); }).detach();
    std::thread([] { fb.run(); }).detach();
    std::thread([] { st.run(); }).detach();
    std::thread([] { sh.run(); }).detach();
    if (box) std::thread(box_writer).detach();
    std::thread(judge_frames).detach();
    // Watchdog for the guardian itself: the judge loop runs at least once per second (its vitals read times out after
    // 1 s), so 1.5 s without an iteration means it is stuck (a deadlock): abort, SLM restarts us and the state comes
    // back from shared memory. Below the pump's 2 s silence alarm. It takes no lock, so a held mutex cannot stop it.
    // It runs one priority below the judge loop (kPrioWatchdog), so it cannot run while the loop waits for the CPU: time
    // the loop was starved (a paused or throttled target, the bench and the 1 kHz guards above it) delays this thread
    // too and is not counted as stuck (vl::StallWatch). Restarting a starved guardian only adds load: on a loaded host
    // that cascaded (a restart every 3-4 s, docs/qnx-runs/ap-day.txt).
    open_plms();
    if (!plms_hdl) std::thread([] {  // (under PLMS, PLMS watches the heartbeat instead)
        set_prio(kPrioWatchdog, true);
        StallWatch w;
        const double t0 = now();
        progress = t0;
        w.start(t0, t0);
        for (;;) {
            usleep(useconds_t(w.period * 1e6));
            if (w.check(now(), progress)) {
                fr_trip("guardian watchdog: judge loop stuck for 1.5 s, aborting");
                std::fprintf(stderr, "vl-guardian: judge loop stuck for 1.5 s, aborting\n");
                std::abort();
            }
        }
    }).detach();
    // With VL_UID set, give up root once every slot is attached, the persisted state and the black box are open and the
    // threads run: what the guardian still does (judge, reconnect to the pump and the vitals, signal a hung controller)
    // is granted to it as a non-root process by the policy's nonroot block for vl_guardian_t.
    // Off in the shipped SLM files: no VL_UID for vl-guardian, and policy/vitalloop.pol has no setuid or nonroot block
    // for vl_guardian_t, so with VL_UID set this fails closed. A nonroot block leaks, through the settypeid superset rule,
    // into every type that may switch into vl_guardian_t, sshd_t included (docs/findings.md).
    if (const char* uid = std::getenv("VL_UID")) {
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        // best effort: the secpol setgid ability governs setgroups() too, and granting gid 0 to clear root's groups would widen it
        if (setgid(u) == -1 || setuid(u) == -1)  // root's supplementary group 0 can remain (README, Honest limits)
            { std::perror("vl-guardian: drop privileges"); return 1; }  // fail closed
        std::fprintf(stderr, "vl-guardian: running as uid %d\n", int(u));
    }
    srv.run();
}
