// frontend/src/PrivateRoute.jsx
import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';

/**
 * PrivateRoute wrapper
 * Props:
 *  - children: react nodes to render when authorized
 *  - role: string (single allowed role)
 *  - roles: array of strings (multiple allowed roles)
 *  - redirectTo: login path (default '/login')
 */
export default function PrivateRoute({ children, role, roles, redirectTo = '/login' }) {
  const location = useLocation();
  const token = localStorage.getItem('token');

  // safe parse user from localStorage
  let user = null;
  try {
    user = JSON.parse(localStorage.getItem('user') || 'null');
  } catch (e) {
    // malformed user in storage — clear it to avoid future errors
    try { localStorage.removeItem('user'); } catch {}
    user = null;
  }

  // helper: best-effort check for JWT expiration
  function tokenExpired(tok) {
    if (!tok || typeof tok !== 'string') return false;
    const parts = tok.split('.');
    if (parts.length !== 3) return false;
    try {
      // base64 decode payload (handle URL-safe base64)
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (!payload || typeof payload !== 'object') return false;
      if (payload.exp && Number.isFinite(payload.exp)) {
        return Date.now() >= payload.exp * 1000;
      }
      return false;
    } catch {
      return false;
    }
  }

  // redirect to login if missing token or token expired
  if (!token) {
    return <Navigate to={redirectTo} replace state={{ from: location }} />;
  }
  if (tokenExpired(token)) {
    // clear local session and redirect to login
    try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch {}
    return <Navigate to={redirectTo} replace state={{ from: location, reason: 'token_expired' }} />;
  }

  // role checks: support `role` (string) or `roles` (array)
  if (role && user?.role !== role) {
    return (
      <div role="alert" aria-live="polite" style={{ padding: 20 }}>
        <strong>Access denied</strong>
        <div style={{ marginTop: 6 }}>You do not have the required permissions to view this page.</div>
      </div>
    );
  }

  if (Array.isArray(roles) && roles.length > 0 && !roles.includes(user?.role)) {
    return (
      <div role="alert" aria-live="polite" style={{ padding: 20 }}>
        <strong>Access denied</strong>
        <div style={{ marginTop: 6 }}>You do not have the required permissions to view this page.</div>
      </div>
    );
  }

  // authorized — render children
  return children;
}
