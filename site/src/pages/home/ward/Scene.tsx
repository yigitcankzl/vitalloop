// The 3D ward: two ICU bays, the same attack. Plain hospital materials (vinyl floor, two-tone wall, headwall outlets, ICU
// beds, a privacy curtain), saturated colour only for state; every state it shows (monitor, pump
// running or dark, guardian light, alarm lamp, the signals and where they land) is read from the recorded frame at clock.pt.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  CapsuleGeometry, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, CanvasTexture, CatmullRomCurve3, Color, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial,
  MeshStandardMaterial, Object3D, PerspectiveCamera, PMREMGenerator, Quaternion, QuadraticBezierCurve3, TubeGeometry, Vector3,
  type BufferGeometry, type Group, type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { HYPO, count, pumpDown, silent, type Side, type Story, type Target } from './data';
import { C, drawLabel, drawMonitor, drawPump, drawTick, monitorKey, pumpKey, radial, texCanvas } from './screens';

type V3 = [number, number, number];
export type Clock = { pt: number };

// clay: everything near-white; colour is kept for state (screens, flow, signals, lights, the teal boundary)
const P = {
  wall: '#f2f2ef', wallLow: '#dfe6e2', bumper: '#c9d3cf', floor: '#d3d6d4', panel: '#e9ebea', white: '#f4f5f4', frame: '#7d8790', grey: '#cfd5d9', steel: '#b9c1c7', caster: '#3b4148',
  dark: '#2a2f35', bezel: '#1f2a34', mattress: '#4f6f92', sheet: '#f3f4f2', blanket: '#a9c1d3', gown: '#bcd0dc', skin: '#d8b9a0', hair: '#4a3a30', pillow: '#f7f7f5',
  rail: '#e4e8ea', curtain: '#c4d6d3', cart: '#e7eaec', amber: '#ffb020', violet: '#a57af0', teal: '#1fa39a',
};
const SIG = '#e5484d';   // the attack's signals: thin red dashed arcs
const SIGC = new Color(SIG), TEAL = new Color(P.teal), LED_OFF = new Color('#2b3640'), LAMP_OFF = new Color('#e3e7ea'), RED = new Color(C.map);
const ND = 30;             // dashes per signal arc
const RING_LIFE = 0.9, TICK_LIFE = 2.4, FADE = 1.5;   // patient seconds (the attack plays at about one patient second per second)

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
  ai: world('L', [AI.pos[0] - AI.chip[0] / 2 - 0.02, AI.plinth + AI.chip[1] / 2, AI.pos[2] + AI.chip[2] / 2]),   // beside the box (the outline's tag hangs above it)
  aiR: world('R', [AI.pos[0], AI.plinth + 0.32, AI.pos[2]]),   // high in the boundary, clear of its etched label
  pumpR: world('R', [PUMP[0] - 0.14, PUMP[1] + 0.1, PUMP[2]]),
  nopol: world('L', [GLASS.c[0], GLASS.c[1] + GLASS.h[1], GLASS.c[2] + GLASS.h[2]]),   // hanging inside the empty outline's front top edge, under the guardian tag
  bedL: world('L', [0, 0.85, 0.75]), bedR: world('R', [0, 0.85, 0.75]),   // phones only: low over each bed, clear of the refusal pill
  pump: world('L', [PUMP[0] - 0.14, PUMP[1] + 0.1, PUMP[2]]),
  guard: world('L', [GUARD[0] - 0.11, GUARD[1] - 0.05, GUARD[2]]),
  // the policy tag (later the refusal pill) and the refusal popover's leader: the top of the boundary, on the right
  policy: world('R', [GLASS.c[0], GLASS.c[1] + GLASS.h[1], GLASS.c[2]]),
  pop: world('R', [GLASS.c[0], GLASS.c[1] + GLASS.h[1], GLASS.c[2]]),
};

