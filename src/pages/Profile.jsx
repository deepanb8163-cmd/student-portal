// frontend/src/pages/Profile.jsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import API from '../api';
import { motion } from 'framer-motion';

const API_ROOT = process.env.REACT_APP_API_URL || 'http://localhost:5000';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png'];
const MAX_IMAGE_DIMENSION = 1200; // client-side downscale max dimension

function validateContact(value = '') {
  if (!value) return null;
  return /^[+\d\s\-()]{6,20}$/.test(value) ? null : 'Contact looks invalid';
}
function validateBloodGroup(value = '') {
  if (!value) return null;
  return /^(A|B|AB|O)[+-]$/i.test(value.trim()) ? null : 'Enter blood group like A+, O-, AB+';
}

/**
 * Optionally resize images on the client to avoid huge uploads.
 * Returns a Promise<File> (original file if no resize needed).
 */
async function resizeImageFileIfNeeded(file) {
  if (!file || !file.type?.startsWith('image/')) return file;
  if (file.size <= MAX_FILE_BYTES) return file; // already within limit

  // create an image and draw to canvas
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = async () => {
        const width = img.width;
        const height = img.height;
        const maxDim = Math.max(width, height);
        const scale = maxDim > MAX_IMAGE_DIMENSION ? MAX_IMAGE_DIMENSION / maxDim : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        // convert back to blob (jpeg for both jpeg/png to allow compression)
        canvas.toBlob(async (blob) => {
          if (!blob) return resolve(file);
          // convert to File
          const ext = file.type === 'image/png' ? 'png' : 'jpeg';
          const newFile = new File([blob], file.name.replace(/\.[^/.]+$/, '') + '.' + ext, { type: `image/${ext}` });
          // if still too large, fall back to original file (server will reject)
          if (newFile.size > MAX_FILE_BYTES) return resolve(newFile); // still large but smaller maybe
          resolve(newFile);
        }, 'image/jpeg', 0.85);
      };
      img.onerror = () => resolve(file);
      img.src = URL.createObjectURL(file);
    } catch (e) {
      resolve(file);
    }
  });
}

