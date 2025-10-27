// frontend/src/pages/Documents.jsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import API from '../api';
import { motion } from 'framer-motion';

const API_ROOT = process.env.REACT_APP_API_URL || 'http://localhost:5000';
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];

// categories available to user
const UPLOAD_CATEGORIES = ['Academic', 'Extracurricular', 'Identity', 'Other'];

function inferCategory(doc) {
  const name = (doc.filename || '').toLowerCase();
  const t = (doc.type || '').toLowerCase();
  if (t.includes('identity') || /id|passport|aadhar|driver/i.test(name)) return 'Identity';
  if (t.includes('extra') || /certificate|extracurricular|club|sports|achievement/i.test(name)) return 'Extracurricular';
  if (t.includes('academic') || /degree|transcript|marks|grade|diploma|certificate/i.test(name)) return 'Academic';
  return 'Other';
}

function safeFilename(name = '') {
  try { return String(name).split('/').pop(); } catch { return String(name); }
}

function formatDate(d) {
  if (!d) return '—';
  try { return new Date(d).toLocaleString(); } catch { return String(d); }
}

// normalize url by removing API_ROOT and search params for equality checks
function normalizeUrl(raw = '') {
  if (!raw) return '';
  try {
    // If absolute and contains API_ROOT, strip it
    if (raw.startsWith(API_ROOT)) {
      return raw.slice(API_ROOT.length);
    }
    // If absolute URL with origin equal to API_ROOT origin, strip origin
    try {
      const u = new URL(raw, window.location.origin);
      const apiOrigin = new URL(API_ROOT, window.location.origin).origin;
      if (u.origin === apiOrigin) return u.pathname + u.search + u.hash;
    } catch (_) {}
    return raw;
  } catch {
    return raw;
  }
}

