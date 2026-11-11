// srv: a tiny resource manager on /dev/codelab that drops root once it is set up.
// usage: srv [-u uid] [-p priority]        (defaults: uid 2001, priority 40)
// Every read of /dev/codelab returns one line: "hello from srv (pid P, uid U)".
#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <errno.h>
#include <grp.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static resmgr_connect_funcs_t connect_funcs;
static resmgr_io_funcs_t io_funcs;
static iofunc_attr_t attr;

static int io_read(resmgr_context_t* ctp, io_read_t* msg, RESMGR_OCB_T* ocb) {
    int status = iofunc_read_verify(ctp, msg, ocb, nullptr);
    if (status != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;
    char text[96];
    int n = snprintf(text, sizeof text, "hello from srv (pid %d, uid %d)\n", int(getpid()), int(getuid()));
    int off = ocb->offset < n ? int(ocb->offset) : n;
    int len = n - off < int(msg->i.nbytes) ? n - off : int(msg->i.nbytes);
    ocb->offset += len;
    MsgReply(ctp->rcvid, len, text + off, len);  // reply here: text lives on this stack frame
    return _RESMGR_NOREPLY;
}

int main(int argc, char** argv) {
    setvbuf(stdout, nullptr, _IOLBF, 0);
    int uid = 2001, prio = 40, c;
    while ((c = getopt(argc, argv, "u:p:")) != -1) {
        if (c == 'u') uid = atoi(optarg);
        else if (c == 'p') prio = atoi(optarg);
        else { fprintf(stderr, "usage: srv [-u uid] [-p priority]\n"); return 2; }
    }

    // 1. Set up as root: create the channel (public_channel) and attach the path (pathspace + allow_attach).
    dispatch_t* dpp = dispatch_create();
    if (!dpp) { printf("srv: dispatch_create: %s\n", strerror(errno)); return 1; }
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = io_read;
    iofunc_attr_init(&attr, S_IFCHR | 0666, nullptr, nullptr);  // file mode: anyone may open it
    resmgr_attr_t rattr = {};
    rattr.nparts_max = 1;
    rattr.msg_max_size = 2048;
    if (resmgr_attach(dpp, &rattr, "/dev/codelab", _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &attr) == -1) {
        printf("srv: resmgr_attach /dev/codelab: %s\n", strerror(errno));
        return 1;
    }
    printf("srv: pid %d attached /dev/codelab as uid %d\n", int(getpid()), int(getuid()));

    // 2. Raise the priority while still root (the priority ability, needed above procnto's -P limit).
    int e = pthread_setschedprio(pthread_self(), prio);
    if (e) printf("srv: priority %d: %s\n", prio, strerror(e));
    else printf("srv: running at priority %d\n", prio);

    // 3. Drop root. setgroups() is governed by the setgid ability: best effort. setgid/setuid: fail closed.
    if (setgroups(0, nullptr) == -1) printf("srv: setgroups: %s (supplementary groups kept)\n", strerror(errno));
    if (setgid(gid_t(uid)) == -1 || setuid(uid_t(uid)) == -1) {
        printf("srv: drop to uid %d: %s\n", uid, strerror(errno));
        return 1;
    }
    printf("srv: dropped to uid %d, serving\n", int(getuid()));

    dispatch_context_t* ctp = dispatch_context_alloc(dpp);
    for (;;) {
        if (!(ctp = dispatch_block(ctp))) { printf("srv: dispatch_block: %s\n", strerror(errno)); return 1; }
        dispatch_handler(ctp);
    }
}
