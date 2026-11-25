import { Link } from 'react-router-dom';
import { GITHUB, REPO, doc } from '../lib/rec';
import { GROUPS, warm } from './routes';

// the five pages and their views, then the documents, then the disclaimer
const PAGES = GROUPS.flatMap(g => g.pages);
const DOCS: [string, string][] = [[REPO + 'README.md', 'README'], [doc('for-judges.md'), 'For judges'], [doc('known-gaps.md'), 'Known gaps'], [doc('qnx-design.md'), 'QNX design'],
  [doc('risk.md'), 'Risk file'], [doc('clinical-review.md'), 'Clinical review'], [doc('ifu.md'), 'Instructions for use'], [doc('codelab.md'), 'Codelab'], [GITHUB, 'Source code']];

export default function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <nav className="row" aria-label="All pages">{PAGES.map(([to, label]) =>
          <Link key={to} to={to} onPointerEnter={() => warm(to)} onFocus={() => warm(to)}>{label}</Link>)}</nav>
        <nav className="row docs" aria-label="Documents">{DOCS.map(([href, label]) => <a key={href} href={href}>{label}</a>)}</nav>
        <p>Not a medical device. The controllers and thresholds are illustrative and not clinically validated. Patient physiology comes from the
          Pulse Physiology Engine (Kitware, Apache-2.0). Everything ran on QNX 8.0 in QEMU, so no real-time latency on hardware is claimed. Apache-2.0.</p>
      </div>
    </footer>
  );
}
