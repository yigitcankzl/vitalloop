import { HashRouter, Route, Routes } from 'react-router-dom';
import Layout from './ui/Layout';
import NotFound from './ui/NotFound';
import { PAGES } from './ui/routes';

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          {PAGES.map(([path, Page]) => <Route key={path} path={path} element={<Page />} />)}
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
