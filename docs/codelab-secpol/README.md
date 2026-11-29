# Drop root on QNX 8.0 with a security policy: nonroot abilities and the superset rule

**Duration:** 30 minutes on the host (steps 0-5), plus about 20 minutes if you boot a target (step 6, optional).

QNX 8.0 security policies give each process a *type*, and each type only the abilities you write down. Two rules of
the policy language catch almost everyone who drops root from a resource manager or a client for the first time:

1. the abilities in an `allow` rule apply **only while the process is root**, so a process that drops root loses them
   unless they are in a `nonroot` block;
2. `secpolcompile` refuses a `nonroot` block if a non-root process of *another* type could switch into yours and
   gain it (the **superset rule** of `settypeid`). In our policy, applying the compiler's suggested fix as written
   opened our device to the network-facing ssh daemon's type.

You write a tiny resource manager and client, write their policy from scratch, hit both rules, and fix them four ways.
Each step shows the real output of the command, errors included, from QNX SDP 8.0 on a Linux host.

### What you'll learn
- One type per process and one per channel: `allow_attach`, `channel_connect`, `priority`, `setuid`/`setgid` ranges.
- Why a client that drops root cannot reconnect, and the `nonroot` keyword.
- How to read `cannot be granted ability 'settypeid:...' as it would gain abilities`, why the obvious fix is a
  security leak, and what to do instead.
- What the ranges of `xprocess_query` and `signal` are (user IDs and signal numbers), and that `setgroups()` falls
  under `setgid`.

### What you need
- QNX SDP 8.0 on a Linux host (a free QNX Everywhere license is enough): `q++` and `secpolcompile`.
- Optional, for step 6: an x86_64 QEMU image made with `mkqnximage`.
- Nothing else. This folder does not use the rest of the VitalLoop repository; copy it anywhere.

### Files
| File | What it is |
|---|---|
| `srv.cpp` | resource manager on `/dev/codelab`: attaches, raises its priority, drops to uid 2001, serves one line per read |
| `cli.cpp` | client: reads as root, drops to uid 2002, reads again (`-k` keeps the fd, `-t run` switches type first, `-s pid` is step 5) |
| `policy/step2.pol` | the first policy: three types, root-only rules |
| `policy/step3.pol` | step 2 plus a `nonroot` block for the client |
| `policy/system-standin.pol` | a stand-in for the operator (`user_root_t`) and ssh daemon (`sshd_t`) types of a secured image |
| `policy/operator.pol` | lets the operator start the two programs with `on -T` |
| `policy/step4-*.pol` | the compiler's fix (the leak) and the alternatives |
| `policy/step5.pol` | `xprocess_query` and `signal` for the client |

---

## 0. Set up (2 min)
```sh
source ~/qnx800/qnxsdp-env.sh      # puts q++, secpolcompile and mkqnximage on the PATH
cd docs/codelab-secpol             # or wherever you copied this folder
mkdir -p out
```
Every command below runs from this folder and writes only to `out/`.

## 1. A resource manager and a client that drop root (5 min)
Open `srv.cpp`. `main()` does three things in order, and the order is the point:
1. as root, `dispatch_create()` and `resmgr_attach("/dev/codelab")` with file mode 0666;
2. still as root, `pthread_setschedprio(40)`;
3. `setgroups(0, NULL)` (best effort), then `setgid(2001)` and `setuid(2001)` (fail closed), then it serves.

`cli.cpp` opens `/dev/codelab` as root and reads it, closes it, drops to uid 2002 and **opens it again**. That second
open is the trap of step 3.

```sh
q++ -Vgcc_ntox86_64 -Wall -o out/srv srv.cpp
q++ -Vgcc_ntox86_64 -Wall -o out/cli cli.cpp -lsecpol
file out/srv out/cli | cut -d, -f1-2
```
Both compiles print nothing (no warnings); then:
```
out/srv: ELF 64-bit LSB pie executable, x86-64
out/cli: ELF 64-bit LSB pie executable, x86-64
```
`cli` links `libsecpol` for `secpol_transition_type()` (step 4); VitalLoop's secured `mkqnximage` image has it as
`/proc/boot/libsecpol.so.1`. For an aarch64 target use `-Vgcc_ntoaarch64le` (we compiled x86_64 only).

