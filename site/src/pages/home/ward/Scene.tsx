// The 3D ward: two ICU bays, the same attack. Geometry is deliberately simple; every state it shows (monitor values, pump
// running or dark, guardian heartbeat, the signals and where they land) is read from the recorded frame at clock.pt.
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  CapsuleGeometry, CatmullRomCurve3, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera,
  Quaternion, QuadraticBezierCurve3, TubeGeometry, Vector3, BufferGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { count, pumpDown, silent, type Side, type Story, type Target } from './data';
import { C, drawLabel, drawMonitor, drawPump, texCanvas } from './screens';

type V3 = [number, number, number];
export type Clock = { pt: number };

// palette: paper room, ink accents; clinical colours only on screens and the few lights
const P = {
  wall: '#eef1f3', floor: '#e2e6e9', inset: '#dde2e6', panel: '#e4e9ed', white: '#f7f8f9', frame: '#e9edf0', grey: '#cdd5dc', steel: '#b8c2ca',
  dark: '#1b2631', bezel: '#202b35', mattress: '#e6ebef', blanket: '#bccbd7', skin: '#d4bba8', pillow: '#fbfcfc', amber: '#ffb020', violet: '#a57af0',
};
const TRAIL = 0.022;   // spacing of a signal's tail, in curve parameter
const AMBER = new Color(P.amber), EDGE = new Color('#9aabb8'), LED_OFF = new Color('#2b3640');

// one bay, in its own coordinates (the bed's head points to -z, against the wall)
export const BAY = { L: -2.0, R: 2.0 };
const AI = { pos: [1.2, 0, 0.62] as V3, plinth: 0.74, chip: [0.28, 0.12, 0.28] as V3 };
const AI_TOP: V3 = [AI.pos[0], AI.plinth + AI.chip[1] + 0.005, AI.pos[2]];
const GLASS = { c: [AI.pos[0], AI.plinth + 0.23, AI.pos[2]] as V3, h: [0.29, 0.23, 0.29] as V3 };
const POLE: V3 = [0.74, 0, -0.98];
const PUMP: V3 = [0.62, 1.24, -0.94], GUARD: V3 = [0.665, 1.0, -0.95], FALLB: V3 = [0.665, 0.89, -0.95];
const HIT: Record<Target, V3> = { pump: [0.62, 1.24, -0.85], guardian: [0.665, 1.0, -0.885], fallback: [0.665, 0.89, -0.885] };
const MON: V3 = [-0.94, 1.56, -1.36];
const WALL_Z = -1.62;

/** the right bay is the left one mirrored, so the two AI boxes stand side by side in the middle */
const FX = { L: 1, R: -1 };
const world = (k: 'L' | 'R', p: V3): V3 => [BAY[k] + FX[k] * p[0], p[1], p[2]];
/** where DOM callouts sit (world coordinates) */
export const ANCHORS: Record<string, V3> = {
  ai: world('L', [AI.pos[0], AI.plinth + 0.2, AI.pos[2]]),
  pump: world('L', [PUMP[0] - 0.14, PUMP[1] + 0.1, PUMP[2]]),
  guard: world('L', [GUARD[0] - 0.12, GUARD[1], GUARD[2]]),
  kernel: world('R', [GLASS.c[0] + GLASS.h[0], GLASS.c[1], GLASS.c[2] + GLASS.h[2]]),
  eperm: world('R', [GLASS.c[0], GLASS.c[1] + GLASS.h[1] + 0.08, GLASS.c[2]]),
};

function useGeo<T extends BufferGeometry>(make: () => T, deps: unknown[]) {
  const g = useMemo(make, deps);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => g.dispose(), [g]);
  return g;
}

