import { HashRouter, Route, Routes } from 'react-router-dom';
import Layout from './ui/Layout';
import NotFound from './ui/NotFound';
import { PATHS, RoutePage } from './ui/routes';

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          {PATHS.map(path => <Route key={path} path={path} element={<RoutePage key={path} path={path} />} />)}
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