## 2. Write the policy from scratch (5 min)
Open `policy/step2.pol`. It declares a type per process and one for the channel:
```
type codelab_srv_t;     # the process srv
type codelab_chan_t;    # the channel srv attaches at /dev/codelab
type codelab_cli_t;     # the process cli

allow_attach codelab_srv_t /dev/codelab codelab_chan_t;
```
`allow_attach` says that only a `codelab_srv_t` process may attach `/dev/codelab`, and that the channel it attaches
gets the type `codelab_chan_t`. A client then needs `channel_connect:codelab_chan_t` to open it: the range of
`channel_connect` is a list of *channel* types, not process types. Each process gets exactly what `main()` uses:
```
allow codelab_srv_t self:ability {
    public_channel          # dispatch_create() makes a public channel
    pathspace               # resmgr_attach() adds a name to the path space
    priority:40             # pthread_setschedprio(40), above procnto -P39
    setuid:2001             # the uid it drops to, and nothing else
    setgid:2001
    prot_exec               # load shared libraries
    map_fixed
};

allow codelab_cli_t self:ability {
    channel_connect:codelab_chan_t   # open("/dev/codelab")
    setuid:2002
    setgid:2002
    prot_exec
    map_fixed
};
```
- `setuid:2001` is a range of user IDs: the server may switch to 2001 and to nothing else, so it can never become root
  again, nor take another program's uid.
- `priority:40` matters only above procnto's unprivileged limit: the SDP abilities table says that maximum "is usually
  63, but is governed by the -P option to procnto". Step 6 boots with `-P39`, so 40 needs the ability.
- `prot_exec` and `map_fixed` let the dynamic loader map shared libraries; `secpolgenerate` grants them to nearly
  every process it sees.

Compile it:
```sh
secpolcompile -o out/step2.bin policy/step2.pol && echo compiled
```
```
compiled
```
A misspelled channel type is caught, with file, line and column:
```sh
sed 's/codelab_chan_t   #/codelab_chann_t   #/' policy/step2.pol > out/typo.pol && secpolcompile -o out/typo.bin out/typo.pol
```
```
out/typo.pol:20:5: error: undefined type 'codelab_chann_t' for range for ability 'channel_connect'
1 error, 0 warnings
```

## 3. The trap: abilities apply to root only (3 min)
`step2.pol` compiles, and on a target `cli` would still fail halfway. The policy language reference says: "By default,
a process gets the abilities specified in an allow statement only if it is root (i.e., when it has an effective user
ID of 0). To grant them when the process is non-root ... include the nonroot option." After `setuid(2002)`, `cli` no
longer holds `channel_connect:codelab_chan_t`, so its second `open("/dev/codelab")` is refused. (The server is fine:
it attached and raised its priority while still root, and the abilities table lists no ability for receiving or
replying to messages.)

The fix is a second rule for the client with the `nonroot` keyword, holding only what it needs after the drop
(`policy/step3.pol`):
```
allow codelab_cli_t self:ability {
    nonroot
    channel_connect:codelab_chan_t
};
```
`nonroot` grants the block to root *and* non-root processes of the type; there is no way to grant something to
non-root processes only. Note what stays out of it: `setuid:2002` is used once, as root, so it stays root-only.
```sh
secpolcompile -o out/step3.bin policy/step3.pol && echo compiled
```
```
compiled
```
It compiles. But nothing can start these processes yet: no type may switch into `codelab_cli_t`.

