// The 3D ward: two ICU bays, the same attack. Clay geometry, colour only for state; every state it shows (monitor, pump
// running or dark, guardian light, alarm lamp, the signals and where they land) is read from the recorded frame at clock.pt.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending, CapsuleGeometry, CatmullRomCurve3, Color, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial,
  MeshStandardMaterial, Object3D, PerspectiveCamera, PMREMGenerator, Quaternion, QuadraticBezierCurve3, Sprite, TubeGeometry, Vector3,
  type BufferGeometry, type Group, type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { HYPO, count, pumpDown, silent, type Side, type Story, type Target } from './data';
import { C, drawLabel, drawMonitor, drawPump, monitorKey, pumpKey, radial, texCanvas } from './screens';

type V3 = [number, number, number];
export type Clock = { pt: number };

// clay: everything near-white; colour is kept for state (screens, flow, signals, lights, the teal boundary)
const P = {
  wall: '#eef1f3', floor: '#e6e9ec', panel: '#e8ecef', white: '#f6f7f8', frame: '#eef1f3', grey: '#d8dde1', steel: '#c6cdd3', caster: '#9aa4ac',
  dark: '#1b2631', bezel: '#1f2a34', mattress: '#eceff2', blanket: '#c9d5df', skin: '#dcccbf', pillow: '#f8f9fa', amber: '#ffb020', violet: '#a57af0', teal: '#1fa39a',
};
const AMBER = new Color(P.amber), TEAL = new Color(P.teal), LED_OFF = new Color('#2b3640'), LAMP_OFF = new Color('#e3e7ea'), RED = new Color(C.map);
const TN = 16, TRAIL = 0.016;   // a signal: a head and 15 shrinking spheres behind it, spaced in curve parameter
const RING_LIFE = 1.6;          // patient seconds (the attack plays at about one patient second per second)

// one bay, in its own coordinates (the bed's head points to -z, against the wall)
export const BAY = { L: -1.55, R: 1.55 };
const AI = { pos: [1.08, 0, 0.62] as V3, plinth: 0.74, chip: [0.36, 0.155, 0.36] as V3, base: 0.46 };
const AI_TOP: V3 = [AI.pos[0], AI.plinth + AI.chip[1] + 0.005, AI.pos[2]];
const GLASS = { c: [AI.pos[0], AI.plinth + 0.305, AI.pos[2]] as V3, h: [0.37, 0.3, 0.37] as V3 };
const POLE: V3 = [0.74, 0, -0.98];
const PUMP: V3 = [0.62, 1.24, -0.94], GUARD: V3 = [0.665, 1.0, -0.95], FALLB: V3 = [0.665, 0.89, -0.95];
const HIT: Record<Target, V3> = { pump: [0.62, 1.24, -0.85], guardian: [0.665, 1.0, -0.885], fallback: [0.665, 0.89, -0.885] };
const MON: V3 = [-1.0, 1.5, -1.34];
const LAMP: V3 = [0.12, 1.66, -1.6];
const WALL_Z = -1.62;
/** the right bay is the left one mirrored, so the two AI boxes stand side by side in the middle */
const FX = { L: 1, R: -1 };
const world = (k: 'L' | 'R', p: V3): V3 => [BAY[k] + FX[k] * p[0], p[1], p[2]];
/** where DOM callouts sit (world coordinates) */
export const ANCHORS: Record<string, V3> = {
  ai: world('L', [AI.pos[0], AI.plinth + 0.2, AI.pos[2]]),
  pump: world('L', [PUMP[0] - 0.14, PUMP[1] + 0.1, PUMP[2]]),
  guard: world('L', [GUARD[0] - 0.11, GUARD[1] - 0.05, GUARD[2]]),
  // the policy tag (later the refusal pill): at the boundary's top corner toward the middle, clear of the pump it protects
  policy: world('R', [GLASS.c[0] + GLASS.h[0], GLASS.c[1] + GLASS.h[1], GLASS.c[2] + GLASS.h[2]]),
};

