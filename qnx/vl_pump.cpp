// vl-pump: simulated infusion pump as a resource manager.
//   echo 120 > /dev/pump0     set rate in mL/min (clamped to the pump's hardware limit)
//   cat /dev/pump0            current rate
// Like a real pump it holds its last rate until told otherwise. Only the guardian should write it;
// the security policy enforces that (see policy/vitalloop.pol).
#include "../core/vitalloop.hpp"
#include "common.hpp"

using namespace vl::qnx;

static double rate = 0;
static iofunc_attr_t attr;

static int io_read(resmgr_context_t* ctp, io_read_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_read_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    char b[32];
    std::snprintf(b, sizeof b, "%.3f\n", rate);
    return reply_text(ctp, msg, ocb, b);
}

static int io_write(resmgr_context_t* ctp, io_write_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_write_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    std::string s = write_text(ctp, msg);
    double r = std::strtod(s.c_str(), nullptr);
    rate = std::isfinite(r) ? std::clamp(r, 0.0, vl::kPumpMax) : 0;  // invalid input stops the pump
    return EOK;
}

int main() {
    Server srv;
    srv.iofuncs.read = io_read;
    srv.iofuncs.write = io_write;
    srv.attach(kPump, &attr);
    srv.run();
}
