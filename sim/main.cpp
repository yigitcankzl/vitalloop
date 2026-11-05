// vitalloop-sim: runs the patient + controllers + guardian and serves the bedside dashboard.
//   vitalloop-sim [port]        serve http://localhost:<port> (default 8080)
//   vitalloop-sim --headless    print one JSON frame per control cycle to stdout
// Plain POSIX sockets + std::thread, so it builds on QNX unchanged.
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <csignal>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <fstream>
#include <iostream>
#include <mutex>
#include <sstream>
#include <thread>

#include "world.hpp"

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0  // SIGPIPE is ignored in main() anyway
#endif
#ifndef WEB_DIR
#define WEB_DIR "web"
#endif

using namespace vl;

static std::mutex mu;
static std::condition_variable cv;
static World world;
static std::string frame, history;  // history: comma-joined frames of the current run
static unsigned long seq = 0;
static double speed = 20;  // sim seconds per wall second

static void send_all(int fd, const std::string& s) {
    for (size_t off = 0; off < s.size();) {
        ssize_t n = send(fd, s.data() + off, s.size() - off, MSG_NOSIGNAL);
        if (n <= 0) return;
        off += size_t(n);
    }
}

static std::string query(const std::string& path, const std::string& key) {
    auto q = path.find('?');
    if (q == std::string::npos) return "";
    std::istringstream in(path.substr(q + 1));
    for (std::string kv; std::getline(in, kv, '&');)
        if (kv.rfind(key + "=", 0) == 0) return kv.substr(key.size() + 1);
    return "";
}

static void handle(int fd) {
    char buf[2048];
    ssize_t n = recv(fd, buf, sizeof buf - 1, 0);
    if (n <= 0) { close(fd); return; }
    buf[n] = 0;
    std::istringstream req(buf);
    std::string method, path;
    req >> method >> path;

    if (path == "/" || path == "/index.html") {
        std::ifstream f(WEB_DIR "/index.html");
        std::stringstream body;
        body << f.rdbuf();
        std::string b = body.str();
        send_all(fd, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " +
                         std::to_string(b.size()) + "\r\nConnection: close\r\n\r\n" + b);
    } else if (path == "/history") {
        std::string b;
        { std::lock_guard<std::mutex> lk(mu); b = "[" + history + "]"; }
        send_all(fd, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " +
                         std::to_string(b.size()) + "\r\nConnection: close\r\n\r\n" + b);
    } else if (path == "/events") {
        send_all(fd, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\n\r\n");
        unsigned long seen = 0;
        for (;;) {
            std::string f;
            {
                std::unique_lock<std::mutex> lk(mu);
                cv.wait(lk, [&] { return seq != seen; });
                seen = seq;
                f = frame;
            }
            std::string msg = "data: " + f + "\n\n";
            if (send(fd, msg.data(), msg.size(), MSG_NOSIGNAL) <= 0) break;
        }
    } else if (method == "POST" && path.rfind("/cmd", 0) == 0) {
        std::lock_guard<std::mutex> lk(mu);
        std::string v;
        if (!(v = query(path, "fault")).empty()) world.inject(parse_fault(v));
        if (!(v = query(path, "guard")).empty()) world.guarded = v == "on";
        if (!(v = query(path, "treat")).empty()) world.treat = v == "on";
        if (!(v = query(path, "speed")).empty()) speed = std::clamp(std::atof(v.c_str()), 1.0, 200.0);
        if (!query(path, "reset").empty()) {
            bool g = world.guarded, t = world.treat;
            world = World{};
            world.guarded = g; world.treat = t;
            history.clear();
        }
        send_all(fd, "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
    } else {
        send_all(fd, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    close(fd);
}

int main(int argc, char** argv) {
    std::signal(SIGPIPE, SIG_IGN);  // a closed browser tab must not kill the simulator
    if (argc > 1 && std::string(argv[1]) == "--headless") {
        while (world.t < world.sc.duration) { world.tick(); std::cout << world.json() << '\n'; }
        return 0;
    }
    int port = argc > 1 ? std::atoi(argv[1]) : 8080;

    std::thread([] {
        for (;;) {
            double s;
            {
                std::lock_guard<std::mutex> lk(mu);
                if (world.t < world.sc.duration) {  // pauses at scenario end
                    world.tick();
                    frame = world.json();
                    history += (history.empty() ? "" : ",") + frame;
                }
                ++seq;
                s = speed;
            }
            cv.notify_all();
            std::this_thread::sleep_for(std::chrono::duration<double>(World::kControl / s));
        }
    }).detach();

    int srv = socket(AF_INET, SOCK_STREAM, 0);
    int one = 1;
    setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(uint16_t(port));
    if (bind(srv, (sockaddr*)&addr, sizeof addr) < 0 || listen(srv, 16) < 0) { perror("bind/listen"); return 1; }
    std::cerr << "VitalLoop dashboard: http://localhost:" << port << "\n";
    for (;;) {
        int fd = accept(srv, nullptr, nullptr);
        if (fd >= 0) std::thread(handle, fd).detach();
    }
}
