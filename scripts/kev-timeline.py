#!/usr/bin/env python3
"""Turn a QNX kernel event trace (tracelogger .kev) into the per-thread RUNNING intervals web/sched.html draws.

  scripts/kev-timeline.py docs/qnx-runs/trace-cpu-hog-plan.kev -o docs/media/trace-cpu-hog-plan.json
  scripts/kev-timeline.py --text decoded.txt -o out.json      (a traceprinter output decoded elsewhere)

The .kev is decoded with the SDP's host traceprinter (source ~/qnx800/qnxsdp-env.sh). Everything in the JSON is read
from the trace itself, except the priority plan of the build (qnx/common.hpp), which fast-mode events do not carry:
it is passed in by --plan and stored apart, marked as such.

Running intervals: a thread runs on a CPU from its THRUNNING event until the next THRUNNING on that CPU or its own next
state change (READY, RECEIVE, REPLY, ...), whichever comes first. Process roles come from the binary names and from
SLM's own slog line naming the component it saw die (vl-controller = the primary in the SLM configuration).
"""
import argparse, json, os, re, shutil, subprocess, sys

EV = re.compile(r'^t:0x([0-9a-f]+) CPU:(\d+) (\w+)\s+:(\w+)\s*(.*)$')
PT = re.compile(r'pid:(\d+) tid:(\d+)')
NOT_STATE = {'THRUNNING', 'THCREATE', 'THDESTROY'}   # thread events that do not take the thread off the CPU


def decode(kev):
    tp = shutil.which('traceprinter')
    if not tp:
        cand = os.path.expanduser('~/qnx800/host/linux/x86_64/usr/bin/traceprinter')
        tp = cand if os.path.exists(cand) else None
    if not tp:
        sys.exit('traceprinter not found: source ~/qnx800/qnxsdp-env.sh first, or decode elsewhere and pass --text')
    if not os.environ.get('QNX_HOST'):   # the SDP's host tools need it; without it traceprinter fails on its own
        sys.exit('traceprinter needs QNX_HOST: source ~/qnx800/qnxsdp-env.sh first, or decode elsewhere and pass --text')
    r = subprocess.run([tp, '-f', kev], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f'traceprinter failed ({r.returncode}): {r.stderr.strip()[:300]}; source ~/qnx800/qnxsdp-env.sh first, or decode elsewhere and pass --text')
    return r.stdout


def parse(text):
    header, events, cur = {}, [], None
    for line in text.splitlines():
        m = re.match(r'^\s*(TRACE_\w+):: (.*)$', line)
        if m:
            header[m.group(1)] = m.group(2).strip(); continue
        m = EV.match(line)
        if m:
            cur = {'t': int(m.group(1), 16), 'cpu': int(m.group(2)), 'cls': m.group(3), 'ev': m.group(4), 'rest': m.group(5), 'more': {}}
            events.append(cur); continue
        m = re.match(r'^\s+(\w+):(.*)$', line)
        if m and cur is not None:                     # continuation lines of PROCCREATE_NAME / PROCTHREAD_NAME
            cur['more'][m.group(1)] = m.group(2).strip()
    return header, events