let soft: Texture | null = null, halo: Texture | null = null, glow: Texture | null = null;
const softTex = () => (soft ??= radial(128, 'rgba(0,0,0,1)', 'rgba(0,0,0,0)'));
const glowTex = () => (glow ??= radial(128, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
const haloTex = () => (halo ??= radial(128, 'rgba(255,200,120,1)', 'rgba(255,176,32,0)'));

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
/** a soft contact shadow on the floor */
function Blob({ p, s, o = 0.22 }: { p: [number, number]; s: [number, number]; o?: number }) {
  return <mesh position={[p[0], 0.004, p[1]]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}><planeGeometry args={s} />
    <meshBasicMaterial map={softTex()} color="#1b2631" transparent opacity={o} depthWrite={false} /></mesh>;
}

function Bed() {
  const body = useGeo(() => new CapsuleGeometry(0.17, 1.0, 6, 20), []);
  const arm = useGeo(() => new CapsuleGeometry(0.042, 0.36, 4, 12), []);
  const legs = [[-0.31, -0.68], [0.31, -0.68], [-0.31, 0.68], [0.31, 0.68]];
  return (
    <group>
      <Blob p={[0, 0]} s={[1.5, 2.7]} o={0.75} />
      <RBox s={[0.7, 0.08, 1.56]} p={[0, 0.27, 0]} c={P.grey} r={0.02} />
      <RBox s={[0.2, 0.22, 0.46]} p={[0, 0.13, 0]} c={P.steel} r={0.02} />
      {legs.map(([x, z], i) => <mesh key={i} position={[x, 0.045, z]} castShadow><sphereGeometry args={[0.045, 16, 12]} /><meshStandardMaterial color={P.caster} roughness={0.5} /></mesh>)}
      {legs.map(([x, z], i) => <Cyl key={i} r={0.014} h={0.2} p={[x, 0.16, z]} c={P.steel} metal={0.3} />)}
      <RBox s={[0.94, 0.08, 2.0]} p={[0, 0.46, 0]} c={P.frame} r={0.03} />
      <RBox s={[0.86, 0.14, 1.92]} p={[0, 0.565, 0]} c={P.mattress} r={0.06} rough={0.85} />
      <RBox s={[0.96, 0.56, 0.05]} p={[0, 0.66, -1.03]} c={P.white} r={0.025} />
      <RBox s={[0.96, 0.34, 0.05]} p={[0, 0.58, 1.03]} c={P.white} r={0.025} />
      <RBox s={[0.03, 0.1, 0.72]} p={[-0.47, 0.74, -0.45]} c={P.grey} r={0.014} />
      <RBox s={[0.03, 0.1, 0.72]} p={[0.47, 0.74, -0.45]} c={P.grey} r={0.014} />
      <RBox s={[0.52, 0.1, 0.32]} p={[0, 0.69, -0.76]} c={P.pillow} r={0.05} rough={0.9} />
      <mesh position={[0, 0.81, -0.72]} castShadow receiveShadow><sphereGeometry args={[0.11, 32, 24]} /><meshStandardMaterial color={P.skin} roughness={0.8} /></mesh>
      <mesh geometry={body} position={[0, 0.69, 0.14]} rotation={[Math.PI / 2, 0, 0]} scale={[1.28, 1, 0.62]} castShadow receiveShadow><meshStandardMaterial color={P.blanket} roughness={0.9} /></mesh>
      <RBox s={[0.6, 0.05, 0.11]} p={[0, 0.775, -0.36]} c={P.pillow} r={0.024} rough={0.9} />
      <mesh geometry={arm} position={[0.25, 0.745, -0.22]} rotation={[Math.PI / 2, 0, 0.08]} castShadow receiveShadow><meshStandardMaterial color={P.skin} roughness={0.8} /></mesh>
    </group>
  );
}

function Room() {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[40, 30]} /><meshStandardMaterial color={P.floor} roughness={0.95} /></mesh>
      <mesh position={[0, 4, WALL_Z]} receiveShadow><planeGeometry args={[40, 8]} /><meshStandardMaterial color={P.wall} roughness={0.95} /></mesh>
      <RBox s={[40, 0.1, 0.02]} p={[0, 0.05, WALL_Z + 0.01]} c="#dce1e5" r={0.005} cast={false} />
      {([BAY.L, BAY.R]).map(x => (
        <group key={x} position={[x, 0, 0]}>
          <RBox s={[2.5, 0.24, 0.05]} p={[0.05, 1.2, WALL_Z + 0.025]} c={P.panel} r={0.02} />
          {[-0.28, -0.12, 0.38, 0.54].map(dx => <mesh key={dx} position={[dx, 1.2, WALL_Z + 0.054]}><circleGeometry args={[0.028, 24]} /><meshStandardMaterial color="#cfd6db" roughness={0.6} /></mesh>)}
        </group>))}
    </group>
  );
}