## 4. The superset rule of settypeid (10 min)
On a secured image the operator logs in over ssh and starts a program under a type with `on -T codelab_cli_t ...`.
That takes `settypeid:codelab_cli_t` on the operator's type, `user_root_t` (`policy/operator.pol`). Two facts about
the system types of a secured image matter here, both in `policy/system-standin.pol` (cut down from the policy that
`secpolgenerate` wrote for VitalLoop's `mkqnximage` image):
- `sshd_t`, the network-facing ssh daemon, holds `settypeid:user_root_t` as a non-root process: that is a login;
- `user_root_t` holds `setuid:0` as a non-root process: a non-root operator process may become root again, and then
  use its root-only `settypeid`.

Add the operator and compile (files later in the list may use types declared earlier, so `operator.pol` goes last):
```sh
secpolcompile -o out/step4.bin policy/system-standin.pol policy/step3.pol policy/operator.pol
```
```
error: type 'user_root_t' cannot be granted ability 'settypeid:codelab_cli_t' as it would gain abilities:
    channel_connect:  non-root
1 error, 0 warnings
```
This is the superset rule. The policy language reference: "If a non-root process of some type can gain additional
privileges by switching to another type, those privileges must be specified using gain_priv." A non-root
`user_root_t` process could switch into `codelab_cli_t` and come out holding `channel_connect:codelab_chan_t` as a
non-root process, which it does not hold now. Step 2's root-only policy passes the same check (Fix A below): root-only
abilities are not part of it.

(Order matters. With `operator.pol` before `step3.pol` you get
`policy/operator.pol:3:5: error: undefined type 'codelab_srv_t' for range for ability 'settypeid'`, and the same for
`codelab_cli_t`.)

### The fix the compiler asks for, and why it is a leak
The error message reads like a to-do list: give `user_root_t`'s non-root part the ability
(`policy/step4-leak-operator.pol`):
```sh
secpolcompile -o out/step4.bin policy/system-standin.pol policy/step3.pol policy/operator.pol policy/step4-leak-operator.pol
```
```
error: type 'sshd_t' cannot be granted ability 'settypeid:user_root_t' as it would gain abilities:
    channel_connect:  non-root
1 error, 0 warnings
```
The demand moves one hop up the chain, to the ssh daemon. Give it to `sshd_t` as well (`policy/step4-leak-sshd.pol`):
```sh
secpolcompile -o out/step4.bin policy/system-standin.pol policy/step3.pol policy/operator.pol policy/step4-leak-operator.pol policy/step4-leak-sshd.pol && echo compiled
```
```
compiled
```
It compiles, and the policy now says that **a non-root `sshd_t` process may open `/dev/codelab`**: the network-facing
daemon got your device's channel, directly, without a login. Whatever non-root ability you give a type that the operator
may start, the compiler asks for it in the operator's and the ssh daemon's non-root parts too.

VitalLoop, the project this codelab comes from, hit exactly this with a real device process
([`../findings.md`](../findings.md), "The guardian's drop leaked its non-root grants into sshd"). Its guardian, the
process that alone may drive an infusion pump, was to drop root and keep a `nonroot` block. The compiler's error, as
the findings record it: `type 'sshd_t' cannot be granted ability 'settypeid:user_root_t' as it would gain abilities:
priority, signal, xprocess_query, channel_connect, plms/comp_heartbeat` (all non-root). With those granted, a non-root `sshd_t` process could have connected to the pump, sent signal 9 to the guardian (no
longer root) and run at priority 40. A review caught it, and the drop was reverted.

### Fixes that keep sshd out
Each of these compiles against the same stand-in; what we verified on a target is stated for each.

**Fix A: keep the non-root part empty.** Do the privileged work as root and keep what it gives you. For the client,
open the device before the drop and keep the descriptor (`cli -k`): the connection is checked when it is made, so
`step2.pol` (no `nonroot` block) is enough. For a server, VitalLoop's answer was to keep the guardian root, under its
own tight type, with no `nonroot` block.
```sh
secpolcompile -o out/step4.bin policy/system-standin.pol policy/step2.pol policy/operator.pol && echo compiled
```
```
compiled
```
Verified: the compile. On VitalLoop's secured target both halves run: its controllers open their devices as root and
then drop to their own uid, and its guardian stays root under its own type. `cli -k` itself was not run on a target.

**Fix B: a launcher outside sshd and the operator.** A type `codelab_launch_t` alone may switch into `codelab_cli_t`,
and the operator keeps `settypeid` for the server only (`policy/step4-launcher.pol`, used instead of `operator.pol`):
```sh
secpolcompile -o out/step4.bin policy/system-standin.pol policy/step3.pol policy/step4-launcher.pol && echo compiled
```
```
compiled
```
Verified: the compile only. Not verified: who starts the launcher on a target. It must be started by something that
neither sshd nor the operator can reach (the boot script, or a supervisor such as SLM under its own type), and the
operator can then no longer start or debug the client with `on -T`.

**Fix C: derive_type and secpol_transition_type().** The client starts as `codelab_cli_t`, which holds only
root-only setup abilities, and moves itself into a derived run type that only it can reach (`policy/step4-derive.pol`,
used instead of `step3.pol`):
```
derive_type codelab_cli_t run codelab_cli_t__run;
allow codelab_cli_t self:ability {
    channel_connect:codelab_chan_t
    settypeid:codelab_cli_t__run     # secpol_transition_type() needs settypeid for the target type
    prot_exec
    map_fixed
};
allow codelab_cli_t__run self:ability { setuid:2002 setgid:2002 };          # root-only
allow codelab_cli_t__run self:ability { nonroot channel_connect:codelab_chan_t };
```
`cli -t run` calls `secpol_transition_type(NULL, "run", 0)` before it drops root.
```sh
secpolcompile -o out/step4.bin policy/system-standin.pol policy/step4-derive.pol policy/operator.pol && echo compiled
```
```
compiled
```
Our reading of why it passes: the operator may switch into `codelab_cli_t`, whose non-root part is empty, and
`codelab_cli_t__run` is reachable only through `codelab_cli_t`'s root-only `settypeid`; a non-root `codelab_cli_t`
cannot become root again. Verified: the compile. Not verified: running it on a target (that the transition succeeds
and the client reconnects after its drop). VitalLoop lists this fix as not yet tried on the target.

**Fix D: gain_priv, the compiler's escape hatch.** You can declare that the operator type may gain the ability by
switching type (`policy/step4-gainpriv.pol`: `gain_priv:channel_connect` on `user_root_t`):
```sh
secpolcompile -o out/step4.bin policy/system-standin.pol policy/step3.pol policy/operator.pol policy/step4-gainpriv.pol && echo compiled
```
```
compiled
```
`sshd_t`'s own non-root part stays unchanged (adding the same `gain_priv` to `sshd_t` earns
`warning: type sshd_t has unneeded gain_priv abilities: channel_connect`). It is an explicit "this escalation is
intended", not a fix: the reference says "The need for gain_priv can be a sign that there is a potential for
improvement" and suggests starting such a child through `secpollaunch` instead (we did not try `secpollaunch`).

