// frontend/src/App.js
import React, { useEffect, useState, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Link, useNavigate } from 'react-router-dom';
import PrivateRoute from './components/PrivateRoute';
import API, { clearAuthToken } from './api';

// Lazy pages for better performance
const Home = lazy(() => import('./pages/Home'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const Profile = lazy(() => import('./pages/Profile'));
const Academic = lazy(() => import('./pages/Academic'));
const Documents = lazy(() => import('./pages/Documents'));
const Projects = lazy(() => import('./pages/Projects'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));

function ResetPassword() {
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    setMsg('');
    if (!email || !newPassword) return setErr('Provide email and new password');
    setBusy(true);
    try {
      const res = await API.post('/auth/reset-password', { email, newPassword });
      setMsg(res.data.message || 'Password reset successfully. Please login.');
      setEmail('');
      setNewPassword('');
    } catch (e) {
      setErr(e?.userMessage || e?.response?.data?.error || e?.message || 'Reset failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="centered" style={{ padding: 20 }}>
      <form className="card" onSubmit={submit} style={{ maxWidth: 480, width: '100%' }}>
        <h2 style={{ marginTop: 0 }}>Reset password</h2>
        <label>
          Email
          <input value={email} onChange={e => setEmail(e.target.value)} type="email" placeholder="you@example.com" required />
        </label>
        <label>
          New password
          <input value={newPassword} onChange={e => setNewPassword(e.target.value)} type="password" placeholder="At least 6 characters" required />
        </label>
        <button type="submit" disabled={busy}>{busy ? 'Resetting...' : 'Reset password'}</button>
        {msg && <div className="info">{msg}</div>}
        {err && <div className="error">{err}</div>}
      </form>
    </div>
  );
}

function MainApp() {
  const navigate = useNavigate();
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('user') || 'null');
    } catch (e) {
      return null;
    }
  });
  const [dark, setDark] = useState(() => localStorage.getItem('darkMode') === '1');

  useEffect(() => {
    // update when localStorage user changes in another tab
    function onStorage(e) {
      if (e.key === 'user') {
        try { setUser(JSON.parse(e.newValue || 'null')); } catch { setUser(null); }
      }
      if (e.key === 'darkMode') {
        setDark(e.newValue === '1');
      }
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    document.body.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('darkMode', dark ? '1' : '0');
  }, [dark]);

  function logout() {
    try {
      clearAuthToken();
    } catch (e) {}
    localStorage.removeItem('user');
    setUser(null);
    navigate('/login', { replace: true });
  }

  // update user state if localStorage user changes (simple sync after login/register)
  useEffect(() => {
    const stored = localStorage.getItem('user');
    try {
      setUser(stored ? JSON.parse(stored) : null);
    } catch {
      setUser(null);
    }
  }, []);

  return (
    <>
      <nav className="topnav" role="navigation" aria-label="Main navigation">
        <Link to="/">Home</Link>

        {user ? (
          <>
            {user.role === 'student' && (
              <>
                <Link to="/profile">Profile</Link>
                <Link to="/academic">Academic</Link>
                <Link to="/documents">Documents</Link>
                <Link to="/projects">Projects</Link>
              </>
            )}

            {user.role === 'admin' && <Link to="/admin">Admin</Link>}

            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
              <button onClick={() => setDark(d => !d)} title="Toggle dark mode" style={{ cursor: 'pointer' }}>
                {dark ? '🌙' : '☀️'}
              </button>
              <span style={{ fontSize: 14 }}>{user.fullName || user.email}</span>
              <button onClick={logout} style={{ marginLeft: 8 }}>Logout</button>
            </div>
          </>
        ) : (
          <>
            <Link to="/login">Login</Link>
            <Link to="/register">Register</Link>
          </>
        )}
      </nav>

      <Suspense fallback={<div style={{ padding: 20 }}>Loading…</div>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/reset-password" element={<ResetPassword />} />

          {/* Protected student pages */}
          <Route path="/profile" element={<PrivateRoute role="student"><Profile /></PrivateRoute>} />
          <Route path="/academic" element={<PrivateRoute role="student"><Academic /></PrivateRoute>} />
          <Route path="/documents" element={<PrivateRoute role="student"><Documents /></PrivateRoute>} />
          <Route path="/projects" element={<PrivateRoute role="student"><Projects /></PrivateRoute>} />

          {/* Protected admin page */}
          <Route path="/admin" element={<PrivateRoute role="admin"><AdminDashboard /></PrivateRoute>} />

          {/* Simple 404 */}
          <Route path="*" element={<div style={{ padding: 20 }}>Page not found — <Link to="/">Go home</Link></div>} />
        </Routes>
      </Suspense>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <MainApp />
    </BrowserRouter>
  );
}
