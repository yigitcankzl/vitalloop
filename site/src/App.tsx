import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Layout from './ui/Layout';
import NotFound from './ui/NotFound';
import { MOVED, PATHS, RoutePage } from './ui/routes';

// an old route: its new place, with the query it was opened with (#/bedside?run=x → #/product/bedside?run=x)
function Moved({ to }: { to: string }) {
  const [path, q] = to.split('?'), s = new URLSearchParams(useLocation().search);
  new URLSearchParams(q).forEach((v, k) => s.set(k, v));
  return <Navigate replace to={path + (s.size ? '?' + s : '')} />;
}

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          {PATHS.map(path => <Route key={path} path={path} element={<RoutePage key={path} path={path} />} />)}
          {Object.entries(MOVED).map(([from, to]) => <Route key={from} path={from} element={<Moved to={to} />} />)}
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
