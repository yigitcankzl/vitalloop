// vitalloop-sim: single-process harness (patient + controllers + guardian) with the bedside dashboard.
//   vitalloop-sim [port]        serve http://localhost:<port> (default 8080)
//   vitalloop-sim --headless    print one JSON frame per control cycle to stdout
#include <chrono>
#include <iostream>

#include "http.hpp"
#include "world.hpp"

#ifndef WEB_DIR
#define WEB_DIR "web"
#endif

using namespace vl;

int main(int argc, char** argv) {
    World world;
    if (argc > 1 && std::string(argv[1]) == "--headless") {
        while (world.t < world.sc.duration) { world.tick(); std::cout << world.json() << '\n'; }
        return 0;
    }
    int port = argc > 1 ? std::atoi(argv[1]) : 8080;
    std::mutex mu;       // guards world and speed
    double speed = 20;   // sim seconds per wall second
    http::Hub hub;

    std::thread([&] {
        for (;;) {
            double s;
            {
                std::lock_guard<std::mutex> lk(mu);
                if (world.t < world.sc.duration) {  // pauses at scenario end
                    world.tick();
                    hub.publish(world.json());
                }
                s = speed;
            }
            std::this_thread::sleep_for(std::chrono::duration<double>(World::kControl / s));
        }
    }).detach();

    return http::serve(port, hub, WEB_DIR, [&](const std::string& path) {
        std::lock_guard<std::mutex> lk(mu);
        std::string v;
        if (!(v = http::query(path, "fault")).empty()) world.inject(parse_fault(v));
        if (!(v = http::query(path, "guard")).empty()) world.guarded = v == "on";
        if (!(v = http::query(path, "treat")).empty()) world.treat = v == "on";
        if (!(v = http::query(path, "manual")).empty()) {  // clinician takeover (on QNX: the operator channel, console only)
            world.g.take_over(std::atof(v.c_str()));
            world.pending = "clinician took over: pump at " + std::to_string(int(world.g.manual_rate)) + " mL/min (bounded by the guardian), closed loop suspended";
        }
        if (!(v = http::query(path, "resume")).empty() && world.g.manual) {
            world.g.resume(std::atof(v.c_str()));
            world.pending = "clinician resumed closed loop: " + v + " mL given by hand added, fallback first";
        }
        if (!http::query(path, "ack").empty()) world.pending = "clinician: alarms acknowledged";  // on QNX: console "ack" (never restarts fluid)
        if (http::query(path, "line") == "clear") {  // the clinician's release of an air-in-line latch (on QNX: console "line clear")
            std::string r = world.line.clear();
            world.pending = "clinician: line clear" + (r.empty() ? std::string(": no air-in-line latch") : ": " + r);
        }
        if (!(v = http::query(path, "target")).empty()) {  // the clinician's MAP order (on QNX: the operator channel)
            if (const MapOrder* o = find_order(v)) {
                world.order(*o);
                world.pending = "clinician: MAP target ordered " + std::to_string(int(o->target)) + " (" + o->name + ")";
            }
        }
        if (!(v = http::query(path, "speed")).empty()) speed = std::clamp(std::atof(v.c_str()), 1.0, 200.0);
        if (!http::query(path, "reset").empty()) {
            bool g = world.guarded, t = world.treat;
            world = World{};
            world.guarded = g; world.treat = t;
            hub.clear();
        }
    });
}
