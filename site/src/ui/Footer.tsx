import { Link } from 'react-router-dom';
import { REPO, doc } from '../lib/rec';
import { GROUPS, warm } from './routes';

// columns that mirror the navigation (a page with tabs lists them; a page without is its heading's link), then the documents
const NAV = GROUPS.filter(g => g.label !== 'Overview');
const DOCS: [string, string][] = [[REPO + 'README.md', 'README'], [doc('known-gaps.md'), 'Known gaps'], [doc('qnx-design.md'), 'QNX design'], [doc('risk.md'), 'Risk file'],
  [doc('clinical-review.md'), 'Clinical review'], [doc('ifu.md'), 'Instructions for use'], [doc('codelab.md'), 'Codelab']];
const Ext = ({ href, children }: { href: string; children: string }) => <a href={href} target="_blank" rel="noopener">{children}</a>;
const In = ({ to, children }: { to: string; children: string }) => <Link to={to} onPointerEnter={() => warm(to)} onFocus={() => warm(to)}>{children}</Link>;

export default function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <div className="foot-cols">
          {NAV.map(g => <nav key={g.label} aria-label={g.label}>{g.pages.length > 1
            ? <><h2>{g.label}</h2><ul>{g.pages.map(([to, label]) => <li key={to}><In to={to}>{label}</In></li>)}</ul></>
            : <h2><In to={g.pages[0][0]}>{g.label}</In></h2>}</nav>)}
          <nav aria-label="Docs"><h2>Docs</h2><ul>{DOCS.map(([href, label]) => <li key={href}><Ext href={href}>{label}</Ext></li>)}</ul></nav>
        </div>
        <div className="foot-end">
          <p>Not a medical device. The controllers and thresholds are illustrative and not clinically validated. Patient physiology comes
            from the Pulse Physiology Engine (Kitware, Apache-2.0). Everything ran in QEMU, so no real-time latency on hardware is claimed.</p>
          <p className="foot-lic">Apache-2.0</p>
        </div>
      </div>
    </footer>
  );
}
