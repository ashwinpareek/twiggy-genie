import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import './index.css';
import Landing from './pages/Landing';

const Genie = lazy(() => import('./pages/Genie'));
const Login = lazy(() => import('./pages/Login'));
const Group = lazy(() => import('./pages/Group'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/genie" element={<Genie />} />
          <Route path="/login" element={<Login />} />
          <Route path="/g/:code" element={<Group />} />
          <Route path="*" element={<Landing />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
