# Hardening: QNX's integrator security checklist

QNX's OS 8.0 System Security Guide includes a 14-item [security checklist for system integrators](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.security.system/topic/manual/integrator_checklist.html). We checked the secured QEMU image against it while that image was running the operating-room stack (`vitalloop-or-secpol.slm.xml`). Every check was read-only.

The commands and their output for each item are in [qnx-runs/hardening.txt](qnx-runs/hardening.txt).

**Result: 6 met, 4 partly met, 4 not met.**

| # | Checklist item | Verdict | Evidence, in short |
|---|---|---|---|
| 1 | Security policies control privileges | met | `secpolpush` at boot; `secpol -Q` shows the policy is immutable; each type ends in a locked `EOL deny` |
| 2 | One policy type per service | partly | Every service and component has its own type, except `slm`, which inherits the operator's `user_root_t` |
| 3 | One uid/gid per service | partly | The 9 unprivileged components have unique uids (gid = uid). The guardian, server-monitor and the bench's patient and arm run as root. uids 1001-1006 are also login accounts |
| 4 | No default or shared remote-access passwords | **not met** | Root logs in with a key only, but keyboard-interactive login through PAM is on, and `qnxuser`/`user1..6` have mkqnximage's default passwords (the password is the user name). The ssh host keys are pre-generated and the same in every image |
| 5 | Secure boot | **not met** | QEMU loads `ifs.bin` directly with `-kernel`, and `/system` is plain qnx6 (`OPT_QTD='no'`) |
| 6 | ASLR enabled | met | `procnto -mr`, and load addresses change on every run. All 15 binaries are PIE, full RELRO and stack-protected |
| 7 | Restrictive umask at boot | met | `umask 022` at the top of `startup.sh` |
| 8 | Least-access POSIX permissions | partly | `/proc` files are 0000; shadow, ssh keys, core dumps and slog2 buffers are locked down. The binaries and SLM configs are owned by `qnxuser` with group write, including the root-run `vl-guardian`. `/dev/pump0` is 0666, so only the policy guards it |
| 9 | No unneeded setuid | met | 7 setuid files, all stock QNX programs (`su`, `passwd`, `ping`, ...). None are VitalLoop's |
| 10 | Secure mount points (`nosuid`, `trusted`) | partly | The IFS is read-only and trusted, and `/dev/shmem` is noexec. `/data`, `/system` and `/boot` have no `nosuid`, and `/tmp` (on `/data`) is executable |
| 11 | No unioned filesystems | met | `/proc/mount` shows one server per mount point |
| 12 | `procnto -d 0777 -u 0777` | met | Exactly these options. Even root's shell cannot query the uid 1001-1011 processes |
| 13 | No qconn in production | **not met** | `qconn` listens on `*:8000`. It is contained (pf drops that port, `qconn_t` cannot spawn), but it ships |
| 14 | Pathtrust enabled | **not met** | No `-qt`, `OPT_PATHTRUST='no'`, and every type is granted `UNTRUSTED_EXEC` |

## What is not met, and what it would take

- **4. Remote access.** Set `KbdInteractiveAuthentication no` in the image's `sshd_config`, or set `AuthenticationMethods publickey`. Remove the demo accounts `qnxuser` and `user1..6` from `OPT_USERS`, or give each device its own strong passwords. Generate ssh host keys on first boot instead of pre-generating them (`OPT_SSHD_PREGEN='no'`). Set `PermitUserEnvironment no`. We did not attempt a password login, so we have not proven that one succeeds. The PAM session step may refuse it, because the policy does not define the types `pam_secpol_users` assigns. The configuration should not depend on that.
- **5. Secure boot.** This needs a signed IFS checked by a verified boot chain. QEMU's `-kernel` path cannot provide one, so it would need target hardware (or UEFI secure boot with QNX's signed-image tooling). `/system` would also need to be on QTD (`OPT_QTD='yes'`) so its integrity is checked at mount time. We consider this out of reach on the QEMU target.
- **13. qconn.** mkqnximage starts qconn unconditionally (`inputs/startup.sh` line 127). Removing it takes a local `startup.sh` override or dropping `bin/qconn` from the system image, plus removing `qconn_t` from the policy.
- **14. Pathtrust.** Start procnto with `-qt` and remove `UNTRUSTED_EXEC` from the types in `policy/vitalloop.pol`. The VitalLoop binaries must first move from `/data` to a filesystem mounted `trusted` and read-only. This change touches the whole deploy path, so it would need a full re-run of the secured scenario suite.

## Partly met, and the cheap fixes

