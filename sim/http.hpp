// Tiny dashboard HTTP server shared by the Linux harness and the QNX monitor.
//   GET /          web/index.html          GET /twin  web/twin.html (two targets side by side)
//   GET /history   JSON array of every frame of the current run
//   GET /latest    the latest frame only (cheap polling)
//   GET /events    server-sent events, one frame per control cycle
//   POST /cmd?...  the bench channel, forwarded to the caller's command handler (QNX: needs the bench token, see handle)
// Plain POSIX sockets + std::thread.
#pragma once
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <cctype>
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
#include <vector>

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
// The history is a list of immutable chunks of kChunk frames each, shared with readers, plus the open tail chunk. The
// publisher (the monitor's priority-49 frame reader) only appends: O(1) amortised per frame whatever the readers hold
// (it used to copy the whole history, megabytes, on every frame while a /history reader held a snapshot; security
// review). A reader holds mu only to copy the chunk pointers and the tail (at most kChunk frames) and builds its reply
// outside the lock. (Copying the history under mu let a request, via priority inheritance on mu, run at the frame
// reader's priority 49, above the pump and guardian; QNX review.)
struct Hub {
    static constexpr int kChunk = 64;
    struct Snapshot {
        std::vector<std::shared_ptr<const std::string>> chunks;  // each: comma-joined frames
        std::string tail;
        std::string json() const {
            size_t n = tail.size() + 2;
            for (auto& c : chunks) n += c->size() + 1;
            std::string out;
            out.reserve(n);
            out += '[';
            for (auto& c : chunks) { if (out.size() > 1) out += ','; out += *c; }
            if (!tail.empty()) { if (out.size() > 1) out += ','; out += tail; }
            out += ']';
            return out;
        }
    };
    std::mutex mu;
    std::condition_variable cv;
    std::string frame;
    std::vector<std::shared_ptr<const std::string>> chunks;  // sealed, never modified again
    std::string tail;                                        // the open chunk
    int tail_n = 0;
    unsigned long seq = 0;

    void publish(const std::string& f) {
        {
            std::lock_guard<std::mutex> lk(mu);
            frame = f;
            if (!tail.empty()) tail += ',';
            tail += f;
            if (++tail_n == kChunk) {
                chunks.push_back(std::make_shared<const std::string>(std::move(tail)));
                tail = std::string();
                tail_n = 0;
            }
            ++seq;
        }
        cv.notify_all();
    }
    Snapshot snapshot() { std::lock_guard<std::mutex> lk(mu); return Snapshot{chunks, tail}; }
    void clear() { std::lock_guard<std::mutex> lk(mu); chunks.clear(); tail.clear(); tail_n = 0; }
};

// Concurrent /history replies (each can be megabytes): more are refused with 503 rather than queued.
inline std::atomic<int> history_clients{0};
constexpr int kMaxHistoryClients = 4;

inline bool same_token(const std::string& a, const std::string& b) {  // constant time in the length of the secret
    unsigned d = a.size() != b.size();
    for (size_t i = 0; i < b.size(); ++i) d |= unsigned(i < a.size() ? a[i] : 0) ^ unsigned(b[i]);
    return d == 0;
}

// The value of a request header (case-insensitive name), "" if absent.
inline std::string header(const std::string& req, const std::string& name) {
    for (size_t p = req.find("\r\n"); p != std::string::npos; p = req.find("\r\n", p + 2)) {
        size_t q = p + 2;
        if (req.size() - q < name.size() + 1) break;
        bool eq = true;
        for (size_t i = 0; i < name.size() && eq; ++i) eq = std::tolower((unsigned char)req[q + i]) == std::tolower((unsigned char)name[i]);
        if (!eq || req[q + name.size()] != ':') continue;
        size_t b = q + name.size() + 1, e = req.find("\r\n", b);
        std::string v = req.substr(b, e == std::string::npos ? std::string::npos : e - b);
        while (!v.empty() && (v.front() == ' ' || v.front() == '\t')) v.erase(0, 1);
        while (!v.empty() && (v.back() == ' ' || v.back() == '\t')) v.pop_back();
        return v;
    }
    return "";
}

inline void reply(int fd, const char* type, const std::string& body) {
    send_all(fd, std::string("HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nContent-Type: ") + type + "\r\nContent-Length: " +
                     std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body);
}

// bench: nullptr = /cmd open (the Linux harness, a developer's machine); otherwise /cmd needs this token in the
// X-Bench-Token header (or bench=TOKEN in the query, for web/twin.html's no-cors requests), and an empty token closes it.
inline void handle(int fd, Hub& hub, const std::string& web_dir, const std::function<void(const std::string&)>& on_cmd,
                   const std::string* bench) {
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
        if (history_clients.fetch_add(1) >= kMaxHistoryClients) {
            send_all(fd, "HTTP/1.1 503 Service Unavailable\r\nRetry-After: 1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        } else {
            std::string body = hub.snapshot().json();
            reply(fd, "application/json", body);
        }
        history_clients.fetch_sub(1);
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
        // the bench channel: no CORS header (a page of another origin gets no readable answer, and a request with the
        // token header is preflighted and refused), and with a bench token configured, nothing without it
        std::string tok = header(buf, "X-Bench-Token");
        if (tok.empty()) tok = query(path, "bench");
        if (bench && (bench->empty() || !same_token(tok, *bench))) {
            send_all(fd, "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        } else {
            on_cmd(path);
            send_all(fd, "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
        }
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
inline int serve_on(int srv, Hub& hub, const std::string& web_dir, std::function<void(const std::string&)> on_cmd,
                    const std::string* bench = nullptr) {
    if (srv < 0) return 1;
    for (;;) {
        int fd = accept(srv, nullptr, nullptr);
        if (fd >= 0) std::thread(handle, fd, std::ref(hub), web_dir, on_cmd, bench).detach();
    }
}
inline int serve(int port, Hub& hub, const std::string& web_dir, std::function<void(const std::string&)> on_cmd) {
    return serve_on(listen_on(port), hub, web_dir, on_cmd);
}

}  // namespace vl::http
