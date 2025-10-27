// frontend/src/api.js
import axios from 'axios';

const BASE = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';

const API = axios.create({
  baseURL: BASE,
  timeout: 15000, // 15s
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

// Request interceptor: attach token if present
API.interceptors.request.use((config) => {
  try {
    const token = localStorage.getItem('token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
  } catch (e) {
    // ignore (localStorage not available in some environments)
  }
  return config;
}, (error) => Promise.reject(error));

// Response interceptor: normalize errors and handle 401
API.interceptors.response.use(
  (response) => response,
  (error) => {
    // Network / no-response case
    if (!error.response) {
      error.userMessage = error.message || 'Network error';
      return Promise.reject(error);
    }

    const { status, data } = error.response;
    // Prefer server-provided error message, fallback to status text or generic message
    const serverMsg = data && (data.error || data.message || data.msg);
    error.userMessage = serverMsg || error.response.statusText || 'Request failed';

    // If unauthorized — clear stored auth and force redirect to login
    if (status === 401) {
      try {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
      } catch (e) {}
      // Small delay so other code can finish (optional)
      setTimeout(() => { window.location.href = '/login'; }, 200);
    }

    return Promise.reject(error);
  }
);

/**
 * Helper to set token programmatically (useful after login/register)
 * It also writes to localStorage for persistence.
 */
export function setAuthToken(token) {
  if (token) {
    localStorage.setItem('token', token);
    API.defaults.headers.common.Authorization = `Bearer ${token}`;
  } else {
    localStorage.removeItem('token');
    delete API.defaults.headers.common.Authorization;
  }
}

/**
 * Clear token from axios defaults and localStorage
 */
export function clearAuthToken() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  delete API.defaults.headers.common.Authorization;
}

export default API;
