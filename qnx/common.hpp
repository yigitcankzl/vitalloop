// Shared helpers for the VitalLoop QNX processes: resource-manager boilerplate and the frame format.
//
// A frame is one text line published by vl-patient on /dev/vitals every control cycle:
//   t=123 map=70.1 hr=104 spo2=98.0 hb=10.2 vol=3600 lost=2265 bleed=0.0 pump=54.0 alive=1 fault=nan fault_at=400 fault_active=1 event=...
// `event=` is always last and may contain spaces. `cat /dev/vitals` streams frames live.
#pragma once
// Handlers take iofunc_ocb_t* (must be defined before the resmgr headers).
#define RESMGR_OCB_T struct _iofunc_ocb
#define IOFUNC_OCB_T struct _iofunc_ocb
#include <errno.h>
#include <fcntl.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

namespace vl::qnx {

constexpr const char* kVitals = "/dev/vitals";           // vl-patient: blocking stream of frames
constexpr const char* kPatientCtl = "/dev/patient";      // vl-patient: reset | speed N | fault NAME
constexpr const char* kPump = "/dev/pump0";              // vl-pump: write rate, read rate
constexpr const char* kInfusion = "/dev/infusion";       // vl-guardian: primary, fallback, ctl, status

// Value of key in a frame line ("" if absent). event= returns the rest of the line.
inline std::string field(const std::string& line, const std::string& key) {
    std::string k = key + "=";
    size_t p = 0;
    if (line.compare(0, k.size(), k) != 0) {
        p = line.find(" " + k);
        if (p == std::string::npos) return "";
        ++p;
    }
    p += k.size();
    if (key == "event") { size_t e = line.find('\n', p); return line.substr(p, e == std::string::npos ? e : e - p); }
    return line.substr(p, line.find_first_of(" \n", p) - p);
}
inline double num(const std::string& line, const std::string& key) { return std::strtod(field(line, key).c_str(), nullptr); }

// Resource-manager setup shared by every server: default POSIX behaviour plus our handlers.
struct Server {
    dispatch_t* dpp = dispatch_create();
    resmgr_connect_funcs_t cfuncs;
    resmgr_io_funcs_t iofuncs;
    resmgr_attr_t rattr{};

    Server() {
        if (!dpp) { perror("dispatch_create"); std::exit(1); }
        iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &cfuncs, _RESMGR_IO_NFUNCS, &iofuncs);
        rattr.nparts_max = 1;
        rattr.msg_max_size = 4096;
    }
    // Attach one path backed by attr; handlers tell paths apart by ocb->attr.
    void attach(const char* path, iofunc_attr_t* attr, mode_t mode = 0666) {
        iofunc_attr_init(attr, S_IFCHR | mode, nullptr, nullptr);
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
    bool explicit_off = (msg->i.xtype & _IO_XTYPE_MASK) == _IO_XTYPE_OFFSET;
    size_t off = explicit_off ? size_t(reinterpret_cast<struct _xtype_offset*>(&msg->i + 1)->offset) : size_t(ocb->offset);
    size_t n = off < text.size() ? std::min(text.size() - off, size_t(msg->i.nbytes)) : 0;
    if (!explicit_off) ocb->offset += n;
    MsgReply(ctp->rcvid, long(n), text.data() + off, n);
    return _RESMGR_NOREPLY;
}

// Fetch the payload of a write message as a string. With pwrite() an offset header precedes the data.
inline std::string write_text(resmgr_context_t* ctp, io_write_t* msg) {
    size_t n = std::min<size_t>(_IO_WRITE_GET_NBYTES(msg), 1024);
    size_t at = sizeof(msg->i) + ((msg->i.xtype & _IO_XTYPE_MASK) == _IO_XTYPE_OFFSET ? sizeof(struct _xtype_offset) : 0);
    std::string s(n, '\0');
    if (resmgr_msgget(ctp, s.data(), n, at) < 0) return "";
    _IO_SET_WRITE_NBYTES(ctp, n);
    return s;
}

// Read the current value of a small text device from offset 0.
inline std::string read_dev(int fd) {
    char buf[1024];
    ssize_t n = pread(fd, buf, sizeof buf - 1, 0);
    return n > 0 ? std::string(buf, size_t(n)) : "";
}

inline int open_or_die(const char* path, int flags) {
    int fd;
    while ((fd = open(path, flags)) == -1) {
        if (errno != ENOENT) { std::fprintf(stderr, "open %s: %s\n", path, strerror(errno)); std::exit(1); }
        usleep(100000);  // server not up yet
    }
    return fd;
}

}  // namespace vl::qnx
