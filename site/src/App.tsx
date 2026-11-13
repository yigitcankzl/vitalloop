import { lazy } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import Layout from './ui/Layout';

// one lazy chunk per page: a page that fails to compile does not take the others down
const P = {
  Home: lazy(() => import('./pages/Home')), Attack: lazy(() => import('./pages/Attack')), Therapies: lazy(() => import('./pages/Therapies')),
  Arm: lazy(() => import('./pages/Arm')), OperatingRoom: lazy(() => import('./pages/OperatingRoom')), Bedside: lazy(() => import('./pages/Bedside')),
  Twin: lazy(() => import('./pages/Twin')), Trace: lazy(() => import('./pages/Trace')), Faults: lazy(() => import('./pages/Faults')),
  Runs: lazy(() => import('./pages/Runs')), Station: lazy(() => import('./pages/Station')), Dashboard: lazy(() => import('./pages/Dashboard')),
};
export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<P.Home />} /><Route path="/attack" element={<P.Attack />} /><Route path="/therapies" element={<P.Therapies />} />
          <Route path="/arm" element={<P.Arm />} /><Route path="/or" element={<P.OperatingRoom />} /><Route path="/bedside" element={<P.Bedside />} />
          <Route path="/twin" element={<P.Twin />} /><Route path="/trace" element={<P.Trace />} /><Route path="/faults" element={<P.Faults />} />
          <Route path="/runs" element={<P.Runs />} /><Route path="/station" element={<P.Station />} /><Route path="/dashboard" element={<P.Dashboard />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