/** a box outline: twelve edges, solid (bars) or dashed; one instanced mesh */
function Outline({ h, dash, mat }: { h: V3; dash: boolean; mat: MeshBasicMaterial | MeshStandardMaterial }) {
  const ref = useRef<InstancedMesh>(null);
  const bars = useMemo(() => {
    const t = 0.008, out: Matrix4[] = [], o = new Object3D();
    const edges: [V3, V3][] = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) {
      edges.push([[-h[0], a * h[1], b * h[2]], [h[0], a * h[1], b * h[2]]], [[a * h[0], -h[1], b * h[2]], [a * h[0], h[1], b * h[2]]], [[a * h[0], b * h[1], -h[2]], [a * h[0], b * h[1], h[2]]]);
    }
    for (const [A, B] of edges) {
      const va = new Vector3(...A), vb = new Vector3(...B), len = va.distanceTo(vb), dir = vb.clone().sub(va).normalize();
      const ax = Math.abs(dir.x) > 0.5 ? 0 : Math.abs(dir.y) > 0.5 ? 1 : 2;
      const seg = dash ? 0.034 : len + t, gap = dash ? 0.026 : 0;
      for (let s = 0; s < len - 1e-6; s += seg + gap) {
        const l = Math.min(seg, len - s + (dash ? 0 : t)), c = va.clone().addScaledVector(dir, s + l / 2 - (dash ? 0 : t / 2));
        o.position.copy(c); o.scale.set(ax === 0 ? l : t, ax === 1 ? l : t, ax === 2 ? l : t); o.updateMatrix(); out.push(o.matrix.clone());
        if (!dash) break;
      }
    }
    return out;
  }, [h, dash]);
  useLayoutEffect(() => { const m = ref.current; if (!m) return; bars.forEach((b, i) => m.setMatrixAt(i, b)); m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }, [bars]);
  return <instancedMesh ref={ref} args={[undefined, undefined, bars.length]} material={mat}><boxGeometry args={[1, 1, 1]} /></instancedMesh>;
}