function RBox({ s, r = 0.02, p, rot, c, rough = 0.62, metal = 0, cast = true, recv = true }: { s: V3; r?: number; p: V3; rot?: V3; c: string; rough?: number; metal?: number; cast?: boolean; recv?: boolean }) {
  const g = useGeo(() => new RoundedBoxGeometry(s[0], s[1], s[2], 3, Math.min(r, ...s.map(v => v / 2 - 1e-4))), [s.join(), r]);
  return <mesh geometry={g} position={p} rotation={rot} castShadow={cast} receiveShadow={recv}><meshStandardMaterial color={c} roughness={rough} metalness={metal} /></mesh>;
}
function Cyl({ r, h, p, c, rough = 0.5, metal = 0, rot }: { r: number; h: number; p: V3; c: string; rough?: number; metal?: number; rot?: V3 }) {
  return <mesh position={p} rotation={rot} castShadow receiveShadow><cylinderGeometry args={[r, r, h, 24]} /><meshStandardMaterial color={c} roughness={rough} metalness={metal} /></mesh>;
}

function Bed() {
  const body = useGeo(() => new CapsuleGeometry(0.17, 1.0, 6, 20), []);
  const arm = useGeo(() => new CapsuleGeometry(0.042, 0.36, 4, 12), []);
  return (
    <group>
      {/* chassis and casters */}
      <RBox s={[0.7, 0.08, 1.56]} p={[0, 0.27, 0]} c={P.grey} r={0.02} />
      <RBox s={[0.2, 0.22, 0.46]} p={[0, 0.13, 0]} c={P.steel} r={0.02} />
      {[[-0.31, -0.68], [0.31, -0.68], [-0.31, 0.68], [0.31, 0.68]].map(([x, z], i) =>
        <mesh key={i} position={[x, 0.045, z]} castShadow><sphereGeometry args={[0.045, 16, 12]} /><meshStandardMaterial color="#56636e" roughness={0.5} /></mesh>)}
      {[[-0.31, -0.68], [0.31, -0.68], [-0.31, 0.68], [0.31, 0.68]].map(([x, z], i) => <Cyl key={i} r={0.014} h={0.2} p={[x, 0.16, z]} c={P.steel} metal={0.4} />)}
      {/* deck, mattress, boards, rails */}
      <RBox s={[0.94, 0.08, 2.0]} p={[0, 0.46, 0]} c={P.frame} r={0.03} />
      <RBox s={[0.86, 0.14, 1.92]} p={[0, 0.565, 0]} c={P.mattress} r={0.06} rough={0.85} />
      <RBox s={[0.96, 0.56, 0.05]} p={[0, 0.66, -1.03]} c={P.white} r={0.025} />
      <RBox s={[0.96, 0.34, 0.05]} p={[0, 0.58, 1.03]} c={P.white} r={0.025} />
      <RBox s={[0.03, 0.1, 0.72]} p={[-0.47, 0.74, -0.45]} c={P.grey} r={0.014} />
      <RBox s={[0.03, 0.1, 0.72]} p={[0.47, 0.74, -0.45]} c={P.grey} r={0.014} />
      {/* patient */}
      <RBox s={[0.52, 0.1, 0.32]} p={[0, 0.69, -0.76]} c={P.pillow} r={0.05} rough={0.9} />
      <mesh position={[0, 0.81, -0.72]} castShadow receiveShadow><sphereGeometry args={[0.11, 32, 24]} /><meshStandardMaterial color={P.skin} roughness={0.75} /></mesh>
      <mesh geometry={body} position={[0, 0.69, 0.14]} rotation={[Math.PI / 2, 0, 0]} scale={[1.28, 1, 0.62]} castShadow receiveShadow><meshStandardMaterial color={P.blanket} roughness={0.9} /></mesh>
      <RBox s={[0.6, 0.05, 0.11]} p={[0, 0.775, -0.36]} c={P.pillow} r={0.024} rough={0.9} />
      <mesh geometry={arm} position={[0.25, 0.745, -0.22]} rotation={[Math.PI / 2, 0, 0.08]} castShadow receiveShadow><meshStandardMaterial color={P.skin} roughness={0.75} /></mesh>
    </group>
  );
}

