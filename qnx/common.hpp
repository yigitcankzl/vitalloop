// Shared helpers for the VitalLoop QNX processes: resource-manager boilerplate and the frame format.
//
// A frame is one text line published by vl-patient on /dev/vitals every control cycle:
//   t=123 map=70.1 map_true=70.4 nibp=71.0 nibp_t=120 hr=104 spo2=98.0 hb=10.2 vol=3600 lost=2265 bleed=0.0 pump=54.0 alive=1 fault=nan fault_at=400
//   fault_active=1 end=0 event_t=400 event=...   (end=1: the run is over, no further frames until a reset;
//   event is the latest bench event and event_t when it happened, repeated until the next one)
// map is the arterial-line reading the controllers act on (sensor faults corrupt it), map_true the simulated
// patient's real MAP (bench truth, never used by the device), nibp the latest cuff reading taken at nibp_t.
// `event=` is always last and may contain spaces. `cat /dev/vitals` streams frames live.
#pragma once
#include <cstddef>
#include <cstdint>
// Handlers take iofunc_ocb_t* (must be defined before the resmgr headers).
#define RESMGR_OCB_T struct _iofunc_ocb
#define IOFUNC_OCB_T struct _iofunc_ocb
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <unistd.h>

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <string>

namespace vl::qnx {

// Device paths. With VL_NS=<bed> in the environment every path moves under /dev/<bed>/, so several patients (beds)
// run side by side on one target, each with its own processes, channels and security types (ICU mode).
inline std::string ns_path(const char* leaf) {
    const char* ns = std::getenv("VL_NS");
    return ns && *ns ? std::string("/dev/") + ns + "/" + leaf : std::string("/dev/") + leaf;
}
inline const std::string kVitalsPath = ns_path("vitals"), kPatientCtlPath = ns_path("patient"), kPumpPath = ns_path("pump0"),
                         kInfusionPath = ns_path("infusion");
inline const char* const kVitals = kVitalsPath.c_str();          // vl-patient: blocking stream of frames
inline const char* const kPatientCtl = kPatientCtlPath.c_str();  // vl-patient: reset | speed N | fault NAME | ...
inline const char* const kPump = kPumpPath.c_str();              // vl-pump: write rate, read rate
inline const char* const kInfusion = kInfusionPath.c_str();      // vl-guardian: primary, fallback, shadow, ctl, status
inline std::string infusion(const char* leaf) { return kInfusionPath + "/" + leaf; }
// The bed name ("" for the default bed), for names that must differ per bed (shared memory, logs, slog2).
inline std::string bed() { const char* ns = std::getenv("VL_NS"); return ns ? ns : ""; }

// Priority plan (SCHED_FIFO unless noted). The test bench (simulated body + observer) sits above the device
// so that physiology keeps going whatever the device software does. On the device, the pump and the guardian
// outrank every controller, and the fallback outranks the untrusted primary.
constexpr int kPrioPatient = 50;   // bench: simulated physiology
constexpr int kPrioMonitor = 49;   // bench: observer's frame reader (must not miss frames)
constexpr int kPrioHttp = 12;      // bench: dashboard HTTP serving (round-robin): above the untrusted primary so a runaway
                                   // controller cannot blind the observer, below fallback, guardian and pump
constexpr int kPrioHttpLow = 6;   // bench: dashboard HTTP once its sporadic CPU budget is spent: below every device process
constexpr int kPrioPump = 45;      // device: actuator and its silence alarm
constexpr int kPrioFastAI = 30;    // device: the 1 kHz untrusted AIs (surgical arm, knee exoskeleton; round-robin): above the 1 Hz controllers
constexpr int kPrioArmGuard = 44;  // device: the 1 kHz guards (surgical arm, knee exoskeleton; threads of the guardian)
constexpr int kPrioGuardian = 40;  // device: safety layer
constexpr int kPrioWatchdog = 39;  // device: the guardian's watchdog thread, one below its judge loop (vl::StallWatch)
constexpr int kPrioFallback = 39;  // device: simple backup controller (round-robin): above 38, the most an unprivileged
                                   // (escalating) primary can take on the secured image (procnto -P39), below the guardian
constexpr int kPrioPrimary = 10;   // device: untrusted primary controller (round-robin, the default priority)

// Apply a priority to the calling thread; threads it creates afterwards inherit it. A device process (device=true:
// guardian and its guard threads, pump, controllers) that cannot get its priority exits with status 1, so SLM reports
// and restarts it instead of the device running below its plan unnoticed; bench processes only print the error.
// VL_FLAT_PRIO is a BENCH-ONLY comparison switch (the flat-priority twins, scripts/deploy-qnx.sh; twin-cpu-hog and
// exo-flat in docs/qnx-runs): with it set, device processes keep the default priority, to show what the plan
// prevents. No device configuration sets it.
inline void set_prio(int prio, bool device, int policy = SCHED_FIFO) {
    if (device && std::getenv("VL_FLAT_PRIO")) return;
    sched_param sp{};
    sp.sched_priority = prio;
    if (int e = pthread_setschedparam(pthread_self(), policy, &sp)) {
        std::fprintf(stderr, "set priority %d: %s%s\n", prio, strerror(e), device ? ": a device process, exiting" : "");
        if (device) std::exit(1);
    }
}

// CPU affinity from VL_CPU (the operating-room deployment, two CPUs: the bench's patient alone on CPU 1, the device on
// CPU 0). Sets the calling thread's runmask and the mask its threads inherit; call first in main(), before any thread.
inline void pin_cpu() {
    const char* c = std::getenv("VL_CPU");
    if (!c || !*c) return;
    const int cpu = std::atoi(c), n = RMSK_SIZE(_syspage_ptr->num_cpu);
    std::string buf(sizeof(int) * (1 + 2 * n), '\0');
    int* rsize = reinterpret_cast<int*>(buf.data());
    int* rmask = rsize + 1;
    int* inherit = rmask + n;
    *rsize = n;
    RMSK_SET(cpu, rmask);
    RMSK_SET(cpu, inherit);
    if (ThreadCtl(_NTO_TCTL_RUNMASK_GET_AND_SET_INHERIT, buf.data()) == -1) std::perror("VL_CPU runmask");
}

// Value of key in a frame line ("" if absent). event= is last and returns the rest of the line;
// other keys are only searched before it, so text inside an event can never be mistaken for a field.
inline std::string field(const std::string& line, const std::string& key) {
    std::string k = key + "=";
    size_t end = key == "event" ? line.size() : line.find(" event=");
    if (end == std::string::npos) end = line.size();
    size_t p = 0;
    if (line.compare(0, k.size(), k) != 0) {
        p = line.find(" " + k);
        if (p == std::string::npos || p >= end) return "";
        ++p;
    }
    p += k.size();
    if (key == "event") { size_t e = line.find('\n', p); return line.substr(p, e == std::string::npos ? e : e - p); }
    return line.substr(p, line.find_first_of(" \n", p) - p);
}
// Numeric field, NaN when missing or unparsable (never a silent 0).
inline double num(const std::string& line, const std::string& key) {
    std::string f = field(line, key);
    char* end;
    double v = std::strtod(f.c_str(), &end);
    return f.empty() || *end ? std::nan("") : v;
}

// Resource-manager setup shared by every server: default POSIX behaviour plus our handlers.
struct Server {
    dispatch_t* dpp;
    resmgr_connect_funcs_t cfuncs;
    resmgr_io_funcs_t iofuncs;
    resmgr_attr_t rattr{};