/** a bay: bed, monitor, alarm lamp, pump on its pole with guardian and fallback, the AI box; around it, the boundary or its absence */
function Bay({ k, S, clock, fonts, env }: { k: 'L' | 'R'; S: Story; clock: RefObject<Clock>; fonts: number; env: Texture }) {
  const s: Side = S[k];
  const x0 = BAY[k], fx = FX[k];   // text planes undo the mirror so they still read
  const camera = useThree(st => st.camera);
  const mon = useMemo(() => texCanvas(768, 476), []), pscr = useMemo(() => texCanvas(320, 150), []);
  const lid = useMemo(() => texCanvas(256, 256), []), etch = useMemo(() => texCanvas(512, 96), []);
  useEffect(() => () => { mon.tex.dispose(); pscr.tex.dispose(); lid.tex.dispose(); etch.tex.dispose(); }, [mon, pscr, lid, etch]);
  const keys = useRef({ mon: '', pump: '' });
  useEffect(() => {
    keys.current = { mon: '', pump: '' };
    drawLabel(lid.ctx, 'AI', '#d9e1e8', P.dark, 120); lid.tex.needsUpdate = true;
    drawLabel(etch.ctx, 'QNX SECPOL', 'rgba(8,92,86,.92)', null, 60, 7); etch.tex.needsUpdate = true;
  }, [fonts, lid, etch]);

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
    let end = 1, n = new Vector3(0, 0, 1);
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
  const lamp = useRef<MeshStandardMaterial>(null), lampGlow = useRef<MeshBasicMaterial>(null);
  const tubeM = useRef<MeshStandardMaterial>(null), beads = useRef<Group>(null), rings = useRef<Group>(null), halos = useRef<Group>(null);
  const trail = useRef<InstancedMesh>(null);
  const glassM = useMemo(() => new MeshPhysicalMaterial({ transparent: true, opacity: 0.22, depthWrite: false, roughness: 0.05, color: '#e8f4f6', clearcoat: 1, clearcoatRoughness: 0.05, metalness: 0, side: DoubleSide }), []);
  const edgeM = useMemo(() => new MeshStandardMaterial({ color: P.teal, emissive: P.teal, emissiveIntensity: 0.2, roughness: 0.4 }), []);
  const dashM = useMemo(() => new MeshBasicMaterial({ color: '#9aabb8', transparent: true, opacity: 0.6, depthWrite: false }), []);
  useEffect(() => { glassM.envMap = env; glassM.envMapIntensity = 1.2; glassM.needsUpdate = true; }, [glassM, env]);
  useEffect(() => () => { glassM.dispose(); edgeM.dispose(); dashM.dispose(); }, [glassM, edgeM, dashM]);
  const glassG = useGeo(() => new RoundedBoxGeometry(GLASS.h[0] * 2, GLASS.h[1] * 2, GLASS.h[2] * 2, 4, 0.025), []);
  const phase = useRef(0), o = useMemo(() => new Object3D(), []);

  useFrame((_, dt) => {
    const pt = clock.current!.pt, n = count(s.h, pt), f = n ? s.h[n - 1] : null;
    const mk = monitorKey(s.h, n), pk = pumpKey(f);
    if (mk !== keys.current.mon) { keys.current.mon = mk; drawMonitor(mon.ctx, s.h, n); mon.tex.needsUpdate = true; }
    if (pk !== keys.current.pump) { keys.current.pump = pk; drawPump(pscr.ctx, f); pscr.tex.needsUpdate = true; }
    const flowing = !!f && !pumpDown(f) && f.pump > 0;
    if (pumpLed.current) { pumpLed.current.emissive.set(flowing ? C.ok : '#000'); pumpLed.current.color.set(flowing ? C.ok : LED_OFF); }
    // the guardian's light: green while it stamps every frame, amber while its stamp is late, off once silent (lag > 5 s)
    const lag = f ? f.guardianLag || 0 : 0, led = !f || silent(f) ? null : lag <= 1 ? C.ok : P.amber;
    if (guardLed.current) { guardLed.current.emissive.set(led || '#000'); guardLed.current.color.set(led || LED_OFF); }
    // the wall alarm lamp: lit only while this frame's MAP is below 65
    const low = !!f && f.map < HYPO;
    if (lamp.current) { lamp.current.color.copy(low ? RED : LAMP_OFF); lamp.current.emissive.copy(low ? RED : LED_OFF); lamp.current.emissiveIntensity = low ? 1.6 : 0; }
    if (lampGlow.current) lampGlow.current.opacity = low ? 0.35 : 0;
    if (tubeM.current) { tubeM.current.color.set(flowing ? '#d8c8f6' : '#e3e7ea'); tubeM.current.opacity = flowing ? 0.95 : 0.8; }
    if (flowing) phase.current = (phase.current + Math.min(dt, 0.1) * 0.32 * Math.min(Math.max(f!.pump / 130, 0.4), 1.6)) % 1;
    if (beads.current) beads.current.children.forEach((m, i, arr) => { m.visible = flowing; if (flowing) m.position.copy(tube.getPointAt((phase.current + i / arr.length) % 1)); });
    // signals in flight (left: straight through; right: fast to the boundary, then pressing on it until the kernel's refusal)
    let flash = 0, firing = false;
    const ease = (x: number) => (k === 'R' ? 1 - Math.pow(1 - x, 3) : x);
    shots.forEach((sh, i) => {
      const u = (pt - sh.t0) / Math.max(1e-6, sh.t1 - sh.t0), live = u >= 0 && u < 1;
      if (live) firing = true;
      for (let j = 0; j < TN; j++) {
        if (live) { o.position.copy(sh.curve.getPoint(ease(Math.max(0, u - j * TRAIL)) * sh.end)); o.scale.setScalar(j ? 0.8 * (1 - j / TN) : 1); }
        else o.scale.setScalar(0);
        o.updateMatrix(); trail.current?.setMatrixAt(i * TN + j, o.matrix);
      }
      const hs = halos.current?.children[i] as Sprite | undefined;
      if (hs) { hs.visible = live; if (live) hs.position.copy(sh.curve.getPoint(ease(u) * sh.end)); }
      const age = pt - sh.t1, r = rings.current?.children[i] as Mesh | undefined;
      if (r) { r.visible = age >= 0 && age < RING_LIFE;
        if (r.visible) { const e = age / RING_LIFE; r.scale.setScalar(0.05 + 0.35 * Math.sqrt(e)); (r.material as MeshBasicMaterial).opacity = 0.9 * (1 - e);
          if (k === 'L') r.quaternion.copy(camera.quaternion); } }
      if (age >= 0) flash = Math.max(flash, Math.exp(-age / 0.6));
    });
    if (trail.current) trail.current.instanceMatrix.needsUpdate = true;
    if (aiStrip.current) { aiStrip.current.emissive.copy(firing ? AMBER : LED_OFF); aiStrip.current.emissiveIntensity = firing ? 1.4 : 0.6; }
    if (k === 'R') {   // the refusal: every face of the boundary flashes amber
      // the refusal is the protection working: the boundary flashes teal, not an alarm colour
      glassM.emissive.copy(TEAL); glassM.emissiveIntensity = 0.6 * flash; glassM.opacity = 0.22 + 0.3 * flash;
      edgeM.emissiveIntensity = 0.2 + 1.4 * flash;
    }
  });

  return (
    <group position={[x0, 0, 0]} scale={[fx, 1, 1]}>
      <Bed />
      {/* the bedside monitor on a wall arm, turned toward the room */}
      <RBox s={[0.06, 0.06, 0.26]} p={[MON[0] + 0.1, MON[1] - 0.22, WALL_Z + 0.13]} c={P.steel} r={0.02} />
      <group position={MON} rotation={[-0.05, 0.42, 0]}>
        <RBox s={[1.07, 0.69, 0.05]} p={[0, 0, -0.03]} c={P.bezel} r={0.03} rough={0.4} />
        <mesh scale={[fx, 1, 1]}><planeGeometry args={[1.0, 0.62]} /><meshBasicMaterial map={mon.tex} toneMapped={false} /></mesh>
      </group>
      {/* the alarm lamp on the wall, and its glow */}
      <RBox s={[0.22, 0.06, 0.04]} p={LAMP} c="#e3e7ea" r={0.02} />
      <mesh position={[LAMP[0], LAMP[1], LAMP[2] + 0.021]}><planeGeometry args={[0.2, 0.04]} /><meshStandardMaterial ref={lamp} color={LAMP_OFF} toneMapped={false} /></mesh>
      <mesh position={[LAMP[0], LAMP[1], WALL_Z + 0.002]}><planeGeometry args={[0.9, 0.5]} /><meshBasicMaterial ref={lampGlow} map={glowTex()} color={C.map} transparent opacity={0} depthWrite={false} toneMapped={false} /></mesh>
      {/* the IV pole: base, pole, bag, pump, and the guardian and fallback modules under it */}
      <group>
        <Blob p={[POLE[0], POLE[2]]} s={[0.7, 0.7]} o={0.55} />
        <Cyl r={0.2} h={0.03} p={[POLE[0], 0.07, POLE[2]]} c={P.grey} />
        {[0, 1, 2, 3, 4].map(i => { const a = i * Math.PI * 2 / 5; return <mesh key={i} position={[POLE[0] + Math.cos(a) * 0.19, 0.03, POLE[2] + Math.sin(a) * 0.19]} castShadow><sphereGeometry args={[0.03, 12, 10]} /><meshStandardMaterial color={P.caster} /></mesh>; })}
        <Cyl r={0.013} h={1.9} p={[POLE[0], 1.0, POLE[2]]} c="#cfd5da" metal={0.5} rough={0.3} />
        <Cyl r={0.006} h={0.22} p={[POLE[0], 1.95, POLE[2]]} c="#cfd5da" rot={[0, 0, Math.PI / 2]} metal={0.5} rough={0.3} />
        <RBox s={[0.17, 0.26, 0.05]} p={[POLE[0], 1.82, POLE[2]]} c="#f4f7fa" r={0.025} rough={0.25} />
        <RBox s={[0.13, 0.15, 0.052]} p={[POLE[0], 1.78, POLE[2]]} c="#e6ebf0" r={0.02} rough={0.3} cast={false} />
        <mesh geometry={feed} castShadow><meshStandardMaterial color="#e3e7ea" roughness={0.3} transparent opacity={0.85} /></mesh>
        <RBox s={[0.26, 0.32, 0.17]} p={PUMP} c={P.white} r={0.03} rough={0.45} />
        <RBox s={[0.21, 0.13, 0.01]} p={[PUMP[0], PUMP[1] + 0.06, PUMP[2] + 0.085]} c={P.dark} r={0.008} />
        <mesh position={[PUMP[0], PUMP[1] + 0.06, PUMP[2] + 0.0915]} scale={[fx, 1, 1]}><planeGeometry args={[0.192, 0.09]} /><meshBasicMaterial map={pscr.tex} toneMapped={false} /></mesh>
        <mesh position={[PUMP[0] - 0.07, PUMP[1] - 0.08, PUMP[2] + 0.088]}><sphereGeometry args={[0.012, 16, 12]} /><meshStandardMaterial ref={pumpLed} color={C.ok} emissive={C.ok} emissiveIntensity={1.2} toneMapped={false} /></mesh>
        <RBox s={[0.1, 0.035, 0.01]} p={[PUMP[0] + 0.04, PUMP[1] - 0.08, PUMP[2] + 0.086]} c="#e1e5e9" r={0.008} />
        {[GUARD, FALLB].map((p, i) => <RBox key={i} s={[0.2, 0.085, 0.13]} p={p} c={i ? '#e6eaed' : P.white} r={0.018} rough={0.5} />)}
        <mesh position={[GUARD[0] - 0.065, GUARD[1], GUARD[2] + 0.066]}><sphereGeometry args={[0.017, 16, 12]} /><meshStandardMaterial ref={guardLed} color={C.ok} emissive={C.ok} emissiveIntensity={1.2} toneMapped={false} /></mesh>
        <RBox s={[0.1, 0.022, 0.01]} p={[GUARD[0] + 0.03, GUARD[1], GUARD[2] + 0.066]} c="#d9dfe3" r={0.006} />
        <RBox s={[0.1, 0.022, 0.01]} p={[FALLB[0] + 0.03, FALLB[1], FALLB[2] + 0.066]} c="#d5dbe0" r={0.006} />
        <mesh position={[FALLB[0] - 0.07, FALLB[1], FALLB[2] + 0.066]}><sphereGeometry args={[0.009, 16, 12]} /><meshStandardMaterial color="#a4aeb7" /></mesh>
      </group>
      {/* the line to the patient: violet and flowing while the recorded rate is above zero */}
      <mesh geometry={tubeG} castShadow><meshStandardMaterial ref={tubeM} color="#d8c8f6" roughness={0.3} transparent opacity={0.95} /></mesh>
      <group ref={beads}>{Array.from({ length: 7 }, (_, i) => <mesh key={i}><sphereGeometry args={[0.0125, 12, 10]} /><meshBasicMaterial color={P.violet} toneMapped={false} /></mesh>)}</group>
      {/* the AI controller: a dark box on a plinth */}
      <Blob p={[AI.pos[0], AI.pos[2]]} s={[0.95, 0.95]} o={0.7} />
      <RBox s={[AI.base, AI.plinth, AI.base]} p={[AI.pos[0], AI.plinth / 2, AI.pos[2]]} c={P.white} r={0.03} rough={0.55} />
      <RBox s={AI.chip} p={[AI.pos[0], AI.plinth + AI.chip[1] / 2, AI.pos[2]]} c={P.dark} r={0.03} rough={0.35} />
      <mesh position={[AI.pos[0], AI.plinth + AI.chip[1] + 0.002, AI.pos[2]]} rotation={[-Math.PI / 2, 0, 0]} scale={[fx, 1, 1]}><planeGeometry args={[0.26, 0.26]} /><meshBasicMaterial map={lid.tex} toneMapped={false} /></mesh>
      <mesh position={[AI.pos[0], AI.plinth + 0.04, AI.pos[2] + AI.chip[2] / 2 + 0.002]}><planeGeometry args={[0.26, 0.016]} /><meshStandardMaterial ref={aiStrip} color="#000" emissive={LED_OFF} toneMapped={false} /></mesh>
      {k === 'R' ? (
        <group position={GLASS.c}>
          {/* the QNX boundary: glass, teal edges, an etched label */}
          <mesh geometry={glassG} material={glassM} />
          <Outline h={[GLASS.h[0] - 0.006, GLASS.h[1] - 0.006, GLASS.h[2] - 0.006]} dash={false} mat={edgeM} />
          <mesh position={[0, -GLASS.h[1] + 0.075, GLASS.h[2] + 0.003]} scale={[fx, 1, 1]}><planeGeometry args={[0.5, 0.094]} />
            <meshBasicMaterial map={etch.tex} transparent depthWrite={false} toneMapped={false} /></mesh>
        </group>
      ) : (
        <group position={GLASS.c}>
          {/* where the boundary would be: an empty dashed outline */}
          <Outline h={GLASS.h} dash mat={dashM} />
        </group>
      )}
      <instancedMesh ref={trail} args={[undefined, undefined, Math.max(1, shots.length * TN)]} frustumCulled={false}>
        <sphereGeometry args={[0.04, 16, 12]} /><meshBasicMaterial color={P.amber} toneMapped={false} />
      </instancedMesh>
      <group ref={halos}>{shots.map((_, i) => <sprite key={i} visible={false} scale={[0.42, 0.42, 1]}>
        <spriteMaterial map={haloTex()} color={P.amber} blending={AdditiveBlending} transparent depthWrite={false} toneMapped={false} opacity={0.9} /></sprite>)}</group>
      <group ref={rings}>{shots.map((sh, i) => <mesh key={i} visible={false} position={sh.hit} quaternion={sh.q}>
        <ringGeometry args={[0.82, 1, 56]} /><meshBasicMaterial color={k === 'R' ? P.teal : P.amber} transparent opacity={0} side={DoubleSide} depthWrite={false} toneMapped={false} /></mesh>)}</group>
    </group>
  );
}