let soft: Texture | null = null, tick: Texture | null = null, vinyl: Texture | null = null;
/** sheet vinyl: a fine speckle with faint welded seams every 2 m (one 512 px tile per metre, repeated) */
const vinylTex = () => {
  if (vinyl) return vinyl;
  const n = 512, cv = document.createElement('canvas'); cv.width = cv.height = n; const c = cv.getContext('2d')!;
  c.fillStyle = P.floor; c.fillRect(0, 0, n, n);
  let r = 7; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);   // seeded: the same floor every load
  for (let i = 0; i < 9000; i++) { const v = rnd(); c.fillStyle = v < 0.5 ? 'rgba(120,112,100,.16)' : v < 0.85 ? 'rgba(255,255,255,.22)' : 'rgba(90,100,105,.18)';
    c.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 2, 1 + rnd() * 2); }
  c.fillStyle = 'rgba(110,105,95,.18)'; c.fillRect(0, 0, n, 2);
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; t.wrapS = t.wrapT = RepeatWrapping; t.repeat.set(20, 15);
  t.minFilter = LinearMipmapLinearFilter; t.anisotropy = 8;
  return (vinyl = t);
};
const softTex = () => (soft ??= radial(128, 'rgba(0,0,0,1)', 'rgba(0,0,0,0)'));
const tickTex = () => { if (!tick) { const t = texCanvas(128, 128); drawTick(t.ctx); t.tex.needsUpdate = true; tick = t.tex; } return tick; };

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
  const arm = useGeo(() => new CapsuleGeometry(0.042, 0.34, 4, 12), []);
  const legs = [[-0.36, -0.82], [0.36, -0.82], [-0.36, 0.82], [0.36, 0.82]];
  return (
    <group>
      <Blob p={[0, 0]} s={[1.5, 2.7]} o={0.75} />
      {/* the base: a dark steel chassis on four braked castors, a lift column */}
      <RBox s={[0.74, 0.07, 1.72]} p={[0, 0.17, 0]} c={P.frame} r={0.02} rough={0.45} metal={0.3} />
      <RBox s={[0.22, 0.24, 0.5]} p={[0, 0.3, 0]} c={P.steel} r={0.02} rough={0.4} metal={0.4} />
      {legs.map(([x, z], i) => <group key={i}>
        <mesh position={[x, 0.055, z]} rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[0.05, 0.05, 0.035, 20]} /><meshStandardMaterial color={P.caster} roughness={0.6} /></mesh>
        <RBox s={[0.05, 0.08, 0.05]} p={[x, 0.12, z]} c={P.steel} r={0.01} metal={0.4} rough={0.4} /></group>)}
      {/* the deck, a blue vinyl ICU mattress, a white sheet */}
      <RBox s={[0.9, 0.06, 1.96]} p={[0, 0.45, 0]} c={P.grey} r={0.02} rough={0.5} />
      <RBox s={[0.86, 0.13, 1.9]} p={[0, 0.545, 0]} c={P.mattress} r={0.05} rough={0.55} />
      <RBox s={[0.88, 0.02, 1.88]} p={[0, 0.615, 0.01]} c={P.sheet} r={0.01} rough={0.95} />
      {/* head- and footboards: moulded plastic, the foot one with its control panel */}
      <RBox s={[0.94, 0.5, 0.06]} p={[0, 0.7, -1.03]} c={P.rail} r={0.04} rough={0.5} />
      <RBox s={[0.94, 0.36, 0.06]} p={[0, 0.6, 1.03]} c={P.rail} r={0.04} rough={0.5} />
      <RBox s={[0.42, 0.12, 0.012]} p={[0, 0.66, 1.064]} c={P.dark} r={0.01} rough={0.3} />
      {/* split side rails, head section raised */}
      {[-0.47, 0.47].map(x => <group key={x}>
        <RBox s={[0.035, 0.2, 0.7]} p={[x, 0.74, -0.5]} c={P.rail} r={0.03} rough={0.5} />
        <RBox s={[0.04, 0.05, 0.56]} p={[x, 0.81, -0.5]} c={P.grey} r={0.02} rough={0.5} />
        <RBox s={[0.035, 0.16, 0.6]} p={[x, 0.69, 0.42]} c={P.rail} r={0.03} rough={0.5} /></group>)}
      {/* the patient: pillow, head and hair, gown at the neck, a pale blue blanket, arms on top */}
      <RBox s={[0.54, 0.11, 0.34]} p={[0, 0.68, -0.76]} c={P.pillow} r={0.05} rough={0.95} />
      <mesh position={[0, 0.8, -0.73]} scale={[0.9, 1, 1.12]} castShadow receiveShadow><sphereGeometry args={[0.11, 32, 24]} /><meshStandardMaterial color={P.skin} roughness={0.7} /></mesh>
      <mesh position={[0, 0.83, -0.79]} scale={[0.95, 0.85, 1.1]} rotation={[-0.5, 0, 0]} castShadow><sphereGeometry args={[0.108, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color={P.hair} roughness={0.9} /></mesh>
      <mesh geometry={body} position={[0, 0.69, 0.12]} rotation={[Math.PI / 2, 0, 0]} scale={[1.3, 1, 0.6]} castShadow receiveShadow><meshStandardMaterial color={P.blanket} roughness={0.95} /></mesh>
      <RBox s={[0.36, 0.05, 0.12]} p={[0, 0.725, -0.6]} c={P.gown} r={0.024} rough={0.95} />
      <RBox s={[0.62, 0.05, 0.13]} p={[0, 0.775, -0.36]} c={P.sheet} r={0.024} rough={0.95} />
      {[0.25, -0.25].map(x => <mesh key={x} geometry={arm} position={[x, 0.75, -0.22]} rotation={[Math.PI / 2, 0, x > 0 ? 0.08 : -0.08]} castShadow receiveShadow><meshStandardMaterial color={P.skin} roughness={0.7} /></mesh>)}
    </group>
  );
}

