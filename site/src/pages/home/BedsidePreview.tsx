// The bedside monitor on the landing page: the real Bedside page in embed mode at its design size (1100 x 619, nothing
// scaled down, so every label keeps its size), cropped by its frame: the screen runs off the frame's right edge.
// On narrow screens, or while Bedside is not available, the recorded GIF of the apnea run stands in (as the old page does).
import { Component, type ComponentType, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { doc } from '../../lib/rec';

const Bedside = lazy(() => import('../Bedside')) as unknown as ComponentType<{ embed?: boolean; run?: string; from?: number; x?: number }>;
const RUN = 'secure-1cpu-all-faults', FROM = 1255, X = 5;

class Guard extends Component<{ onFail: () => void; children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch() { this.props.onFail(); }
  render() { return this.state.bad ? null : this.props.children; }
}
// runs once the lazy page has rendered
function Probe({ check }: { check: () => void }) { useEffect(check, []); return null; }   // after the frame's ref is set

export default function BedsidePreview() {
  const box = useRef<HTMLDivElement>(null), live = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(() => matchMedia('(min-width: 901px)').matches);
  const [failed, setFailed] = useState(false);
  const [up, setUp] = useState(false);
  useEffect(() => { const mq = matchMedia('(min-width: 901px)'), f = () => setWide(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); }, []);
  const gif = !wide || failed;
  // a page that ignores `embed` (not ported yet) is not a monitor: fall back to the recording's GIF
  const check = () => { const el = live.current; if (!el) return; if (/not ported yet/i.test(el.textContent || '') || !el.firstElementChild) setFailed(true); else setUp(true); };
  return (
    <div className="wrap hm-mon-grid">
      <div>
        <h2 className="hm-h2 h2-lg">{gif ? 'A ward patient stops breathing, recorded on QNX.' : 'A 40-minute QNX run with 14 faults and attacks, on the bedside monitor.'}</h2>
        <p className="hm-sub">The same recordings drive a full bedside monitor: 1 Hz trends of the recorded values, every therapy, the QNX processes and IEC 60601-1-8 alarms.</p>
        <p><Link to={`/bedside?run=${RUN}&from=${FROM}&x=${X}`}>Open the monitor</Link></p>
      </div>
      <div className="hm-bezel" ref={box}>
        <div className={'hm-screen' + (gif ? ' hm-gif' : '') + (up && !gif ? ' hm-up' : '')}>
          {gif
            ? <img src={doc('media/apnea.gif')} loading="lazy" alt="The bedside monitor replaying a recorded QNX 8.0 run: a ward patient on an opioid pump stops breathing and the interlock holds the opioid" />
            : <div className="hm-live" ref={live} inert aria-label="Bedside monitor replaying the secured all-faults run recorded on QNX 8.0">
                <Guard onFail={() => setFailed(true)}><Suspense fallback={null}><Bedside embed run={RUN} from={FROM} x={X} /><Probe check={check} /></Suspense></Guard></div>}
        </div>
        <div className="hm-devbar">{gif
          ? <>Replaying <code>secure-bed-apnea</code>, recorded on QNX 8.0 in QEMU</>
          : <>Replaying <code>{RUN}</code>, recorded on QNX 8.0 in QEMU. Recorded 1 Hz trends, no waveforms synthesised. Shown at full size; the rest of the screen is past the frame's edge.</>}</div>
      </div>
    </div>
  );
}
