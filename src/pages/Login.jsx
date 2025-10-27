// frontend/src/pages/Login.jsx
import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate, Link } from 'react-router-dom';
import API, { setAuthToken } from '../api';



export default function Login() {
  const navigate = useNavigate();

  const [form, setForm] = useState({
    email: '',
    password: '',
    role: 'student', // student or admin
    rememberMe: true
  });

  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // MFA state (optional — backend must return mfaRequired & mfaTempToken)
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaToken, setMfaToken] = useState(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState('');

  function onChange(e) {
    const { name, value, type, checked } = e.target;
    setForm(prev => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
  }

  function validate() {
    if (!form.email || !/^\S+@\S+\.\S+$/.test(form.email)) return 'Please enter a valid email';
    if (!form.password || form.password.length < 6) return 'Password must be at least 6 characters';
    if (!['student', 'admin'].includes(form.role)) return 'Invalid role';
    return null;
  }

  async function submitLogin(e) {
    e.preventDefault();
    setError('');
    const v = validate();
    if (v) {
      setError(v);
      return;
    }

    setBusy(true);
    try {
      const payload = { email: form.email.trim(), password: form.password, role: form.role };
      const res = await API.post('/auth/login', payload);

      // If backend indicates MFA is required, show MFA UI (backend must implement)
      if (res.data?.mfaRequired) {
        setMfaRequired(true);
        setMfaToken(res.data?.mfaTempToken || null);
        setBusy(false);
        return;
      }

      // Normal flow: token + user returned
      const token = res.data.token;
      const user = res.data.user;

      // Make axios attach token
      setAuthAndStore(token, user);

      // Redirect by role
      navigate(user.role === 'admin' ? '/admin' : '/profile', { replace: true });
    } catch (err) {
      // Prefer normalized error message from API (api.js sets error.userMessage)
      const msg = err?.userMessage || err?.response?.data?.error || err?.message || 'Login failed';
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  // helper to set token and store user info
  function setAuthAndStore(token, user) {
    // persist token and user
    try {
      // set axios default header and localStorage
      setAuthToken(token);
      // store user info
      localStorage.setItem('user', JSON.stringify(user));
      // optionally store rememberMe flag (not used by axios by default)
      localStorage.setItem('rememberMe', form.rememberMe ? '1' : '0');
    } catch (e) {
      console.warn('Could not persist auth to localStorage', e);
    }
  }

  // Optional MFA verification handler (backend must implement /auth/mfa-verify)
  async function submitMfa(e) {
    e.preventDefault();
    setMfaError('');
    if (!mfaCode || mfaCode.trim().length === 0) {
      setMfaError('Enter the verification code');
      return;
    }
    if (!mfaToken) {
      setMfaError('Missing MFA token — restart login');
      return;
    }

    setMfaBusy(true);
    try {
      // Example endpoint — adjust server route as required
      const res = await API.post('/auth/mfa-verify', { tempToken: mfaToken, code: mfaCode.trim() });
      const { token, user } = res.data;
      setAuthAndStore(token, user);
      navigate(user.role === 'admin' ? '/admin' : '/profile', { replace: true });
    } catch (err) {
      const msg = err?.userMessage || err?.response?.data?.error || err?.message || 'MFA verification failed';
      setMfaError(msg);
    } finally {
      setMfaBusy(false);
    }
  }

  return (
    <div className="centered" style={{ padding: 20 }}>
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} style={{ width: '100%', maxWidth: 520 }}>
        <form className="card" onSubmit={mfaRequired ? submitMfa : submitLogin} aria-live="polite">
          <h2 style={{ marginTop: 0 }}>Sign in</h2>

          {!mfaRequired && (
            <>
              <label htmlFor="role">Role</label>
              <select
                id="role"
                name="role"
                value={form.role}
                onChange={onChange}
                aria-label="Role"
              >
                <option value="student">Student</option>
                <option value="admin">Admin</option>
              </select>

              <label htmlFor="email">Email</label>
              <input
                id="email"
                name="email"
                type="email"
                value={form.email}
                onChange={onChange}
                placeholder="you@example.com"
                required
                aria-required="true"
                aria-invalid={!!error}
                aria-describedby={error ? 'login-error' : undefined}
              />

              <label htmlFor="password">Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={form.password}
                  onChange={onChange}
                  placeholder="Your password"
                  required
                  aria-required="true"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(s => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: 8,
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer'
                  }}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" name="rememberMe" checked={form.rememberMe} onChange={onChange} />
                  Remember me
                </label>
                <div style={{ marginLeft: 'auto' }}>
                  <Link to="/reset-password">Forgot password?</Link>
                </div>
              </div>

              <button type="submit" disabled={busy} style={{ marginTop: 12 }}>
                {busy ? 'Signing in...' : 'Sign in'}
              </button>

              <div style={{ marginTop: 10 }}>
                Don&apos;t have an account? <Link to="/register">Register</Link>
              </div>
            </>
          )}

          {mfaRequired && (
            <>
              <p>An additional verification code is required. Enter the code you received.</p>
              <label htmlFor="mfa">Verification code</label>
              <input
                id="mfa"
                name="mfa"
                type="text"
                value={mfaCode}
                onChange={e => setMfaCode(e.target.value)}
                placeholder="123456"
                aria-required="true"
              />
              <button type="submit" disabled={mfaBusy}>
                {mfaBusy ? 'Verifying…' : 'Verify'}
              </button>
              <div style={{ marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    // fallback: clear MFA UI and reset
                    setMfaRequired(false);
                    setMfaToken(null);
                    setMfaCode('');
                    setMfaError('');
                  }}
                  style={{ background: 'transparent', border: 'none', color: '#0366d6', cursor: 'pointer' }}
                >
                  Back to sign-in
                </button>
              </div>
            </>
          )}

          {/* Error display */}
          {(error || mfaError) && (
            <div id="login-error" className="error" style={{ marginTop: 10 }}>
              {error || mfaError}
            </div>
          )}
        </form>
      </motion.div>
    </div>
  );
}