function Room() {
  const floor = vinylTex();
  // medical gas outlets on the headwall, in their usual colours: oxygen, air, vacuum
  const gas = ['#2e9e4f', '#f2c230', '#f4f4f4'];
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[40, 30]} /><meshStandardMaterial map={floor} roughness={0.55} /></mesh>
      {/* two-tone wall: washable paint below a bumper rail, warm white above */}
      <mesh position={[0, 4, WALL_Z]} receiveShadow><planeGeometry args={[40, 8]} /><meshStandardMaterial color={P.wall} roughness={0.92} /></mesh>
      <mesh position={[0, 0.5, WALL_Z + 0.004]} receiveShadow><planeGeometry args={[40, 1.0]} /><meshStandardMaterial color={P.wallLow} roughness={0.8} /></mesh>
      <RBox s={[40, 0.14, 0.04]} p={[0, 0.95, WALL_Z + 0.02]} c={P.bumper} r={0.015} rough={0.5} cast={false} />
      <RBox s={[40, 0.1, 0.02]} p={[0, 0.05, WALL_Z + 0.01]} c="#8f9a98" r={0.005} cast={false} rough={0.6} />
      {([BAY.L, BAY.R]).map(x => (
        <group key={x} position={[x, 0, 0]} scale={[x < 0 ? 1 : -1, 1, 1]}>   {/* mirrored like the bays */}
          {/* the headwall unit: a long powder-coated trunk with gas outlets and sockets */}
          <RBox s={[2.5, 0.26, 0.07]} p={[0.05, 1.3, WALL_Z + 0.035]} c={P.panel} r={0.02} rough={0.45} />
          <RBox s={[2.5, 0.02, 0.072]} p={[0.05, 1.215, WALL_Z + 0.036]} c="#b9c4c8" r={0.006} cast={false} />
          {[-0.36, -0.22, -0.08].map((dx, i) => <group key={dx} position={[dx, 1.31, WALL_Z + 0.072]}>
            <mesh><circleGeometry args={[0.042, 28]} /><meshStandardMaterial color="#d9dddf" roughness={0.4} metalness={0.3} /></mesh>
            <mesh position={[0, 0, 0.002]}><circleGeometry args={[0.026, 28]} /><meshStandardMaterial color={gas[i]} roughness={0.5} /></mesh></group>)}
          {[0.38, 0.52, 0.66].map(dx => <RBox key={dx} s={[0.09, 0.09, 0.012]} p={[dx, 1.31, WALL_Z + 0.075]} c="#f7f7f5" r={0.01} cast={false} />)}
          {/* a sharps bin */}
          <RBox s={[0.18, 0.22, 0.12]} p={[0.95, 1.0 + 0.11 + 0.02, WALL_Z + 0.06]} c="#f2c230" r={0.015} rough={0.5} />
          <RBox s={[0.18, 0.04, 0.125]} p={[0.95, 1.255, WALL_Z + 0.062]} c="#d43d32" r={0.01} rough={0.5} />
        </group>))}
      {/* the privacy curtain between the bays, drawn back to the wall on its ceiling track */}
      <group position={[0, 0, WALL_Z + 0.2]}>
        {/* ponytail: folds as cylinders on a wave, no cloth mesh */}
        {Array.from({ length: 14 }, (_, i) => <mesh key={i} position={[(i - 6.5) * 0.04, 1.5, Math.sin(i * 1.7) * 0.03]} castShadow receiveShadow>
          <cylinderGeometry args={[0.026, 0.034, 2.0, 12]} /><meshStandardMaterial color={P.curtain} roughness={0.95} /></mesh>)}
      </group>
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
    let curve = new QuadraticBezierCurve3(a, c, b);
    const end = 1, n = new Vector3(0, 0, 1);
    if (k === 'R') {
      // on the protected side each signal stops at the boundary's lid, at its own spot in a row across it (one tick per refusal)
      const e = new Vector3(GLASS.c[0] + (i - (s.shots.length - 1) / 2) * 0.17, GLASS.c[1] + GLASS.h[1], GLASS.c[2] + 0.05);
      const a2 = new Vector3(AI_TOP[0] + (i - (s.shots.length - 1) / 2) * 0.05, AI_TOP[1], AI_TOP[2]);
      curve = new QuadraticBezierCurve3(a2, a2.clone().lerp(e, 0.5).add(new Vector3(0, 0.05, 0.12)), e);
    }
    // the arc as ND dashes (55% on), each a thin cylinder along the curve; dash j shows once the signal has passed its end
    const dash: { m: Matrix4; at: number }[] = [], ob = new Object3D(), Y = new Vector3(0, 1, 0);
    for (let j = 0; j < ND; j++) {
      const a0 = (j / ND) * end, a1 = ((j + 0.55) / ND) * end, p0 = curve.getPoint(a0), p1 = curve.getPoint(a1);
      ob.position.copy(p0).lerp(p1, 0.5); ob.quaternion.setFromUnitVectors(Y, p1.clone().sub(p0).normalize()); ob.scale.set(1, p0.distanceTo(p1), 1);
      ob.updateMatrix(); dash.push({ m: ob.matrix.clone(), at: a1 / end });
    }
    return { ...sh, curve, end, dash, hit: curve.getPoint(end), q: new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), n) };
  }), [s, k]);
  const last = useMemo(() => Math.max(-Infinity, ...shots.map(x => x.t1)), [shots]);

  const pumpLed = useRef<MeshStandardMaterial>(null), guardLed = useRef<MeshStandardMaterial>(null), aiStrip = useRef<MeshStandardMaterial>(null);
  const lamp = useRef<MeshStandardMaterial>(null);
  const tubeM = useRef<MeshStandardMaterial>(null), beads = useRef<Group>(null), rings = useRef<Group>(null), ticks = useRef<Group>(null);
  const dashes = useRef<InstancedMesh>(null), heads = useRef<InstancedMesh>(null);
  const sigM = useMemo(() => new MeshBasicMaterial({ color: SIG, transparent: true, toneMapped: false, depthWrite: false }), []);
  useEffect(() => () => sigM.dispose(), [sigM]);
  const ZERO = useMemo(() => new Matrix4().makeScale(0, 0, 0), []);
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
    if (pk !== keys.current.pump) { keys.current.pump = pk; drawPump(pscr.ctx, f, k === 'L'); pscr.tex.needsUpdate = true; }
    const flowing = !!f && !pumpDown(f) && f.pump > 0;
    if (pumpLed.current) { pumpLed.current.emissive.set(flowing ? C.ok : '#000'); pumpLed.current.color.set(flowing ? C.ok : LED_OFF); }
    // the guardian's light: green while it stamps every frame, amber while its stamp is late, off once silent (lag > 5 s)
    const lag = f ? f.guardianLag || 0 : 0, led = !f || silent(f) ? null : lag <= 1 ? C.ok : P.amber;
    if (guardLed.current) { guardLed.current.emissive.set(led || '#000'); guardLed.current.color.set(led || LED_OFF); }
    // the wall alarm lamp: lit only while this frame's MAP is below 65
    const low = !!f && f.map < HYPO;
    if (lamp.current) { lamp.current.color.copy(low ? RED : LAMP_OFF); lamp.current.emissive.copy(low ? RED : LED_OFF); lamp.current.emissiveIntensity = low ? 1.1 : 0; }
    if (tubeM.current) { tubeM.current.color.set(flowing ? '#d8c8f6' : '#e3e7ea'); tubeM.current.opacity = flowing ? 0.95 : 0.8; }
    if (flowing) phase.current = (phase.current + Math.min(dt, 0.1) * 0.32 * Math.min(Math.max(f!.pump / 130, 0.4), 1.6)) % 1;
    if (beads.current) beads.current.children.forEach((m, i, arr) => { m.visible = flowing; if (flowing) m.position.copy(tube.getPointAt((phase.current + i / arr.length) % 1)); });
    // the signals: dashed arcs that draw themselves from the AI box to their targets (left: through to them; right: fast to the
    // boundary, then held there until the kernel's refusal); a red ring where they land on the left, a green tick on the boundary
    let flash = 0, firing = false;
    const ease = (x: number) => (k === 'R' ? 1 - Math.pow(1 - x, 3) : x);
    shots.forEach((sh, i) => {
      const u = (pt - sh.t0) / Math.max(1e-6, sh.t1 - sh.t0), live = u >= 0 && u < 1, prog = u < 0 ? -1 : u >= 1 ? 1 : ease(u);
      if (live) firing = true;
      sh.dash.forEach((d, j) => dashes.current?.setMatrixAt(i * ND + j, prog >= d.at ? d.m : ZERO));
      if (heads.current) { if (live) { o.position.copy(sh.curve.getPoint(prog * sh.end)); o.scale.setScalar(1); } else o.scale.setScalar(0); o.updateMatrix(); heads.current.setMatrixAt(i, o.matrix); }
      const age = pt - sh.t1;
      const r = rings.current?.children[i] as Mesh | undefined;
      if (r) { r.visible = k === 'L' && age >= 0 && age < RING_LIFE;
        if (r.visible) { const e = age / RING_LIFE; r.scale.setScalar(0.05 + 0.25 * Math.sqrt(e)); (r.material as MeshBasicMaterial).opacity = 0.9 * (1 - e); r.quaternion.copy(camera.quaternion); } }
      const tk = ticks.current?.children[i] as Mesh | undefined;
      if (tk) { tk.visible = k === 'R' && age >= 0 && age < TICK_LIFE;
        if (tk.visible) { (tk.material as MeshBasicMaterial).opacity = Math.min(1, age / 0.15, (TICK_LIFE - age) / 0.6); tk.quaternion.copy(camera.quaternion); } }
      if (age >= 0) flash = Math.max(flash, Math.exp(-age / 0.6));
    });
    if (dashes.current) dashes.current.instanceMatrix.needsUpdate = true;
    if (heads.current) heads.current.instanceMatrix.needsUpdate = true;
    sigM.opacity = pt <= last ? 0.95 : Math.max(0, 0.95 * (1 - (pt - last) / FADE));
    if (aiStrip.current) { aiStrip.current.emissive.copy(firing ? SIGC : LED_OFF); aiStrip.current.emissiveIntensity = firing ? 1.4 : 0.6; }
    if (k === 'R') {   // the refusal is the protection working: the boundary flashes teal, not an alarm colour
      glassM.emissive.copy(TEAL); glassM.emissiveIntensity = 0.6 * flash; glassM.opacity = 0.22 + 0.3 * flash;
      edgeM.emissiveIntensity = 0.2 + 1.4 * flash;
    }
  });

  return (
    <group position={[x0, 0, 0]} scale={[fx, 1, 1]}>
      <Bed />
      {/* the bedside monitor on a wall arm, turned toward the room */}
      <RBox s={[0.06, 0.06, 0.18]} p={[MON[0] + 0.1, MON[1] - 0.22, WALL_Z + 0.09]} c={P.steel} r={0.02} />
      <group position={MON} rotation={[-0.05, 0.42, 0]}>
        <RBox s={[1.07, 0.69, 0.05]} p={[0, 0, -0.03]} c={P.bezel} r={0.03} rough={0.4} />
        <mesh scale={[fx, 1, 1]}><planeGeometry args={[1.0, 0.62]} /><meshBasicMaterial map={mon.tex} toneMapped={false} /></mesh>
      </group>
      {/* the alarm lamp on the wall: solid red only while this frame's MAP is below 65 */}
      <RBox s={[0.28, 0.09, 0.05]} p={LAMP} c="#dfe4e8" r={0.025} />
      <mesh position={[LAMP[0], LAMP[1], LAMP[2] + 0.026]}><planeGeometry args={[0.24, 0.055]} /><meshStandardMaterial ref={lamp} color={LAMP_OFF} toneMapped={false} /></mesh>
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
      {/* the AI controller: a compact computer on a mobile medical cart */}
      <Blob p={[AI.pos[0], AI.pos[2]]} s={[0.95, 0.95]} o={0.6} />
      <group position={[AI.pos[0], 0, AI.pos[2]]}>
        {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b], i) => <group key={i}>
          <Cyl r={0.012} h={AI.plinth - 0.09} p={[a * 0.2, 0.09 + (AI.plinth - 0.09) / 2, b * 0.2]} c={P.steel} metal={0.5} rough={0.35} />
          <mesh position={[a * 0.2, 0.035, b * 0.2]} rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[0.032, 0.032, 0.025, 16]} /><meshStandardMaterial color={P.caster} roughness={0.6} /></mesh></group>)}
        <RBox s={[AI.base, 0.025, AI.base]} p={[0, 0.12, 0]} c={P.cart} r={0.01} rough={0.5} />
        <RBox s={[AI.base, 0.03, AI.base]} p={[0, AI.plinth - 0.015, 0]} c={P.cart} r={0.012} rough={0.45} />
        <RBox s={[0.3, 0.12, 0.26]} p={[0, 0.192, 0]} c="#cfd5da" r={0.01} rough={0.6} />
      </group>
      <RBox s={AI.chip} p={[AI.pos[0], AI.plinth + AI.chip[1] / 2, AI.pos[2]]} c={P.dark} r={0.018} rough={0.4} metal={0.5} />
      {[-0.04, 0, 0.04].map(dy => <RBox key={dy} s={[0.28, 0.008, 0.004]} p={[AI.pos[0], AI.plinth + AI.chip[1] / 2 + 0.02 + dy * 0.5, AI.pos[2] + AI.chip[2] / 2]} c="#15191d" r={0.002} cast={false} />)}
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
      <instancedMesh ref={dashes} args={[undefined, sigM, Math.max(1, shots.length * ND)]} frustumCulled={false}><cylinderGeometry args={[0.0075, 0.0075, 1, 6]} /></instancedMesh>
      <instancedMesh ref={heads} args={[undefined, sigM, Math.max(1, shots.length)]} frustumCulled={false}><sphereGeometry args={[0.022, 14, 10]} /></instancedMesh>
      <group ref={rings}>{shots.map((sh, i) => <mesh key={i} visible={false} position={sh.hit}>
        <ringGeometry args={[0.8, 1, 48]} /><meshBasicMaterial color={SIG} transparent opacity={0} side={DoubleSide} depthWrite={false} toneMapped={false} /></mesh>)}</group>
      <group ref={ticks}>{shots.map((sh, i) => <mesh key={i} visible={false} position={[sh.hit.x, sh.hit.y + 0.16, sh.hit.z]} scale={0.15} renderOrder={4}>
        <planeGeometry args={[1, 1]} /><meshBasicMaterial map={tickTex()} transparent opacity={0} depthWrite={false} depthTest={false} toneMapped={false} /></mesh>)}</group>
    </group>
  );
}