const smooth = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
/** fixed three-quarter camera fitted to the stage (width and height), a push-in around the attack, a small pointer parallax */
function Rig({ S, clock, pointer, still, anchors, band, live }: { S: Story; clock: RefObject<Clock>; pointer: RefObject<{ x: number; y: number }>; still: boolean; anchors: RefObject<Record<string, HTMLElement | null>>; band: RefObject<number>; live: RefObject<boolean> }) {
  const { camera, size, invalidate } = useThree();
  const view = useRef(''), cur = useRef({ x: 0, y: 0, z: 0, b: -1 }), v = useMemo(() => new Vector3(), []), look = useMemo(() => new Vector3(), []), l2 = useMemo(() => new Vector3(), []);
  useFrame((_, dt) => {
    // the scene is framed in the stage below the band the bay labels take (a view offset; the band shows more wall)
    // (the band eases when a label rewraps, so the framing never jumps)
    const k6 = 1 - Math.exp(-Math.min(dt, 0.1) * 6), bt = Math.min(band.current || 0, size.height * 0.4);
    cur.current.b = cur.current.b < 0 || still ? bt : cur.current.b + (bt - cur.current.b) * k6;
    if (Math.abs(bt - cur.current.b) < 0.5) cur.current.b = bt;
    const cam = camera as PerspectiveCamera, B = Math.round(cur.current.b), H = Math.max(1, size.height - B);
    const aspect = size.width / H, phone = size.width / Math.max(1, size.height) < 1.6;
    const fov = phone ? 26 : 14, tan = Math.tan((fov * Math.PI) / 360);
    const vk = `${size.width}|${size.height}|${B}|${fov}`;
    if (view.current !== vk) { view.current = vk; cam.fov = fov; cam.aspect = aspect;
      if (B > 0) cam.setViewOffset(size.width, H, 0, -B, size.width, size.height); else cam.clearViewOffset();
      cam.updateProjectionMatrix(); }
    // the push-in: in from 1.5 s before the attack, held until 1.5 s after the last landing, out over about a second of wall time
    const pt = clock.current!.pt, a = S.slowFrom, b = S.slowTo;
    const zt = pt < a - 1.5 ? 0 : pt < a ? smooth((pt - a + 1.5) / 1.5) : pt <= b + 1.5 ? 1 : 0;
    const z = cur.current.z = zt >= cur.current.z || still ? zt : Math.max(zt, cur.current.z - Math.min(dt, 0.1));
    const ze = smooth(z);
    const halfW0 = phone ? 3.0 : 3.2, halfW = halfW0 + ((phone ? 1.6 : 2.0) - halfW0) * ze;
    look.set(phone ? 0 : 0.05, phone ? 1.05 : 1.08, phone ? -0.4 : -0.3).lerp(l2.set(0, phone ? 1.1 : 1.08, -0.15), ze);
    const vh = phone ? 1.15 * halfW / halfW0 : 1.15 + (0.98 - 1.15) * ze;   // half the height to keep in view (pushed in: AI boxes to pumps)
    const d = Math.max(halfW / (tan * aspect), vh / tan) + 0.4;
    // pointer parallax: time-based easing, snapped when close
    const p = still ? { x: 0, y: 0 } : pointer.current!;
    cur.current.x += (p.x - cur.current.x) * k6; cur.current.y += (p.y - cur.current.y) * k6;
    if (Math.abs(p.x - cur.current.x) < 5e-3) cur.current.x = p.x;
    if (Math.abs(p.y - cur.current.y) < 5e-3) cur.current.y = p.y;
    const dir = v.set(0.06 + cur.current.x * 0.035, (phone ? 0.5 : 0.42) - cur.current.y * 0.03, 1).normalize();
    cam.position.copy(look).addScaledVector(dir, d);
    cam.lookAt(look);
    if (live.current && (p.x !== cur.current.x || p.y !== cur.current.y || z !== zt || B !== bt)) invalidate();
    // DOM callouts follow their anchors
    const els = anchors.current!;
    cam.updateMatrixWorld();
    for (const key in ANCHORS) { const el = els[key]; if (!el) continue;
      v.set(...ANCHORS[key]).project(cam);
      el.style.transform = `translate(${((v.x + 1) / 2 * size.width).toFixed(1)}px, ${((1 - v.y) / 2 * size.height).toFixed(1)}px)`; }
  });
  return null;
}