export default function Profile() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);

  const [user, setUser] = useState(null);

  const [form, setForm] = useState({
    fullName: '',
    age: '',
    bloodGroup: '',
    contact: '',
    parentInfo: ''
  });

  // snapshot to detect changes (stringified)
  const initialSnapshotRef = useRef(null);

  // image states
  const [selectedFile, setSelectedFile] = useState(null); // actual File to upload
  const [imagePreviewUrl, setImagePreviewUrl] = useState(''); // blob or server URL
  const createdObjUrlRef = useRef(null);
  const fileInputRef = useRef(null);

  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // modal preview
  const [previewOpen, setPreviewOpen] = useState(false);

  // password change
  const [pwdState, setPwdState] = useState({ currentPassword: '', newPassword: '', confirmNew: '' });
  const [pwdBusy, setPwdBusy] = useState(false);

  // messages & validation
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  // load profile
  const loadProfile = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    setInfo('');
    try {
      const res = await API.get('/students/me', { signal });
      const data = res.data || {};
      setUser(data);

      const initial = {
        fullName: data.fullName || '',
        age: data.age != null ? String(data.age) : '',
        bloodGroup: data.bloodGroup || '',
        contact: data.contact || '',
        parentInfo: data.parentInfo || ''
      };
      setForm(initial);
      initialSnapshotRef.current = JSON.stringify(initial);

      if (data.profileImage) {
        // server may return absolute URL or relative path
        setImagePreviewUrl(data.profileImage.startsWith('http') ? data.profileImage : API_ROOT + data.profileImage);
      } else {
        setImagePreviewUrl('');
      }
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401) {
        try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch {}
        navigate('/login');
        return;
      }
      setError(err?.response?.data?.error || 'Failed to load profile');
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    const controller = new AbortController();
    loadProfile(controller.signal);
    return () => controller.abort();
  }, [loadProfile]);

  // cleanup created object url on unmount or when preview changes
  useEffect(() => {
    return () => {
      if (createdObjUrlRef.current) {
        try { URL.revokeObjectURL(createdObjUrlRef.current); } catch {}
        createdObjUrlRef.current = null;
      }
    };
  }, []);

  // form handlers
  const handleChange = useCallback((e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
    setFieldErrors(prev => ({ ...prev, [name]: null }));
    setError(''); setInfo('');
  }, []);

  const handleAgeChange = useCallback((e) => {
    const v = e.target.value;
    if (v === '' || /^\d{0,2}$/.test(v)) setForm(prev => ({ ...prev, age: v }));
  }, []);

  // drop handlers
  const onDrop = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    const f = e.dataTransfer?.files?.[0];
    if (f) processSelectedFile(f);
  }, []);

  const onDragOver = useCallback((e) => { e.preventDefault(); }, []);

  const processSelectedFile = useCallback((file) => {
    setError(''); setInfo('');
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setError('Only JPEG/PNG images are allowed');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      // large file: we may still attempt to resize, but warn user
      setError('File is very large (>20MB). Choose a smaller image.');
      return;
    }

    if (createdObjUrlRef.current) {
      try { URL.revokeObjectURL(createdObjUrlRef.current); } catch {}
      createdObjUrlRef.current = null;
    }
    const blobUrl = URL.createObjectURL(file);
    createdObjUrlRef.current = blobUrl;
    setImagePreviewUrl(blobUrl);
    setSelectedFile(file);
    setFieldErrors(prev => ({ ...prev, profileImage: null }));
  }, []);

  const onFileInputChange = useCallback((e) => {
    const f = e.target.files?.[0] ?? null;
    if (!f) {
      setSelectedFile(null);
      // keep existing preview (server-side)
      return;
    }
    processSelectedFile(f);
  }, [processSelectedFile]);

  function isDirty() {
    const snap = initialSnapshotRef.current ?? JSON.stringify({});
    try {
      return JSON.stringify(form) !== snap || !!selectedFile;
    } catch {
      return true;
    }
  }

  function validateForm(values = form) {
    const errs = {};
    if (!values.fullName || values.fullName.trim().length < 2) errs.fullName = 'Full name is required';
    const age = Number(values.age);
    if (values.age === '' || Number.isNaN(age)) errs.age = 'Age is required';
    else if (age < 16 || age > 25) errs.age = 'Age must be between 16 and 25';
    const contactErr = validateContact(values.contact);
    if (contactErr) errs.contact = contactErr;
    const bgErr = validateBloodGroup(values.bloodGroup);
    if (bgErr) errs.bloodGroup = bgErr;
    return Object.keys(errs).length ? errs : null;
  }

  // Save profile fields only (no image)
  const saveProfile = useCallback(async (e) => {
    if (e?.preventDefault) e.preventDefault();
    setError(''); setInfo(''); setFieldErrors({});
    const errs = validateForm();
    if (errs) { setFieldErrors(errs); return; }

    setSavingProfile(true);
    try {
      const payload = {
        fullName: form.fullName.trim(),
        age: Number(form.age),
        bloodGroup: form.bloodGroup || '',
        contact: form.contact || '',
        parentInfo: form.parentInfo || ''
      };
      const res = await API.put('/students/me', payload);
      const updated = res.data || {};
      setUser(updated);
      try { localStorage.setItem('user', JSON.stringify(updated)); } catch {}
      setInfo('Profile saved');
      initialSnapshotRef.current = JSON.stringify({
        fullName: payload.fullName,
        age: String(payload.age),
        bloodGroup: payload.bloodGroup,
        contact: payload.contact,
        parentInfo: payload.parentInfo
      });
      setTimeout(() => setInfo(''), 1600);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401) {
        try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch {}
        navigate('/login');
        return;
      }
      setError(err?.response?.data?.error || 'Save failed');
    } finally {
      setSavingProfile(false);
    }
  }, [form, navigate]);

  // Upload image only (separate flow). Tries dedicated endpoint first and falls back to /students/me
  const uploadImage = useCallback(async (e) => {
    if (e?.preventDefault) e.preventDefault();
    setError(''); setInfo('');
    if (!selectedFile) return setError('Select an image first');

    setUploadingImage(true);
    setUploadProgress(0);
    try {
      // Optionally resize to reduce upload issues
      let fileToUpload = selectedFile;
      if (fileToUpload.size > MAX_FILE_BYTES) {
        fileToUpload = await resizeImageFileIfNeeded(fileToUpload);
      }

      if (!ALLOWED_IMAGE_TYPES.includes(fileToUpload.type)) {
        setError('File type not allowed (only JPEG/PNG).');
        setUploadingImage(false);
        return;
      }
      if (fileToUpload.size > MAX_FILE_BYTES) {
        setError('Image must be 5MB or smaller (even after resizing). Choose a smaller image.');
        setUploadingImage(false);
        return;
      }

      const fd = new FormData();
      fd.append('profileImage', fileToUpload);

      // try dedicated endpoint first
      let res = null;
      try {
        res = await API.put('/students/me/profile-image', fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (progressEvent) => {
            if (progressEvent.total) setUploadProgress(Math.round((progressEvent.loaded * 100) / progressEvent.total));
          }
        });
      } catch (err) {
        // fallback to generic student update endpoint if backend expects multipart there
        if (err?.response?.status === 404 || err?.response?.status === 405 || err?.response?.status === 400) {
          res = await API.put('/students/me', fd, {
            headers: { 'Content-Type': 'multipart/form-data' },
            onUploadProgress: (progressEvent) => {
              if (progressEvent.total) setUploadProgress(Math.round((progressEvent.loaded * 100) / progressEvent.total));
            }
          });
        } else {
          throw err;
        }
      }

      setInfo('Profile image uploaded');
      setSelectedFile(null);
      if (createdObjUrlRef.current) {
        try { URL.revokeObjectURL(createdObjUrlRef.current); } catch {}
        createdObjUrlRef.current = null;
      }
      // refresh profile from server to get canonical image url
      await loadProfile();
      setTimeout(() => setInfo(''), 1500);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401) {
        try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch {}
        navigate('/login');
        return;
      }
      setError(err?.response?.data?.error || 'Image upload failed');
    } finally {
      setUploadingImage(false);
      setUploadProgress(0);
    }
  }, [selectedFile, loadProfile, navigate]);

  // Remove profile image
  const removeProfileImage = useCallback(async () => {
    if (!window.confirm('Remove profile image?')) return;
    setError(''); setInfo('');
    try {
      // try dedicated delete endpoint
      try {
        await API.delete('/students/me/profile-image');
      } catch (err) {
        // fallback to generic endpoint (some backends accept { profileImage: null } via PUT)
        if (err?.response?.status === 404) {
          await API.put('/students/me', { profileImage: null });
        } else {
          throw err;
        }
      }
      setInfo('Profile image removed');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadProfile();
      setTimeout(() => setInfo(''), 1200);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401) {
        try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch {}
        navigate('/login');
        return;
      }
      setError(err?.response?.data?.error || 'Failed to remove image');
    }
  }, [loadProfile, navigate]);

  // change password
  const changePassword = useCallback(async (e) => {
    if (e?.preventDefault) e.preventDefault();
    setError(''); setInfo('');
    const { currentPassword, newPassword, confirmNew } = pwdState;
    if (!currentPassword || !newPassword || !confirmNew) { setError('Provide current and new password'); return; }
    if (newPassword.length < 6) { setError('New password must be at least 6 characters'); return; }
    if (newPassword !== confirmNew) { setError('New password and confirmation do not match'); return; }

    setPwdBusy(true);
    try {
      await API.post('/auth/change-password', { currentPassword, newPassword });
      setPwdState({ currentPassword: '', newPassword: '', confirmNew: '' });
      setInfo('Password changed — you will be redirected to login');
      setTimeout(() => {
        try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch {}
        navigate('/login');
      }, 1100);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401) { try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch {} navigate('/login'); return; }
      setError(err?.response?.data?.error || 'Password change failed');
    } finally {
      setPwdBusy(false);
    }
  }, [pwdState, navigate]);

  if (loading) return <div className="centered" aria-live="polite">Loading profile…</div>;

  return (
    <div className="container" aria-live="polite">
      <motion.h2 initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>Student Profile</motion.h2>

      {error && <div role="alert" className="error" style={{ marginBottom: 12 }}>{error}</div>}
      {info && <div role="status" className="info" style={{ marginBottom: 12 }}>{info}</div>}

      {/* Profile fields form */}
      <form onSubmit={saveProfile} className="card" aria-label="Student profile form">
        <h3 style={{ marginTop: 0 }}>Personal Information</h3>

        <label>
          Full name
          <input name="fullName" value={form.fullName} onChange={handleChange} required aria-required="true" />
        </label>
        {fieldErrors.fullName && <div className="error" style={{ marginTop: 4 }}>{fieldErrors.fullName}</div>}

        <label>
          Age (16–25)
          <input name="age" type="number" min="16" max="25" value={form.age} onChange={handleAgeChange} required />
        </label>
        {fieldErrors.age && <div className="error" style={{ marginTop: 4 }}>{fieldErrors.age}</div>}

        <label>
          Blood group
          <input name="bloodGroup" value={form.bloodGroup} onChange={handleChange} placeholder="A+, O-, AB+" />
        </label>
        {fieldErrors.bloodGroup && <div className="error" style={{ marginTop: 4 }}>{fieldErrors.bloodGroup}</div>}

        <label>
          Contact
          <input name="contact" value={form.contact} onChange={handleChange} placeholder="+1 555 555 555" />
        </label>
        {fieldErrors.contact && <div className="error" style={{ marginTop: 4 }}>{fieldErrors.contact}</div>}

        <label>
          Parent / Guardian information
          <input name="parentInfo" value={form.parentInfo} onChange={handleChange} placeholder="Name and contact" />
        </label>

        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
          <button type="submit" disabled={savingProfile || !isDirty()}>
            {savingProfile ? 'Saving…' : 'Save profile'}
          </button>

          <button type="button" className="secondary" onClick={() => {
            const snap = initialSnapshotRef.current ? JSON.parse(initialSnapshotRef.current) : null;
            if (snap) setForm(snap);
            setSelectedFile(null);
            if (fileInputRef.current) fileInputRef.current.value = '';
            setImagePreviewUrl(user?.profileImage ? (user.profileImage.startsWith('http') ? user.profileImage : API_ROOT + user.profileImage) : '');
            setFieldErrors({}); setError(''); setInfo('');
          }}>
            Revert
          </button>

          <div style={{ marginLeft: 'auto', fontSize: 13, color: '#64748b' }}>
            Last updated: {user?.updatedAt ? new Date(user.updatedAt).toLocaleString() : '—'}
          </div>
        </div>
      </form>

      {/* Profile image area */}
      <div className="card" style={{ marginTop: 12 }}>
        <h3 style={{ marginTop: 0 }}>Profile image</h3>

        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          {/* left: preview */}
          <div style={{ minWidth: 160 }}>
            <div style={{ width: 160, height: 160, borderRadius: 8, overflow: 'hidden', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {imagePreviewUrl ? (
                <img src={imagePreviewUrl} alt="profile preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onClick={() => setPreviewOpen(true)} />
              ) : (
                <div style={{ color: '#64748b', fontSize: 14, textAlign: 'center' }}>
                  {!user?.profileImage ? 'No image' : 'No preview'}
                </div>
              )}
            </div>

            <div style={{ marginTop: 8, fontSize: 13, color: '#475569' }}>
              {user?.profileImage ? <div>Stored image: <small style={{ color: '#64748b' }}>{String(user.profileImage).split('/').pop()}</small></div> : <div>No stored image</div>}
            </div>
          </div>

          {/* right: upload controls */}
          <div style={{ flex: 1, minWidth: 260 }}>
            <div
              onDrop={onDrop}
              onDragOver={onDragOver}
              style={{ padding: 12, borderRadius: 8, border: '2px dashed rgba(12,20,40,0.06)', background: 'transparent', cursor: 'pointer' }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click(); }}
              aria-label="Drag and drop profile image here or click to choose"
              onClick={() => fileInputRef.current && fileInputRef.current.click()}
            >
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>Drag & drop or click to choose an image</div>
                  <div style={{ fontSize: 13, color: '#64748b' }}>JPEG or PNG, max 5MB. Recommended square image for best results.</div>
                </div>
                <div>
                  <button type="button" className="ghost" onClick={(ev) => { ev.stopPropagation(); fileInputRef.current && fileInputRef.current.click(); }}>Browse</button>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".png,.jpg,.jpeg"
                onChange={onFileInputChange}
                style={{ display: 'none' }}
                aria-label="Profile image file input"
              />
            </div>

            {selectedFile && (
              <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ display: 'block' }}>{selectedFile.name}</strong>
                  <div style={{ fontSize: 12, color: '#64748b' }}>{Math.round(selectedFile.size / 1024)} KB</div>
                </div>

                <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
                  <button type="button" onClick={() => {
                    setSelectedFile(null);
                    if (createdObjUrlRef.current) {
                      try { URL.revokeObjectURL(createdObjUrlRef.current); } catch {}
                      createdObjUrlRef.current = null;
                    }
                    setImagePreviewUrl(user?.profileImage ? (user.profileImage.startsWith('http') ? user.profileImage : API_ROOT + user.profileImage) : '');
                  }}>
                    Cancel
                  </button>

                  <button type="button" onClick={uploadImage} disabled={uploadingImage}>
                    {uploadingImage ? `Uploading… ${uploadProgress}%` : 'Upload image'}
                  </button>
                </div>
              </div>
            )}

            {/* show upload progress */}
            {uploadingImage && (
              <div style={{ marginTop: 10 }}>
                <div className="progress" style={{ width: '100%' }}>
                  <i style={{ width: `${uploadProgress}%` }} />
                </div>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{uploadProgress}%</div>
              </div>
            )}

            {/* separate remove and preview actions */}
            <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
              <button type="button" onClick={() => setPreviewOpen(true)} disabled={!imagePreviewUrl}>Preview large</button>
              <button type="button" onClick={removeProfileImage} style={{ background: '#fee2e2', color: '#991b1b' }} disabled={!user?.profileImage}>Remove stored image</button>
            </div>
          </div>
        </div>
      </div>

      {/* Change password card */}
      <form onSubmit={changePassword} className="card" style={{ marginTop: 12 }}>
        <h3 style={{ marginTop: 0 }}>Change password</h3>
        <label>
          Current password
          <input name="currentPassword" type="password" value={pwdState.currentPassword} onChange={e => setPwdState(s => ({ ...s, currentPassword: e.target.value }))} />
        </label>
        <label>
          New password
          <input name="newPassword" type="password" value={pwdState.newPassword} onChange={e => setPwdState(s => ({ ...s, newPassword: e.target.value }))} />
        </label>
        <label>
          Confirm new password
          <input name="confirmNew" type="password" value={pwdState.confirmNew} onChange={e => setPwdState(s => ({ ...s, confirmNew: e.target.value }))} />
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="submit" disabled={pwdBusy}>{pwdBusy ? 'Updating…' : 'Change password'}</button>
          <div style={{ marginLeft: 'auto', fontSize: 13, color: '#64748b', alignSelf: 'center' }}>Tip: use a strong password (≥8 chars)</div>
        </div>
      </form>

      {/* Preview card */}
      <div className="card" style={{ marginTop: 12 }}>
        <h3 style={{ marginTop: 0 }}>Preview</h3>
        <div style={{ display: 'grid', gap: 6 }}>
          <div><strong>Name:</strong> {user?.fullName || '—'}</div>
          <div><strong>Age:</strong> {user?.age ?? '—'}</div>
          <div><strong>Contact:</strong> {user?.contact || '—'}</div>
          <div style={{ marginTop: 8 }}>
            <strong>Stored profile image:</strong>
            {user?.profileImage ? (
              <div>
                <img src={(user.profileImage && String(user.profileImage).startsWith('http')) ? user.profileImage : API_ROOT + user.profileImage} alt="profile" style={{ maxWidth: 150, display: 'block', marginTop: 8 }} />
              </div>
            ) : (
              <div style={{ marginTop: 8, color: '#64748b' }}>No profile image uploaded</div>
            )}
          </div>
        </div>
      </div>

      {/* Preview modal */}
      {previewOpen && (
        <div role="dialog" aria-modal="true" onClick={() => setPreviewOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '90%', maxWidth: 900, background: 'var(--card)', padding: 12, borderRadius: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>Profile image preview</strong>
              <button onClick={() => setPreviewOpen(false)} aria-label="Close preview">Close</button>
            </div>
            <div style={{ marginTop: 12, textAlign: 'center' }}>
              {imagePreviewUrl ? (
                <img src={imagePreviewUrl} alt="Large preview" style={{ maxWidth: '100%', maxHeight: '70vh' }} />
              ) : <div style={{ color: '#64748b' }}>No image</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
