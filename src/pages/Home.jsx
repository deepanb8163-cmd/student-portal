// frontend/src/pages/Home.jsx
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import API from '../api';

const POLL_STATUS_MS = 30_000;
const POLL_NOTIF_MS = 20_000;
const ADMIN_POLL_MS = 60_000;
const API_ROOT = process.env.REACT_APP_API_URL || 'http://localhost:5000';

function formatTime(dt) {
  try {
    if (!dt) return '—';
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(dt));
  } catch {
    return String(dt);
  }
}

export default function Home() {
  const navigate = useNavigate();

  // user loaded from localStorage (best-effort)
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; }
  });

  // server / health
  const [serverStatus, setServerStatus] = useState({ ok: null, message: '', when: null, version: null, uptime: null, details: null });
  const [loadingStatus, setLoadingStatus] = useState(true);

  // summary & activity
  const [summary, setSummary] = useState({ documents: 0, certificates: 0, grades: 0, projects: 0, assignments: 0 });
  const [recentActivity, setRecentActivity] = useState([]); // {type, text, when}
  const [loadingSummary, setLoadingSummary] = useState(true);

  // notifications
  const [notifications, setNotifications] = useState([]); // {id, message, when, read}
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadingNotifs, setLoadingNotifs] = useState(true);
  const [notifError, setNotifError] = useState('');

  // admin panel
  const [adminStats, setAdminStats] = useState({
    totalStudents: null,
    pendingVerifications: null,
    recentVerifications: [],
    activeStudentsLast30d: null,
    topStudents: []
  });
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState('');

  // UI-level error & info bar
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  // utility: load server status (tries `/status`, `/health`, then `/`)
  const fetchServerStatus = useCallback(async (signal) => {
    setLoadingStatus(true);
    setError('');
    try {
      const tryPaths = ['/status', '/health', '/'];
      let res = null;
      for (const p of tryPaths) {
        try {
          res = await API.get(p, { signal });
          if (res?.data) break;
        } catch (e) {
          // keep trying
        }
      }
      if (res && res.data) {
        const d = res.data;
        setServerStatus({
          ok: true,
          message: d.message || d.status || 'Backend reachable',
          when: new Date(),
          version: d.version || d.serverVersion || null,
          uptime: d.uptimeSeconds != null ? `${Math.round(d.uptimeSeconds)}s` : d.uptime || null,
          details: d
        });
      } else {
        setServerStatus({ ok: false, message: 'No response from server', when: new Date(), version: null, uptime: null, details: null });
      }
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError') return;
      setServerStatus({ ok: false, message: err?.message || 'Backend unreachable', when: new Date(), version: null, uptime: null, details: null });
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  // load user summary (documents, certs, grades, projects, assignments)
  const fetchSummary = useCallback(async (signal) => {
    setLoadingSummary(true);
    setError('');
    try {
      const res = await API.get('/students/me', { signal });
      const data = res.data || {};
      const documents = Array.isArray(data.documents) ? data.documents.length : 0;
      const certificates = Array.isArray(data.academic?.certificates) ? data.academic.certificates.length : 0;
      const grades = Array.isArray(data.academic?.gradesHistory) ? data.academic.gradesHistory.length : 0;
      const projects = Array.isArray(data.projects) ? data.projects.length : 0;
      const assignments = Array.isArray(data.assignments) ? data.assignments.length : 0;

      setSummary({ documents, certificates, grades, projects, assignments });

      // build recent activity from available arrays — prefer server-provided activity if present
      const activities = [];
      (data.documents || []).slice(-6).reverse().forEach(d => activities.push({
        type: 'document',
        text: `Uploaded document: ${d.filename || 'file'}`,
        when: d.uploadedAt || d.createdAt || new Date()
      }));
      (data.academic?.certificates || []).slice(-6).reverse().forEach(c => activities.push({
        type: 'certificate',
        text: `${c.verified ? 'Verified' : 'Pending'} certificate: ${c.filename}`,
        when: c.uploadedAt || c.createdAt || new Date()
      }));
      (data.projects || []).slice(-6).reverse().forEach(p => activities.push({
        type: 'project',
        text: `Project: ${p.title || 'Untitled'} (${p.status || 'ongoing'})`,
        when: p.updatedAt || p.createdAt || new Date()
      }));
      activities.sort((a, b) => new Date(b.when) - new Date(a.when));
      setRecentActivity(activities.slice(0, 10));

      // keep local user cache in sync if server returned fresh user object
      if (data._id || data.id) {
        setUser(data);
        try { localStorage.setItem('user', JSON.stringify(data)); } catch {}
      }
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError') return;
      setError(err?.response?.data?.error || err?.message || 'Failed to load summary');
    } finally {
      setLoadingSummary(false);
    }
  }, []);

  // load notifications
  const fetchNotifications = useCallback(async (signal) => {
    setLoadingNotifs(true);
    setNotifError('');
    try {
      const res = await API.get('/notifications', { signal });
      const raw = Array.isArray(res.data) ? res.data : (res.data?.notifications || []);
      const norm = raw.map(n => ({
        id: n._id || n.id,
        message: n.message || n.text || n.title || JSON.stringify(n),
        when: n.when || n.createdAt || new Date(),
        read: !!n.read
      }));
      setNotifications(norm);
      setUnreadCount(norm.filter(x => !x.read).length);
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError') return;
      setNotifications([]);
      setUnreadCount(0);
      setNotifError('Failed to load notifications');
    } finally {
      setLoadingNotifs(false);
    }
  }, []);

  // mark single notification read (optimistic)
  const markNotifRead = useCallback(async (id) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
    setUnreadCount(prev => Math.max(0, prev - 1));
    try {
      await API.post(`/notifications/${encodeURIComponent(id)}/read`);
    } catch {
      // silently ignore server error for best-effort UX
    }
  }, []);

  // mark all notifications read (best-effort)
  const markAllNotifsRead = useCallback(async () => {
    if (!notifications.length) return;
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    setUnreadCount(0);
    try {
      // some backends expose a bulk endpoint; try common variants
      await API.post('/notifications/read-all').catch(() => API.post('/notifications/mark-all-read')).catch(() => {});
      setInfo('All notifications marked read');
      setTimeout(() => setInfo(''), 1400);
    } catch {
      // ignore
    }
  }, [notifications]);

  // Admin panel loader (best-effort; many backends supply similar endpoints)
  const fetchAdminPanel = useCallback(async (signal) => {
    if (!user || user.role !== 'admin') return;
    setAdminLoading(true);
    setAdminError('');
    try {
      // try a few admin endpoints concurrently
      const promises = [
        API.get('/admin/stats', { signal }).catch(() => null),
        API.get('/admin/pending-verifications', { signal }).catch(() => null),
        API.get('/admin/top-students', { signal }).catch(() => null)
      ];
      const [statsRes, pendRes, topRes] = await Promise.all(promises);

      const stats = { totalStudents: null, activeStudentsLast30d: null, pendingVerifications: 0, recentVerifications: [], topStudents: [] };

      if (statsRes?.data) {
        stats.totalStudents = statsRes.data.totalStudents ?? statsRes.data.count ?? null;
        stats.activeStudentsLast30d = statsRes.data.activeLast30d ?? statsRes.data.activeLast30 ?? null;
      }
      if (Array.isArray(pendRes?.data)) {
        stats.pendingVerifications = pendRes.data.length;
        stats.recentVerifications = pendRes.data.slice(0, 6);
      }
      if (Array.isArray(topRes?.data)) {
        stats.topStudents = topRes.data.slice(0, 6);
      }

      // fallback: try listing students if totalStudents still null
      if (stats.totalStudents == null) {
        try {
          const students = await API.get('/admin/students', { signal });
          const arr = Array.isArray(students.data) ? students.data : (students.data?.students || []);
          stats.totalStudents = arr.length;
        } catch { /* ignore fallback failure */ }
      }

      setAdminStats({
        totalStudents: stats.totalStudents,
        pendingVerifications: stats.pendingVerifications,
        recentVerifications: stats.recentVerifications,
        activeStudentsLast30d: stats.activeStudentsLast30d,
        topStudents: stats.topStudents
      });
    } catch (err) {
      setAdminError(err?.response?.data?.error || err?.message || 'Failed to load admin data');
    } finally {
      setAdminLoading(false);
    }
  }, [user]);

  // Approve single verification (admin)
  const approveVerification = useCallback(async (verificationId) => {
    if (!user || user.role !== 'admin') return;
    if (!window.confirm('Approve this verification?')) return;
    try {
      await API.post(`/admin/verifications/${encodeURIComponent(verificationId)}/approve`);
      setAdminStats(prev => ({
        ...prev,
        pendingVerifications: Math.max(0, (prev.pendingVerifications || 0) - 1),
        recentVerifications: (prev.recentVerifications || []).filter(v => (v._id || v.id) !== verificationId)
      }));
      setInfo('Verification approved');
      setTimeout(() => setInfo(''), 1200);
    } catch (err) {
      alert(err?.response?.data?.error || 'Approve failed');
    }
  }, [user]);

  // global refresh helper
  const refreshAll = useCallback(() => {
    const c1 = new AbortController();
    fetchServerStatus(c1.signal);
    const c2 = new AbortController();
    fetchSummary(c2.signal);
    const c3 = new AbortController();
    fetchNotifications(c3.signal);
    if (user?.role === 'admin') {
      const c4 = new AbortController();
      fetchAdminPanel(c4.signal);
    }
  }, [fetchServerStatus, fetchSummary, fetchNotifications, fetchAdminPanel, user]);

  // polling & initial loads
  useEffect(() => {
    const controller = new AbortController();
    fetchServerStatus(controller.signal);
    const id = setInterval(() => fetchServerStatus(new AbortController().signal), POLL_STATUS_MS);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [fetchServerStatus]);

  useEffect(() => {
    const controller = new AbortController();
    fetchSummary(controller.signal);
    return () => controller.abort();
  }, [fetchSummary]);

  useEffect(() => {
    const controller = new AbortController();
    fetchNotifications(controller.signal);
    const id = setInterval(() => fetchNotifications(new AbortController().signal), POLL_NOTIF_MS);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (!user || user.role !== 'admin') return;
    const controller = new AbortController();
    fetchAdminPanel(controller.signal);
    const id = setInterval(() => fetchAdminPanel(new AbortController().signal), ADMIN_POLL_MS);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [user, fetchAdminPanel]);

  // keyboard shortcuts to navigate quick links (safe)
  const quickActions = useMemo(() => ([
    { label: 'Edit Profile', to: '/profile', key: 'p' },
    { label: 'Upload Document', to: '/documents', key: 'u' },
    { label: 'Add Grades', to: '/academic', key: 'g' },
    { label: 'Projects', to: '/projects', key: 'j' },
    { label: 'Admin Dashboard', to: '/admin', key: 'a' }
  ]), []);

  useEffect(() => {
    function onKey(e) {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if ((document.activeElement && /input|textarea/i.test(document.activeElement.tagName))) return;
      const k = e.key.toLowerCase();
      const action = quickActions.find(q => q.key === k);
      if (action && action.to) navigate(action.to);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickActions, navigate]);

  // derived
  const serverOnline = serverStatus.ok === true;
  const welcomeName = user?.fullName || user?.email || 'Guest';

  // UI helper: attempt logout if unauthenticated responses occur in other parts of app
  useEffect(() => {
    // if user was removed from local storage externally, keep local state in sync
    try {
      const check = JSON.parse(localStorage.getItem('user') || 'null');
      if (!check && user) setUser(null);
    } catch {}
  }, [user]);

  return (
    <div className="container" style={{ paddingTop: 20 }}>
      <motion.header initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
        <h1 style={{ marginBottom: 6 }}>Academic Portal</h1>
        <p style={{ marginTop: 0, color: '#334155' }}>
          Secure, responsive student management — profiles, academics, documents and projects. Built with MERN + JWT auth.
        </p>
      </motion.header>

      <section style={{ display: 'grid', gap: 12, marginTop: 18 }}>
        {/* Top summary & actions */}
        <motion.div className="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 12 }}>
          <div>
            <h2 style={{ margin: 0 }}>Welcome back, {welcomeName}.</h2>
            <div style={{ color: '#475569', marginTop: 6 }}>
              {user ? 'Manage your academic profile and documents below.' : 'Please login or register to manage records.'}
            </div>

            <div style={{ display: 'flex', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 140, padding: 10, borderRadius: 8, background: '#f8fafc' }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>Documents</div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{loadingSummary ? '—' : summary.documents}</div>
              </div>
              <div style={{ minWidth: 140, padding: 10, borderRadius: 8, background: '#f8fafc' }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>Certificates</div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{loadingSummary ? '—' : summary.certificates}</div>
              </div>
              <div style={{ minWidth: 140, padding: 10, borderRadius: 8, background: '#f8fafc' }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>Grades</div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{loadingSummary ? '—' : summary.grades}</div>
              </div>
              <div style={{ minWidth: 140, padding: 10, borderRadius: 8, background: '#f8fafc' }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>Projects</div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{loadingSummary ? '—' : summary.projects}</div>
              </div>
              <div style={{ minWidth: 140, padding: 10, borderRadius: 8, background: '#f8fafc' }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>Assignments</div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{loadingSummary ? '—' : summary.assignments}</div>
              </div>

              <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
                <Link to="/documents"><button aria-label="Go to Documents">Upload / View</button></Link>
                <Link to="/profile"><button aria-label="Edit profile">Edit profile</button></Link>
                {user?.role === 'admin' && <Link to="/admin"><button aria-label="Admin dashboard">Admin</button></Link>}
                <button className="secondary" onClick={refreshAll} aria-label="Refresh all">Refresh</button>
              </div>
            </div>
          </div>

          {/* Right column: server status + notifications + admin panel (if admin) */}
          <div style={{ minWidth: 260, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12, color: '#64748b' }}>Server</div>
                <div style={{ fontWeight: 700, color: serverOnline ? '#065f46' : '#b91c1c' }}>{serverOnline ? 'Online' : 'Offline'}</div>
                <div style={{ fontSize: 12, color: '#64748b' }}>{serverStatus.message || (loadingStatus ? 'Checking…' : 'No data')}</div>
                {serverStatus.version && <div style={{ fontSize: 12, color: '#475569' }}>Version: {serverStatus.version}</div>}
                {serverStatus.uptime && <div style={{ fontSize: 12, color: '#475569' }}>Uptime: {serverStatus.uptime}</div>}
                {serverStatus.when && <div style={{ fontSize: 11, color: '#94a3b8' }}>Checked: {formatTime(serverStatus.when)}</div>}
              </div>

              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>Notifications</div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end' }}>
                  <button aria-label={`Notifications (${unreadCount} unread)`} className="ghost">🔔</button>
                  <button className="secondary" onClick={markAllNotifsRead} title="Mark all read">Mark all read</button>
                </div>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 8 }}>{loadingNotifs ? 'Loading…' : `${notifications.length} total`}</div>
                {notifError && <div className="error" style={{ marginTop: 6 }}>{notifError}</div>}
              </div>
            </div>

            {/* Notifications list */}
            <div style={{ borderTop: '1px solid #e6eef8', paddingTop: 8 }}>
              <strong style={{ display: 'block', marginBottom: 6 }}>Recent notifications</strong>
              <div style={{ maxHeight: 140, overflow: 'auto' }}>
                {notifications.length === 0 && <div style={{ color: '#64748b' }}>No notifications</div>}
                {notifications.slice(0, 6).map(n => (
                  <div key={n.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px dashed #f1f5f9' }}>
                    <div>
                      <div style={{ fontSize: 14 }}>{n.message}</div>
                      <div style={{ fontSize: 12, color: '#94a3b8' }}>{formatTime(n.when)}</div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {!n.read && <button onClick={() => markNotifRead(n.id)}>Mark read</button>}
                      <Link to="/notifications" style={{ fontSize: 12 }}>See all</Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Admin mini-panel */}
            {user?.role === 'admin' && (
              <div style={{ borderTop: '1px solid #e6eef8', paddingTop: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <strong>Admin overview</strong>
                  <Link to="/admin"><button>Open admin</button></Link>
                </div>

                {adminLoading ? (
                  <div style={{ marginTop: 8 }}>Loading admin data…</div>
                ) : adminError ? (
                  <div style={{ marginTop: 8 }} className="error">{adminError}</div>
                ) : (
                  <div style={{ marginTop: 8, display: 'grid', gap: 8 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 120, padding: 8, background: '#f8fafc', borderRadius: 8 }}>
                        <div style={{ fontSize: 12, color: '#64748b' }}>Students</div>
                        <div style={{ fontSize: 18, fontWeight: 700 }}>{adminStats.totalStudents ?? '—'}</div>
                      </div>
                      <div style={{ minWidth: 120, padding: 8, background: '#fff7ed', borderRadius: 8 }}>
                        <div style={{ fontSize: 12, color: '#92400e' }}>Pending verifications</div>
                        <div style={{ fontSize: 18, fontWeight: 700 }}>{adminStats.pendingVerifications ?? '—'}</div>
                      </div>
                      <div style={{ minWidth: 140, padding: 8, background: '#f0fdf4', borderRadius: 8 }}>
                        <div style={{ fontSize: 12, color: '#065f46' }}>Active (30d)</div>
                        <div style={{ fontSize: 18, fontWeight: 700 }}>{adminStats.activeStudentsLast30d ?? '—'}</div>
                      </div>
                    </div>

                    <div>
                      <div style={{ fontSize: 13, color: '#64748b' }}>Recent verification requests</div>
                      {(adminStats.recentVerifications || []).length === 0 ? (
                        <div style={{ color: '#64748b', marginTop: 6 }}>No pending verification requests</div>
                      ) : (
                        <ul style={{ marginTop: 6 }}>
                          {(adminStats.recentVerifications || []).slice(0, 5).map(v => (
                            <li key={v._id || v.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px dashed #f1f5f9' }}>
                              <div>
                                <div style={{ fontWeight: 600 }}>{v.filename}</div>
                                <div style={{ fontSize: 12, color: '#94a3b8' }}>Student: {v.studentName || v.studentId || '—'} • {formatTime(v.uploadedAt || v.createdAt || v.when || new Date())}</div>
                              </div>
                              <div style={{ display: 'flex', gap: 8 }}>
                                <a href={API_ROOT + (v.url || v.fileUrl || '')} target="_blank" rel="noreferrer"><button>Open</button></a>
                                <button onClick={() => approveVerification(v._id || v.id)}>Approve</button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <div style={{ fontSize: 13, color: '#64748b' }}>Top students (by uploads)</div>
                      {(adminStats.topStudents || []).length === 0 ? (
                        <div style={{ color: '#64748b', marginTop: 6 }}>No quick stats</div>
                      ) : (
                        <ol style={{ marginTop: 6 }}>
                          {adminStats.topStudents.map(s => (
                            <li key={s._id || s.id} style={{ marginBottom: 6 }}>
                              <strong>{s.fullName}</strong> <span style={{ color: '#64748b' }}>• docs: {s.documentsCount ?? '-'}, certs: {s.certificatesCount ?? '-'}</span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: 8 }}>
                      <Link to="/admin"><button>Full admin panel</button></Link>
                      <button onClick={() => fetchAdminPanel()}>Refresh</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </motion.div>

        {/* Recent activity & quick links */}
        <motion.div className="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
            <h3 style={{ marginTop: 0 }}>Recent activity</h3>
            <div style={{ color: '#64748b', fontSize: 13 }}>{recentActivity.length} items</div>
          </div>

          <ul style={{ marginTop: 8 }}>
            {recentActivity.length === 0 && <li style={{ color: '#64748b' }}>No recent activity</li>}
            {recentActivity.map((a, i) => (
              <li key={i} style={{ padding: '8px 0', borderBottom: i === recentActivity.length - 1 ? 'none' : '1px solid #f1f5f9' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{a.text}</div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>{formatTime(a.when)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {a.type === 'document' && <Link to="/documents"><button>Open</button></Link>}
                    {a.type === 'certificate' && <Link to="/academic"><button>View</button></Link>}
                    {a.type === 'project' && <Link to="/projects"><button>Open</button></Link>}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
            <Link to="/documents"><button>Upload document</button></Link>
            <Link to="/academic"><button>Manage academics</button></Link>
            <Link to="/projects"><button>Open projects</button></Link>
            <div style={{ marginLeft: 'auto', color: '#64748b', alignSelf: 'center' }}>Tip: Shortcut keys — press <strong>p</strong> (Profile), <strong>u</strong> (Upload), <strong>g</strong> (Grades)</div>
          </div>
        </motion.div>

        {/* Developer & environment info */}
        <motion.div className="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} style={{ display: 'grid', gap: 12 }}>
          <h3 style={{ marginTop: 0 }}>Developer notes & environment</h3>
          <div style={{ color: '#475569' }}>
            <ul>
              <li>Frontend: React (CRA) · Backend: Node/Express · Database: MongoDB</li>
              <li>Auth: JWT with role-based access (Student / Admin)</li>
              <li>Uploads: PDF / JPEG / PNG / ZIP (max 5MB). Admins can verify documents.</li>
              <li>To run locally: start <code>mongod</code> or use a mongo container mapped to port <code>27017</code>.</li>
            </ul>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <Link to="/register"><button>Register</button></Link>
            <Link to="/login"><button>Login</button></Link>
            <Link to="/reset-password"><button>Reset password</button></Link>
            <div style={{ marginLeft: 'auto', color: '#64748b', fontSize: 13 }}>Environment: {process.env.NODE_ENV}</div>
          </div>
        </motion.div>
      </section>

      {/* Live region for accessibility */}
      <div aria-live="polite" style={{ position: 'absolute', left: -9999, top: 'auto', width: 1, height: 1, overflow: 'hidden' }}>
        {serverStatus.ok === true ? 'Server online' : serverStatus.ok === false ? 'Server offline' : ''}
      </div>

      {/* simple transient notifications */}
      {error && <div role="alert" className="error" style={{ position: 'fixed', right: 20, bottom: 20 }}>{error}</div>}
      {info && <div role="status" className="info" style={{ position: 'fixed', right: 20, bottom: 20 }}>{info}</div>}
    </div>
  );
}