function Scene({ S, clock, fonts, pointer, still, anchors, band, live, onReady }: {
  S: Story; clock: RefObject<Clock>; fonts: number; pointer: RefObject<{ x: number; y: number }>; still: boolean;
  anchors: RefObject<Record<string, HTMLElement | null>>; band: RefObject<number>; live: RefObject<boolean>; onReady: () => void;
}) {
  const { gl, scene, invalidate, size } = useThree();
  // a soft studio environment (three's RoomEnvironment, no extra package): faint on the clay, full on the glass
  const env = useMemo(() => { const pm = new PMREMGenerator(gl), t = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose(); return t; }, [gl]);
  useEffect(() => {
    scene.environment = env; scene.environmentIntensity = 0.12; invalidate();
    return () => { scene.environment = null; env.dispose(); };
  }, [env, scene, invalidate]);
  // nothing that casts a shadow moves: render the shadow map once, again after a resize
  useEffect(() => { gl.shadowMap.autoUpdate = false; gl.shadowMap.needsUpdate = true; invalidate(); }, [gl, size.width, size.height, invalidate]);
  useEffect(() => { invalidate(); }, [fonts, invalidate]);
  const first = useRef(true);
  useFrame(() => { if (first.current) { first.current = false; requestAnimationFrame(onReady); } });
  return (
    <>
      <color attach="background" args={[P.wall]} />
      <hemisphereLight args={['#ffffff', '#d3d9de', 1.1]} />
      <directionalLight position={[-3.2, 7.5, 5.5]} intensity={2.5} castShadow
        shadow-mapSize={[2048, 2048]} shadow-radius={3} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-6} shadow-camera-right={6} shadow-camera-top={5} shadow-camera-bottom={-4} shadow-camera-near={1} shadow-camera-far={20} />
      <directionalLight position={[5, 3, 6]} intensity={0.4} />
      <Room />
      <Bay k="L" S={S} clock={clock} fonts={fonts} env={env} />
      <Bay k="R" S={S} clock={clock} fonts={fonts} env={env} />
      <Rig S={S} clock={clock} pointer={pointer} still={still} anchors={anchors} band={band} live={live} />
    </>
  );
}
export default memo(Scene);