function Room() {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[40, 30]} /><meshStandardMaterial color={P.floor} roughness={0.95} /></mesh>
      <mesh position={[0, 4, WALL_Z]} receiveShadow><planeGeometry args={[40, 8]} /><meshStandardMaterial color={P.wall} roughness={0.95} /></mesh>
      <RBox s={[40, 0.1, 0.02]} p={[0, 0.05, WALL_Z + 0.01]} c="#d6dce1" r={0.005} cast={false} />
      {([BAY.L, BAY.R]).map(x => (
        <group key={x} position={[x, 0, 0]}>
          {/* floor inset of the bay and the bed-head service panel */}
          <RBox s={[2.5, 0.24, 0.05]} p={[0.05, 1.2, WALL_Z + 0.025]} c={P.panel} r={0.02} />
          {[-0.28, -0.12, 0.38, 0.54].map(dx => <mesh key={dx} position={[dx, 1.2, WALL_Z + 0.054]}><circleGeometry args={[0.028, 24]} /><meshStandardMaterial color="#c3ccd3" roughness={0.6} /></mesh>)}
        </group>))}
    </group>
  );
}

/** a bay: bed, monitor, pump on its pole with guardian and fallback, the AI box; on the right, the kernel boundary around it */
function Bay({ k, S, clock, fonts }: { k: 'L' | 'R'; S: Story; clock: RefObject<Clock>; fonts: number }) {
  const s: Side = S[k];
  const x0 = BAY[k], fx = FX[k];   // text planes undo the mirror so they still read
  const camera = useThree(st => st.camera);
  const mon = useMemo(() => texCanvas(640, 400), []), pscr = useMemo(() => texCanvas(320, 150), []), lid = useMemo(() => texCanvas(256, 256), []);
  useEffect(() => () => { mon.tex.dispose(); pscr.tex.dispose(); lid.tex.dispose(); }, [mon, pscr, lid]);
  const lastN = useRef(-1);
  useEffect(() => { lastN.current = -1; drawLabel(lid.ctx, 'AI', '#d9e1e8', P.dark, 120); lid.tex.needsUpdate = true; }, [fonts, lid]);

  const tube = useMemo(() => new CatmullRomCurve3([[0.6, 1.07, -0.9], [0.55, 0.9, -0.74], [0.42, 0.79, -0.5], [0.28, 0.755, -0.06]].map(v => new Vector3(...v))), []);
  const tubeG = useGeo(() => new TubeGeometry(tube, 64, 0.0085, 8), [tube]);
  const feed = useGeo(() => new TubeGeometry(new CatmullRomCurve3([[0.74, 1.72, -0.98], [0.7, 1.55, -0.95], [0.63, 1.41, -0.94]].map(v => new Vector3(...v))), 24, 0.0075, 8), []);

  // the signals: a curve from the AI box to its target; on the right it ends where it meets the boundary
  const shots = useMemo(() => s.shots.map((sh, i) => {
    const a = new Vector3(...AI_TOP), b = new Vector3(...HIT[sh.target]);
    const spread = (i - (s.shots.length - 1) / 2) * 0.055;
    a.x += spread * 0.6; a.z -= spread;
    const c = a.clone().lerp(b, 0.45).add(new Vector3(spread * 2.5, 0.78, -spread * 2));
    const curve = new QuadraticBezierCurve3(a, c, b);
    let end = 1, n = new Vector3(0, 1, 0);
    if (k === 'R') {
      const inside = (p: Vector3) => Math.abs(p.x - GLASS.c[0]) <= GLASS.h[0] && Math.abs(p.y - GLASS.c[1]) <= GLASS.h[1] && Math.abs(p.z - GLASS.c[2]) <= GLASS.h[2];
      for (let u = 0; u <= 1; u += 0.002) if (!inside(curve.getPoint(u))) { end = u; break; }
      const q = curve.getPoint(end), d = [(q.x - GLASS.c[0]) / GLASS.h[0], (q.y - GLASS.c[1]) / GLASS.h[1], (q.z - GLASS.c[2]) / GLASS.h[2]];
      const ax = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs)));
      n = new Vector3(ax === 0 ? Math.sign(d[0]) : 0, ax === 1 ? Math.sign(d[1]) : 0, ax === 2 ? Math.sign(d[2]) : 0);
    }
    return { ...sh, curve, end, hit: curve.getPoint(end), q: new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), n) };
  }), [s, k]);

  const pumpLed = useRef<MeshStandardMaterial>(null), guardLed = useRef<MeshStandardMaterial>(null), aiStrip = useRef<MeshStandardMaterial>(null);
  const tubeM = useRef<MeshStandardMaterial>(null), beads = useRef<Group>(null), pulses = useRef<Group>(null), rings = useRef<Group>(null);
  const glassM = useRef<MeshStandardMaterial>(null), edgeM = useRef<MeshStandardMaterial>(null), glowM = useRef<MeshBasicMaterial>(null);
  const phase = useRef(0);

  useFrame((_, dt) => {
    const pt = clock.current!.pt, n = count(s.h, pt), f = n ? s.h[n - 1] : null;
    if (n !== lastN.current) { lastN.current = n; drawMonitor(mon.ctx, s.h, n); mon.tex.needsUpdate = true; drawPump(pscr.ctx, f); pscr.tex.needsUpdate = true; }
    const flowing = !!f && !pumpDown(f) && f.pump >= 1;
    if (pumpLed.current) { pumpLed.current.emissive.set(flowing ? C.ok : '#000'); pumpLed.current.color.set(flowing ? C.ok : LED_OFF); }
    // the guardian's light: green while it stamps every frame, amber while its stamp is late, off once silent (lag > 5 s, as labelled)
    const lag = f ? f.guardianLag || 0 : 0, led = !f || silent(f) ? null : lag <= 1 ? C.ok : P.amber;
    if (guardLed.current) { guardLed.current.emissive.set(led || '#000'); guardLed.current.color.set(led || LED_OFF); }
    if (tubeM.current) { tubeM.current.color.set(flowing ? '#d8c8f6' : '#e3e7ea'); tubeM.current.opacity = flowing ? 0.95 : 0.8; }
    // flow beads: only while the recorded pump rate is above zero
    if (flowing) phase.current = (phase.current + Math.min(dt, 0.1) * 0.32 * Math.min(Math.max(f!.pump / 130, 0.4), 1.6)) % 1;
    if (beads.current) beads.current.children.forEach((m, i, arr) => { m.visible = flowing; if (flowing) m.position.copy(tube.getPointAt((phase.current + i / arr.length) % 1)); });
    // signals in flight, then the ring where each lands
    let flash = 0, firing = false;
    shots.forEach((sh, i) => {
      const u = (pt - sh.t0) / Math.max(1e-6, sh.t1 - sh.t0), g = pulses.current?.children[i] as Group | undefined, r = rings.current?.children[i] as Mesh | undefined;
      if (g) { g.visible = u >= 0 && u < 1;
        // left: straight through; right: fast to the boundary, then pressing on it until the kernel's refusal
        if (g.visible) { firing = true; const e = (x: number) => (k === 'R' ? 1 - Math.pow(1 - x, 3) : x);
          g.children.forEach((m, j) => { m.position.copy(sh.curve.getPoint(e(Math.max(0, u - j * TRAIL)) * sh.end)); }); } }
      const age = pt - sh.t1;
      if (r) { r.visible = age >= 0 && age < 1.1;
        if (r.visible) { const e = age / 1.1; r.scale.setScalar(0.03 + 0.16 * Math.sqrt(e)); (r.material as MeshBasicMaterial).opacity = 0.9 * (1 - e);
          if (k === 'L') r.quaternion.copy(camera.quaternion); } }
      if (age >= 0) flash = Math.max(flash, Math.exp(-age / 0.5));
    });
    if (aiStrip.current) { aiStrip.current.emissive.copy(firing ? AMBER : LED_OFF); aiStrip.current.emissiveIntensity = firing ? 1.4 : 0.6; }
    if (k === 'R') {
      if (glassM.current) { glassM.current.opacity = 0.13 + 0.1 * flash; glassM.current.emissive.copy(AMBER).multiplyScalar(0.35 * flash); }
      if (edgeM.current) edgeM.current.color.copy(EDGE).lerp(AMBER, flash);
      if (glowM.current) glowM.current.opacity = 0.28 * flash;
    }
  });

  const bezel = <RBox s={[0.88, 0.6, 0.05]} p={[0, 0, -0.03]} c={P.bezel} r={0.025} rough={0.4} />;
  return (
    <group position={[x0, 0, 0]} scale={[fx, 1, 1]}>
      <Bed />
      {/* the bedside monitor on a wall arm, turned toward the room */}
      <RBox s={[0.06, 0.06, 0.24]} p={[MON[0], MON[1] - 0.2, WALL_Z + 0.12]} c={P.steel} r={0.02} />
      <group position={MON} rotation={[-0.05, 0.3, 0]}>
        {bezel}
        <mesh scale={[fx, 1, 1]}><planeGeometry args={[0.8, 0.5]} /><meshBasicMaterial map={mon.tex} toneMapped={false} /></mesh>
      </group>
      {/* the IV pole: base, pole, bag, pump, and the guardian and fallback modules under it */}
      <group>
        <Cyl r={0.2} h={0.03} p={[POLE[0], 0.07, POLE[2]]} c={P.grey} />
        {[0, 1, 2, 3, 4].map(i => { const a = i * Math.PI * 2 / 5; return <mesh key={i} position={[POLE[0] + Math.cos(a) * 0.19, 0.03, POLE[2] + Math.sin(a) * 0.19]} castShadow><sphereGeometry args={[0.03, 12, 10]} /><meshStandardMaterial color="#56636e" /></mesh>; })}
        <Cyl r={0.013} h={1.9} p={[POLE[0], 1.0, POLE[2]]} c="#c7cfd6" metal={0.55} rough={0.3} />
        <Cyl r={0.006} h={0.22} p={[POLE[0], 1.95, POLE[2]]} c="#c7cfd6" rot={[0, 0, Math.PI / 2]} metal={0.55} rough={0.3} />
        <RBox s={[0.17, 0.26, 0.05]} p={[POLE[0], 1.82, POLE[2]]} c="#f4f7fa" r={0.025} rough={0.25} />
        <RBox s={[0.13, 0.15, 0.052]} p={[POLE[0], 1.78, POLE[2]]} c="#dfe7f2" r={0.02} rough={0.3} cast={false} />
        <mesh geometry={feed} castShadow><meshStandardMaterial color="#e3e7ea" roughness={0.3} transparent opacity={0.85} /></mesh>
        <RBox s={[0.26, 0.32, 0.17]} p={PUMP} c={P.white} r={0.03} rough={0.45} />
        <RBox s={[0.21, 0.13, 0.01]} p={[PUMP[0], PUMP[1] + 0.06, PUMP[2] + 0.085]} c={P.dark} r={0.008} />
        <mesh position={[PUMP[0], PUMP[1] + 0.06, PUMP[2] + 0.0915]} scale={[fx, 1, 1]}><planeGeometry args={[0.192, 0.09]} /><meshBasicMaterial map={pscr.tex} toneMapped={false} /></mesh>
        <mesh position={[PUMP[0] - 0.07, PUMP[1] - 0.08, PUMP[2] + 0.088]}><sphereGeometry args={[0.012, 16, 12]} /><meshStandardMaterial ref={pumpLed} color={C.ok} emissive={C.ok} emissiveIntensity={1.2} toneMapped={false} /></mesh>
        <RBox s={[0.1, 0.035, 0.01]} p={[PUMP[0] + 0.04, PUMP[1] - 0.08, PUMP[2] + 0.086]} c="#dfe4e8" r={0.008} />
        {[GUARD, FALLB].map((p, i) => <RBox key={i} s={[0.2, 0.085, 0.13]} p={p} c={i ? '#e3e8ec' : P.white} r={0.018} rough={0.5} />)}
        <mesh position={[GUARD[0] - 0.07, GUARD[1], GUARD[2] + 0.066]}><sphereGeometry args={[0.011, 16, 12]} /><meshStandardMaterial ref={guardLed} color={C.ok} emissive={C.ok} emissiveIntensity={1.2} toneMapped={false} /></mesh>
        <RBox s={[0.1, 0.022, 0.01]} p={[GUARD[0] + 0.03, GUARD[1], GUARD[2] + 0.066]} c="#d5dbe0" r={0.006} />
        <RBox s={[0.1, 0.022, 0.01]} p={[FALLB[0] + 0.03, FALLB[1], FALLB[2] + 0.066]} c="#d0d7dd" r={0.006} />
        <mesh position={[FALLB[0] - 0.07, FALLB[1], FALLB[2] + 0.066]}><sphereGeometry args={[0.009, 16, 12]} /><meshStandardMaterial color="#9aa6b0" /></mesh>
      </group>
      {/* the line to the patient: violet and flowing while the recorded rate is above zero */}
      <mesh geometry={tubeG} castShadow><meshStandardMaterial ref={tubeM} color="#d8c8f6" roughness={0.3} transparent opacity={0.95} /></mesh>
      <group ref={beads}>{Array.from({ length: 7 }, (_, i) => <mesh key={i}><sphereGeometry args={[0.0125, 12, 10]} /><meshBasicMaterial color={P.violet} toneMapped={false} /></mesh>)}</group>
      {/* the AI controller: a dark box on a plinth */}
      <RBox s={[0.38, AI.plinth, 0.38]} p={[AI.pos[0], AI.plinth / 2, AI.pos[2]]} c={P.white} r={0.03} rough={0.55} />
      <RBox s={AI.chip} p={[AI.pos[0], AI.plinth + AI.chip[1] / 2, AI.pos[2]]} c={P.dark} r={0.03} rough={0.35} />
      <mesh position={[AI.pos[0], AI.plinth + AI.chip[1] + 0.002, AI.pos[2]]} rotation={[-Math.PI / 2, 0, 0]} scale={[fx, 1, 1]}><planeGeometry args={[0.2, 0.2]} /><meshBasicMaterial map={lid.tex} toneMapped={false} /></mesh>
      <mesh position={[AI.pos[0], AI.plinth + 0.03, AI.pos[2] + AI.chip[2] / 2 + 0.002]}><planeGeometry args={[0.2, 0.012]} /><meshStandardMaterial ref={aiStrip} color="#000" emissive={LED_OFF} toneMapped={false} /></mesh>
      {k === 'R' && (
        <group position={GLASS.c}>
          <mesh renderOrder={2}><boxGeometry args={[GLASS.h[0] * 2, GLASS.h[1] * 2, GLASS.h[2] * 2]} />
            <meshStandardMaterial ref={glassM} color="#d6e6f0" transparent opacity={0.13} roughness={0.08} metalness={0.1} depthWrite={false} side={DoubleSide} /></mesh>
          <Edges h={GLASS.h} matRef={edgeM} />
          <mesh position={[0, GLASS.h[1] + 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}><planeGeometry args={[GLASS.h[0] * 2, GLASS.h[2] * 2]} />
            <meshBasicMaterial ref={glowM} color={P.amber} transparent opacity={0} depthWrite={false} toneMapped={false} /></mesh>
        </group>)}
      <group ref={pulses}>{shots.map((_, i) => <group key={i} visible={false}>{Array.from({ length: 10 }, (_, j) =>
        <mesh key={j} scale={1 - j * 0.085}><sphereGeometry args={[0.021, 16, 12]} /><meshBasicMaterial color={P.amber} transparent opacity={j ? 0.75 - j * 0.07 : 1} toneMapped={false} depthWrite={false} /></mesh>)}</group>)}</group>
      <group ref={rings}>{shots.map((sh, i) => <mesh key={i} visible={false} position={sh.hit}
        quaternion={sh.q}>
        <ringGeometry args={[0.8, 1, 48]} /><meshBasicMaterial color={P.amber} transparent opacity={0} side={DoubleSide} depthWrite={false} toneMapped={false} /></mesh>)}</group>
    </group>
  );
}

