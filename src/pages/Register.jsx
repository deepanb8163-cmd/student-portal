// frontend/src/pages/Register.jsx
import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate, Link } from 'react-router-dom';
import API from '../api';

export default function Register() {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
    role: 'student',
    age: '',
    bloodGroup: '',
    contact: '',
    parentInfo: '',
  });
  const [profileImage, setProfileImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5MB
  const allowedImageTypes = ['image/jpeg', 'image/jpg', 'image/png'];

  function handleChange(e) {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  }

  function handleFileChange(e) {
    setError('');
    const file = e.target.files[0];
    if (!file) {
      setProfileImage(null);
      return;
    }
    if (!allowedImageTypes.includes(file.type)) {
      setError('Profile image must be JPEG or PNG.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('Profile image must be 5MB or smaller.');
      return;
    }
    setProfileImage(file);
  }

  function validateForm() {
    if (!form.fullName.trim()) return 'Full name is required';
    if (!form.email.trim()) return 'Email is required';
    // basic email check
    if (!/^\S+@\S+\.\S+$/.test(form.email)) return 'Enter a valid email';
    if (!form.password) return 'Password is required';
    if (form.password.length < 6) return 'Password must be at least 6 characters';
    if (form.password !== form.confirmPassword) return 'Passwords do not match';
    if (form.role === 'student') {
      const age = parseInt(form.age, 10);
      if (Number.isNaN(age)) return 'Age is required for students';
      if (age < 16 || age > 25) return 'Age must be between 16 and 25';
    }
    return null;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    const vErr = validateForm();
    if (vErr) {
      setError(vErr);
      return;
    }

    setBusy(true);

    try {
      // 1) Register (backend expects fullName, email, password, role)
      const payload = {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role
      };

      const res = await API.post('/auth/register', payload);
      const { token, user } = res.data;

      // store token & basic user
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));

      // 2) If student and additional profile data or profile image present -> update profile
      if (form.role === 'student') {
        try {
          const fd = new FormData();
          // append only fields allowed by the update endpoint
          if (form.fullName) fd.append('fullName', form.fullName);
          if (form.age) fd.append('age', String(form.age));
          if (form.bloodGroup) fd.append('bloodGroup', form.bloodGroup);
          if (form.contact) fd.append('contact', form.contact);
          if (form.parentInfo) fd.append('parentInfo', form.parentInfo);
          if (profileImage) fd.append('profileImage', profileImage);

          // PUT /students/me requires Authorization header which API interceptor will add
          const updated = await API.put('/students/me', fd, {
            headers: { 'Content-Type': 'multipart/form-data' }
          });

          // refresh stored user with updated profile returned by the API
          localStorage.setItem('user', JSON.stringify(updated.data));
        } catch (uploadErr) {
          // don't block registration success, but surface message
          console.warn('Profile update/upload failed:', uploadErr);
          // attempt to show backend error message if available
          const msg = uploadErr?.response?.data?.error || uploadErr?.message || 'Profile upload failed';
          setError(`Registered but: ${msg}`);
          setBusy(false);
          // still redirect to profile so user can retry upload
          navigate('/profile');
          return;
        }
      }

      // 3) Success -> redirect based on role
      navigate(user.role === 'admin' ? '/admin' : '/profile');
    } catch (err) {
      console.error('Registration error', err);
      const msg = err?.response?.data?.error || err?.message || 'Registration failed';
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="centered" style={{ padding: 20 }}>
      <motion.form
        className="card"
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        style={{ maxWidth: 480, width: '100%' }}
        onSubmit={handleSubmit}
      >
        <h2 style={{ marginTop: 0 }}>Create an account</h2>

        <label>
          Role
          <select name="role" value={form.role} onChange={handleChange}>
            <option value="student">Student</option>
            <option value="admin">Admin</option>
          </select>
        </label>

        <label>
          Full name
          <input name="fullName" value={form.fullName} onChange={handleChange} placeholder="Your full name" required />
        </label>

        <label>
          Email
          <input name="email" value={form.email} onChange={handleChange} placeholder="you@example.com" type="email" required />
        </label>

        <label>
          Password
          <input name="password" value={form.password} onChange={handleChange} type="password" placeholder="At least 6 characters" required />
        </label>

        <label>
          Confirm password
          <input name="confirmPassword" value={form.confirmPassword} onChange={handleChange} type="password" placeholder="Repeat password" required />
        </label>

        {form.role === 'student' && (
          <>
            <label>
              Age
              <input name="age" value={form.age} onChange={handleChange} type="number" min="16" max="25" required />
            </label>

            <label>
              Blood group
              <input name="bloodGroup" value={form.bloodGroup} onChange={handleChange} placeholder="A+, O-, etc." />
            </label>

            <label>
              Contact
              <input name="contact" value={form.contact} onChange={handleChange} placeholder="Phone number" />
            </label>

            <label>
              Parent information
              <input name="parentInfo" value={form.parentInfo} onChange={handleChange} placeholder="Parent / guardian name & contact" />
            </label>

            <label>
              Profile image (optional: JPEG or PNG, max 5MB)
              <input type="file" accept=".png,.jpg,.jpeg" onChange={handleFileChange} />
            </label>
          </>
        )}

        <button type="submit" disabled={busy}>
          {busy ? 'Creating account...' : 'Create account'}
        </button>

        <div style={{ marginTop: 8 }}>
          Already have an account? <Link to="/login">Sign in</Link>
        </div>

        {error && <div className="error" style={{ marginTop: 10 }}>{error}</div>}
      </motion.form>
    </div>
  );
}