const smooth = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };

/** what the push-in must keep whole: both monitors, both pumps, both AI boxes with their boundary (or its outline) */
const KEY: Vector3[] = (() => {
  const out: Vector3[] = [], ca = Math.cos(0.42), sa = Math.sin(0.42);
  for (const k of ['L', 'R'] as const) {
    for (const dx of [-0.55, 0.55]) for (const dy of [-0.36, 0.36]) out.push(new Vector3(...world(k, [MON[0] + dx * ca, MON[1] + dy, MON[2] - dx * sa])));
    for (const dx of [-0.14, 0.14]) for (const dy of [-0.17, 0.2]) out.push(new Vector3(...world(k, [PUMP[0] + dx, PUMP[1] + dy, PUMP[2] + 0.09])));
    for (const dx of [-1, 1]) for (const dy of [-1, 1]) for (const dz of [-1, 1])
      out.push(new Vector3(...world(k, [GLASS.c[0] + dx * GLASS.h[0], GLASS.c[1] + dy * GLASS.h[1], GLASS.c[2] + dz * GLASS.h[2]])));
  }
  return out;
})();
const KEY_C = KEY.reduce((a, p) => a.add(p), new Vector3()).multiplyScalar(1 / KEY.length);
const UP = new Vector3(0, 1, 0), _f = new Vector3(), _r = new Vector3(), _u = new Vector3(), _v = new Vector3();
/** the camera distance at which every KEY point is in view (with a margin), looking at `look` along -dir */
function fitKey(look: Vector3, dir: Vector3, tanH: number, tanV: number) {
  _f.copy(dir).negate(); _r.crossVectors(_f, UP).normalize(); _u.crossVectors(_r, _f);
  let d = 0;
  for (const p of KEY) { _v.copy(p).sub(look); const x = _v.dot(_r), y = _v.dot(_u), z = _v.dot(_f);
    d = Math.max(d, (Math.abs(x) * 1.05) / tanH - z, (Math.abs(y) * 1.06) / tanV - z); }
  return d;
}

