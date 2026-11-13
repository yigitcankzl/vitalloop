// Shared VitalLoop brand bar. Usage: <script src="brand.js" data-page="monitor"></script> as the first element of <body>.
(function () {
  const me = document.currentScript, page = me && me.dataset.page;
  const links = [['home', 'home.html', 'Overview'], ['attack', 'attack.html', 'Try to break it'], ['devices', 'devices.html', 'Six therapies'],
                 ['or', 'or.html', 'Surgical arm'], ['theatre', 'theatre.html', 'Operating room'], ['monitor', 'monitor.html', 'Bedside'],
                 ['twin', 'twin.html?replay=1', 'Two targets'], ['sched', 'sched.html', 'Kernel trace'], ['faults', 'faults.html', 'Fault wall'],
                 ['replay', 'replay.html', 'Runs']];
  const bar = document.createElement('div');
  bar.setAttribute('role', 'banner');
  bar.className = 'vl-bar';
  bar.innerHTML = `<a class="vl-logo" href="home.html" aria-label="VitalLoop home">
      <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="8" fill="#0d2430" stroke="#1d4f63"/>
        <path d="M16 6.5a9.5 9.5 0 1 1-8.6 5.4" fill="none" stroke="#3fd0f5" stroke-width="2" stroke-linecap="round"/>
        <path d="M5 17h5l2-5 3 10 2.5-7 1.5 2H27" fill="none" stroke="#3ddc84" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>
      VitalLoop <small>on QNX 8.0</small></a>
    <nav>${links.map(([k, h, t]) => `<a href="${h}"${k === page ? ' class="on" aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    <div class="vl-right"><span class="vl-pill qnx">QNX 8.0 · recorded</span><span class="vl-pill nmd">Not a medical device</span></div>`;
  me.replaceWith(bar);
})();