    // fixed_prio: the channel's receiving thread keeps its own priority instead of taking the client's
    // (_NTO_CHF_FIXED_PRIORITY). A server that drops root (the pump, uid 1007) is otherwise capped at 38 by procnto -P39
    // whenever it serves a message or a pulse: level with a runaway AI at 38, which then starves it.
    explicit Server(bool fixed_prio = false)
        : dpp(fixed_prio ? dispatch_create_channel(ChannelCreate(_NTO_CHF_DISCONNECT | _NTO_CHF_UNBLOCK | _NTO_CHF_FIXED_PRIORITY), 0)
                         : dispatch_create()) {
        if (!dpp) { perror("dispatch_create"); std::exit(1); }
        iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &cfuncs, _RESMGR_IO_NFUNCS, &iofuncs);
        rattr.nparts_max = 1;
        rattr.msg_max_size = 4096;
    }
    // Attach one path backed by attr; handlers tell paths apart by ocb->attr. owner: the uid (and gid) that owns it, so
    // a command slot with mode 0600 or 0200 can be opened by its own AI only (and root), with or without the policy.
    void attach(const char* path, iofunc_attr_t* attr, mode_t mode = 0666, uid_t owner = 0) {
        iofunc_attr_init(attr, S_IFCHR | mode, nullptr, nullptr);
        attr->uid = owner;
        attr->gid = gid_t(owner);
        if (resmgr_attach(dpp, &rattr, path, _FTYPE_ANY, 0, &cfuncs, &iofuncs, attr) == -1) {
            perror(path); std::exit(1);
        }
    }
    [[noreturn]] void run() {
        dispatch_context_t* ctp = dispatch_context_alloc(dpp);
        for (;;) {
            if (!(ctp = dispatch_block(ctp))) { perror("dispatch_block"); std::exit(1); }
            dispatch_handler(ctp);
        }
    }
};

