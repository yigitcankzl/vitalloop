// Tiny dashboard HTTP server shared by the Linux harness and the QNX monitor.
//   GET /          web/index.html          GET /twin  web/twin.html (two targets side by side)
//   GET /history   JSON array of every frame of the current run
//   GET /latest    the latest frame only (cheap polling)
//   GET /events    server-sent events, one frame per control cycle
//   POST /cmd?...  forwarded to the caller's command handler
// Plain POSIX sockets + std::thread.
#pragma once
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <condition_variable>
#include <csignal>
#include <cstdio>
#include <fstream>
#include <functional>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0  // SIGPIPE is ignored in serve() anyway
#endif

namespace vl::http {

inline void send_all(int fd, const std::string& s) {
    for (size_t off = 0; off < s.size();) {
        ssize_t n = send(fd, s.data() + off, s.size() - off, MSG_NOSIGNAL);
        if (n <= 0) return;
        off += size_t(n);
    }
}

inline std::string query(const std::string& path, const std::string& key) {
    auto q = path.find('?');
    if (q == std::string::npos) return "";
    std::istringstream in(path.substr(q + 1));
    for (std::string kv; std::getline(in, kv, '&');)
        if (kv.rfind(key + "=", 0) == 0) return kv.substr(key.size() + 1);
    return "";
}

// Latest frame plus the history of the current run, streamed to every open dashboard.
// The history is copy-on-write: an HTTP thread holds mu only to take a reference, and builds its megabytes of reply
// outside the lock. (Copying the history under mu let a request, via priority inheritance on mu, run at the frame
// reader's priority 49, above the pump and guardian; QNX review.) The publisher copies only when a reader holds the old
// snapshot.
struct Hub {
    std::mutex mu;
    std::condition_variable cv;
    std::string frame;
    std::shared_ptr<std::string> history = std::make_shared<std::string>();  // comma-joined frames
    unsigned long seq = 0;

    void publish(const std::string& f) {
        {
            std::lock_guard<std::mutex> lk(mu);
            frame = f;
            if (history.use_count() > 1) history = std::make_shared<std::string>(*history);
            *history += (history->empty() ? "" : ",") + f;
            ++seq;
        }
        cv.notify_all();
    }
    std::shared_ptr<const std::string> snapshot() { std::lock_guard<std::mutex> lk(mu); return history; }
    void clear() { std::lock_guard<std::mutex> lk(mu); history = std::make_shared<std::string>(); }
};

inline void reply(int fd, const char* type, const std::string& body) {
    send_all(fd, std::string("HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nContent-Type: ") + type + "\r\nContent-Length: " +
                     std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body);
}

inline void handle(int fd, Hub& hub, const std::string& web_dir, const std::function<void(const std::string&)>& on_cmd) {
    char buf[2048];
    ssize_t n = recv(fd, buf, sizeof buf - 1, 0);
    if (n <= 0) { close(fd); return; }
    buf[n] = 0;
    std::istringstream req(buf);
    std::string method, path;
    req >> method >> path;

    if (path == "/" || path == "/index.html" || path.rfind("/twin", 0) == 0) {
        std::ifstream f(web_dir + (path.rfind("/twin", 0) == 0 ? "/twin.html" : "/index.html"));
        std::stringstream body;
        body << f.rdbuf();
        reply(fd, "text/html; charset=utf-8", body.str());
    } else if (path == "/history") {
        auto h = hub.snapshot();
        reply(fd, "application/json", "[" + *h + "]");
    } else if (path == "/latest") {
        std::string b;
        { std::lock_guard<std::mutex> lk(hub.mu); b = hub.frame.empty() ? "{}" : hub.frame; }
        reply(fd, "application/json", b);
    } else if (path == "/events") {
        send_all(fd, "HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\n\r\n");
        unsigned long seen;
        { std::lock_guard<std::mutex> lk(hub.mu); seen = hub.seq; }
        for (;;) {
            std::string f;
            {
                std::unique_lock<std::mutex> lk(hub.mu);
                hub.cv.wait(lk, [&] { return hub.seq != seen; });
                seen = hub.seq;
                f = hub.frame;
            }
            std::string msg = "data: " + f + "\n\n";
            if (send(fd, msg.data(), msg.size(), MSG_NOSIGNAL) <= 0) break;
        }
    } else if (method == "POST" && path.rfind("/cmd", 0) == 0) {
        on_cmd(path);
        send_all(fd, "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n");
    } else {
        send_all(fd, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    close(fd);
}

// Blocks forever serving the dashboard on port.
// The listening socket, opened separately so a server can open it while privileged and give up its privileges before
// serving (QNX: a process that dropped root can no longer open a new channel to io-sock).
inline int listen_on(int port) {
    std::signal(SIGPIPE, SIG_IGN);  // a closed browser tab must not kill the server
    int srv = socket(AF_INET, SOCK_STREAM, 0);
    int one = 1;
    setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(uint16_t(port));
    if (srv < 0 || bind(srv, (sockaddr*)&addr, sizeof addr) < 0 || listen(srv, 16) < 0) { perror("bind/listen"); return -1; }
    std::fprintf(stderr, "VitalLoop dashboard: http://localhost:%d\n", port);
    return srv;
}
inline int serve_on(int srv, Hub& hub, const std::string& web_dir, std::function<void(const std::string&)> on_cmd) {
    if (srv < 0) return 1;
    for (;;) {
        int fd = accept(srv, nullptr, nullptr);
        if (fd >= 0) std::thread(handle, fd, std::ref(hub), web_dir, on_cmd).detach();
    }
}
inline int serve(int port, Hub& hub, const std::string& web_dir, std::function<void(const std::string&)> on_cmd) {
    return serve_on(listen_on(port), hub, web_dir, on_cmd);
}

}  // namespace vl::http
