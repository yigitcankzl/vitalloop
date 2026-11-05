// vl-monitor: serves the bedside dashboard from QNX.
//   vl-monitor [web dir] [port]
// Follows /dev/vitals and /dev/infusion/status, turns each cycle into a JSON frame for the dashboard,
// and forwards dashboard commands to /dev/patient (reset, speed, fault) and /dev/infusion/ctl.
#include "../sim/http.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

int main(int argc, char** argv) {
    std::string web = argc > 1 ? argv[1] : "/data/vitalloop/web";
    int port = argc > 2 ? std::atoi(argv[2]) : 8080;
    http::Hub hub;

    std::thread([&hub] {
        int vf = open_or_die(kVitals, O_RDONLY);
        int sf = open_or_die("/dev/infusion/status", O_RDONLY);
        double last_t = -1, last_event_t = -1;
        char buf[1024];
        for (;;) {
            ssize_t n = read(vf, buf, sizeof buf - 1);
            if (n <= 0) { usleep(100000); continue; }
            std::string f(buf, size_t(n)), st = read_dev(sf);
            double t = num(f, "t");
            if (t < last_t) { hub.clear(); last_event_t = -1; }
            last_t = t;
            std::string ev = field(f, "event"), gev = field(st, "event");
            double et = num(st, "event_t");
            if (!gev.empty() && et != last_event_t) { ev += (ev.empty() ? "" : " · ") + gev; last_event_t = et; }
            for (char& c : ev) if (c == '"' || c == '\\') c = '\'';
            char j[1024];
            std::snprintf(j, sizeof j,
                "{\"t\":%.0f,\"map\":%.1f,\"hr\":%.0f,\"spo2\":%.1f,\"hb\":%.2f,\"vol\":%.0f,\"lost\":%.0f,\"bleed\":%.1f,"
                "\"pump\":%.1f,\"active\":\"%s\",\"guarded\":%s,\"treat\":%s,\"fault\":\"%s\",\"faultActive\":%s,"
                "\"infused\":%.0f,\"alive\":%s,\"platform\":\"QNX 8.0\",\"event\":\"%s\"}",
                t, num(f, "map"), num(f, "hr"), num(f, "spo2"), num(f, "hb"), num(f, "vol"), num(f, "lost"),
                num(f, "bleed"), num(st, "pump"), field(st, "active").c_str(), num(st, "guarded") ? "true" : "false",
                num(st, "treat") ? "true" : "false", field(f, "fault").c_str(), num(f, "fault_active") ? "true" : "false",
                num(st, "infused"), num(f, "alive") ? "true" : "false", ev.c_str());
            hub.publish(j);
        }
    }).detach();

    int pctl = open_or_die(kPatientCtl, O_WRONLY);
    int gctl = open_or_die("/dev/infusion/ctl", O_WRONLY);
    auto say = [](int fd, const std::string& s) { if (write(fd, s.data(), s.size()) < 0) perror("ctl"); };
    return http::serve(port, hub, web, [&](const std::string& path) {
        std::string v;
        if (!(v = http::query(path, "fault")).empty()) say(pctl, "fault " + v);
        if (!(v = http::query(path, "speed")).empty()) say(pctl, "speed " + v);
        if (!(v = http::query(path, "guard")).empty()) say(gctl, "guard " + v);
        if (!(v = http::query(path, "treat")).empty()) say(gctl, "treat " + v);
        if (!http::query(path, "reset").empty()) say(pctl, "reset");
    });
}