**Fix E: take setuid:0 out of the operator's non-root part.**
```sh
sed 's/^    setuid:0$/    # setuid:0/' policy/system-standin.pol > out/standin-no-setuid0.pol && secpolcompile -o out/step4.bin out/standin-no-setuid0.pol policy/step3.pol policy/operator.pol && echo compiled
```
```
compiled
```
With no way back to root, a non-root operator process can no longer reach the root-only `settypeid`, and step 3
compiles with no change to `sshd_t` or `user_root_t`. Verified: the compile (VitalLoop checked the same against its
full policy). Not verified: what on a target needs a non-root operator process to become root again;
`secpolgenerate` recorded `setuid:0` there, so something did. Find out before you remove it.

(Aside: with the two `default_rules` lines removed from the stand-in, even step 2 fails the check, with
`pathspace:  non-root` for `settypeid:codelab_srv_t`:
`grep -v default_rules policy/system-standin.pol > out/no-defaults.pol && secpolcompile -o out/x.bin out/no-defaults.pol policy/step2.pol policy/operator.pol`.
We did not dig into why; keep the `default_rules` lines your generated policy starts with.)

## 5. Ranges: xprocess_query takes uids, signal takes signal numbers, setgroups is setgid (5 min)
`cli -s <pid>` runs as root and does what a watchdog does to a server that dropped root: it reads the server's CPU
time (`clock_getcpuclockid()` and `clock_gettime()`) and sends it `SIGTERM`. Root does not bypass a policy: the
server is uid 2001, so both calls cross a uid boundary, and the SDP abilities table
(`.../com.qnx.doc.security.system/topic/manual/abilities.html` in the SDP help) lists:

| Ability | Controls | Subrange |
|---|---|---|
| `xprocess_query` | `clock_gettime()`, `ClockTime()`, `ConnectFlags()`, `TimerInfo()` about another process; reading `/proc/pid/*` (except `as`) of a process of a different user ID | **Allowable user IDs** |
| `signal` | `kill()`, `sigqueue()`, `SignalKill()` to a process with a different real or effective user ID | **Allowable signals** |
| `setgid` | `setgid()`, `setegid()`, `setregid()`, and "change or delete its supplementary group IDs by calling setgroups()" | Allowable group IDs |

So the client gets `xprocess_query:2001` (the uid it may look into) and `signal:15` (the signal it may send), as
root-only abilities (`policy/step5.pol`):
```sh
secpolcompile -o out/step5.bin policy/system-standin.pol policy/step2.pol policy/step5.pol policy/operator.pol && echo compiled
```
```
compiled
```
The compiler does not know which number means what. Write the uid where the signal goes and it still compiles:
```sh
sed 's/signal:15 /signal:2001 /' policy/step5.pol > out/step5-wrong.pol && secpolcompile -o out/step5.bin policy/system-standin.pol policy/step2.pol out/step5-wrong.pol policy/operator.pol && echo compiled
```
```
compiled
```
Make the block `nonroot` and the superset rule of step 4 returns, for both abilities:
```sh
sed 's/^allow codelab_cli_t self:ability {$/&\n    nonroot/' policy/step5.pol > out/step5-nonroot.pol && secpolcompile -o out/step5.bin policy/system-standin.pol policy/step2.pol out/step5-nonroot.pol policy/operator.pol
```
```
error: type 'user_root_t' cannot be granted ability 'settypeid:codelab_cli_t' as it would gain abilities:
    signal:  non-root
    xprocess_query:  non-root
1 error, 0 warnings
```
Two VitalLoop findings on a secured target ([`../findings.md`](../findings.md)), which `srv` and `cli` reproduce in
small:
- A server-monitor (root, its own type) could no longer find or kill a hung pump once the pump ran as uid 1007:
  finding a process and signalling it across a uid needs `xprocess_query:1007` and `signal`. A guardian that dropped
  root likewise could not look up its clients of other uids without `xprocess_query` for those uids.
- `setgroups(0, NULL)` before setgid/setuid made every device process refuse to start: the `setgid` ability governs
  `setgroups()` too, and the policy granted each process only its own gid. Granting gid 0 to clear root's groups
  would have let the process `setgid(0)`. So `srv` and `cli` treat `setgroups()` as best effort and print
  `(supplementary groups kept)` if it is refused, while `setgid()` and `setuid()` stay fail-closed.

## 6. Optional, on a target: watch the kernel refuse (20 min) - not run here
Not run for this codelab (the QEMU host was busy); the commands follow the SDP's `mkqnximage` documentation
(`--run`, `--getip` and QEMU networking as described there), and the outcomes below are what the code and the policy
predict, not recorded output. A secured image needs a policy for its
whole system, not only for these programs, so you first let `secpolgenerate` write one for your image.