/** the boundary's frame: twelve thin bars on the box edges */
function Edges({ h, matRef }: { h: V3; matRef: RefObject<MeshStandardMaterial | null> }) {
  const t = 0.009, bars: { p: V3; s: V3 }[] = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    bars.push({ p: [0, a * h[1], b * h[2]], s: [h[0] * 2 + t, t, t] });
    bars.push({ p: [a * h[0], 0, b * h[2]], s: [t, h[1] * 2 + t, t] });
    bars.push({ p: [a * h[0], b * h[1], 0], s: [t, t, h[2] * 2 + t] });
  }
  const m = useMemo(() => new MeshStandardMaterial({ color: EDGE, roughness: 0.4, metalness: 0.2 }), []);
  useEffect(() => { matRef.current = m; return () => m.dispose(); }, [m, matRef]);
  return <>{bars.map((b, i) => <mesh key={i} position={b.p} material={m} castShadow><boxGeometry args={b.s} /></mesh>)}</>;
}

/** fixed three-quarter camera, framed for the stage's aspect, with a small damped pointer parallax */
function Rig({ pointer, still, anchors }: { pointer: RefObject<{ x: number; y: number }>; still: boolean; anchors: RefObject<Record<string, HTMLElement | null>> }) {
  const { camera, size, invalidate } = useThree();
  const cur = useRef({ x: 0, y: 0 }), v = useMemo(() => new Vector3(), []), look = useMemo(() => new Vector3(), []);
  useFrame(() => {
    const cam = camera as PerspectiveCamera, aspect = size.width / Math.max(1, size.height);
    const narrow = aspect < 1.5;
    const fov = narrow ? 22 : 15, halfW = narrow ? 3.42 : 3.62;
    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
    const d = halfW / (Math.tan((fov * Math.PI) / 360) * aspect) + 0.4;
    const p = still ? { x: 0, y: 0 } : pointer.current!;
    cur.current.x += (p.x - cur.current.x) * 0.08; cur.current.y += (p.y - cur.current.y) * 0.08;
    const dir = v.set(0.06 + cur.current.x * 0.035, (narrow ? 0.75 : 0.42) - cur.current.y * 0.03, 1).normalize();
    look.set(0.12, narrow ? 0.95 : 1.02, narrow ? -0.5 : -0.3);
    cam.position.copy(look).addScaledVector(dir, d);
    cam.lookAt(look);
    if (Math.abs(p.x - cur.current.x) > 1e-3 || Math.abs(p.y - cur.current.y) > 1e-3) invalidate();
    // DOM callouts follow their anchors
    const els = anchors.current!;
    cam.updateMatrixWorld();
    for (const key in ANCHORS) { const el = els[key]; if (!el) continue;
      v.set(...ANCHORS[key]).project(cam);
      el.style.transform = `translate(${((v.x + 1) / 2 * size.width).toFixed(1)}px, ${((1 - v.y) / 2 * size.height).toFixed(1)}px)`; }
  });
  return null;
}

