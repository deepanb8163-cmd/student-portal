// frontend/src/pages/Projects.jsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import API from '../api';

const API_ROOT = process.env.REACT_APP_API_URL || 'http://localhost:5000';
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'application/zip',
  'application/octet-stream'
];

function safeFilename(name = '') {
  try { return String(name).split('/').pop(); } catch { return String(name); }
}
function formatDate(d) {
  if (!d) return '—';
  try { return new Date(d).toLocaleString(); } catch { return String(d); }
}
function isPastDate(value) {
  if (!value) return false;
  try {
    const selected = new Date(value);
    const today = new Date();
    selected.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);
    return selected < today;
  } catch { return false; }
}
function idOf(obj = {}) { return obj._id || obj.id || null; }
function toSlug(s = '') {
  return String(s || '').toLowerCase().trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}
function isValidUrl(s = '') {
  if (!s) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch { return false; }
}

export default function Projects() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const [profile, setProfile] = useState(null);
  const [projects, setProjects] = useState([]);
  const [assignments, setAssignments] = useState([]);

  // controls
  const [filter, setFilter] = useState('all'); // all | ongoing | completed | mine
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('newest'); // newest | oldest | title
  const [page, setPage] = useState(1);
  const PER_PAGE = 6;

  // form (extended fields)
  const [editing, setEditing] = useState(null);
  const [projectForm, setProjectForm] = useState({
    title: '',
    description: '',
    mentor: '',
    dueDate: '',
    tagsInput: '',            // temporary input for tag
    tags: [],                 // array of strings
    collaboratorInput: '',    // temporary collaborator input
    collaborators: [],        // array of strings (emails/names)
    repoUrl: '',
    estimatedHours: '',
    visibility: 'private'     // 'private' | 'public'
  });
  const [savingProject, setSavingProject] = useState(false);

  // uploads
  const [projectUploadProgress, setProjectUploadProgress] = useState({}); // { [projId]: pct }
  const [globalUploading, setGlobalUploading] = useState(false);

  // assignment submission map
  const [assignmentSubmitting, setAssignmentSubmitting] = useState({});

  // preview
  const [preview, setPreview] = useState({ open: false, url: '', filename: '', isPdf: false });

  // drag-over state for project drop areas (so UI re-renders when dragging)
  const [dragOverMap, setDragOverMap] = useState({});

  // for cancelling / syncing
  const loadControllerRef = useRef(null);

  const clearNotifications = useCallback(() => { setError(''); setInfo(''); }, []);

  /* --------- Load data (abortable) --------- */
  const load = useCallback(async (signal) => {
    setLoading(true);
    setError(''); setInfo('');
    try {
      const res = await API.get('/students/me', { signal });
      const data = res?.data || {};
      setProfile(data);
      setProjects(Array.isArray(data.projects) ? data.projects : []);
      setAssignments(Array.isArray(data.assignments) ? data.assignments : []);
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError') {
        // aborted intentionally
      } else {
        // treat 404 as empty dataset (some backends don't include projects)
        const status = err?.response?.status;
        if (status === 404 || status === 204) {
          setProjects([]); setAssignments([]);
          setInfo('');
        } else {
          setError(err?.userMessage || err?.response?.data?.error || 'Failed to load projects');
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    loadControllerRef.current = ctrl;
    load(ctrl.signal);
    return () => { try { ctrl.abort(); } catch {} loadControllerRef.current = null; };
  }, [load]);

  /* --------- Helpers to manage tags & collaborators in form --------- */
  const addTag = useCallback(() => {
    const t = (projectForm.tagsInput || '').trim();
    if (!t) return;
    if (projectForm.tags.includes(t)) {
      setProjectForm(f => ({ ...f, tagsInput: '' }));
      return;
    }
    setProjectForm(f => ({ ...f, tags: [...f.tags, t], tagsInput: '' }));
  }, [projectForm.tagsInput, projectForm.tags]);

  const removeTag = useCallback((tag) => {
    setProjectForm(f => ({ ...f, tags: (f.tags || []).filter(t => t !== tag) }));
  }, []);

  const addCollaborator = useCallback(() => {
    const c = (projectForm.collaboratorInput || '').trim();
    if (!c) return;
    if (projectForm.collaborators.includes(c)) {
      setProjectForm(f => ({ ...f, collaboratorInput: '' }));
      return;
    }
    setProjectForm(f => ({ ...f, collaborators: [...f.collaborators, c], collaboratorInput: '' }));
  }, [projectForm.collaboratorInput, projectForm.collaborators]);

  const removeCollaborator = useCallback((c) => {
    setProjectForm(f => ({ ...f, collaborators: (f.collaborators || []).filter(x => x !== c) }));
  }, []);

  /* --------- Create or update project (robust) --------- */
  const createOrUpdateProject = useCallback(async (e) => {
    if (e?.preventDefault) e.preventDefault();
    clearNotifications();

    const title = (projectForm.title || '').trim();
    if (!title) { setError('Project title is required.'); return; }
    if (isPastDate(projectForm.dueDate)) { setError('Due date cannot be in the past.'); return; }
    if (projectForm.repoUrl && !isValidUrl(projectForm.repoUrl)) { setError('Repository URL is not valid. Use http(s)://'); return; }
    if (projectForm.estimatedHours && Number(projectForm.estimatedHours) <= 0) { setError('Estimated hours must be a positive number'); return; }

    setSavingProject(true);
    try {
      // build payload only with populated/meaningful fields
      const payload = {
        title,
        slug: toSlug(title),
        description: projectForm.description || '',
        mentor: projectForm.mentor || '',
        dueDate: projectForm.dueDate || null,
        tags: (projectForm.tags && projectForm.tags.length) ? projectForm.tags : undefined,
        collaborators: (projectForm.collaborators && projectForm.collaborators.length) ? projectForm.collaborators : undefined,
        repoUrl: projectForm.repoUrl || undefined,
        estimatedHours: projectForm.estimatedHours ? Number(projectForm.estimatedHours) : undefined,
        visibility: projectForm.visibility || undefined
      };

      // Update path
      if (editing && idOf(editing)) {
        const id = idOf(editing);
        const res = await API.put(`/students/me/projects/${encodeURIComponent(id)}`, payload);
        const updated = res?.data?.project || res?.data || { ...editing, ...payload };
        const newId = idOf(updated) || id;
        setProjects(prev => prev.map(p => ((idOf(p) === id || p._id === id) ? ({ ...p, ...updated, _id: newId }) : p)));
        setInfo('Project updated.');
      } else {
        // Create path - backend may return different shapes
        const res = await API.post('/students/me/projects', payload);
        const created = res?.data?.project || res?.data || null;
        let projectObj;
        if (created) {
          const newId = idOf(created) || created._id || created.id || (created._id = created.id = `${Date.now()}-${Math.random().toString(36).slice(2,6)}`);
          projectObj = { ...created, _id: newId };
        } else {
          // fallback: construct local project object so UI shows immediate feedback
          const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
          projectObj = {
            _id: tempId,
            title: payload.title,
            slug: payload.slug,
            description: payload.description,
            mentor: payload.mentor,
            dueDate: payload.dueDate,
            tags: payload.tags || [],
            collaborators: payload.collaborators || [],
            repoUrl: payload.repoUrl || '',
            estimatedHours: payload.estimatedHours || null,
            visibility: payload.visibility || 'private',
            status: 'ongoing',
            files: [],
            createdAt: new Date().toISOString()
          };
        }
        setProjects(prev => [projectObj, ...prev]);
        setInfo('Project created.');
      }

      // reset form
      setProjectForm({
        title: '',
        description: '',
        mentor: '',
        dueDate: '',
        tagsInput: '',
        tags: [],
        collaboratorInput: '',
        collaborators: [],
        repoUrl: '',
        estimatedHours: '',
        visibility: 'private'
      });
      setEditing(null);

      // re-sync authoritative state shortly
      setTimeout(() => {
        const c = new AbortController();
        if (loadControllerRef.current) try { loadControllerRef.current.abort(); } catch {}
        load(c.signal).catch(() => {});
      }, 600);
    } catch (err) {
      // try to surface server-side validation details if available
      const serverMsg = err?.response?.data?.error || err?.response?.data?.message || err?.response?.data;
      setError(err?.userMessage || serverMsg || err?.message || 'Failed to save project');
    } finally {
      setSavingProject(false);
    }
  }, [projectForm, editing, clearNotifications, load]);

  /* --------- Remove project (optimistic + fallback) --------- */
  const removeProject = useCallback(async (id) => {
    if (!window.confirm('Delete this project? This action cannot be undone.')) return;
    clearNotifications();

    // optimistic remove with snapshot for rollback
    let snapshot = projects;
    setProjects(prev => prev.filter(p => !(idOf(p) === id || p._id === id || p.id === id)));

    try {
      // try standard delete by id
      await API.delete(`/students/me/projects/${encodeURIComponent(id)}`);
      setInfo('Project deleted.');
    } catch (err) {
      // fallback: try body delete (some servers implement)
      try {
        await API.delete('/students/me/projects', { data: { id, _id: id } });
        setInfo('Project deleted (fallback).');
      } catch (err2) {
        // last resort: POST delete endpoint
        try {
          await API.post('/students/me/projects/delete', { id });
          setInfo('Project deleted (fallback-post).');
        } catch (err3) {
          // rollback UI
          setProjects(snapshot);
          setError(err3?.userMessage || err3?.response?.data?.error || err2?.userMessage || err2?.response?.data?.error || err?.userMessage || err?.response?.data?.error || 'Failed to delete project. Contact admin.');
        }
      }
    }
  }, [projects, clearNotifications]);

  /* --------- Mark complete --------- */
  const markComplete = useCallback(async (id) => {
    clearNotifications();
    try {
      const res = await API.post(`/students/me/projects/${encodeURIComponent(id)}/complete`);
      const updated = res?.data?.project;
      if (updated) setProjects(prev => prev.map(p => (idOf(p) === id ? { ...p, ...updated } : p)));
      else setProjects(prev => prev.map(p => (idOf(p) === id ? { ...p, status: 'completed' } : p)));
      setInfo('Project marked complete.');
    } catch (err) {
      setError(err?.userMessage || err?.response?.data?.error || 'Failed to mark as complete');
    }
  }, [clearNotifications]);

  /* --------- Upload file per project (form-submit based approach) --------- */
  const uploadProjectFile = useCallback(async (e, projectId, tag = 'deliverable') => {
    if (e?.preventDefault) e.preventDefault();
    clearNotifications();

    // find file input in the submitted form
    const formEl = e.currentTarget || e.target;
    let fileInput = null;
    if (formEl && typeof formEl.querySelector === 'function') fileInput = formEl.querySelector('input[type="file"]');
    if (!fileInput && e?.target) fileInput = e.target.querySelector && e.target.querySelector('input[type="file"]');
    const file = fileInput?.files?.[0] ?? null;

    if (!file) { setError('Please choose a file to upload.'); return; }
    if (!ALLOWED_TYPES.includes(file.type)) { setError('File type not allowed. Allowed: PDF, PNG, JPEG, ZIP.'); return; }
    if (file.size > MAX_BYTES) { setError('File too large (max 5MB).'); return; }
    if (!projectId) { setError('Target project not specified.'); return; }

    setGlobalUploading(true);
    setProjectUploadProgress(prev => ({ ...prev, [projectId]: 0 }));
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('tag', tag);

      const res = await API.post(`/students/me/projects/${encodeURIComponent(projectId)}/upload`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: ev => {
          if (ev.total) {
            const pct = Math.round((ev.loaded * 100) / ev.total);
            setProjectUploadProgress(prev => ({ ...prev, [projectId]: pct }));
          }
        }
      });

      const fileObj = res?.data?.file || {
        filename: file.name,
        url: res?.data?.url || `/uploads/${file.name}`,
        uploadedAt: new Date().toISOString(),
        tag
      };

      // attach to project (careful to match by id or fallback)
      setProjects(prev => prev.map(p => {
        const pid = idOf(p) || p._id || p.id;
        if (pid === projectId) return { ...p, files: [...(p.files || []), fileObj] };
        return p;
      }));

      setInfo('File uploaded.');
      if (fileInput) fileInput.value = '';
      // authoritative sync
      setTimeout(() => {
        const c = new AbortController();
        load(c.signal).catch(()=>{});
      }, 700);
    } catch (err) {
      setError(err?.userMessage || err?.response?.data?.error || 'Upload failed');
    } finally {
      setGlobalUploading(false);
      setProjectUploadProgress(prev => ({ ...prev, [projectId]: 0 }));
    }
  }, [clearNotifications, load]);

  /* --------- Drag & drop upload into a specific project --------- */
  const handleDropToProject = useCallback(async (e, projectId) => {
    e.preventDefault();
    clearNotifications();
    const f = e.dataTransfer?.files?.[0] ?? null;
    if (!f) return;
    if (!ALLOWED_TYPES.includes(f.type)) { setError('Dropped file type not allowed.'); return; }
    if (f.size > MAX_BYTES) { setError('Dropped file too large (max 5MB).'); return; }

    setGlobalUploading(true);
    setProjectUploadProgress(prev => ({ ...prev, [projectId]: 0 }));
    try {
      const fd = new FormData();
      fd.append('file', f);
      fd.append('tag', 'deliverable');

      const res = await API.post(`/students/me/projects/${encodeURIComponent(projectId)}/upload`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: ev => { if (ev.total) setProjectUploadProgress(prev => ({ ...prev, [projectId]: Math.round((ev.loaded * 100) / ev.total) })); }
      });

      const fileObj = res?.data?.file || { filename: f.name, url: res?.data?.url || `/uploads/${f.name}`, uploadedAt: new Date().toISOString(), tag: 'deliverable' };
      setProjects(prev => prev.map(p => (idOf(p) === projectId ? ({ ...p, files: [...(p.files || []), fileObj] }) : p)));
      setInfo('File uploaded via drag & drop.');
      setTimeout(() => { const c = new AbortController(); load(c.signal).catch(()=>{}); }, 700);
    } catch (err) {
      setError(err?.userMessage || err?.response?.data?.error || 'Upload failed');
    } finally {
      setGlobalUploading(false);
      setProjectUploadProgress(prev => ({ ...prev, [projectId]: 0 }));
      // clear drag state
      setDragOverMap(m => ({ ...m, [projectId]: false }));
    }
  }, [clearNotifications, load]);

  /* --------- Assignment submission (form per assignment) --------- */
  const submitAssignment = useCallback(async (e, assignmentId) => {
    if (e?.preventDefault) e.preventDefault();
    clearNotifications();

    const formEl = e.currentTarget || e.target;
    const fileInput = formEl.querySelector('input[type="file"]');
    const f = fileInput?.files?.[0] ?? null;
    if (!f) { setError('Choose a file to submit.'); return; }
    if (!ALLOWED_TYPES.includes(f.type)) { setError('File type not allowed for assignment.'); return; }
    if (f.size > MAX_BYTES) { setError('Assignment file too large (max 5MB).'); return; }

    setAssignmentSubmitting(prev => ({ ...prev, [assignmentId]: true }));
    try {
      const fd = new FormData();
      fd.append('file', f);
      const res = await API.post(`/students/me/assignments/${encodeURIComponent(assignmentId)}/submit`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      const submission = res?.data?.submission || { filename: f.name, url: res?.data?.url || `/uploads/${f.name}`, submittedAt: new Date().toISOString() };
      setAssignments(prev => prev.map(a => (idOf(a) === assignmentId ? ({ ...a, submission }) : a)));
      setInfo('Assignment submitted.');
      if (fileInput) fileInput.value = '';
    } catch (err) {
      setError(err?.userMessage || err?.response?.data?.error || 'Submission failed');
    } finally {
      setAssignmentSubmitting(prev => ({ ...prev, [assignmentId]: false }));
    }
  }, [clearNotifications]);

  /* --------- preview / download / copy link utilities --------- */
  const openPreview = useCallback((file) => {
    if (!file) return;
    const url = (file.url && file.url.startsWith('http')) ? file.url : (API_ROOT + (file.url || ''));
    const isPdf = /\.pdf$/i.test(file.filename || '');
    setPreview({ open: true, url, filename: file.filename, isPdf });
  }, []);
  const closePreview = useCallback(() => setPreview({ open: false, url: '', filename: '', isPdf: false }), []);

  const downloadFile = useCallback((file) => {
    try {
      const url = (file.url && file.url.startsWith('http')) ? file.url : (API_ROOT + (file.url || ''));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename || 'file';
      a.target = '_blank';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      setError('Download failed');
    }
  }, []);

  const copyLink = useCallback(async (file) => {
    const url = (file.url && file.url.startsWith('http')) ? file.url : (API_ROOT + (file.url || ''));
    try {
      await navigator.clipboard.writeText(url);
      setInfo('Link copied to clipboard');
    } catch {
      setError('Copy failed. Try manually selecting the link.');
    }
  }, []);

  /* --------- search / filter / sort / paginate processing --------- */
  const processed = useMemo(() => {
    const q = (search || '').trim().toLowerCase();
    let list = (projects || []).slice();
    if (filter === 'ongoing') list = list.filter(p => (p.status || 'ongoing') !== 'completed');
    else if (filter === 'completed') list = list.filter(p => (p.status || '') === 'completed');
    else if (filter === 'mine') {
      const me = profile?._id || profile?.id || null;
      if (me) list = list.filter(p => p.ownerId === me || p.studentId === me || (p.owner && (p.owner._id === me || p.owner.id === me)));
    }
    if (q) list = list.filter(p => (p.title || '').toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q) || (p.mentor || '').toLowerCase().includes(q) || ((p.tags || []).join(' ').toLowerCase().includes(q)));
    if (sortBy === 'newest') list.sort((a, b) => new Date(b.createdAt || b._id || 0) - new Date(a.createdAt || a._id || 0));
    else if (sortBy === 'oldest') list.sort((a, b) => new Date(a.createdAt || a._id || 0) - new Date(b.createdAt || b._id || 0));
    else if (sortBy === 'title') list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    return list;
  }, [projects, filter, search, sortBy, profile]);

  const totalPages = Math.max(1, Math.ceil(processed.length / PER_PAGE));
  const pageItems = processed.slice((page - 1) * PER_PAGE, (page - 1) * PER_PAGE + PER_PAGE);

  /* --------- keyboard helper (press n to new) --------- */
  useEffect(() => {
    function onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((document.activeElement && /input|textarea/i.test(document.activeElement.tagName))) return;
      if (e.key === 'n') {
        setEditing(null);
        setProjectForm({
          title: '',
          description: '',
          mentor: '',
          dueDate: '',
          tagsInput: '',
          tags: [],
          collaboratorInput: '',
          collaborators: [],
          repoUrl: '',
          estimatedHours: '',
          visibility: 'private'
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* --------- small helpers --------- */
  const todayYYYYMMDD = useMemo(() => {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }, []);

  // UI rendering
  if (loading) return <div className="centered">Loading projects…</div>;

  return (
    <div className="container">
      <motion.h2 initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>Projects & Assignments</motion.h2>

      {error && <div role="alert" className="error" style={{ marginBottom: 12 }}>{error}</div>}
      {info && <div className="info" style={{ marginBottom: 12 }}>{info}</div>}

      {/* Create / Edit form */}
      <motion.form
        className="card"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        onSubmit={createOrUpdateProject}
        aria-label="Create or edit project"
      >
        <h3 style={{ marginTop: 0 }}>{editing ? 'Edit project' : 'Create new project'}</h3>

        <div className="form-grid two" style={{ display: 'grid', gap: 8 }}>
          <input
            aria-label="Project title"
            placeholder="Title (required)"
            maxLength={120}
            value={projectForm.title}
            onChange={e => setProjectForm(prev => ({ ...prev, title: e.target.value }))}
            required
          />

          <input
            aria-label="Mentor / Guide"
            placeholder="Mentor / Guide (optional)"
            value={projectForm.mentor}
            onChange={e => setProjectForm(prev => ({ ...prev, mentor: e.target.value }))}
          />

          <textarea
            aria-label="Project description"
            placeholder="Short description (optional)"
            value={projectForm.description}
            onChange={e => setProjectForm(prev => ({ ...prev, description: e.target.value }))}
            rows={3}
            maxLength={1000}
          />

          <input
            aria-label="Due date"
            type="date"
            min={todayYYYYMMDD}
            value={projectForm.dueDate}
            onChange={e => setProjectForm(prev => ({ ...prev, dueDate: e.target.value }))}
          />
        </div>

        {/* Tags + Collaborators row */}
        <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flex: '1 1 40ch' }}>
            <input
              placeholder="Add tag (e.g. react, ml)"
              value={projectForm.tagsInput}
              onChange={e => setProjectForm(prev => ({ ...prev, tagsInput: e.target.value }))}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
            />
            <button type="button" onClick={addTag} className="btn-sm">Add Tag</button>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {projectForm.tags.map(t => (
                <span key={t} style={{ padding: '6px 8px', borderRadius: 999, background: 'linear-gradient(90deg, rgba(124,58,237,0.08), rgba(6,182,212,0.04))', fontWeight: 700 }}>
                  {t} <button type="button" onClick={() => removeTag(t)} style={{ marginLeft: 8, background: 'transparent', border: 'none', cursor: 'pointer' }}>×</button>
                </span>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flex: '1 1 40ch' }}>
            <input
              placeholder="Add collaborator (email or name)"
              value={projectForm.collaboratorInput}
              onChange={e => setProjectForm(prev => ({ ...prev, collaboratorInput: e.target.value }))}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCollaborator(); } }}
            />
            <button type="button" onClick={addCollaborator} className="btn-sm">Add</button>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {projectForm.collaborators.map(c => (
                <span key={c} style={{ padding: '6px 8px', borderRadius: 999, background: 'var(--surface-2)', fontWeight: 600 }}>
                  {c} <button type="button" onClick={() => removeCollaborator(c)} style={{ marginLeft: 8, background: 'transparent', border: 'none', cursor: 'pointer' }}>×</button>
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Repo, estimated hours, visibility */}
        <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            placeholder="Repository URL (optional)"
            value={projectForm.repoUrl}
            onChange={e => setProjectForm(prev => ({ ...prev, repoUrl: e.target.value }))}
            style={{ flex: '1 1 40ch' }}
          />
          <input
            placeholder="Estimated hours (optional)"
            value={projectForm.estimatedHours}
            onChange={e => setProjectForm(prev => ({ ...prev, estimatedHours: e.target.value }))}
            type="number"
            min="0"
            style={{ width: 160 }}
          />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            Visibility:
            <select value={projectForm.visibility} onChange={e => setProjectForm(prev => ({ ...prev, visibility: e.target.value }))} style={{ marginLeft: 8 }}>
              <option value="private">Private</option>
              <option value="public">Public</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="submit" disabled={savingProject}>{savingProject ? 'Saving…' : (editing ? 'Update Project' : 'Create Project')}</button>
          {editing && <button type="button" className="secondary" onClick={() => {
            setEditing(null);
            setProjectForm({
              title: '',
              description: '',
              mentor: '',
              dueDate: '',
              tagsInput: '',
              tags: [],
              collaboratorInput: '',
              collaborators: [],
              repoUrl: '',
              estimatedHours: '',
              visibility: 'private'
            });
          }}>Cancel</button>}
          <div style={{ marginLeft: 'auto', color: '#64748b', alignSelf: 'center' }}>
            Tip: press <strong>n</strong> to create a new project quickly
          </div>
        </div>
      </motion.form>

      {/* Filters / search / export */}
      <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label>
            Filter:
            <select value={filter} onChange={e => { setFilter(e.target.value); setPage(1); }} style={{ marginLeft: 8 }}>
              <option value="all">All</option>
              <option value="ongoing">Ongoing</option>
              <option value="completed">Completed</option>
              <option value="mine">Mine</option>
            </select>
          </label>

          <label>
            Sort:
            <select value={sortBy} onChange={e => setSortBy(e.target.value)} style={{ marginLeft: 8 }}>
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="title">Title</option>
            </select>
          </label>
        </div>

        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          <input aria-label="Search projects" placeholder="Search projects..." value={search} onChange={e => setSearch(e.target.value)} />
          <button onClick={() => { setSearch(''); setFilter('all'); setSortBy('newest'); setPage(1); }}>Reset</button>
          <button onClick={() => {
            const rows = [['Title', 'Status', 'Mentor', 'DueDate', 'Tags', 'Collaborators', 'Repo', 'FilesCount']];
            projects.forEach(p => rows.push([p.title ?? '', p.status ?? '', p.mentor ?? '', p.dueDate ?? '', (p.tags || []).join(';'), (p.collaborators || []).join(';'), p.repoUrl ?? '', String((p.files || []).length)]));
            const csv = rows.map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
            const blob = new Blob([csv], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = 'projects.csv';
            a.click();
            URL.revokeObjectURL(url);
          }}>Export CSV</button>
        </div>
      </div>

      {/* Projects list */}
      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <h3 style={{ marginTop: 0 }}>Projects ({processed.length})</h3>

        {processed.length === 0 && (
          <div style={{ padding: 16, borderRadius: 8, background: 'var(--surface-2)' }}>
            <strong className="muted">No projects yet</strong>
            <div style={{ marginTop: 8, color: 'var(--muted)' }}>
              Create your first project using the form above — include a title, short description, and a due date.
            </div>
            <div style={{ marginTop: 12 }}>
              <button onClick={() => { window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Create first project</button>
            </div>
          </div>
        )}

        {pageItems.map(p => {
          const pid = idOf(p) || p._id || p.id || `${p.title}-${Math.random().toString(36).slice(2,6)}`;
          const progress = projectUploadProgress[pid] || 0;
          const isDragOver = !!dragOverMap[pid];
          return (
            <article key={pid} style={{ border: '1px solid rgba(2,6,23,0.04)', padding: 12, borderRadius: 8, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <strong>{p.title}</strong>
                    <small className="muted">{p.status ?? 'ongoing'}</small>
                    {p.dueDate && <small className="muted">• Due {formatDate(p.dueDate)}</small>}
                    {p.visibility && <small style={{ marginLeft: 8, padding: '4px 8px', borderRadius: 6, background: 'var(--surface-2)' }}>{String(p.visibility).toUpperCase()}</small>}
                  </div>
                  <div style={{ color: '#475569', marginTop: 6 }}>{p.description || <span className="muted">No description</span>}</div>

                  {/* tags & collaborators */}
                  <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {(p.tags || []).map(t => <span key={t} style={{ padding: '6px 8px', borderRadius: 999, background: 'linear-gradient(90deg, rgba(124,58,237,0.06), rgba(6,182,212,0.03))', fontWeight: 700 }}>{t}</span>)}
                    {(p.collaborators || []).length > 0 && <small className="muted">• Collaborators: {(p.collaborators || []).join(', ')}</small>}
                  </div>

                  {/* repo & estimate */}
                  <div style={{ marginTop: 6, color: '#64748b', fontSize: 13 }}>
                    {p.repoUrl ? <a href={(p.repoUrl && p.repoUrl.startsWith('http')) ? p.repoUrl : (API_ROOT + p.repoUrl)} target="_blank" rel="noreferrer">Repo</a> : null}
                    {p.estimatedHours ? <span style={{ marginLeft: 12 }}>Est. {p.estimatedHours} hrs</span> : null}
                    <div style={{ marginTop: 6 }} className="muted">Mentor: {p.mentor || '—'}</div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button onClick={() => {
                    setEditing(p);
                    setProjectForm({
                      title: p.title || '',
                      description: p.description || '',
                      mentor: p.mentor || '',
                      dueDate: p.dueDate ? (p.dueDate.split ? p.dueDate.split('T')[0] : p.dueDate) : '',
                      tagsInput: '',
                      tags: Array.isArray(p.tags) ? p.tags.slice() : [],
                      collaboratorInput: '',
                      collaborators: Array.isArray(p.collaborators) ? p.collaborators.slice() : [],
                      repoUrl: p.repoUrl || '',
                      estimatedHours: p.estimatedHours ? String(p.estimatedHours) : '',
                      visibility: p.visibility || 'private'
                    });
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}>Edit</button>
                  {p.status !== 'completed' && <button onClick={() => markComplete(idOf(p) || pid)}>Mark complete</button>}
                  <button onClick={() => removeProject(idOf(p) || pid)} style={{ background: '#fee2e2', color: '#991b1b' }}>Delete</button>
                </div>
              </div>

              {/* Files */}
              <div>
                <strong>Files</strong>
                <ul style={{ marginTop: 8 }}>
                  {(p.files || []).length === 0 && <li className="muted">No files uploaded</li>}
                  {(p.files || []).map((f, idx) => (
                    <li key={`${safeFilename(f.filename)}-${idx}`} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1 }}>
                        <a href={(f.url && f.url.startsWith('http')) ? f.url : (API_ROOT + f.url)} target="_blank" rel="noreferrer">{f.filename}</a>
                        <span className="muted">{f.tag ? `• ${f.tag}` : ''} {f.uploadedAt ? ` • ${formatDate(f.uploadedAt)}` : ''}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button onClick={() => openPreview(f)}>Preview</button>
                        <button onClick={() => downloadFile(f)}>Download</button>
                        <button onClick={() => copyLink(f)}>Copy link</button>
                      </div>
                    </li>
                  ))}
                </ul>

                {/* per-project upload form */}
                <form onSubmit={(e) => uploadProjectFile(e, idOf(p) || pid, 'deliverable')} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                  <input aria-label={`Upload file for ${p.title}`} type="file" accept=".pdf,.png,.jpg,.jpeg,.zip" />
                  <button type="submit" disabled={globalUploading}>{globalUploading ? `Uploading ${progress}%` : 'Upload file'}</button>
                  <button type="button" onClick={(ev) => { const input = ev.currentTarget.closest('article').querySelector('input[type=file]'); if (input) input.value = ''; }}>Clear</button>
                  <div style={{ marginLeft: 'auto', color: '#64748b', fontSize: 13 }}>Tip: drag files into the drop area below</div>
                </form>

                {/* upload progress */}
                {projectUploadProgress[pid] > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div className="progress" style={{ width: 220 }}><i style={{ width: `${projectUploadProgress[pid]}%` }} /></div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>{projectUploadProgress[pid]}%</div>
                  </div>
                )}

                {/* drop area */}
                <div
                  onDragOver={(e) => { e.preventDefault(); setDragOverMap(m => ({ ...m, [pid]: true })); }}
                  onDragLeave={() => { setDragOverMap(m => ({ ...m, [pid]: false })); }}
                  onDrop={(e) => handleDropToProject(e, idOf(p) || pid)}
                  style={{
                    marginTop: 8,
                    padding: 8,
                    borderRadius: 8,
                    border: isDragOver ? '2px dashed rgba(124,58,237,0.6)' : '1px dashed rgba(2,6,23,0.06)',
                    background: isDragOver ? 'linear-gradient(180deg, rgba(124,58,237,0.06), transparent)' : 'transparent'
                  }}
                  aria-label={`Drop file to upload to ${p.title}`}
                >
                  <small className="muted">Drop file here to upload to this project</small>
                </div>
              </div>

              {/* certificate / performance */}
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                <div className="muted">
                  {p.certificate ? <span>Certificate: <a href={(p.certificate.url && p.certificate.url.startsWith('http')) ? p.certificate.url : (API_ROOT + p.certificate.url)} target="_blank" rel="noreferrer">{p.certificate.filename}</a></span> : <span>No certificate</span>}
                </div>

                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {p.performanceReport && <a href={(p.performanceReport.url && p.performanceReport.url.startsWith('http')) ? p.performanceReport.url : (API_ROOT + p.performanceReport.url)} target="_blank" rel="noreferrer"><button>View report</button></a>}
                  {p.performance && <div>Score: {p.performance.score ?? '—'}</div>}
                </div>
              </div>
            </article>
          );
        })}

        {/* pagination */}
        {processed.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 12 }}>
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
            <div style={{ alignSelf: 'center' }}>Page <strong>{page}</strong> of {totalPages}</div>
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
          </div>
        )}
      </div>

      {/* Assignments */}
      <motion.div className="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} style={{ marginTop: 12 }}>
        <h3 style={{ marginTop: 0 }}>Assignments</h3>

        {assignments.length === 0 && <div className="muted">No assignments assigned.</div>}

        {assignments.map(a => {
          const aid = idOf(a) || a._id || a.id;
          const submitting = !!assignmentSubmitting[aid];
          return (
            <div key={aid || Math.random()} style={{ borderTop: '1px solid rgba(2,6,23,0.04)', padding: '10px 0', display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <strong>{a.title}</strong>
                  <div className="muted" style={{ marginTop: 6 }}>{a.description}</div>
                  <div className="muted" style={{ fontSize: 12 }}>Due: {a.dueDate ? formatDate(a.dueDate) : '—'}</div>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  {a.resources && Array.isArray(a.resources) && a.resources.map((r, i) => (
                    <a key={i} href={(r.url && r.url.startsWith('http')) ? r.url : (API_ROOT + r.url)} target="_blank" rel="noreferrer"><button>Resource</button></a>
                  ))}
                </div>
              </div>

              <form onSubmit={(e) => submitAssignment(e, aid)} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input aria-label={`Submit assignment ${a.title}`} type="file" accept=".pdf,.png,.jpg,.jpeg,.zip" />
                <button type="submit" disabled={submitting}>{submitting ? 'Submitting…' : 'Submit assignment'}</button>
                {a.submission ? <div style={{ color: '#065f46' }}>Submitted: {formatDate(a.submission.submittedAt)}</div> : <div className="muted">Not submitted</div>}
              </form>
            </div>
          );
        })}
      </motion.div>

      {/* preview modal */}
      {preview.open && (
        <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, display: 'flex', justifyContent: 'center', alignItems: 'center', background: 'rgba(2,6,23,0.6)', zIndex: 9999 }} onClick={closePreview}>
          <div style={{ width: '90%', maxWidth: 900, background: '#fff', borderRadius: 10, padding: 12 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>{preview.filename}</strong>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => { navigator.clipboard?.writeText(preview.url).then(() => setInfo('Link copied')).catch(() => setError('Copy failed')); }}>Copy link</button>
                <button onClick={() => { const a = document.createElement('a'); a.href = preview.url; a.target = '_blank'; a.click(); }}>Open</button>
                <button onClick={closePreview}>Close</button>
              </div>
            </div>
            <div style={{ marginTop: 12 }}>
              {preview.isPdf ? <iframe title="preview" src={preview.url} style={{ width: '100%', height: '70vh', border: 'none' }} /> : <img src={preview.url} alt={preview.filename} style={{ maxWidth: '100%', maxHeight: '70vh', display: 'block', margin: '0 auto' }} />}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