- **2.** Start `slm` with `on -T vl_slm_t` (the policy already declares this type) instead of from the root shell.
- **3.** Give the components uids that no login account uses. Root for the guardian is a deliberate choice, and its type limits what it can do (item 1). The bench's patient and arm would not exist on a real device.
- **8.** Deploy the binaries and SLM configs as `root:root 0555/0444`, make `/dev/pump0` 0600, and use umask 027 for the logs.
- **10.** Mount `/data` with `nosuid` (and `noexec` once the binaries live elsewhere), and mount `/system` with `nosuid`.

Beyond the checklist, two smaller gaps: the binaries are not built with `_FORTIFY_SOURCE` (there are no `__*_chk` imports), and stack executability was not assessed, because the QNX toolchain emits no `PT_GNU_STACK` header.

## After the hardened image

These fixes are in the source but not yet in a recorded run. The table above still describes the image that was checked. None of them changes what the device does: the stack, the policy and the SLM configs are the same.

| # | Fix | Where | Expected verdict |
|---|---|---|---|
| 4 | sshd allows public keys only (`KbdInteractiveAuthentication no`, `AuthenticationMethods publickey`, `PasswordAuthentication no` as before), so PAM never checks a password. `qnxuser` and `user1..6` are gone (`--users=root`). Root gets a random password on every build, and `rootish` is locked (`*`). Host keys are made on first boot (`--sshd-pregen=no`) | `VL_HARDEN=1 scripts/build-image.sh` | met |
| 13 | qconn is neither started (its line is removed from `startup.sh`) nor shipped (`bin/qconn` is removed from `system.build`) | `VL_HARDEN=1 scripts/build-image.sh` | met |
| 8 | Deploy hands `/data/vitalloop` (and `/data/qtd`) to `root:root` with no group or other write: binaries 0755, data 0644, SLM configs 0600. `/dev/pump0` is attached 0600 | `scripts/deploy-qnx.sh`, `qnx/vl_pump.cpp` | met, except that logs are still 0644 (see below) |
| 10 | `/data` is mounted `nosuid` (`--secure-data=nosuid`), and so are `/system` and `/boot` | `VL_HARDEN=1 scripts/build-image.sh` | met for `nosuid`. `/data` (and `/tmp` on it) stays executable while the binaries live there |
| 3 | A side effect of item 4: uids 1001-1006 are no longer login accounts | `VL_HARDEN=1` | the only gap left is the root-run components |

How `VL_HARDEN=1` works: mkqnximage has no option for the sshd settings or for qconn, and a second entry for a file in `system.build` is an error ("Entry redefined"). So `build-image.sh` registers itself as mkqnximage's `GENERATE_SCRIPT` hook in `local/snippets/options.custom`. mkqnximage then calls it with `postgen` after it generates `output/build/` and before it builds the IFS and partitions. The hook edits `system.build`, `startup.sh`, `mount_fs.sh` and `shadow`. mkqnximage ignores the hook's exit status, so `build-image.sh` re-checks the edits after the build and fails if any is missing. mkqnximage keeps the options in `local/options`, so build the hardened image in a new directory. `../qnx-vm-secure` stays as it was recorded.

Not changed, on purpose: `PermitUserEnvironment` stays `yes`, because root's `PATH` over ssh comes from `/data/home/root/.ssh/environment`, and deploy and the tests run commands such as `slay` and `pfctl` through it. The logs stay 0644, because a stricter umask on slm would also apply to what the components create. `qconn_t` stays in the policy (unused).

**Pathtrust (item 14) stays off by default.** To turn it on, build with `VL_PATHTRUST=1` (procnto `-qt`) and deploy with `VL_QTD=1`. `VL_QTD=1` puts every VitalLoop binary, slm and their libraries in an ed448-signed QTD container, which fs-qtd verifies at mount time. The container is mounted read-only and `trusted` on `/data/vlsigned`, and slm runs from it as `vl_slm_t` (the commands are in [BUILD.md](BUILD.md)). It is not the default for three reasons:
- The default deploy runs the binaries from `/data`, which is not trusted. With `-qt` alone, nothing would start.
- The QTD flow is a separate deploy path. Only one full fault run has used it ([secure-qtd-all-faults.txt](qnx-runs/secure-qtd-all-faults.txt)), and the scenario suite has never run on it.
- On that image, an unsigned copy of `vl-controller` on `/data` still started ([qtd-signed-binaries.txt](qnx-runs/qtd-signed-binaries.txt)). The likely cause is `allow default_rules self:ability { nonroot untrusted_exec };` in `policy/vitalloop.pol`. If `default_rules` applies to every type, it explains why item 14 found `UNTRUSTED_EXEC` on `vl_guardian_t`. In that case pathtrust protects nothing until that grant is removed. The protection there comes from the signature and the read-only mount instead.

