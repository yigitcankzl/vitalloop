// vl-monitor: serves the bedside dashboard from QNX.
//   vl-monitor [web dir] [port]
// Follows /dev/vitals and /dev/infusion/status, turns each cycle into a JSON frame for the dashboard,
// and forwards dashboard commands to /dev/patient (reset, speed, fault) and /dev/infusion/ctl.
#include "../sim/http.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

// Numeric field for JSON: a missing value is shown as 0 rather than producing invalid JSON.
static double jnum(const std::string& line, const std::string& key) {
    double v = num(line, key);
    return std::isfinite(v) ? v : 0;
}

int main(int argc, char** argv) {
    std::string web = argc > 1 ? argv[1] : "/data/vitalloop/web";
    int port = argc > 2 ? std::atoi(argv[2]) : 8080;
    http::Hub hub;

    // The guardian's operator channel: refused to this process when the security policy is enforced,
    // so nobody on the network can switch the safety layer off.
    int gctl = open_or_die("/dev/infusion/ctl", O_WRONLY, true);
    if (gctl == -1) std::fprintf(stderr, "vl-monitor: guardian control not permitted; guard/treat buttons disabled\n");
    bool flat = std::getenv("VL_FLAT_PRIO") != nullptr;

    std::thread([&hub, gctl, flat] {
        set_prio(kPrioMonitor, false);  // the observer must see the device even when it is starved
        int vf = open_or_die(kVitals, O_RDONLY);
        int sf = open_or_die("/dev/infusion/status", O_RDONLY);
        double last_t = -1, last_event_t = -1, last_bench_t = -1;
        char buf[1024];
        for (;;) {
            ssize_t n = read(vf, buf, sizeof buf - 1);
            if (n <= 0) { close(vf); vf = open_or_die(kVitals, O_RDONLY); continue; }  // patient restarted
            std::string f(buf, size_t(n)), st = read_dev(sf);
            if (st.empty()) { close(sf); sf = open_or_die("/dev/infusion/status", O_RDONLY); st = read_dev(sf); }
            double t = jnum(f, "t");
            if (t < last_t) { hub.clear(); last_event_t = last_bench_t = -1; }
            last_t = t;
            // Each event is reported once, by its time; guardian events newer than this frame belong to a run
            // the guardian has not caught up with yet (e.g. right after a reset), so they wait.
            std::string ev, bev = field(f, "event"), gev = field(st, "event");
            double bt = num(f, "event_t"), et = num(st, "event_t");
            if (!bev.empty() && bt != last_bench_t) { ev = bev; last_bench_t = bt; }
            if (!gev.empty() && et != last_event_t && et <= t) { ev += (ev.empty() ? "" : " · ") + gev; last_event_t = et; }
            for (char& c : ev) if (c == '"' || c == '\\') c = '\'';
            char j[1536];
            std::snprintf(j, sizeof j,
                "{\"t\":%.0f,\"map\":%.1f,\"aline\":%.1f,\"nibp\":%.1f,\"sensor\":\"%s\",\"hr\":%.0f,\"spo2\":%.1f,\"hb\":%.2f,\"vol\":%.0f,\"lost\":%.0f,\"bleed\":%.1f,"
                "\"pump\":%.1f,\"pumpCmd\":%.1f,\"active\":\"%s\",\"guarded\":%s,\"treat\":%s,\"fault\":\"%s\",\"faultActive\":%s,"
                "\"infused\":%.0f,\"alive\":%s,\"guardianLag\":%.0f,\"platform\":\"QNX 8.0\","
                "\"qnx\":{\"patientPid\":%.0f,\"pumpPid\":%.0f,\"pumpWriter\":%.0f,\"pumpAlarm\":\"%s\",\"guardianPid\":%.0f,"
                "\"primaryPid\":%.0f,\"fallbackPid\":%.0f,\"primaryStarts\":%.0f,\"kills\":%.0f,\"refusals\":%.0f,"
                "\"monitorPid\":%d,\"policyEnforced\":%s,\"priorityPlan\":%s},\"event\":\"%s\"}",
                t, jnum(f, "map_true"), jnum(f, "map"), jnum(f, "nibp"), field(st, "sensor").c_str(), jnum(f, "hr"), jnum(f, "spo2"), jnum(f, "hb"), jnum(f, "vol"), jnum(f, "lost"),
                jnum(f, "bleed"), jnum(f, "pump"), jnum(st, "pump"), field(st, "active").c_str(), jnum(st, "guarded") ? "true" : "false",
                jnum(st, "treat") ? "true" : "false", field(f, "fault").c_str(), jnum(f, "fault_active") ? "true" : "false",
                jnum(st, "infused"), jnum(f, "alive") ? "true" : "false", t - jnum(st, "t"),
                jnum(f, "pid"), jnum(f, "pump_pid"), jnum(f, "pump_writer"), field(f, "pump_alarm").c_str(), jnum(st, "pid"),
                jnum(st, "primary_pid"), jnum(st, "fallback_pid"), jnum(st, "primary_starts"), jnum(st, "kills"),
                jnum(st, "refusals"), int(getpid()), gctl == -1 ? "true" : "false", flat ? "false" : "true", ev.c_str());
            hub.publish(j);
        }
    }).detach();

    // Serving the dashboard (history can be megabytes of JSON) must never compete with the device.
    set_prio(kPrioHttp, false, SCHED_RR);
    int pctl = open_or_die(kPatientCtl, O_WRONLY);
    auto say = [](int fd, const std::string& s) { if (write(fd, s.data(), s.size()) < 0) perror("ctl"); };
    return http::serve(port, hub, web, [&](const std::string& path) {
        std::string v;
        if (!(v = http::query(path, "fault")).empty()) say(pctl, "fault " + v);
        if (!(v = http::query(path, "speed")).empty()) say(pctl, "speed " + v);
        if (gctl != -1 && !(v = http::query(path, "guard")).empty()) say(gctl, "guard " + v);
        if (gctl != -1 && !(v = http::query(path, "treat")).empty()) say(gctl, "treat " + v);
        if (!http::query(path, "reset").empty()) say(pctl, "reset");
    });
}