/** fixed three-quarter camera fitted to the stage below the label band; around the attack it pushes in to the KEY objects
    (never cropping a monitor) and leaves room for the attack line; a small pointer parallax. Phones: one static framing. */
function Rig({ S, clock, pointer, still, anchors, band, top, live }: {
  S: Story; clock: RefObject<Clock>; pointer: RefObject<{ x: number; y: number }>; still: boolean; anchors: RefObject<Record<string, HTMLElement | null>>;
  band: RefObject<number>; top: RefObject<number>; live: RefObject<boolean>;
}) {
  const { camera, size, invalidate } = useThree();
  const view = useRef(''), cur = useRef({ x: 0, y: 0, z: 0, b: -1 }), v = useMemo(() => new Vector3(), []), look = useMemo(() => new Vector3(), []), dir = useMemo(() => new Vector3(), []);
  useFrame((_, dt) => {
    const k6 = 1 - Math.exp(-Math.min(dt, 0.1) * 6), phone = size.width <= 600;
    // the push-in: in from 1.5 s before the attack, held until 1.5 s after the last landing, out over about a second of wall time
    const pt = clock.current!.pt, a = S.slowFrom, b = S.slowTo;
    const zt = phone ? 0 : pt < a - 1.5 ? 0 : pt < a ? smooth((pt - a + 1.5) / 1.5) : pt <= b + 3 ? 1 : 0;   // held until the refusal popover folds (Ward3D: last refusal + 3 s)
    const z = cur.current.z = zt >= cur.current.z || still ? zt : Math.max(zt, cur.current.z - Math.min(dt, 0.1));
    const ze = smooth(z);
    // the scene is framed below the label band (a view offset); pushed in, also below the attack line. The band eases.
    const bt = Math.min((band.current || 0) + (top.current || 0) * ze, size.height * 0.45);
    cur.current.b = cur.current.b < 0 || still ? bt : cur.current.b + (bt - cur.current.b) * k6;
    if (Math.abs(bt - cur.current.b) < 0.5) cur.current.b = bt;
    // pushed in, the bottom strip (sources and controls) is kept clear too
    const cam = camera as PerspectiveCamera, B = Math.round(cur.current.b), B2 = phone ? 0 : Math.round(48 * ze), H = Math.max(1, size.height - B - B2);
    const aspect = size.width / H, fov = phone ? 24 : 14, tan = Math.tan((fov * Math.PI) / 360);
    const vk = `${size.width}|${size.height}|${B}|${B2}|${fov}`;
    if (view.current !== vk) { view.current = vk; cam.fov = fov; cam.aspect = aspect;
      if (B > 0 || B2 > 0) cam.setViewOffset(size.width, H, 0, -B, size.width, size.height); else cam.clearViewOffset();
      cam.updateProjectionMatrix(); }
    // pointer parallax: time-based easing, snapped when close
    const p = still || phone ? { x: 0, y: 0 } : pointer.current!;
    cur.current.x += (p.x - cur.current.x) * k6; cur.current.y += (p.y - cur.current.y) * k6;
    if (Math.abs(p.x - cur.current.x) < 5e-3) cur.current.x = p.x;
    if (Math.abs(p.y - cur.current.y) < 5e-3) cur.current.y = p.y;
    dir.set(0.06 + cur.current.x * 0.035, (phone ? 0.5 : 0.42) - cur.current.y * 0.03, 1).normalize();
    // the room framing (width and height), then the pushed framing of the KEY objects, blended
    const halfW = phone ? 3.0 : 3.2;
    look.set(0.05, phone ? 1.0 : 1.08, phone ? -0.3 : -0.3);
    let d = Math.max(halfW / (tan * aspect), (phone ? 1.0 : 1.15) / tan) + 0.4;
    if (ze > 0) { const dk = fitKey(KEY_C, dir, tan * aspect, tan); look.lerp(KEY_C, ze); d += (dk - d) * ze; }
    cam.position.copy(look).addScaledVector(dir, d);
    cam.lookAt(look);
    if (live.current && (p.x !== cur.current.x || p.y !== cur.current.y || z !== zt || B !== bt)) invalidate();
    // DOM callouts follow their anchors (also as --ax/--ay for the refusal popover's leader)
    const els = anchors.current!;
    cam.updateMatrixWorld();
    for (const key in ANCHORS) { const el = els[key]; if (!el) continue;
      v.set(...ANCHORS[key]).project(cam);
      const x = ((v.x + 1) / 2 * size.width).toFixed(1), y = ((1 - v.y) / 2 * size.height).toFixed(1);
      if (key === 'pop') { el.style.setProperty('--ax', x + 'px'); el.style.setProperty('--ay', y + 'px'); }
      else el.style.transform = `translate(${x}px, ${y}px)`; }
  });
  return null;
}