export default function Documents() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [docs, setDocs] = useState([]);

  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  // upload UI
  const fileRef = useRef(null);
  const dropRef = useRef(null);
  const [fileToUpload, setFileToUpload] = useState(null);
  const [uploadCategory, setUploadCategory] = useState(UPLOAD_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // preview modal
  const [preview, setPreview] = useState({ open: false, url: '', filename: '', isPdf: false });

  // list controls
  const [filter, setFilter] = useState('All');
  const [sortBy, setSortBy] = useState('newest'); // newest | oldest | name
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const PER_PAGE = 8;

  // thumbnails cache for image previews (Map<key, dataUrlOrUrl>)
  const thumbnailCache = useRef(new Map());

  // per-document deleting map { key: true }
  const [deletingMap, setDeletingMap] = useState({});

  // normalize server response to internal doc model
  const normalize = useCallback((resData) => {
    const userDocs = Array.isArray(resData.documents) ? resData.documents : [];
    const acad = resData.academic || {};
    const acadDocs = Array.isArray(acad.certificates) ? acad.certificates : [];
    const combined = [
      ...userDocs.map(d => ({ ...d, source: 'documents' })),
      ...acadDocs.map(d => ({ ...d, source: 'academic.certificates' })),
    ].map(d => {
      const id = d._id || d.id || `${(d.filename || 'unknown')}-${Math.random().toString(36).slice(2, 8)}`;
      const filename = d.filename || 'unknown';
      // support several possible fields for url/path
      const url = (d.url || d.fileUrl || d.path || '');
      const uploadedAt = d.uploadedAt || d.createdAt || null;
      return {
        id,
        filename,
        url,
        type: d.type || '',
        verified: !!d.verified,
        uploadedAt,
        source: d.source || 'unknown',
        category: d.category || inferCategory(d),
        description: d.description || d.note || ''
      };
    });
    return combined;
  }, []);

  // load profile & docs (abortable)
  const load = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    setInfo('');
    try {
      const res = await API.get('/students/me', { signal });
      setUser(res.data || null);
      setDocs(normalize(res.data || {}));
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError') return;
      setError(err?.userMessage || err?.response?.data?.error || 'Failed to load documents');
    } finally {
      setLoading(false);
    }
  }, [normalize]);

  useEffect(() => {
    const c = new AbortController();
    load(c.signal);
    return () => c.abort();
  }, [load]);

  // drag & drop handlers (attach once)
  useEffect(() => {
    const node = dropRef.current;
    if (!node) return;

    function onDragOver(e) { e.preventDefault(); node.classList.add('dragover'); }
    function onDragLeave() { node.classList.remove('dragover'); }
    function onDrop(e) {
      e.preventDefault();
      node.classList.remove('dragover');
      const f = e.dataTransfer?.files?.[0] || null;
      if (f) handleFileSelect(f);
    }

    node.addEventListener('dragover', onDragOver);
    node.addEventListener('dragleave', onDragLeave);
    node.addEventListener('drop', onDrop);

    return () => {
      node.removeEventListener('dragover', onDragOver);
      node.removeEventListener('dragleave', onDragLeave);
      node.removeEventListener('drop', onDrop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // only once

  // validate and set file chosen
  const handleFileSelect = useCallback((f) => {
    setError('');
    setInfo('');
    if (!f) { setFileToUpload(null); return; }
    if (!ALLOWED_TYPES.includes(f.type)) {
      setError('Only PDF, PNG or JPEG files are allowed.');
      return;
    }
    if (f.size > MAX_BYTES) {
      setError('File exceeds maximum allowed size of 5MB.');
      return;
    }

    setFileToUpload(f);

    // generate a quick image thumbnail for UI if it's an image
    if (/image\//.test(f.type)) {
      try {
        const reader = new FileReader();
        const key = `${f.name}|${f.size}`;
        reader.onload = () => {
          thumbnailCache.current.set(key, reader.result); // data URL
          // trigger re-render (file ref changed)
          setFileToUpload(prev => (prev === f ? f : f));
        };
        reader.readAsDataURL(f);
        // Also prime a stable key for later server-sourced thumbnails (filename|uploadedAt)
      } catch (_e) { /* ignore */ }
    }
  }, []);

  const onFileChange = useCallback((e) => {
    const f = e.target?.files?.[0] || null;
    handleFileSelect(f);
  }, [handleFileSelect]);

  // upload
  const uploadDocument = useCallback(async (e) => {
    e?.preventDefault();
    setError('');
    setInfo('');
    if (!fileToUpload) {
      setError('Select a file to upload.');
      return;
    }

    setUploading(true);
    setUploadProgress(0);

    try {
      const fd = new FormData();
      fd.append('document', fileToUpload);
      fd.append('category', uploadCategory);
      if (description) fd.append('description', description);

      const res = await API.post('/students/me/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (ev) => { if (ev.total) setUploadProgress(Math.round((ev.loaded * 100) / ev.total)); }
      });

      // support multiple backends: prefer returned doc key names
      const returned = res?.data?.doc || res?.data?.document || res?.data?.file || null;

      const newDoc = returned ? {
        id: returned._id || returned.id || `${returned.filename || fileToUpload.name}-${Date.now()}`,
        filename: returned.filename || fileToUpload.name,
        url: returned.url || returned.fileUrl || returned.path || (res.data?.url || ''),
        type: returned.type || fileToUpload.type,
        verified: !!returned.verified,
        uploadedAt: returned.uploadedAt || returned.createdAt || new Date().toISOString(),
        source: returned.source || 'documents',
        category: returned.category || uploadCategory,
        description: returned.description || description || ''
      } : {
        id: res?.data?.id || `${fileToUpload.name}-${Date.now()}`,
        filename: fileToUpload.name,
        url: res?.data?.url || `/uploads/${fileToUpload.name}`,
        type: fileToUpload.type,
        verified: false,
        uploadedAt: new Date().toISOString(),
        source: 'documents',
        category: uploadCategory,
        description: description || ''
      };

      // optimistic update
      setDocs(prev => [...prev, newDoc]);
      setInfo('Upload successful — pending verification.');
      setFileToUpload(null);
      setDescription('');
      setUploadCategory(UPLOAD_CATEGORIES[0]);
      if (fileRef.current) fileRef.current.value = '';

      // sync canonical data shortly
      setTimeout(() => { const c = new AbortController(); load(c.signal).catch(()=>{}); }, 900);
    } catch (err) {
      setError(err?.userMessage || err?.response?.data?.error || 'Upload failed');
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }, [fileToUpload, uploadCategory, description, load]);

  // preview open
  const openPreview = useCallback((d) => {
    const url = d.url && d.url.startsWith('http') ? d.url : (API_ROOT + (d.url || ''));
    const isPdf = /\.pdf$/i.test(d.filename || '');
    setPreview({ open: true, url, filename: d.filename, isPdf });
  }, []);

  const closePreview = useCallback(() => setPreview({ open: false, url: '', filename: '', isPdf: false }), []);

  // delete doc (tries id-delete, fallback to sending url in body or fallback endpoint)
  const deleteDocument = useCallback(async (doc) => {
    if (!doc) return;
    if (!window.confirm(`Delete "${doc.filename}"? This action cannot be undone.`)) return;

    setError(''); setInfo('');

    // determine a stable key for this doc for deletingMap and thumbnail removal
    const key = doc.id || doc._id || normalizeUrl(doc.url) || doc.filename || Math.random().toString(36).slice(2,8);

    // optimistic UI removal: keep a snapshot for rollback
    let snapshot = null;
    setDocs(prev => {
      snapshot = prev;
      return prev.filter(d => !(d.id === doc.id || normalizeUrl(d.url) === normalizeUrl(doc.url)));
    });

    setDeletingMap(prev => ({ ...prev, [key]: true }));

    try {
      // 1) try RESTful delete by id if present
      if (doc.id || doc._id) {
        const id = doc.id || doc._id;
        await API.delete(`/students/me/documents/${encodeURIComponent(id)}`);
      } else {
        // 2) try delete with body containing url/filename (axios supports delete with data)
        const cleanedUrl = normalizeUrl(doc.url || '');
        await API.delete('/students/me/documents', { data: { url: cleanedUrl, filename: doc.filename } });
      }

      // Success: remove thumbnails related to this file (by filename)
      // Remove any thumbnailCache entries that reference this filename
      try {
        for (const k of Array.from(thumbnailCache.current.keys())) {
          if (k.includes(doc.filename)) thumbnailCache.current.delete(k);
        }
      } catch (_e) {}

      setInfo('Document deleted');
      // re-sync to get canonical server state (in case of differences)
      setTimeout(() => { const c = new AbortController(); load(c.signal).catch(()=>{}); }, 700);
    } catch (err) {
      // Try fallback endpoint for servers that use POST delete
      try {
        await API.post('/students/me/documents/delete', { url: doc.url, filename: doc.filename });
        setInfo('Document deleted (fallback).');
        setTimeout(() => { const c = new AbortController(); load(c.signal).catch(()=>{}); }, 700);
      } catch (err2) {
        // rollback UI to snapshot and show error
        setDocs(snapshot || []);
        const msg = err2?.userMessage || err2?.response?.data?.error || err?.userMessage || err?.response?.data?.error || 'Failed to delete document. Contact admin.';
        setError(msg);
      }
    } finally {
      setDeletingMap(prev => {
        const nxt = { ...prev };
        delete nxt[key];
        return nxt;
      });
    }
  }, [load]);

  // request verification
  const requestVerification = useCallback(async (doc) => {
    setError(''); setInfo('');
    try {
      if (doc.id) {
        await API.post(`/students/me/documents/${encodeURIComponent(doc.id)}/request-verification`, { url: doc.url, filename: doc.filename });
      } else {
        await API.post('/students/me/request-verification', { url: doc.url, filename: doc.filename });
      }
      setDocs(prev => prev.map(d => (d.id === doc.id || normalizeUrl(d.url) === normalizeUrl(doc.url) ? { ...d, verificationRequested: true } : d)));
      setInfo('Verification requested. Admin will review.');
    } catch (err) {
      setError(err?.userMessage || err?.response?.data?.error || 'Failed to request verification. Contact admin.');
    }
  }, []);

  // copy link
  const copyLink = useCallback(async (doc) => {
    const url = doc.url && doc.url.startsWith('http') ? doc.url : (API_ROOT + (doc.url || ''));
    try {
      await navigator.clipboard.writeText(url);
      setInfo('Link copied to clipboard');
    } catch {
      setError('Could not copy link (clipboard unavailable).');
    }
  }, []);

  // download file via anchor (forces browser download)
  const downloadFile = useCallback((doc) => {
    try {
      const url = doc.url && doc.url.startsWith('http') ? doc.url : (API_ROOT + (doc.url || ''));
      const a = document.createElement('a');
      a.href = url;
      a.download = safeFilename(doc.filename || 'document');
      a.target = '_blank';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      setError('Download failed');
    }
  }, []);

  // rename (client-side) — attempt to persist if backend supports patch
  const renameDocument = useCallback(async (doc, newName) => {
    if (!newName || newName.trim() === doc.filename) return;
    try {
      const id = doc.id || doc._id;
      if (!id) {
        // no server id — do local rename only
        setDocs(prev => prev.map(d => d === doc ? ({ ...d, filename: newName.trim() }) : d));
        setInfo('Filename updated locally.');
        return;
      }
      const res = await API.patch(`/students/me/documents/${encodeURIComponent(id)}`, { filename: newName.trim() });
      const updated = res?.data || null;
      if (updated && updated.filename) {
        setDocs(prev => prev.map(d => (d.id === id ? ({ ...d, filename: updated.filename }) : d)));
      } else {
        setDocs(prev => prev.map(d => (d.id === id ? ({ ...d, filename: newName.trim() }) : d)));
      }
      setInfo('Filename updated');
    } catch (err) {
      // fallback to local update + message
      setDocs(prev => prev.map(d => (d === doc ? ({ ...d, filename: newName.trim() }) : d)));
      setInfo('Filename updated locally (server rename not available).');
    }
  }, []);

  // processed docs for UI (filter/sort/paginate)
  const processedDocs = useMemo(() => {
    let list = Array.from(docs || []);
    if (filter !== 'All') list = list.filter(d => (d.category || inferCategory(d)) === filter);
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(d => (d.filename || '').toLowerCase().includes(q) || (d.description || '').toLowerCase().includes(q));
    }
    if (sortBy === 'newest') list.sort((a,b) => new Date(b.uploadedAt || 0) - new Date(a.uploadedAt || 0));
    else if (sortBy === 'oldest') list.sort((a,b) => new Date(a.uploadedAt || 0) - new Date(b.uploadedAt || 0));
    else if (sortBy === 'name') list.sort((a,b) => (a.filename || '').localeCompare(b.filename || ''));
    return list;
  }, [docs, filter, sortBy, search]);

  const totalPages = Math.max(1, Math.ceil(processedDocs.length / PER_PAGE));
  const pageDocs = useMemo(() => {
    const start = (page - 1) * PER_PAGE;
    return processedDocs.slice(start, start + PER_PAGE);
  }, [processedDocs, page]);

  // quick thumbnail helper for image docs (uses cache or constructs data URL)
  const getThumbnail = useCallback((doc) => {
    try {
      if (!doc) return null;
      // prefer cached server thumbnail keyed by filename|uploadedAt if present
      const uploadedAt = doc.uploadedAt || '';
      const fileKey = `${doc.filename || ''}|${uploadedAt}`;
      if (thumbnailCache.current.has(fileKey)) return thumbnailCache.current.get(fileKey);

      // check file-ref cache used for local uploads (name|size)
      const nameSizeKey = `${doc.filename || ''}|${doc.size || ''}`;
      if (thumbnailCache.current.has(nameSizeKey)) return thumbnailCache.current.get(nameSizeKey);

      // For server images use direct URL (browser will cache)
      if (/\.(png|jpe?g)$/i.test(doc.filename || '')) {
        const url = (doc.url && doc.url.startsWith('http')) ? doc.url : (API_ROOT + (doc.url || ''));
        thumbnailCache.current.set(fileKey, url);
        return url;
      }
    } catch (_e) {}
    return null;
  }, []);

  // keep pagination in bounds on filter/search changes
  useEffect(() => setPage(1), [filter, search, sortBy]);

  if (loading) return <div className="centered">Loading documents…</div>;

  return (
    <div className="container" style={{ position: 'relative' }}>
      <motion.h2 initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>Documents & Certificates</motion.h2>

      {error && <div className="error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {info && <div className="info" style={{ marginBottom: 12 }}>{info}</div>}

      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ marginTop: 0 }}>Upload a document</h3>

        <div ref={dropRef} role="region" aria-label="Drop files here to upload" style={{ border: '2px dashed rgba(3,102,214,0.12)', padding: 12, borderRadius: 10, marginBottom: 12 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 38ch' }}>
              <label style={{ display: 'block', fontSize: 13, color: '#64748b' }}>File (PDF, PNG, JPEG — max 5MB)</label>
              <input ref={fileRef} type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={onFileChange} aria-label="Choose document to upload" style={{ display: 'block', marginTop: 6 }} />
              <div style={{ fontSize: 13, color: '#64748b', marginTop: 6 }}>Or drag & drop a file here.</div>
              {fileToUpload && (
                <div style={{ marginTop: 8, display: 'flex', gap: 12, alignItems: 'center' }}>
                  <div style={{ minWidth: 80 }}>
                    {thumbnailCache.current.get(`${fileToUpload.name}|${fileToUpload.size}`) ? (
                      <img src={thumbnailCache.current.get(`${fileToUpload.name}|${fileToUpload.size}`)} alt="thumb" style={{ width: 72, height: 48, objectFit: 'cover', borderRadius: 6 }} />
                    ) : (
                      <div style={{ width: 72, height: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f1f5f9', borderRadius: 6 }}>{(fileToUpload.name || '').slice(0, 10)}</div>
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div><strong>{safeFilename(fileToUpload.name)}</strong></div>
                    <div style={{ fontSize: 13, color: '#64748b' }}>{(fileToUpload.size / 1024 / 1024).toFixed(2)} MB</div>
                  </div>
                  <div>
                    <button type="button" onClick={() => { setFileToUpload(null); if (fileRef.current) fileRef.current.value = ''; }}>Remove</button>
                  </div>
                </div>
              )}
            </div>

            <div style={{ minWidth: 160 }}>
              <label style={{ display: 'block', fontSize: 13, color: '#64748b' }}>Category</label>
              <select value={uploadCategory} onChange={e => setUploadCategory(e.target.value)} style={{ marginTop: 6 }}>
                {UPLOAD_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>

            <div style={{ flex: '1 1 28ch' }}>
              <label style={{ display: 'block', fontSize: 13, color: '#64748b' }}>Description (optional)</label>
              <input value={description} onChange={e => setDescription(e.target.value)} placeholder="Short note about this document" style={{ marginTop: 6 }} />
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button onClick={uploadDocument} disabled={uploading}>{uploading ? `Uploading… ${uploadProgress}%` : 'Upload'}</button>
              <button type="button" onClick={() => { setFileToUpload(null); setDescription(''); setUploadCategory(UPLOAD_CATEGORIES[0]); if (fileRef.current) fileRef.current.value = ''; }}>Clear</button>
            </div>
          </div>

          {uploading && (
            <div style={{ marginTop: 12 }}>
              <div className="progress" style={{ width: '100%', maxWidth: 520 }}>
                <i style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Your documents</h3>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input aria-label="Search documents" placeholder="Search filename or description" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} style={{ minWidth: 220 }} />
            <label>
              Filter:
              <select value={filter} onChange={e => { setFilter(e.target.value); setPage(1); }} style={{ marginLeft: 6 }}>
                <option>All</option>
                {UPLOAD_CATEGORIES.map(c => <option key={c}>{c}</option>)}
              </select>
            </label>
            <label>
              Sort:
              <select value={sortBy} onChange={e => { setSortBy(e.target.value); setPage(1); }} style={{ marginLeft: 6 }}>
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="name">Name</option>
              </select>
            </label>
          </div>
        </div>

        <ul style={{ marginTop: 12 }}>
          {pageDocs.length === 0 && <li style={{ color: '#64748b' }}>No documents found.</li>}
          {pageDocs.map(d => {
            const deletingKey = d.id || normalizeUrl(d.url) || d.filename;
            const isDeleting = !!deletingMap[deletingKey];
            return (
              <li key={d.id || d.url || d.filename} style={{ marginBottom: 10, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flex: 1 }}>
                  <div style={{ width: 84, height: 56, borderRadius: 8, overflow: 'hidden', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {/\.(png|jpe?g)$/i.test(d.filename) ? (
                      <img src={getThumbnail(d)} alt={d.filename} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ fontSize: 12, color: '#64748b', padding: 6, textAlign: 'center' }}>{(d.filename.split('.').pop() || 'FILE').toUpperCase()}</div>
                    )}
                  </div>

                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <strong style={{ wordBreak: 'break-word' }}>{d.filename}</strong>
                      <small style={{ color: '#64748b' }}>({d.category || inferCategory(d)})</small>
                    </div>
                    <div style={{ fontSize: 13, color: '#475569', marginTop: 4 }}>
                      Source: {d.source} — {d.verified ? <span style={{ color: '#065f46' }}>Verified</span> : <span>Pending</span>}
                      {d.uploadedAt && <span style={{ marginLeft: 8 }}>• {formatDate(d.uploadedAt)}</span>}
                    </div>
                    {d.description && <div style={{ marginTop: 6, color: '#64748b', fontSize: 13 }}>{d.description}</div>}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button type="button" onClick={() => downloadFile(d)}>Download</button>
                  <button type="button" onClick={() => openPreview(d)}>Preview</button>
                  <button type="button" onClick={() => copyLink(d)}>Copy link</button>
                  {!d.verified && <button type="button" onClick={() => requestVerification(d)}>Request verify</button>}
                  <button
                    type="button"
                    onClick={() => deleteDocument(d)}
                    style={{ background: '#fee2e2', color: '#991b1b' }}
                    disabled={isDeleting}
                    aria-busy={isDeleting}
                  >
                    {isDeleting ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        {/* pagination */}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
          <button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span>Page</span>
            <strong>{page}</strong>
            <span>of {totalPages}</span>
          </div>
          <button type="button" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
        </div>
      </div>

      {/* preview modal */}
      {preview.open && (
        <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, display: 'flex', justifyContent: 'center', alignItems: 'center', background: 'rgba(2,6,23,0.6)', zIndex: 9999, padding: 20 }} onClick={closePreview}>
          <div style={{ width: '90%', maxWidth: 980, background: '#fff', borderRadius: 10, padding: 12 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>{preview.filename}</strong>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => { navigator.clipboard?.writeText(preview.url).then(()=>setInfo('Link copied')).catch(()=>setError('Copy failed')); }}>Copy link</button>
                <button onClick={() => { const a = document.createElement('a'); a.href = preview.url; a.target = '_blank'; a.click(); }}>Open</button>
                <button onClick={closePreview}>Close</button>
              </div>
            </div>
            <div style={{ marginTop: 12 }}>
              {preview.isPdf ? (
                <iframe title="doc-preview" src={preview.url} style={{ width: '100%', height: '70vh', border: 'none' }} />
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