// Reply to a read with text, honouring the file offset (so `cat` sees EOF) and pread()'s explicit offset.
inline int reply_text(resmgr_context_t* ctp, io_read_t* msg, iofunc_ocb_t* ocb, const std::string& text) {
    int xtype = msg->i.xtype & _IO_XTYPE_MASK;
    if (xtype != _IO_XTYPE_NONE && xtype != _IO_XTYPE_OFFSET) return ENOSYS;
    bool explicit_off = xtype == _IO_XTYPE_OFFSET;
    size_t off = explicit_off ? size_t(reinterpret_cast<struct _xtype_offset*>(&msg->i + 1)->offset) : size_t(ocb->offset);
    size_t n = off < text.size() ? std::min(text.size() - off, size_t(msg->i.nbytes)) : 0;
    if (!explicit_off) ocb->offset += n;
    MsgReply(ctp->rcvid, long(n), text.data() + off, n);
    return _RESMGR_NOREPLY;
}

// Fetch the payload of a write message into out; returns an errno (EOK on success).
// With pwrite() an offset header precedes the data.
inline int write_text(resmgr_context_t* ctp, io_write_t* msg, std::string& out) {
    int xtype = msg->i.xtype & _IO_XTYPE_MASK;
    if (xtype != _IO_XTYPE_NONE && xtype != _IO_XTYPE_OFFSET) return ENOSYS;
    size_t n = _IO_WRITE_GET_NBYTES(msg);
    if (n == 0 || n > 1024) return EINVAL;
    size_t at = sizeof(msg->i) + (xtype == _IO_XTYPE_OFFSET ? sizeof(struct _xtype_offset) : 0);
    out.assign(n, '\0');
    if (resmgr_msgget(ctp, out.data(), n, at) < 0) return errno;
    _IO_SET_WRITE_NBYTES(ctp, n);
    return EOK;
}

