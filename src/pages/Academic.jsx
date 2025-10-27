// frontend/src/pages/Academic.jsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import API from '../api';
import { motion } from 'framer-motion';

const API_ROOT = process.env.REACT_APP_API_URL || 'http://localhost:5000';
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];

function parseMarks(text = '') {
  const obj = {};
  if (!text) return obj;
  const parts = text.split(',').map(s => s.trim()).filter(Boolean);
  for (const p of parts) {
    const [k, v] = p.split(':').map(s => s && s.trim());
    if (!k || v == null) continue;
    const num = Number(v);
    obj[k] = Number.isFinite(num) ? num : v;
  }
  return obj;
}
function marksToText(marks = {}) {
  return Object.entries(marks).map(([k, v]) => `${k}:${v}`).join(', ');
}
function formatDate(v) {
  if (!v) return '—';
  try {
    return new Date(v).toLocaleString();
  } catch { return String(v); }
}
function safeFilename(name = '') {
  return String(name).split('/').pop();
}
function pluralize(n, s) { return `${n} ${s}${n === 1 ? '' : 's'}`; }

export default function Academic() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const [academic, setAcademic] = useState({ course: '', gradesHistory: [], certificates: [] });

  // course & grades form
  const [courseInput, setCourseInput] = useState('');
  const [gradeForm, setGradeForm] = useState({ year: '', gpa: '', marksText: '' });
  const [editingIndex, setEditingIndex] = useState(null);
  const [savingGrade, setSavingGrade] = useState(false);
  const [savingCourse, setSavingCourse] = useState(false);

  // certificate upload
  const fileInputRef = useRef(null);
  const [certFile, setCertFile] = useState(null);
  const [certType, setCertType] = useState('academic'); // academic | extracurricular | identity | other
  const [certDesc, setCertDesc] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // preview modal
  const [preview, setPreview] = useState({ open: false, url: '', filename: '', type: '' });

  // certificate filters & controls
  const [filter, setFilter] = useState('All'); // All, Academic, Extracurricular, Identity, Other
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('date-desc'); // date-desc, date-asc, name-asc, name-desc, status

  // selection + inline edit + pagination
  const [selected, setSelected] = useState(() => new Set());
  const [editingDescMap, setEditingDescMap] = useState({}); // { certId: tempDesc }
  const [certPage, setCertPage] = useState(1);
  const CERTS_PER_PAGE = 6;

  // load profile / academic
  const load = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    setInfo('');
    try {
      const res = await API.get('/students/me', { signal });
      const acad = (res.data && res.data.academic) || {};
      setAcademic({
        course: acad.course || '',
        gradesHistory: Array.isArray(acad.gradesHistory) ? acad.gradesHistory : [],
        certificates: Array.isArray(acad.certificates) ? acad.certificates : []
      });
      setCourseInput(acad.course || '');
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError') return;
      setError(err?.userMessage || err?.response?.data?.error || 'Failed to load academic data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { const c = new AbortController(); load(c.signal); return () => c.abort(); }, [load]);

  // small flash helper
  function flash(msg, isErr = false, timeout = 3500) {
    if (isErr) setError(msg); else setInfo(msg);
    setTimeout(() => { setError(''); setInfo(''); }, timeout);
  }

  // --- Course update ---
  const saveCourse = useCallback(async (e) => {
    if (e?.preventDefault) e.preventDefault();
    setSavingCourse(true);
    setError('');
    try {
      const payload = { academic: { ...(academic || {}), course: (courseInput || '').trim() } };
      const res = await API.put('/students/me', payload);
      const updatedAcademic = res.data?.academic || payload.academic;
      setAcademic(prev => ({ ...prev, course: updatedAcademic.course ?? courseInput }));
      flash('Course updated');
    } catch (err) {
      flash(err?.userMessage || err?.response?.data?.error || 'Failed to update course', true);
    } finally {
      setSavingCourse(false);
    }
  }, [courseInput, academic]);

  // --- Grades CRUD ---
  const submitGrade = useCallback(async (e) => {
    if (e?.preventDefault) e.preventDefault();
    setSavingGrade(true);
    setError('');
    try {
      const year = String((gradeForm.year || '').trim());
      if (!year) throw new Error('Year is required');
      const gpa = Number(String(gradeForm.gpa || '').trim());
      if (Number.isNaN(gpa)) throw new Error('Valid GPA is required');

      const marks = parseMarks(gradeForm.marksText);
      const newGrades = [...(academic.gradesHistory || [])];
      const entry = { year, gpa, marks };

      if (editingIndex !== null && editingIndex >= 0 && editingIndex < newGrades.length) {
        newGrades[editingIndex] = entry;
      } else {
        newGrades.push(entry);
      }

      const res = await API.put('/students/me', { academic: { ...(academic || {}), gradesHistory: newGrades } });
      const updatedGrades = res.data?.academic?.gradesHistory ?? newGrades;
      setAcademic(prev => ({ ...prev, gradesHistory: updatedGrades }));
      setGradeForm({ year: '', gpa: '', marksText: '' });
      setEditingIndex(null);
      flash('Grade saved');
    } catch (err) {
      flash(err?.userMessage || err?.response?.data?.error || err.message || 'Failed to save grade', true);
    } finally {
      setSavingGrade(false);
    }
  }, [gradeForm, academic, editingIndex]);

  const deleteGrade = useCallback(async (index) => {
    if (!window.confirm('Delete this grade entry? This action cannot be undone.')) return;
    try {
      const newGrades = (academic.gradesHistory || []).filter((_, i) => i !== index);
      const res = await API.put('/students/me', { academic: { ...(academic || {}), gradesHistory: newGrades } });
      const updated = res.data?.academic?.gradesHistory ?? newGrades;
      setAcademic(prev => ({ ...prev, gradesHistory: updated }));
      flash('Grade deleted');
    } catch (err) {
      flash(err?.userMessage || err?.response?.data?.error || 'Failed to delete grade', true);
    }
  }, [academic]);

  const editGrade = useCallback((index) => {
    const g = academic.gradesHistory[index];
    setGradeForm({ year: g.year || '', gpa: String(g.gpa ?? ''), marksText: marksToText(g.marks || {}) });
    setEditingIndex(index);
    setTimeout(() => {
      const el = document.querySelector('form[aria-label="grade-form"]');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  }, [academic]);

  // --- Certificates upload & actions ---
  const uploadCertificate = useCallback(async (e) => {
    if (e?.preventDefault) e.preventDefault();
    setError('');
    setInfo('');
    if (!certFile) { flash('Select a file to upload', true); return; }
    if (!ALLOWED_TYPES.includes(certFile.type)) { flash('Only PDF, PNG or JPEG allowed', true); return; }
    if (certFile.size > MAX_BYTES) { flash('File exceeds 5MB limit', true); return; }

    setUploading(true);
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append('document', certFile);
      fd.append('type', certType || 'academic');
      if (certDesc) fd.append('description', certDesc);

      const res = await API.post('/students/me/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (p) => { if (p.total) setUploadProgress(Math.round((p.loaded * 100) / p.total)); }
      });

      const returned = res.data?.doc || res.data?.document || null;
      if (returned) {
        // append optimistically
        setAcademic(prev => ({ ...prev, certificates: [...(prev.certificates || []), returned] }));
      } else {
        // fallback: reload authoritative data
        await load();
      }

      flash('Certificate uploaded');
      setCertFile(null);
      setCertDesc('');
      setCertType('academic');
      if (fileInputRef.current) fileInputRef.current.value = '';
      // ensure selection/page updates
      setCertPage(1);
    } catch (err) {
      flash(err?.userMessage || err?.response?.data?.error || 'Upload failed', true);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }, [certFile, certType, certDesc, load]);

  function openPreview(cert) {
    const url = API_ROOT + (cert.url || '');
    setPreview({ open: true, url, filename: cert.filename, type: cert.filename?.split('.').pop()?.toLowerCase() || '' });
  }
  function closePreview() { setPreview({ open: false, url: '', filename: '', type: '' }); }

  function downloadCert(cert) {
    const url = API_ROOT + (cert.url || '');
    const a = document.createElement('a');
    a.href = url;
    a.download = safeFilename(cert.filename || 'certificate');
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function copyLink(cert) {
    const url = API_ROOT + (cert.url || '');
    try {
      await navigator.clipboard.writeText(url);
      flash('Link copied to clipboard');
    } catch {
      flash('Could not copy — use the download link', true);
    }
  }

  // attempt to delete certificate (server might not allow this)
  async function removeCertificate(cert) {
    if (!window.confirm(`Remove "${cert.filename}"? This will attempt to delete it from the server.`)) return;
    setError(''); setInfo('');
    try {
      await API.delete('/students/me/documents', { data: { url: cert.url, filename: cert.filename } });
      // optimistic remove locally
      setAcademic(prev => ({ ...prev, certificates: (prev.certificates || []).filter(c => !(c.url === cert.url && c.filename === cert.filename)) }));
      // also clean up selection if necessary
      setSelected(prev => {
        const next = new Set(prev);
        next.forEach(id => { if (id === (cert._id || cert.id || cert.url)) next.delete(id); });
        return next;
      });
      flash('Certificate removed');
    } catch (err) {
      const status = err?.response?.status;
      if (status === 404 || status === 405) {
        flash('Server does not allow client-side deletion. Contact admin to remove the file.', true);
      } else {
        flash(err?.response?.data?.error || 'Failed to remove certificate. Contact admin.', true);
      }
    }
  }

  async function requestVerification(cert) {
    setError(''); setInfo('');
    try {
      // try single-file endpoint first
      await API.post('/students/me/request-verification', { filename: cert.filename, url: cert.url });
      flash('Verification requested — admin will be notified');
    } catch (err) {
      const status = err?.response?.status;
      if (status === 404 || status === 501) {
        flash('Verification endpoint not available on server — admin must verify manually.', true);
      } else {
        flash(err?.response?.data?.error || 'Failed to request verification', true);
      }
    }
  }

  // --- new: inline edit description (attempt persist, fallback to local) ---
  async function saveCertificateDescription(cert) {
    const id = cert._id || cert.id || cert.url;
    const newDesc = (editingDescMap[id] || '').trim();
    // optimistic update locally first
    setAcademic(prev => ({
      ...prev,
      certificates: (prev.certificates || []).map(c => ( (c._id === cert._id && cert._id) || (c.id === cert.id && cert.id) || (c.url === cert.url && cert.url) ) ? ({ ...c, description: newDesc }) : c)
    }));
    try {
      // try patch endpoint (server may support it)
      await API.patch(`/students/me/documents/${encodeURIComponent(id)}`, { description: newDesc });
      flash('Description saved');
    } catch (err) {
      // fallback: inform user that server update might not be supported but keep local change
      flash('Description saved locally (server may not support updates)', true);
    } finally {
      // clear editing state for this cert
      setEditingDescMap(prev => { const nxt = { ...prev }; delete nxt[id]; return nxt; });
    }
  }

  // --- selection & bulk actions ---
  const toggleSelect = useCallback((cert) => {
    const id = cert._id || cert.id || cert.url;
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const selectAllOnPage = useCallback((listOnPage) => {
    setSelected(prev => {
      const next = new Set(prev);
      listOnPage.forEach(c => next.add(c._id || c.id || c.url));
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelected(new Set()), []);

  const bulkDownloadSelected = useCallback(() => {
    const certsById = (academic.certificates || []).filter(c => selected.has(c._id || c.id || c.url));
    if (certsById.length === 0) { flash('No certificates selected', true); return; }
    certsById.forEach(c => {
      const a = document.createElement('a');
      a.href = API_ROOT + (c.url || '');
      a.download = safeFilename(c.filename || 'certificate');
      a.target = '_blank';
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
    flash(`Started download for ${certsById.length} file(s)`);
  }, [academic.certificates, selected]);

  const bulkRequestVerify = useCallback(async () => {
    const certsById = (academic.certificates || []).filter(c => selected.has(c._id || c.id || c.url));
    if (certsById.length === 0) { flash('No certificates selected', true); return; }
    try {
      // try bulk endpoint if available
      await API.post('/students/me/request-verification', { files: certsById.map(c => ({ filename: c.filename, url: c.url })) });
      flash(`Verification requested for ${certsById.length} file(s)`);
      clearSelection();
    } catch (err) {
      // fallback: loop through items
      try {
        for (const c of certsById) {
          await API.post('/students/me/request-verification', { filename: c.filename, url: c.url });
        }
        flash(`Verification requested for ${certsById.length} file(s) (fallback)`);
        clearSelection();
      } catch (err2) {
        flash(err?.response?.data?.error || 'Bulk verification failed', true);
      }
    }
  }, [academic.certificates, selected, clearSelection]);

  // --- certificate filtering / sorting / searching ---
  const filteredCertificates = useCallback(() => {
    let list = Array.isArray(academic.certificates) ? [...academic.certificates] : [];
    const q = (search || '').trim().toLowerCase();
    if (filter && filter !== 'All') {
      const map = { Academic: 'academic', Extracurricular: 'extracurricular', Identity: 'identity', Other: 'other' };
      const want = map[filter] || filter.toLowerCase();
      list = list.filter(c => (c.type || '').toLowerCase() === want);
    }
    if (q) {
      list = list.filter(c =>
        (c.filename || '').toLowerCase().includes(q) ||
        (c.type || '').toLowerCase().includes(q) ||
        (c.description || '').toLowerCase().includes(q)
      );
    }
    switch (sortBy) {
      case 'date-asc': list.sort((a,b) => new Date(a.uploadedAt || a.createdAt || 0) - new Date(b.uploadedAt || b.createdAt || 0)); break;
      case 'date-desc': list.sort((a,b) => new Date(b.uploadedAt || b.createdAt || 0) - new Date(a.uploadedAt || a.createdAt || 0)); break;
      case 'name-asc': list.sort((a,b) => String(a.filename || '').localeCompare(String(b.filename || ''))); break;
      case 'name-desc': list.sort((a,b) => String(b.filename || '').localeCompare(String(a.filename || ''))); break;
      case 'status': list.sort((a,b) => (b.verified === true) - (a.verified === true)); break;
      default: break;
    }
    return list;
  }, [academic.certificates, filter, search, sortBy]);

  // paging for certificates
  const certs = useMemo(() => filteredCertificates(), [filteredCertificates]);
  const certTotalPages = Math.max(1, Math.ceil(certs.length / CERTS_PER_PAGE));
  const certsOnPage = useMemo(() => {
    const start = (certPage - 1) * CERTS_PER_PAGE;
    return certs.slice(start, start + CERTS_PER_PAGE);
  }, [certs, certPage]);

  function exportCertificatesCSV() {
    const rows = [['Filename','Type','Verified','UploadedAt','URL','Description']];
    (academic.certificates || []).forEach(c => {
      rows.push([
        c.filename || '',
        c.type || '',
        c.verified ? 'Verified' : 'Pending',
        c.uploadedAt || c.createdAt || '',
        (API_ROOT + (c.url || '')),
        c.description || ''
      ]);
    });
    const csv = rows.map(r => r.map(cell => `"${String(cell).replace(/"/g,'""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'certificates.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  // small presentational component
  const CertificateRow = ({ cert, idx }) => {
    const id = cert._id || cert.id || cert.url;
    const isSelected = selected.has(id);
    const editingDesc = editingDescMap[id] !== undefined;
    return (
      <li key={`${id}-${idx}`} style={{ marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flex: 1 }}>
          <input
            aria-label={`Select ${cert.filename}`}
            type="checkbox"
            checked={isSelected}
            onChange={() => toggleSelect(cert)}
            style={{ width: 18, height: 18 }}
          />
          <div style={{ minWidth: 100 }}>
            {/\.(png|jpe?g)$/i.test(cert.filename || '') ? (
              <img src={API_ROOT + (cert.url || '')} alt={cert.filename} style={{ width: 92, height: 68, objectFit: 'cover', borderRadius: 8 }} />
            ) : (
              <div style={{ width: 92, height: 68, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f1f5f9', borderRadius: 8 }}>
                <div style={{ textAlign: 'center', fontSize: 12, color: '#64748b' }}>{(cert.filename || '').split('.').pop()?.toUpperCase() || 'FILE'}</div>
              </div>
            )}
          </div>

          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <strong>{safeFilename(cert.filename)}</strong>
              <small style={{ color: '#64748b' }}>{cert.type || 'unknown'}</small>
              <div style={{ color: cert.verified ? '#065f46' : '#92400e', fontWeight: 700 }}>{cert.verified ? 'Verified' : 'Pending'}</div>
              <small style={{ color: '#64748b' }}>• {formatDate(cert.uploadedAt || cert.createdAt)}</small>
            </div>
            <div style={{ marginTop: 6 }}>
              {editingDesc ? (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    aria-label={`Edit description for ${cert.filename}`}
                    value={editingDescMap[id] ?? (cert.description || '')}
                    onChange={e => setEditingDescMap(prev => ({ ...prev, [id]: e.target.value }))}
                    style={{ flex: 1 }}
                  />
                  <button type="button" onClick={() => saveCertificateDescription(cert)}>Save</button>
                  <button type="button" onClick={() => setEditingDescMap(prev => { const nxt = { ...prev }; delete nxt[id]; return nxt; })}>Cancel</button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <div style={{ color: '#475569' }}>{cert.description || <span style={{ color: '#64748b' }}>No description</span>}</div>
                  <button type="button" className="btn-sm" onClick={() => setEditingDescMap(prev => ({ ...prev, [id]: cert.description || '' }))}>Edit desc</button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" onClick={() => openPreview(cert)} aria-label={`Preview ${cert.filename}`}>Preview</button>
          <button type="button" onClick={() => downloadCert(cert)} aria-label={`Download ${cert.filename}`}>Download</button>
          <button type="button" onClick={() => copyLink(cert)} aria-label={`Copy link ${cert.filename}`}>Copy link</button>
          {!cert.verified && <button type="button" onClick={() => requestVerification(cert)}>Request verify</button>}
          <button type="button" onClick={() => removeCertificate(cert)} style={{ background: '#fee2e2', color: '#991b1b' }}>Remove</button>
        </div>
      </li>
    );
  };

  if (loading) return <div className="centered">Loading academic details…</div>;

  return (
    <div className="container">
      <motion.h2 initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>Academic Details</motion.h2>

      {error && <div className="error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {info && <div className="info" style={{ marginBottom: 12 }}>{info}</div>}

      {/* Course */}
      <motion.div className="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
        <h3 style={{ marginTop: 0 }}>Current Course</h3>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1 }}>
            <div><strong>Course:</strong> {academic.course || 'Not set'}</div>
            <div style={{ marginTop: 8, color: '#475569' }}>Set or update your current course here.</div>
          </div>
          <form onSubmit={saveCourse} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input aria-label="Course name" placeholder="e.g. B.Sc Computer Science" value={courseInput} onChange={e => setCourseInput(e.target.value)} />
            <button type="submit" disabled={savingCourse}>{savingCourse ? 'Saving…' : 'Save'}</button>
          </form>
        </div>
      </motion.div>

      {/* Grades */}
      <motion.div className="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
        <h3 style={{ marginTop: 0 }}>Grades History</h3>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
          <div style={{ color: '#475569' }}>{pluralize((academic.gradesHistory || []).length, 'entry')}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => { setGradeForm({ year:'', gpa:'', marksText:'' }); setEditingIndex(null); }}>New Entry</button>
            <button type="button" onClick={() => {
              const rows = [['Year','GPA','Marks']];
              (academic.gradesHistory || []).forEach(g => rows.push([g.year, String(g.gpa), JSON.stringify(g.marks || {})]));
              const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
              const blob = new Blob([csv], { type: 'text/csv' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a'); a.href = url; a.download = 'grades.csv'; a.click(); URL.revokeObjectURL(url);
            }}>Export CSV</button>
          </div>
        </div>

        {(academic.gradesHistory || []).length === 0 ? (
          <div style={{ marginTop: 8 }}>No grades recorded.</div>
        ) : (
          <table style={{ width: '100%', marginTop: 8, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid #e6eef8' }}>
                <th style={{ padding: '8px 6px' }}>Year</th>
                <th style={{ padding: '8px 6px' }}>GPA</th>
                <th style={{ padding: '8px 6px' }}>Marks</th>
                <th style={{ padding: '8px 6px' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {academic.gradesHistory.map((g, idx) => (
                <tr key={idx} style={{ borderBottom: idx === academic.gradesHistory.length - 1 ? 'none' : '1px solid #f1f5f9' }}>
                  <td style={{ padding: '8px 6px' }}>{g.year}</td>
                  <td style={{ padding: '8px 6px' }}>{g.gpa}</td>
                  <td style={{ padding: '8px 6px' }}>
                    {g.marks && Object.keys(g.marks).length > 0 ? (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {Object.entries(g.marks).map(([sub, score]) => <div key={sub}><strong>{sub}</strong>: {String(score)}</div>)}
                      </div>
                    ) : <span style={{ color: '#64748b' }}>No marks details</span>}
                  </td>
                  <td style={{ padding: '8px 6px', minWidth: 200 }}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" onClick={() => editGrade(idx)}>Edit</button>
                      <button type="button" onClick={() => deleteGrade(idx)} style={{ background: '#fee2e2', color: '#991b1b' }}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* Grade form */}
        <form aria-label="grade-form" onSubmit={submitGrade} style={{ marginTop: 12, display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input name="year" aria-label="Year" placeholder="Year (e.g. 2024)" value={gradeForm.year} onChange={e => setGradeForm(prev => ({ ...prev, year: e.target.value }))} />
            <input name="gpa" aria-label="GPA" placeholder="GPA (e.g. 8.7)" value={gradeForm.gpa} onChange={e => setGradeForm(prev => ({ ...prev, gpa: e.target.value }))} />
          </div>
          <input name="marksText" aria-label="Marks" placeholder="Marks (format: Math:95,Science:88)" value={gradeForm.marksText} onChange={e => setGradeForm(prev => ({ ...prev, marksText: e.target.value }))} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" disabled={savingGrade}>{savingGrade ? 'Saving…' : (editingIndex !== null ? 'Update Grade' : 'Add Grade')}</button>
            <button type="button" onClick={() => { setGradeForm({ year: '', gpa: '', marksText: '' }); setEditingIndex(null); }}>Clear</button>
          </div>
        </form>
      </motion.div>

      {/* Certificates */}
      <motion.div className="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
        <h3 style={{ marginTop: 0 }}>Certificates</h3>

        {/* Controls: filter, sort, search, bulk actions */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <label>
              Filter:
              <select value={filter} onChange={e => { setFilter(e.target.value); setCertPage(1); }} style={{ marginLeft: 6 }}>
                <option>All</option>
                <option>Academic</option>
                <option>Extracurricular</option>
                <option>Identity</option>
                <option>Other</option>
              </select>
            </label>

            <label>
              Sort:
              <select value={sortBy} onChange={e => { setSortBy(e.target.value); setCertPage(1); }} style={{ marginLeft: 6 }}>
                <option value="date-desc">Newest</option>
                <option value="date-asc">Oldest</option>
                <option value="name-asc">Name A→Z</option>
                <option value="name-desc">Name Z→A</option>
                <option value="status">Verified first</option>
              </select>
            </label>
          </div>

          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            <input aria-label="Search certificates" placeholder="Search filename or description" value={search} onChange={e => { setSearch(e.target.value); setCertPage(1); }} style={{ width: 220 }} />
            <button type="button" onClick={() => exportCertificatesCSV()}>Export CSV</button>

            {/* Bulk actions */}
            <div style={{ borderLeft: '1px solid #e6eef8', paddingLeft: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
              <button type="button" onClick={() => selectAllOnPage(certsOnPage)}>Select page</button>
              <button type="button" onClick={bulkDownloadSelected}>Download selected</button>
              <button type="button" onClick={bulkRequestVerify}>Request verify selected</button>
              <button type="button" onClick={clearSelection} className="ghost">Clear</button>
            </div>

            <div style={{ color: '#64748b', fontSize: 13 }}>{pluralize(certs.length, 'certificate')}</div>
          </div>
        </div>

        <div style={{ marginBottom: 12 }}>
          <strong>Uploaded certificates</strong>
          <ul style={{ marginTop: 8, listStyle: 'none', padding: 0 }}>
            {certsOnPage.length === 0 && <li>No certificates found for the current filters.</li>}
            {certsOnPage.map((c, i) => <CertificateRow cert={c} idx={i} key={`${c.filename || 'cert'}-${i}`} />)}
          </ul>

          {/* Pagination controls for certificates */}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
            <button type="button" onClick={() => setCertPage(p => Math.max(1, p - 1))} disabled={certPage <= 1}>Prev</button>
            <div style={{ alignSelf: 'center' }}>Page <strong>{certPage}</strong> of {certTotalPages}</div>
            <button type="button" onClick={() => setCertPage(p => Math.min(certTotalPages, p + 1))} disabled={certPage >= certTotalPages}>Next</button>
          </div>
        </div>

        {/* Upload form (supports drag & drop on input area) */}
        <form id="cert-upload-form" onSubmit={uploadCertificate} style={{ display: 'grid', gap: 8 }}>
          <label>
            Upload certificate (PDF, PNG, JPEG — max 5MB)
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              onChange={e => setCertFile(e.target.files?.[0] || null)}
              aria-label="Certificate file"
            />
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label>
              Category:
              <select value={certType} onChange={e => setCertType(e.target.value)} style={{ marginLeft: 6 }}>
                <option value="academic">Academic</option>
                <option value="extracurricular">Extracurricular</option>
                <option value="identity">Identity</option>
                <option value="other">Other</option>
              </select>
            </label>

            <input aria-label="Certificate description" placeholder="Short description (optional)" value={certDesc} onChange={e => setCertDesc(e.target.value)} style={{ flex: 1 }} />

            <button type="submit" disabled={uploading}>{uploading ? `Uploading… ${uploadProgress}%` : 'Upload Certificate'}</button>
            <button type="button" onClick={() => { setCertFile(null); setCertDesc(''); setCertType('academic'); if (fileInputRef.current) fileInputRef.current.value = ''; }}>Clear</button>
          </div>

          {uploading && <div style={{ marginTop: 8 }}>Progress: {uploadProgress}%</div>}
        </form>
      </motion.div>

      {/* Preview modal */}
      {preview.open && (
        <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, display: 'flex', justifyContent: 'center', alignItems: 'center', background: 'rgba(2,6,23,0.6)', zIndex: 9999, padding: 20 }} onClick={closePreview}>
          <div style={{ width: '95%', maxWidth: 980, background: '#fff', borderRadius: 10, padding: 12 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>{preview.filename}</strong>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => { navigator.clipboard?.writeText(preview.url).then(() => flash('Link copied')).catch(() => flash('Copy failed', true)); }}>Copy link</button>
                <button onClick={() => { const a = document.createElement('a'); a.href = preview.url; a.target = '_blank'; a.click(); }}>Open</button>
                <button onClick={closePreview}>Close</button>
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              {/pdf/i.test(preview.type) ? (
                <iframe title="certificate-preview" src={preview.url} style={{ width: '100%', height: '70vh', border: 'none' }} />
              ) : (
                <img src={preview.url} alt={preview.filename} style={{ maxWidth: '100%', maxHeight: '70vh', display: 'block', margin: '0 auto' }} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