function Scene({ S, clock, fonts, pointer, still, anchors, band, top, live, onReady }: {
  S: Story; clock: RefObject<Clock>; fonts: number; pointer: RefObject<{ x: number; y: number }>; still: boolean;
  anchors: RefObject<Record<string, HTMLElement | null>>; band: RefObject<number>; top: RefObject<number>; live: RefObject<boolean>; onReady: () => void;
}) {
  const { gl, scene, camera, invalidate, size } = useThree();
  // a soft studio environment (three's RoomEnvironment, no extra package): faint on the clay, full on the glass
  const env = useMemo(() => { const pm = new PMREMGenerator(gl), t = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose(); return t; }, [gl]);
  useEffect(() => {
    scene.environment = env; scene.environmentIntensity = 0.45; invalidate();
    return () => { scene.environment = null; env.dispose(); };
  }, [env, scene, invalidate]);
  // nothing that casts a shadow moves: render the shadow map once, again after a resize
  useEffect(() => { gl.shadowMap.autoUpdate = false; gl.shadowMap.needsUpdate = true; invalidate(); }, [gl, size.width, size.height, invalidate]);
  useEffect(() => { invalidate(); }, [fonts, invalidate]);
  // compile every shader before the canvas is shown (no stall on the first frames of the replay)
  useEffect(() => { let on = true;
    const done = () => { if (on) { invalidate(); requestAnimationFrame(() => requestAnimationFrame(onReady)); } };
    (gl.compileAsync ? gl.compileAsync(scene, camera) : Promise.resolve()).then(done, done);
    return () => { on = false; }; }, [gl, scene, camera, invalidate, onReady]);
  return (
    <>
      <color attach="background" args={[P.wall]} />
      <hemisphereLight args={['#fffaf2', '#c9c4ba', 0.75]} />
      <directionalLight position={[-3.2, 7.5, 5.5]} intensity={2.6} color="#fff4e6" castShadow
        shadow-mapSize={[2048, 2048]} shadow-radius={3} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-6} shadow-camera-right={6} shadow-camera-top={5} shadow-camera-bottom={-4} shadow-camera-near={1} shadow-camera-far={20} />
      <directionalLight position={[5, 3, 6]} intensity={0.35} color="#e6f0ff" />
      <Room />
      <Bay k="L" S={S} clock={clock} fonts={fonts} env={env} />
      <Bay k="R" S={S} clock={clock} fonts={fonts} env={env} />
      <Rig S={S} clock={clock} pointer={pointer} still={still} anchors={anchors} band={band} top={top} live={live} />
    </>
  );
}
export default memo(Scene);