// Read the current value of a small text device from offset 0.
// The guardian's state, as mirrored to shared memory every frame: in a named object it restores after a restart, and in
// a sealed anonymous object that readers (the network-facing monitor) map read-only through a per-process handle.
struct GuardianState {
    double t, infused, last_u, run, pressor;
    int fallback_active, under_trip, kills, refusals, primary_starts;
    char model_live[24];
    int manual;          // the clinician has taken over (survives a guardian restart: closed loop must not resume by itself)
    double manual_rate;
    int selftest_passed;  // the pre-use self-test is per patient, not per guardian process
    int locked;           // the primary is locked out after repeated benches: a restart must not clear it
    int map_order;        // the clinician's MAP order (index into vl::kMapOrders): a restart must not drop it
    int pressor_early;    // the clinician's pressor order "early" (vl::PressorGuard::early): a restart must not drop it
    int air_latched;      // fluid held after air in the line until a clinician acknowledges: a restart must not resume it
    // The patient (handover, clinical review M8; drug library, M6): a restart, also one across a scenario reset, must
    // neither drop the totals of an unconfirmed reset nor forget a handover or a confirmed dose.
    double volume_cap;    // mL, as sized for this patient
    double weight;        // kg the cap and the weight-based dose limits are sized with (NaN: unknown)
    double handover_kg;   // vl::Handover::kg, confirmed_t
    double handover_t;
    int unconfirmed;      // vl::Handover::unconfirmed: a reset came without "new patient": totals kept, alarm on
    double handover_kept_ml, handover_reset_t;  // vl::Handover::kept_ml, reset_t: what an unconfirmed reset carried over
    int nor_confirmed;    // vl::PressorGuard::confirmed: norepinephrine above the soft limit, confirmed by a clinician
    int mida_confirmed;   // the midazolam order above its soft limit, confirmed by a clinician
    double nor_confirmed_max, mida_confirmed_mgh;  // what each confirmation is for (vl::PressorGuard::confirmed_max; the midazolam order)
    double pca_bolus, pca_lockout, pca_limit, pca_basal;  // the PCA program (vl::PcaGuard): ug, s, ug per 4 h, ug/min
    // The PCA interlock and its ledger (vl::PcaGuard): a restart must neither release a hold nor forget the opioid given
    // (the 4-hour limit and the lockout would start again from nothing). The ledger as vl::PcaGuard::ledger(t, kPcaLedger).
    int pca_hold;
    int pca_pending;      // a PCA setting beyond its soft limit waiting for "dose confirm pca": 0-3 (bolus, lockout, limit, basal), -1 none
    double pca_pending_v;
    double pca_last_bolus, pca_etco2_base;
    static constexpr int kPcaLedger = 48;  // 5-min buckets over 4 h
    int pca_ledger_n;
    double pca_ledger_t[kPcaLedger], pca_ledger_ug[kPcaLedger];
    // The ventilator's tidal-volume ratchet (cycles left) and hyperoxia FiO2 ceiling (vl::VentGuard): kept by a restart in the same run
    int vent_tv_hold;
    double vent_fio2_ceiling;
    // Norepinephrine set by hand ("manual nor N", vl::PressorGuard::manual): a restart must not hand it back to automatic;
    // a handover with an unknown weight (vl::Handover::unknown_kg) must still size from the reference weight after one
    int nor_manual, handover_unknown;
    int vent_locked;  // the ventilator's controller locked out (vl::VentGuard, vl::Simplex): a restart must not clear it
    double nor_manual_rate;
    // The other AIs' guards (vl::Simplex): a lockout or a bench is kept by a restart in the same run (the run each guard's
    // state belongs to; -1: none), and the insulin guard's insulin on board and suspension with it
    struct Guard { double run; int locked, benched; };
    Guard anes_guard, ins_guard, arm_guard, knee_guard;
    double ins_iob;
    int ins_suspended;
    // The operator's switches ("guard off", "treat off") and the bench's "arm guard off" comparison: a restart must not
    // turn a guard back on in the middle of a run that compares without it (the arm's is per run: a reset turns it on)
    int guarded, treat, arm_guarded;
    uint32_t magic, sum;  // kStateMagic and state_sum(): a torn, stale-layout or tampered state is not restored
};
static_assert(sizeof(GuardianState) <= 4096, "the sealed state view is one 4096-byte page (vl_guardian.cpp open_view)");
constexpr uint32_t kStateMagic = 0x564c5344;  // "VLSD": bump when the layout changes
// FNV-1a over every byte before `sum`.
inline uint32_t state_sum(const GuardianState& g) {
    const auto* b = reinterpret_cast<const unsigned char*>(&g);
    uint32_t h = 2166136261u;
    for (size_t i = 0; i < offsetof(GuardianState, sum); ++i) h = (h ^ b[i]) * 16777619u;
    return h;
}