def build(header, events, plan, note):
    hz = int(header['TRACE_CYCLES_PER_SEC'])
    t0 = events[0]['t']
    sec = lambda t: round((t - t0) / hz, 6)
    names, tnames, procs = {}, {}, {}
    for e in events:
        if e['ev'] == 'PROCCREATE_NAME' and 'pid' in e['more']:
            names[int(e['more']['pid'])] = e['more'].get('name', '')
        elif e['ev'] == 'PROCTHREAD_NAME' and 'pid' in e['more']:
            tnames[(int(e['more']['pid']), int(e['more']['tid']))] = e['more'].get('name', '')

    # SLM's slog line naming the component that died, and the signal
    deaths = []
    for e in events:
        m = re.search(r"slm: Component '([^']+)' \(pid (\d+)\) terminated by uncaught signal (\d+)", e['rest'])
        if m:
            deaths.append({'t': sec(e['t']), 'component': m.group(1), 'pid': int(m.group(2)), 'signal': int(m.group(3)), 'slog': e['rest'].split('FA ', 1)[-1]})
    destroyed = {int(m.group(1)): sec(e['t']) for e in events if e['ev'] == 'PROCDESTROY' for m in [re.search(r' pid:(\d+)', e['rest'])] if m}
    created = [(sec(e['t']), int(m.group(1)), int(m.group(2))) for e in events if e['ev'] == 'PROCCREATE'
               for m in [re.search(r'ppid:(\d+) pid:(\d+)', e['rest'])] if m]

    # roles: the primary is the pid SLM reports as component 'vl-controller' (the SLM configuration's name for the
    # primary; the fallback is 'vl-fallback'); a vl-controller SLM creates after that death is the restarted primary
    killed = {d['pid'] for d in deaths if d['component'] == 'vl-controller'}
    def role(pid):
        n = names.get(pid, '')
        if pid == 1: return 'kernel'
        if n.endswith('/vl-patient-pulse'): return 'patient'
        if n.endswith('/vl-guardian'): return 'guardian'
        if n.endswith('/vl-pump'): return 'pump'
        if n.endswith('/vl-monitor'): return 'monitor'
        if n.endswith('/vl-controller'):
            if pid in killed: return 'primary'
            if any(c[2] == pid and any(c[0] > d['t'] for d in deaths) for c in created): return 'primary-restarted'
            return 'fallback'
        if n.endswith('/tracelogger'): return 'tracelogger'
        if n.endswith('/slm'): return 'slm'
        return 'other'

    running, ivs = {}, []                          # cpu -> (pid, tid, start)
    def close(cpu, t):
        r = running.pop(cpu, None)
        if r and t > r[2]: ivs.append((r[0], r[1], cpu, r[2], t))
    dispatches, oncpu, signals, sends = {}, {}, [], []
    for e in events:
        if e['cls'] == 'COMM' and e['cpu'] in oncpu:
            # the sender is the thread on that CPU (the last THRUNNING there); the event names the receiving pid
            spid, stid = oncpu[e['cpu']]
            m = re.search(r'si_signo:(\d+) si_code:(-?\d+)', e['rest'])
            if e['ev'] == 'SIGNAL' and m:
                signals.append({'t': sec(e['t']), 'signo': int(m.group(1)), 'code': int(m.group(2)), 'sender_pid': spid,
                                'sender_tid': stid, 'sender': names.get(spid, ''), 'sender_thread_role': role(spid)})
            m = re.search(r' pid:(\d+)', e['rest'])
            if e['ev'] in ('SND_MESSAGE', 'SND_PULSE', 'SND_PULSE_EXE', 'SND_PULSE_DIS') and m and role(spid) not in ('other', 'kernel') \
                    and role(int(m.group(1))) not in ('other', 'kernel'):
                sends.append((e['t'], spid, int(m.group(1)), 'msg' if e['ev'] == 'SND_MESSAGE' else 'pulse'))
        if e['cls'] != 'THREAD': continue
        m = PT.search(e['rest'])
        if not m: continue
        pid, tid, cpu, t = int(m.group(1)), int(m.group(2)), e['cpu'], e['t']
        if e['ev'] == 'THRUNNING':
            close(cpu, t); running[cpu] = (pid, tid, t); oncpu[cpu] = (pid, tid)
            dispatches.setdefault(pid, []).append(t)
        elif e['ev'] not in NOT_STATE:
            r = running.get(cpu)
            if r and r[0] == pid and r[1] == tid: close(cpu, t)
    for cpu in list(running): close(cpu, events[-1]['t'])

    pids = sorted({i[0] for i in ivs})
    idx = {p: k for k, p in enumerate(pids)}
    end = sec(events[-1]['t'])
    nsec = int(end) if end - int(end) < .05 else int(end) + 1

    # CPU share per process per second (idle = procnto's idle thread, pid 1 tid 1)
    def key(pid, tid):
        return 'idle' if (pid, tid) == (1, 1) else names.get(pid, str(pid)).rsplit('/', 1)[-1] + ('' if role(pid) not in ('primary', 'primary-restarted', 'fallback') else ' (' + role(pid) + ')')
    share = [dict() for _ in range(nsec)]
    for pid, tid, cpu, a, b in ivs:
        a, b = (a - t0) / hz, (b - t0) / hz
        s = int(a)
        while s < nsec and s < b:
            ov = min(b, s + 1) - max(a, s)
            if ov > 0: share[s][key(pid, tid)] = share[s].get(key(pid, tid), 0) + ov
            s += 1
    cpus = int(header.get('TRACE_CPU_NUM', '1'))
    per_second = [{'from': s, 'to': s + 1, 'share': {k: round(v / cpus, 4) for k, v in sorted(d.items(), key=lambda kv: -kv[1]) if v / cpus >= .0005}}
                  for s, d in enumerate(share)]

    # the runaway's spin: its longest stretch where it is the only non-idle-priority work, measured as the window from
    # the start of its first interval >= 5 ms to the end of its last interval before it died
    prim = [i for i in ivs if role(i[0]) == 'primary']
    spin = None
    if prim:
        long_ = [i for i in prim if (i[4] - i[3]) / hz >= .005]
        if long_:
            a, b = long_[0][3], prim[-1][4]
            cnt = lambda r: len({(i[0], i[3]) for i in ivs if role(i[0]) == r and a <= i[3] <= b})
            spin = {'from': sec(a), 'to': sec(b), 'primary_cpu_s': round(sum(min(i[4], b) - max(i[3], a) for i in prim if i[4] > a and i[3] < b) / hz, 4),
                    'dispatches_in_window': {r: len([t for p, ts in dispatches.items() if role(p) == r for t in ts if a <= t <= b])
                                             for r in ('guardian', 'patient', 'pump', 'fallback', 'monitor')},
                    'note': 'from the start of the primary\'s first RUNNING interval of 5 ms or more to the end of its last one'}

    return {
        'source': note['source'], 'decoded_with': 'traceprinter (QNX SDP 8.0 host tool) -f <kev>',
        'header': {k: header[k] for k in ('TRACE_DATE', 'TRACE_BOOT_DATE', 'TRACE_CYCLES_PER_SEC', 'TRACE_CPU_NUM', 'TRACE_SYS_RELEASE',
                                           'TRACE_SYS_VERSION', 'TRACE_MACHINE', 'TRACE_TRACELOGGER_ARGS') if k in header},
        'events': len(events), 'thrunning_events': sum(len(v) for v in dispatches.values()),
        't0_cycles': t0, 'duration_s': end,
        'processes': [{'i': idx[p], 'pid': p, 'name': names.get(p, ''), 'role': role(p),
                       'threads': {str(t): n for (pp, t), n in sorted(tnames.items()) if pp == p and t in {i[1] for i in ivs if i[0] == p}},
                       'dispatches': len(dispatches.get(p, [])),
                       'prio_plan': plan.get(role(p))} for p in pids],
        'prio_plan_source': note['plan'],
        'signals': signals, 'deaths': deaths, 'destroyed': {str(k): v for k, v in destroyed.items()},
        'created': [{'t': t, 'ppid': pp, 'pid': p, 'name': names.get(p, '')} for t, pp, p in created],
        'spin': spin, 'per_second': per_second,
        'dispatches_per_second': {r: [len([t for p, ts in dispatches.items() if role(p) == r for t in ts if k <= (t - t0) / hz < k + 1]) for k in range(nsec)]
                                  for r in ('patient', 'pump', 'guardian', 'fallback', 'primary', 'primary-restarted', 'monitor')},
        'send_fields': ['us', 'from process index', 'to process index', 'msg | pulse'],
        'sends': [[round((t - t0) * 1e6 / hz), idx[a], idx[b], k] for t, a, b, k in sends if a in idx and b in idx],
        'interval_fields': ['process index', 'tid', 'cpu', 'start us', 'end us'],
        'intervals': [[idx[p], tid, cpu, round((a - t0) * 1e6 / hz), round((b - t0) * 1e6 / hz)] for p, tid, cpu, a, b in ivs],
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('kev', nargs='?'); ap.add_argument('--text'); ap.add_argument('-o', '--out', required=True)
    ap.add_argument('--plan', default='patient=50,pump=45,guardian=40,primary=10,primary-restarted=10',
                    help='role=priority pairs of the build that was traced (fast-mode events carry no priority)')
    ap.add_argument('--plan-source', default='qnx/common.hpp at commit fdb97eb (the commit that added this trace): '
                    'patient 50, pump 45, guardian 40 (FIFO), primary 10 (RR; the runaway spins at FIFO 10). '
                    'The fallback\'s priority changed from 18 to 39 in that same commit, so the trace cannot say which it ran at.')
    a = ap.parse_args()
    if not a.kev and not a.text: ap.error('give a .kev or --text')
    text = open(a.text).read() if a.text else decode(a.kev)
    header, events = parse(text)
    plan = {k: int(v) for k, v in (kv.split('=') for kv in a.plan.split(',') if kv)}
    out = build(header, events, plan, {'source': a.kev or a.text, 'plan': a.plan_source})
    with open(a.out, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print(f"{a.out}: {len(out['intervals'])} intervals, {out['duration_s']:.3f} s, {os.path.getsize(a.out)} bytes")
    for s in out['per_second']:
        print(f"  {s['from']}-{s['to']} s  " + '  '.join(f"{k} {v*100:.0f}%" for k, v in s['share'].items() if v >= .01))
    if out['spin']: print('  spin', json.dumps(out['spin']))
    for d in out['deaths']: print('  death', json.dumps(d))
    for d in out['signals']: print('  signal', json.dumps(d))
    print('  sends between VitalLoop processes:', len(out['sends']))


if __name__ == '__main__':
    main()
