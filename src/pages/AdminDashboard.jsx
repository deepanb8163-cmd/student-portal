// frontend/src/pages/AdminDashboard.jsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import API from '../api';

/**
 * AdminDashboard.jsx
 *
 * Improved, robust admin dashboard:
 *  - Server-side paging (page/limit/q/verified/sort) with abortable requests
 *  - Debounced search input
 *  - Clear verify API usage: POST /admin/students/:id/verify { filename, source }
 *  - Bulk verify, export CSV utilities
 *  - Better loading/error handling and accessible dialogs/buttons
 *
 * Adjust endpoints if your backend uses different shapes.
 */

const API_ROOT = process.env.REACT_APP_API_URL || 'http://localhost:5000';
const DEFAULT_PAGE_SIZE = 12;

export default function AdminDashboard() {
  const [loading, setLoading] = useState(true);
  const [students, setStudents] = useState([]); // current page of students
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all'); // all | verified | unverified | disabled
  const [sortBy, setSortBy] = useState('name'); // name | newest

  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const [selectedStudent, setSelectedStudent] = useState(null);
  const [studentLoading, setStudentLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // request control
  const requestCtrlRef = useRef(null);
  const searchDebounceRef = useRef(null);

  // helper to clear notices
  const clearNotifications = useCallback(() => { setError(''); setInfo(''); }, []);

  /**
   * loadStudents
   * fetches a server-side page (uses params page, limit, q, verified, sort)
   * supports abort via internal AbortController
   */
  const loadStudents = useCallback(async (opts = {}) => {
    clearNotifications();
    setLoading(true);

    // cancel previous request
    try { requestCtrlRef.current?.abort(); } catch {}
    const ctrl = new AbortController();
    requestCtrlRef.current = ctrl;

    const p = opts.page ?? page;
    const l = opts.limit ?? limit;
    const q = typeof opts.q !== 'undefined' ? opts.q : query;
    const f = typeof opts.filter !== 'undefined' ? opts.filter : filter;
    const s = typeof opts.sortBy !== 'undefined' ? opts.sortBy : sortBy;

    try {
      const params = {
        page: p,
        limit: l,
        q: q || undefined,
        sort: s || undefined
      };

      if (f === 'verified') params.verified = 'true';
      else if (f === 'unverified') params.verified = 'false';

      const res = await API.get('/admin/students', { params, signal: ctrl.signal });

      // server may return { students, total, page, limit } or an array
      const data = res.data;
      let arr = [];
      let tot = 0;
      if (Array.isArray(data)) {
        arr = data;
        tot = data.length;
      } else {
        arr = Array.isArray(data.students) ? data.students : (Array.isArray(data) ? data : []);
        tot = Number(data.total ?? arr.length ?? 0);
      }

      setStudents(arr);
      setTotal(tot);
      setPage(p);
      setLimit(l);
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError') {
        // ignore aborts
      } else {
        setError(err?.response?.data?.error || err?.message || 'Failed to load students');
      }
    } finally {
      setLoading(false);
      requestCtrlRef.current = null;
    }
  }, [page, limit, query, filter, sortBy, clearNotifications]);

  // initial load and reload when filter/sort/limit changes
  useEffect(() => {
    loadStudents({ page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, sortBy, limit]);

  // debounced search handler
  useEffect(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      loadStudents({ page: 1, q: query });
    }, 350);
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [query, loadStudents]);

  // derived pagination numbers
  const totalPages = useMemo(() => Math.max(1, Math.ceil(total / Math.max(1, limit))), [total, limit]);

  // open student modal and fetch latest details
  const openStudent = useCallback(async (id) => {
    if (!id) return;
    setStudentLoading(true);
    setSelectedStudent(null);
    clearNotifications();

    try {
      const res = await API.get(`/admin/students/${encodeURIComponent(id)}`);
      setSelectedStudent(res.data || null);
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Failed to load student details');
    } finally {
      setStudentLoading(false);
    }
  }, [clearNotifications]);

  // detect source for verify endpoint
  const detectSource = useCallback((entry, student) => {
    if (!student) return 'documents';
    const docs = student.documents || [];
    const certs = student.academic?.certificates || [];
    if (docs.find(d => (d._id === entry._id || d.id === entry.id || d.filename === entry.filename))) return 'documents';
    if (certs.find(c => (c._id === entry._id || c.id === entry.id || c.filename === entry.filename))) return 'academic.certificates';
    return 'documents';
  }, []);

  // verify one file
  const verifyDocument = useCallback(async (studentId, entry) => {
    if (!studentId || !entry) return;
    if (!window.confirm(`Mark "${entry.filename}" as verified?`)) return;

    clearNotifications();
    setActionBusy(true);
    try {
      const source = detectSource(entry, selectedStudent);
      await API.post(`/admin/students/${encodeURIComponent(studentId)}/verify`, { filename: entry.filename ?? entry.url ?? '', source });

      setInfo('Marked verified');

      // optimistic update
      setSelectedStudent(prev => {
        if (!prev) return prev;
        const s = { ...prev };
        s.documents = (s.documents || []).map(d => (d._id === entry._id || d.id === entry.id || d.filename === entry.filename ? { ...d, verified: true, verifiedAt: new Date().toISOString() } : d));
        if (s.academic && Array.isArray(s.academic.certificates)) {
          s.academic.certificates = s.academic.certificates.map(c => (c._id === entry._id || c.id === entry.id || c.filename === entry.filename ? { ...c, verified: true, verifiedAt: new Date().toISOString() } : c));
        }
        return s;
      });

      // update top-level list item (if present)
      setStudents(prev => prev.map(s => {
        if (s._id !== studentId && s.id !== studentId) return s;
        return {
          ...s,
          documents: (s.documents || []).map(d => (d._id === entry._id || d.id === entry.id ? { ...d, verified: true } : d))
        };
      }));
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Failed to verify document');
    } finally {
      setActionBusy(false);
    }
  }, [detectSource, selectedStudent, clearNotifications]);

  // verify all pending for selected student
  const verifyAllPending = useCallback(async (student) => {
    if (!student) return;
    const pending = [
      ...(student.documents || []).filter(d => !d.verified),
      ...((student.academic?.certificates || []).filter(c => !c.verified))
    ];
    if (pending.length === 0) {
      setInfo('No pending documents to verify');
      return;
    }
    if (!window.confirm(`Mark ${pending.length} item(s) as verified for ${student.fullName}?`)) return;

    clearNotifications();
    setActionBusy(true);
    try {
      for (const entry of pending) {
        const source = detectSource(entry, student);
        await API.post(`/admin/students/${encodeURIComponent(student._id)}/verify`, { filename: entry.filename ?? entry.url ?? '', source });
      }
      setInfo('All pending items verified');

      // update local state
      setSelectedStudent(prev => {
        if (!prev) return prev;
        const s = { ...prev };
        s.documents = (s.documents || []).map(d => ({ ...d, verified: true, verifiedAt: new Date().toISOString() }));
        if (s.academic && Array.isArray(s.academic.certificates)) {
          s.academic.certificates = s.academic.certificates.map(c => ({ ...c, verified: true, verifiedAt: new Date().toISOString() }));
        }
        return s;
      });

      // refresh the list page
      loadStudents({ page });
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Bulk verify failed');
    } finally {
      setActionBusy(false);
    }
  }, [detectSource, page, loadStudents, clearNotifications]);

  // toggle disable/enable
  const toggleDisableStudent = useCallback(async (studentId, disable = true) => {
    if (!studentId) return;
    const verb = disable ? 'disable' : 'enable';
    if (!window.confirm(`Are you sure you want to ${verb} this student?`)) return;

    clearNotifications();
    setActionBusy(true);
    try {
      const endpoint = disable ? `/admin/students/${encodeURIComponent(studentId)}/disable` : `/admin/students/${encodeURIComponent(studentId)}/enable`;
      await API.post(endpoint);
      setInfo(`Student ${disable ? 'disabled' : 'enabled'}`);
      setStudents(prev => prev.map(s => (s._id === studentId || s.id === studentId ? { ...s, disabled: disable } : s)));
      if (selectedStudent && (selectedStudent._id === studentId || selectedStudent.id === studentId)) {
        setSelectedStudent(prev => prev ? { ...prev, disabled: disable } : prev);
      }
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || `Failed to ${verb} student`);
    } finally {
      setActionBusy(false);
    }
  }, [selectedStudent, clearNotifications]);

  // admin reset password
  const resetStudentPassword = useCallback(async (studentId) => {
    if (!studentId) return;
    const newPass = window.prompt('Enter temporary password for the student (will be emailed if backend supports):', '');
    if (!newPass) return;
    if (!window.confirm('Are you sure? This will set a new temporary password.')) return;

    clearNotifications();
    setActionBusy(true);
    try {
      await API.post(`/admin/students/${encodeURIComponent(studentId)}/reset-password`, { password: newPass });
      setInfo('Temporary password set.');
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Failed to reset password');
    } finally {
      setActionBusy(false);
    }
  }, [clearNotifications]);

  // preview document (open in new tab)
  const previewDocument = useCallback((doc) => {
    if (!doc) return;
    const url = (doc.url && doc.url.startsWith('http')) ? doc.url : (API_ROOT + (doc.url || ''));
    window.open(url, '_blank', 'noopener,noreferrer');
  }, []);

  // export CSV for current page
  const exportCSV = useCallback(() => {
    const rows = [['ID', 'FullName', 'Email', 'Age', 'Disabled', 'Documents', 'Certificates', 'RegisteredAt']];
    students.forEach(s => {
      const docs = (s.documents || []).length;
      const certs = (s.academic && Array.isArray(s.academic.certificates)) ? s.academic.certificates.length : 0;
      rows.push([s._id || s.id || '', s.fullName || '', s.email || '', String(s.age || ''), String(!!s.disabled), String(docs), String(certs), s.createdAt || '']);
    });
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `students_page_${page}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [students, page]);

  // export a student's documents
  const exportStudentDocsCSV = useCallback((student) => {
    if (!student) return;
    const rows = [['Filename', 'Type', 'Verified', 'UploadedAt', 'URL', 'Source']];
    (student.documents || []).forEach(d => rows.push([d.filename || '', d.type || 'doc', d.verified ? 'Verified' : 'Pending', d.uploadedAt || d.createdAt || '', (d.url || ''), 'documents']));
    (student.academic?.certificates || []).forEach(c => rows.push([c.filename || '', c.type || 'certificate', c.verified ? 'Verified' : 'Pending', c.uploadedAt || c.createdAt || '', (c.url || ''), 'academic.certificates']));
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(student.fullName || 'student').replace(/\s+/g, '_')}_documents.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  // utility: count unverified for selected student
  const unverifiedCount = useMemo(() => {
    let c = 0;
    (selectedStudent?.documents || []).forEach(d => { if (!d.verified) c++; });
    (selectedStudent?.academic?.certificates || []).forEach(d => { if (!d.verified) c++; });
    return c;
  }, [selectedStudent]);

  return (
    <div className="container">
      <motion.h2 initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>Admin Dashboard</motion.h2>

      {error && <div className="error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {info && <div className="info" style={{ marginBottom: 12 }}>{info}</div>}

      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            aria-label="Search students"
            placeholder="Search student by name, email or id..."
            value={query}
            onChange={e => { setQuery(e.target.value); setPage(1); }}
            style={{ flex: '1 1 36ch' }}
          />

          <label>
            Filter
            <select
              value={filter}
              onChange={e => { setFilter(e.target.value); setPage(1); loadStudents({ page: 1, filter: e.target.value }); }}
              style={{ marginLeft: 8 }}
            >
              <option value="all">All</option>
              <option value="verified">With verified docs</option>
              <option value="unverified">Has unverified docs</option>
              <option value="disabled">Disabled</option>
            </select>
          </label>

          <label>
            Sort
            <select value={sortBy} onChange={e => { setSortBy(e.target.value); loadStudents({ page: 1, sortBy: e.target.value }); }} style={{ marginLeft: 8 }}>
              <option value="name">Name</option>
              <option value="newest">Newest</option>
            </select>
          </label>

          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <button onClick={() => loadStudents({ page }) } disabled={loading}>Refresh</button>
            <button onClick={exportCSV}>Export CSV (page)</button>
          </div>
        </div>

        <div style={{ marginTop: 6 }}>
          <strong>{total}</strong> students — page <strong>{page}</strong> of <strong>{totalPages}</strong>
        </div>

        <div style={{ display: 'grid', gap: 8 }}>
          {loading ? (
            <div className="centered">Loading students…</div>
          ) : students.length === 0 ? (
            <div>No students found for the selected filters.</div>
          ) : (
            students.map(s => (
              <div key={s._id || s.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: 10, borderRadius: 8, border: '1px solid rgba(2,6,23,0.04)' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <strong>{s.fullName || '—'}</strong>
                    <small style={{ color: '#64748b' }}>{s.email || '—'}</small>
                    <small style={{ color: '#94a3b8' }}>ID: {s._id || s.id}</small>
                    {s.disabled && <small style={{ color: '#b91c1c', marginLeft: 8 }}>Disabled</small>}
                    {((s.documents || []).some(d => !d.verified) || (s.academic?.certificates || []).some(c => !c.verified)) && <span className="badge" style={{ marginLeft: 8 }}>Unverified</span>}
                    {((s.documents || []).some(d => d.verified) || (s.academic?.certificates || []).some(c => c.verified)) && <span className="badge" style={{ marginLeft: 8, color: '#065f46' }}>Verified</span>}
                  </div>
                  <div style={{ fontSize: 13, color: '#475569' }}>
                    Age: {s.age ?? '—'} • Documents: {(s.documents || []).length} • Certificates: {(s.academic && Array.isArray(s.academic.certificates) ? s.academic.certificates.length : 0)}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => openStudent(s._id || s.id)} aria-label={`View ${s.fullName}`}>View</button>
                  <button onClick={() => previewDocument({ url: s.profileImage || '', filename: 'Profile image' })}>Preview image</button>
                  <button onClick={() => toggleDisableStudent(s._id || s.id, !s.disabled)} style={{ background: s.disabled ? '#ecfccb' : '#fee2e2' }}>
                    {s.disabled ? 'Enable' : 'Disable'}
                  </button>
                  <button onClick={() => resetStudentPassword(s._id || s.id)}>Reset password</button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* pagination */}
        <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 8 }}>
          <button type="button" onClick={() => { const np = Math.max(1, page - 1); setPage(np); loadStudents({ page: np }); }} disabled={page <= 1}>Prev</button>
          <div style={{ alignSelf: 'center' }}>Page <strong>{page}</strong> / {totalPages}</div>
          <button type="button" onClick={() => { const np = Math.min(totalPages, page + 1); setPage(np); loadStudents({ page: np }); }} disabled={page >= totalPages}>Next</button>
        </div>
      </div>

      {/* Student detail modal */}
      {selectedStudent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Student detail"
          style={{
            position: 'fixed',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(2,6,23,0.6)',
            zIndex: 9999,
            padding: 20
          }}
          onClick={() => setSelectedStudent(null)}
        >
          <div onClick={e => e.stopPropagation()} className="modal-card" style={{ maxWidth: 1100 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>
                {selectedStudent.fullName} <small style={{ color: '#64748b' }}>({selectedStudent.email})</small>
              </h3>

              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => setSelectedStudent(null)}>Close</button>
                <button disabled={actionBusy} onClick={() => toggleDisableStudent(selectedStudent._id, !selectedStudent.disabled)}>{selectedStudent.disabled ? 'Enable' : 'Disable'}</button>
                <button disabled={actionBusy} onClick={() => resetStudentPassword(selectedStudent._id)}>Reset password</button>
                <button onClick={() => exportStudentDocsCSV(selectedStudent)}>Export docs CSV</button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 420px', gap: 12, marginTop: 12 }}>
              {/* Left */}
              <div style={{ display: 'grid', gap: 12 }}>
                <div style={{ border: '1px solid #eef2ff', padding: 12, borderRadius: 8 }}>
                  <h4 style={{ marginTop: 0 }}>Personal</h4>
                  <div><strong>Name:</strong> {selectedStudent.fullName}</div>
                  <div><strong>Age:</strong> {selectedStudent.age ?? '—'}</div>
                  <div><strong>Contact:</strong> {selectedStudent.contact || '—'}</div>
                  <div><strong>Parent:</strong> {selectedStudent.parentInfo || '—'}</div>
                  <div style={{ marginTop: 8 }}><strong>Registered:</strong> {selectedStudent.createdAt ? new Date(selectedStudent.createdAt).toLocaleString() : '—'}</div>
                </div>

                <div style={{ border: '1px solid #eef2ff', padding: 12, borderRadius: 8 }}>
                  <h4 style={{ marginTop: 0 }}>Academic</h4>
                  <div><strong>Course:</strong> {selectedStudent.academic?.course || '—'}</div>
                  <div style={{ marginTop: 8 }}><strong>Grades History:</strong></div>
                  {(selectedStudent.academic?.gradesHistory || []).length === 0 ? <div style={{ color: '#64748b' }}>No grades recorded</div> : (
                    <ul>
                      {(selectedStudent.academic.gradesHistory || []).map((g, i) => (
                        <li key={i}>{g.year} — GPA {g.gpa} {g.marks ? `• ${Object.entries(g.marks).map(([k,v])=>`${k}:${v}`).join(', ')}` : ''}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div style={{ border: '1px solid #eef2ff', padding: 12, borderRadius: 8 }}>
                  <h4 style={{ marginTop: 0 }}>Projects</h4>
                  {(selectedStudent.projects || []).length === 0 ? <div style={{ color: '#64748b' }}>No projects listed</div> : (
                    <ul>
                      {(selectedStudent.projects || []).map(p => (
                        <li key={p._id || p.id} style={{ marginBottom: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <div>
                              <strong>{p.title}</strong> <small style={{ color: '#64748b' }}>{p.status}</small>
                              <div style={{ color: '#475569' }}>{p.description}</div>
                            </div>
                            <div style={{ display: 'flex', gap: 8 }}>
                              {(p.files || []).map((f, i) => (
                                <button key={i} onClick={() => previewDocument(f)} style={{ fontSize: 12 }}>File</button>
                              ))}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Right */}
              <div style={{ display: 'grid', gap: 12 }}>
                <div style={{ border: '1px solid #eef2ff', padding: 12, borderRadius: 8 }}>
                  <h4 style={{ marginTop: 0 }}>Documents</h4>
                  {(selectedStudent.documents || []).length === 0 ? <div style={{ color: '#64748b' }}>No uploaded documents</div> : (
                    <ul>
                      {(selectedStudent.documents || []).map(d => (
                        <li key={d._id || d.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '6px 0' }}>
                          <div>
                            <a href={API_ROOT + d.url} target="_blank" rel="noreferrer">{d.filename}</a>
                            <div style={{ fontSize: 12, color: '#64748b' }}>
                              {d.verified ? `Verified${d.verifiedAt ? ` • ${new Date(d.verifiedAt).toLocaleString()}` : ''}` : 'Pending verification'}
                              {d.uploadedAt ? ` • ${new Date(d.uploadedAt).toLocaleString()}` : ''}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button onClick={() => previewDocument(d)}>Preview</button>
                            {!d.verified && <button disabled={actionBusy} onClick={() => verifyDocument(selectedStudent._id, d)}>Verify</button>}
                            <button onClick={() => { const link = (d.url && d.url.startsWith('http')) ? d.url : (API_ROOT + d.url); navigator.clipboard?.writeText(link).then(()=>setInfo('Link copied')).catch(()=>setError('Copy failed')); }}>Copy link</button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div style={{ border: '1px solid #eef2ff', padding: 12, borderRadius: 8 }}>
                  <h4 style={{ marginTop: 0 }}>Certificates</h4>
                  {(selectedStudent.academic?.certificates || []).length === 0 ? <div style={{ color: '#64748b' }}>No certificates</div> : (
                    <ul>
                      {(selectedStudent.academic.certificates || []).map(c => (
                        <li key={c._id || c.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '6px 0' }}>
                          <div>
                            <a href={API_ROOT + c.url} target="_blank" rel="noreferrer">{c.filename}</a>
                            <div style={{ fontSize: 12, color: '#64748b' }}>
                              {c.verified ? `Verified${c.verifiedAt ? ` • ${new Date(c.verifiedAt).toLocaleString()}` : ''}` : 'Pending'}
                              {c.uploadedAt ? ` • ${new Date(c.uploadedAt).toLocaleString()}` : ''}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button onClick={() => previewDocument(c)}>Preview</button>
                            {!c.verified && <button disabled={actionBusy} onClick={() => verifyDocument(selectedStudent._id, c)}>Verify</button>}
                            <button onClick={() => { const link = (c.url && c.url.startsWith('http')) ? c.url : (API_ROOT + c.url); navigator.clipboard?.writeText(link).then(()=>setInfo('Link copied')).catch(()=>setError('Copy failed')); }}>Copy link</button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div style={{ border: '1px dashed #e6eef8', padding: 12, borderRadius: 8 }}>
                  <h4 style={{ marginTop: 0 }}>Quick admin actions</h4>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button disabled={actionBusy} onClick={() => verifyAllPending(selectedStudent)}>Verify all pending ({unverifiedCount})</button>
                    <button disabled={actionBusy} onClick={() => toggleDisableStudent(selectedStudent._id, !selectedStudent.disabled)}>{selectedStudent.disabled ? 'Enable student' : 'Disable student'}</button>
                    <button disabled={actionBusy} onClick={() => resetStudentPassword(selectedStudent._id)}>Reset password</button>
                    <button onClick={() => window.alert('Open audit logs (implement server-side endpoint)')}>View audit logs</button>
                    <button onClick={() => window.alert('Send message (implement messaging)')}>Send message</button>
                  </div>
                </div>

              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