// Sleep until the next tick of a 1 kHz loop (absolute deadlines on CLOCK_MONOTONIC). A loop that fell behind (it blocked,
// or was preempted) skips the ticks it missed instead of running them back to back: at the arm guard's priority (44) a
// catch-up burst would starve the judge loop (40) and trip its 1.5 s watchdog.
inline void next_tick(timespec& next, long period_ns = 1000000) {
    timespec now_ts;
    clock_gettime(CLOCK_MONOTONIC, &now_ts);
    next.tv_nsec += period_ns;
    if (next.tv_nsec >= 1000000000) { next.tv_nsec -= 1000000000; next.tv_sec++; }
    const double behind = (now_ts.tv_sec - next.tv_sec) + (now_ts.tv_nsec - next.tv_nsec) * 1e-9;
    if (behind > period_ns * 1e-9) next = now_ts;  // missed at least one whole tick: start again from now
    clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, nullptr);
}

// The 1 kHz guards' tick on an explicit high-resolution timer. clock_nanosleep() wakes on the next clock tick (1 ms on the
// target), so a 1 ms deadline is met up to a whole tick late; an explicit timer whose tolerance is set below the tick is
// programmed into the timer hardware instead (QNX 8.0 "Timer tolerance"; needs the high_resolution_timer ability, granted
// to vl_guardian_t in policy/vitalloop.pol). A periodic timer pulses a private channel every period; wait() takes one
// pulse and drops any others already queued, so a loop that overran runs once and resumes on the timer's grid, never a
// catch-up burst (next_tick()'s rule). When the timer cannot be set up, wait() is next_tick(), said once.
// The guards take it only with VL_HRT=1 (opt_in): their AIs wake on the clock tick (next_tick). Recorded on QNX (13 Nov,
// the or-arm-faults schedule): with the guard on the timer the arm AI did not rejoin in the 94 s after an arm-nan bench,
// on the clock tick it rejoined 3 s after the fault ended; the knee AI the same. Likely cause, not measured: on its own grid
// the guard's cycle can sit at the AI's wakeup, its skipped cycles then come close together and reset the rejoin count.
struct Ticker {
    long period_ns;
    int chid = -1, coid = -1;
    timer_t id{};
    bool timer = false;    // id was created
    bool hr = false;       // the high-resolution timer runs
    int64_t first_ns = 0;  // CLOCK_MONOTONIC time of its first expiry in ns (the k-th: first_ns + k * period_ns)
    timespec next{};       // the fallback's deadline