Work in an empty directory (`mkqnximage` creates `local/` and `output/` where it runs):
```sh
mkdir -p ~/codelab-vm && cd ~/codelab-vm
CL=<path to this folder>
# 1. A base policy: boot with policy generation, log in over ssh, use the image as usual, fetch the policy.
mkqnximage --type=qemu --arch=x86_64 --ssh-ident=$HOME/.ssh/id_ed25519.pub --secpol=open --run=-h
IP=$(mkqnximage --getip)
#    (log in with ssh root@$IP and do what the image normally does, then:)
echo 'get /dev/secpolgenerate/policy base.pol' | sftp -b - root@$IP
grep -n -A8 'Rules for type user_root_t' base.pol      # does the non-root part hold setuid:0? (step 4)
# 2. The secured image: base + the codelab, procnto -P39 so that priority 40 is privileged.
echo 'PROC_OPTIONS=-P39' > local/snippets/options.custom
cat base.pol $CL/policy/step2.pol $CL/policy/step5.pol $CL/policy/operator.pol > full.pol
mkqnximage --type=qemu --arch=x86_64 --ssh-ident=$HOME/.ssh/id_ed25519.pub --secpol=secure --policy=$PWD/full.pol --build --run=-h
scp $CL/out/srv $CL/out/cli root@$(mkqnximage --getip):/data/
```
On the host, the same concatenation with the stand-in in place of `base.pol` compiles
(`cat policy/system-standin.pol policy/step2.pol policy/step5.pol policy/operator.pol > out/full.pol && secpolcompile -o out/full.bin out/full.pol`
prints nothing). If `secpolcompile` rejects your `full.pol` with the step 4 error, your base gives the operator a
path into the codelab types: apply one of the fixes.

Then, in the operator's root shell on the target:
```sh
on -T codelab_srv_t /data/srv &          # prints its pid; drops to uid 2001
pidin -f an_ | grep codelab              # pid, name and security type of each process
on -T codelab_cli_t /data/cli            # step 3's trap
on -T codelab_cli_t /data/cli -k         # Fix A: open first
on -T codelab_cli_t /data/cli -s <pid>   # step 5
cat /dev/codelab                         # the operator itself
```
What to look for (predicted, not observed):
- `srv` reports priority 40 and the drop to uid 2001, and probably `setgroups: ... (supplementary groups kept)`;
  without `priority:40` in the policy it would report the priority error and carry on at its default priority.
- `cli` reads the line as root, then fails on its second open as uid 2002 (`EPERM`): step 2's policy has no `nonroot`
  block. With `-k` it reads again as uid 2002 from the descriptor it opened as root.
- `cli -s` prints the server's CPU time and stops it; with `step5.pol` left out of `full.pol`, both calls fail with
  `EPERM` although `cli` is root.
- `cat /dev/codelab` from the operator's root shell is refused: `user_root_t` has no `channel_connect:codelab_chan_t`.
  Root opens only what the policy lists.

To try step 3 or Fix C instead, rebuild with `step3.pol` or `step4-derive.pol` in place of `step2.pol` and run
`cli` or `cli -t run`; rebuild with `--build`, which recompiles the policy. If your image includes
`secpolmonitor`, VitalLoop ran it in the operator shell as `secpolmonitor -O -a -r`: each line is a check that failed,
in the form `error: <path> (pid:<pid>) type <type> lacks ability <ABILITY>(<range>) as root`.

## Clean up
```sh
rm -rf out
```

## What you did
- Gave each process its own type and each channel its own type, so even root opens only what the policy lists.
- Dropped root after setup with `setuid`/`setgid` ranges that name one uid, so neither process can become root again.
- Learned that the policy applies to root only unless a block says `nonroot`, and to keep that block as small as the
  code after the drop needs.
- Read the superset error as a warning about who else would gain your ability, not as a to-do list, and kept sshd out:
  an empty non-root part (do the work as root and keep it), a separate launcher, a derived run type, or no way back to
  root for the operator.
- Wrote `xprocess_query` ranges as uids and `signal` ranges as signal numbers, which the compiler does not check for
  you.

References in the SDP help (`~/qnx800/target/qnx/usr/help/eclipse/plugins/com.qnx.doc.security.system/topic/manual/`):
`secpol_language.html` (nonroot, derived types, gain_priv), `abilities.html` (ranges), `mkqnximage_secpol.html`
(secured images and `secpolgenerate`).