### Build, deploy, re-run

On the host (after the recording; nothing here touches `../qnx-vm-secure`):

```sh
source ~/qnx800/qnxsdp-env.sh
scripts/build-qnx.sh <pulse qnx install>                        # rebuilds vl-pump (/dev/pump0 0600)
VL_HARDEN=1 EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh ../qnx-vm-hardened ../qnx-vm-key.pub
grep -c qconn ../qnx-vm-hardened/output/build/startup.sh ../qnx-vm-hardened/output/build/system.build   # 0 and 0
grep -E 'nosuid' ../qnx-vm-hardened/output/build/mount_fs.sh                                             # /boot, /system (x2), /data
CPUS=1 scripts/run-qemu.sh ../qnx-vm-hardened &
VL_PF=1 SLM_CONFIG=vitalloop-or-secpol.slm.xml scripts/deploy-qnx.sh ../qnx-vm-key <pulse data>
```

The first boot generates the RSA and ed25519 host keys, which takes a few extra seconds before sshd answers. If sshd never comes up (no keys in `/data/var/ssh`, see `output/serial.log`), rebuild with `EXTRA_OPTS="... --sshd-pregen=yes"`. That keeps every other fix.

Then re-run the checklist commands from [qnx-runs/hardening.txt](qnx-runs/hardening.txt). Where an item's output should change, here is the new command and the expected output:

```sh
R="ssh -i ../qnx-vm-key -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -p 2222 root@127.0.0.1"
# 4. Remote access: only publickey is offered, to every user
for u in root qnxuser user1 rootish; do ssh -o PubkeyAuthentication=no -o BatchMode=yes -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null -p 2222 $u@127.0.0.1 true; done      # each: Permission denied (publickey).
$R "/system/bin/sshd -T -f /system/etc/ssh/sshd_config | grep -Ei '^(passwordauthentication|kbdinteractiveauthentication|authenticationmethods|permitrootlogin|usepam) '"
                                     # no / no / publickey / prohibit-password / yes
$R "grep -cE '^(qnxuser|user[1-6]):' /etc/passwd; awk -F: '{print \$1, (\$2==\"*\" ? \"locked\" : \"hash\")}' /etc/shadow"
                                     # 0; root hash, rootish locked
$R 'ls -l /data/var/ssh'              # keys dated at first boot, owner 47
ssh-keyscan -t ed25519 -p 2222 127.0.0.1 2>/dev/null | ssh-keygen -lf -; ssh-keygen -lf ../qnx-vm-hardened/local/misc_files/ssh_host_ed25519_key.pub
                                     # two different fingerprints: the key in use is not the one on the build host
# 13. qconn
$R 'pidin arg | grep -c qconn; ls /system/bin/qconn; sockstat -l | grep -c 8000'   # 0; No such file; 0
# 8. Permissions
$R 'ls -l /data/vitalloop /data/vitalloop/bin /data/vitalloop/lib /dev/pump0'
                                     # root root everywhere; bin -rwxr-xr-x; *.slm.xml -rw-------; crw------- /dev/pump0
$R 'find /data/vitalloop ! -user root -o -perm -0020 -o -perm -0002 | grep -v /log/'   # nothing
#    the policy, not DAC, still refuses a controller (EPERM, not EACCES): deploy with SLM_CONFIG=vitalloop-secpol.slm.xml, then
curl -s -X POST -H "X-Bench-Token: $(cat ../vl-bench-token)" 'http://localhost:8080/cmd?fault=rogue'
$R 'sleep 5; grep -h "open of /dev/pump0" /data/vitalloop/log/*.log'   # ... refused by the kernel (Operation not permitted)
# 10. Mount points
$R 'df -g /data /system /boot | grep -E "^/|Flags"; ls -ld /tmp'      # nosuid on all three
# 3. The components' uids are no longer login accounts
$R 'ls -ld /proc/[0-9]* | awk "{print \$3}" | sort | uniq -c'           # 1001..1009 numeric, no user1..user6
```

Finally, re-run the secured scenarios (`scripts/qnx-evidence.sh ../qnx-vm-key`) to confirm that the stack behaves the same. Then update the table at the top and [qnx-runs/hardening.txt](qnx-runs/hardening.txt) with the new verdicts.