    explicit Ticker(const char* who, bool opt_in = false, long period = 1000000, long tolerance_ns = 10000) : period_ns(period) {
        clock_gettime(CLOCK_MONOTONIC, &next);
        const char* on = std::getenv("VL_HRT");
        if (opt_in && !(on && !std::strcmp(on, "1"))) { std::fprintf(stderr, "%s: sleeping to the clock tick (VL_HRT=1: the timer)\n", who); return; }
        const char* failed = nullptr;
        if ((chid = ChannelCreate(_NTO_CHF_PRIVATE)) == -1) failed = "ChannelCreate";
        else if ((coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0)) == -1) failed = "ConnectAttach";
        else {
            sched_param sp{};
            int pol;
            pthread_getschedparam(pthread_self(), &pol, &sp);  // the pulse (and so the woken loop) at the loop's own priority
            sigevent ev;
            SIGEV_PULSE_INIT(&ev, coid, sp.sched_priority, _PULSE_CODE_MINAVAIL, 0);
            timer = timer_create(CLOCK_MONOTONIC, &ev, &id) == 0;
            if (!timer) failed = "timer_create";
        }
        if (!failed) {
            itimerspec tol{};
            tol.it_value.tv_nsec = tolerance_ns;  // set while the timer is inactive; below the clock tick: high resolution
            if (timer_settime(id, TIMER_TOLERANCE, &tol, nullptr) == -1) failed = "timer tolerance (the high_resolution_timer ability)";
        }
        if (!failed) {
            const int64_t at = int64_t(next.tv_sec) * 1000000000 + next.tv_nsec + period_ns;
            itimerspec it{};
            it.it_value.tv_sec = time_t(at / 1000000000);
            it.it_value.tv_nsec = long(at % 1000000000);
            it.it_interval.tv_nsec = period_ns;
            if (timer_settime(id, TIMER_ABSTIME, &it, nullptr) == -1) failed = "timer_settime";
            else first_ns = at;
        }
        if (failed) {
            std::fprintf(stderr, "%s: no high-resolution timer (%s: %s): sleeping to the clock tick\n", who, failed, strerror(errno));
            close_all();
        } else {
            hr = true;
        }
    }
    ~Ticker() { close_all(); }
    Ticker(const Ticker&) = delete;
    Ticker& operator=(const Ticker&) = delete;

    void wait() {
        if (!hr) { next_tick(next, period_ns); return; }
        _pulse p;
        while (MsgReceivePulse(chid, &p, sizeof p, nullptr) == -1)
            if (errno != EINTR) { next_tick(next, period_ns); return; }  // (not expected) the channel failed: still one tick
        for (;;) {  // drop the pulses of the ticks this loop missed
            uint64_t zero = 0;
            TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, nullptr, &zero, nullptr);
            if (MsgReceivePulse(chid, &p, sizeof p, nullptr) == -1) break;
        }
    }

  private:
    void close_all() {
        if (timer) { timer_delete(id); timer = false; }
        if (coid != -1) { ConnectDetach(coid); coid = -1; }
        if (chid != -1) { ChannelDestroy(chid); chid = -1; }
        hr = false;
    }
};

// Arm a kernel timeout for the calling thread's next blocking message (send or reply phase).
inline void timeout_next(uint64_t ns) { TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, nullptr, &ns, nullptr); }

inline std::string read_dev(int fd) {
    char buf[4096];  // a status line, or a model file (2832 bytes)
    ssize_t n = pread(fd, buf, sizeof buf, 0);
    return n > 0 ? std::string(buf, size_t(n)) : "";
}

// Open path, waiting while its server is not up yet. With may_fail, a refusal (EPERM/EACCES, e.g. by the
// security policy) returns -1 instead of exiting.
inline int open_or_die(const char* path, int flags, bool may_fail = false) {
    int fd;
    bool said = false;
    while ((fd = open(path, flags)) == -1) {
        if (errno != ENOENT) {
            std::fprintf(stderr, "open %s: %s\n", path, strerror(errno));
            if (may_fail) return -1;
            std::exit(1);
        }
        if (!said) { std::fprintf(stderr, "waiting for %s\n", path); said = true; }
        usleep(100000);  // server not up yet
    }
    return fd;
}

// Open path, retrying on any error until it works (a server that is restarting can briefly refuse connections).
// For readers that must survive a restart of the server they follow (monitor, guardian).
inline int open_wait(const char* path, int flags) {
    int fd;
    for (bool said = false; (fd = open(path, flags)) == -1; usleep(100000))
        if (!said) { std::fprintf(stderr, "reconnecting to %s (%s)\n", path, strerror(errno)); said = true; }
    return fd;
}

}  // namespace vl::qnx
