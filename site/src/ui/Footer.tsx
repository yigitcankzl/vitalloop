import { Link } from 'react-router-dom';
import { REPO, doc } from '../lib/rec';
import { GROUPS, warm } from './routes';

// five columns that mirror the navigation: the three product groups, the evidence, the documents
const NAV = GROUPS.filter(g => ['Attacks', 'Therapies', 'Kernel'].includes(g.label));
const DOCS: [string, string][] = [[REPO + 'README.md', 'README'], [doc('qnx-design.md'), 'QNX design'], [doc('risk.md'), 'Risk file'],
  [doc('clinical-review.md'), 'Clinical review'], [doc('ifu.md'), 'Instructions for use'], [doc('codelab.md'), 'Codelab']];
const Ext = ({ href, children }: { href: string; children: string }) => <a href={href} target="_blank" rel="noopener">{children}</a>;
const In = ({ to, children }: { to: string; children: string }) => <Link to={to} onPointerEnter={() => warm(to)} onFocus={() => warm(to)}>{children}</Link>;

export default function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <div className="foot-cols">
          {NAV.map(g => <nav key={g.label} aria-label={g.label}><h2>{g.label}</h2><ul>{g.pages.map(([to, label]) => <li key={to}><In to={to}>{label}</In></li>)}</ul></nav>)}
          <nav aria-label="Evidence"><h2>Evidence</h2><ul>
            <li><In to="/faults">Fault wall</In></li><li><In to="/runs">All runs</In></li><li><Ext href={doc('known-gaps.md')}>Known gaps</Ext></li></ul></nav>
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