export default function Scene({ S, clock, tick, fonts, pointer, still, anchors, onReady }: {
  S: Story; clock: RefObject<Clock>; tick: number; fonts: number; pointer: RefObject<{ x: number; y: number }>; still: boolean;
  anchors: RefObject<Record<string, HTMLElement | null>>; onReady: () => void;
}) {
  const invalidate = useThree(st => st.invalidate);
  useEffect(() => { invalidate(); }, [tick, fonts, invalidate]);
  const first = useRef(true);
  useFrame(() => { if (first.current) { first.current = false; requestAnimationFrame(() => onReady()); } });
  return (
    <>
      <color attach="background" args={[P.wall]} />
      <hemisphereLight args={['#ffffff', '#d3d9de', 2.3]} />
      <directionalLight position={[-3.2, 7.5, 5.5]} intensity={2.1} castShadow
        shadow-mapSize={[2048, 2048]} shadow-radius={6} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-6} shadow-camera-right={6} shadow-camera-top={5} shadow-camera-bottom={-4} shadow-camera-near={1} shadow-camera-far={20} />
      <directionalLight position={[5, 3, 6]} intensity={0.45} />
      <Room />
      <Bay k="L" S={S} clock={clock} fonts={fonts} />
      <Bay k="R" S={S} clock={clock} fonts={fonts} />
      <Rig pointer={pointer} still={still} anchors={anchors} />
    </>
  );
}
