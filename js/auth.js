/**
 * auth.js — Autentikasi, manajemen sesi, dan guard RBAC (Admin, Asesi, Asesor).
 *
 * - Sesi disimpan di sessionStorage (per tab; hilang saat tab ditutup) dan
 *   SELALU divalidasi ulang terhadap tabel `users` setiap kali dibaca, sehingga
 *   mengubah `role` di sessionStorage secara manual tidak memberi hak akses baru.
 * - Sesi berakhir otomatis setelah tidak aktif selama SESSION_IDLE_MS.
 * - Login dibatasi MAX_ATTEMPTS percobaan gagal sebelum dikunci sementara.
 *
 * Catatan prototipe: tanpa backend, semua pemeriksaan berjalan di browser.
 * Password plaintext di CSV hanya untuk data simulasi.
 */
import { getTable } from './csvStore.js';

export const ROLES = Object.freeze(['admin', 'asesi', 'asesor']);
export const LOGIN_PATH = '/login';
export const DASHBOARD_PATH = Object.freeze({ admin: '/admin', asesi: '/asesi', asesor: '/asesor' });

const SESSION_KEY = 'sipka:session';
const ATTEMPTS_KEY = 'sipka:login-attempts';
const RETURN_KEY = 'sipka:return-to';
const SESSION_IDLE_MS = 8 * 60 * 60 * 1000; // 8 jam tanpa aktivitas
const MAX_ATTEMPTS = 5;
const LOCK_MS = 30 * 1000;

/* ------------------------------------------------------------------ */
/* Error                                                               */
/* ------------------------------------------------------------------ */

export class AuthError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

export class AccessDeniedError extends Error {
  constructor(message, code = 'FORBIDDEN') {
    super(message);
    this.name = 'AccessDeniedError';
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Util sessionStorage                                                 */
/* ------------------------------------------------------------------ */

const readJSON = (key) => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};
const writeJSON = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));

const publicUser = ({ password, ...rest }) => Object.freeze(rest);
const toRoleList = (roles) => (Array.isArray(roles) ? roles : [roles]);

/** Alasan sesi terakhir berakhir (untuk pesan ke pengguna). */
let lastEndReason = null;

/* ------------------------------------------------------------------ */
/* Login / logout                                                      */
/* ------------------------------------------------------------------ */

/** Sisa waktu kunci login (ms); 0 jika tidak terkunci. */
export function getLoginLockRemaining() {
  const a = readJSON(ATTEMPTS_KEY);
  return a?.lockedUntil ? Math.max(0, a.lockedUntil - Date.now()) : 0;
}

function registerFailedAttempt() {
  const a = readJSON(ATTEMPTS_KEY) ?? { count: 0 };
  const count = (a.lockedUntil ? 0 : a.count ?? 0) + 1;
  if (count >= MAX_ATTEMPTS) {
    writeJSON(ATTEMPTS_KEY, { count: 0, lockedUntil: Date.now() + LOCK_MS });
    return 0;
  }
  writeJSON(ATTEMPTS_KEY, { count });
  return MAX_ATTEMPTS - count;
}

/**
 * Validasi kredensial terhadap users.csv dan buat sesi.
 * @throws {AuthError} dengan `code`: EMPTY_USERNAME | EMPTY_PASSWORD | LOCKED | INVALID_CREDENTIALS
 */
export function login(username, password) {
  const uname = String(username ?? '').trim();
  const pwd = String(password ?? '');
  if (!uname) throw new AuthError('Username wajib diisi.', 'EMPTY_USERNAME');
  if (!pwd) throw new AuthError('Password wajib diisi.', 'EMPTY_PASSWORD');

  const lock = getLoginLockRemaining();
  if (lock > 0) {
    throw new AuthError(`Terlalu banyak percobaan gagal. Coba lagi dalam ${Math.ceil(lock / 1000)} detik.`, 'LOCKED');
  }

  const user = getTable('users').find((u) => u.username.toLowerCase() === uname.toLowerCase());
  if (!user || user.password !== pwd || !ROLES.includes(user.role)) {
    const left = registerFailedAttempt();
    throw new AuthError(
      left > 0
        ? `Username atau password salah. Sisa percobaan: ${left}.`
        : `Username atau password salah. Login dikunci selama ${LOCK_MS / 1000} detik.`,
      left > 0 ? 'INVALID_CREDENTIALS' : 'LOCKED'
    );
  }

  sessionStorage.removeItem(ATTEMPTS_KEY);
  const now = Date.now();
  writeJSON(SESSION_KEY, { userId: user.id, role: user.role, issuedAt: now, lastActiveAt: now });
  lastEndReason = null;
  return publicUser(user);
}

export function logout(reason = 'LOGOUT') {
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  lastEndReason = reason;
}

/** Alasan sesi terakhir berakhir: 'LOGOUT' | 'EXPIRED' | 'INVALID' | null. Dibaca sekali. */
export function consumeSessionEndReason() {
  const r = lastEndReason;
  lastEndReason = null;
  return r;
}

/* ------------------------------------------------------------------ */
/* Sesi & guard                                                        */
/* ------------------------------------------------------------------ */

/**
 * User yang sedang login (tanpa password), atau null.
 * Sesi divalidasi ulang ke users.csv: user harus masih ada dan role-nya sama.
 */
export function getCurrentUser() {
  const s = readJSON(SESSION_KEY);
  if (!s) return null;

  if (typeof s.userId !== 'string' || typeof s.lastActiveAt !== 'number') {
    logout('INVALID');
    return null;
  }
  if (Date.now() - s.lastActiveAt > SESSION_IDLE_MS) {
    logout('EXPIRED');
    return null;
  }
  const user = getTable('users').find((u) => u.id === s.userId);
  if (!user || user.role !== s.role || !ROLES.includes(user.role)) {
    logout('INVALID'); // user dihapus, role diubah, atau sessionStorage dimanipulasi
    return null;
  }

  writeJSON(SESSION_KEY, { ...s, lastActiveAt: Date.now() }); // perpanjang sesi (sliding)
  return publicUser(user);
}

export const isAuthenticated = () => getCurrentUser() !== null;

/** Path dashboard sesuai role user. */
export const dashboardPathFor = (role) => DASHBOARD_PATH[role] ?? LOGIN_PATH;

/** Path aktif dari hash URL, mis. "#/admin/data" -> "/admin/data". */
export function currentPath() {
  const path = (globalThis.location?.hash ?? '').replace(/^#/, '').replace(/\/+$/, '');
  return path || '';
}

/** Navigasi berbasis hash. `replace: true` tidak menambah riwayat (untuk redirect). */
export function navigate(path, { replace = false } = {}) {
  const target = `#${path}`;
  if (location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else if (replace) {
    location.replace(target);
  } else {
    location.hash = path;
  }
}

/** Arahkan ke dashboard role user aktif (atau ke halaman login jika belum login). */
export function redirectToDashboard() {
  const user = getCurrentUser();
  navigate(user ? dashboardPathFor(user.role) : LOGIN_PATH, { replace: true });
}

function emitDenied(code, detail = {}) {
  window.dispatchEvent(new CustomEvent('sipka:access-denied', { detail: { code, ...detail } }));
}

/**
 * Guard untuk route/view. Mengembalikan user jika role diizinkan.
 * Jika tidak: belum login -> redirect ke Login; role salah -> redirect ke dashboard miliknya.
 * Memancarkan event `sipka:access-denied` ({ code: 'UNAUTHENTICATED'|'FORBIDDEN', ... }).
 * @param {string|string[]} roles
 * @returns {object|null}
 */
export function requireRole(roles, { redirect = true } = {}) {
  const allowed = toRoleList(roles);
  const user = getCurrentUser();

  if (!user) {
    const reason = consumeSessionEndReason();
    if (redirect) {
      const path = currentPath();
      if (path && path !== LOGIN_PATH) sessionStorage.setItem(RETURN_KEY, path);
      navigate(LOGIN_PATH, { replace: true });
    }
    emitDenied('UNAUTHENTICATED', { reason });
    return null;
  }

  if (!allowed.includes(user.role)) {
    const path = currentPath();
    if (redirect) navigate(dashboardPathFor(user.role), { replace: true });
    emitDenied('FORBIDDEN', { role: user.role, required: allowed, path });
    return null;
  }
  return user;
}

/**
 * Guard keras untuk kode view/aksi: melempar AccessDeniedError bila role tidak sesuai.
 * Dipakai di awal setiap fungsi render & aksi modul sebagai lapisan pertahanan kedua.
 */
export function assertRole(roles) {
  const allowed = toRoleList(roles);
  const user = getCurrentUser();
  if (!user) throw new AccessDeniedError('Sesi tidak ditemukan. Silakan login kembali.', 'UNAUTHENTICATED');
  if (!allowed.includes(user.role)) {
    throw new AccessDeniedError(`Aksi ini hanya untuk peran: ${allowed.join(', ')}.`, 'FORBIDDEN');
  }
  return user;
}

/** Bungkus fungsi aksi agar hanya bisa dijalankan oleh role tertentu. */
export function withRole(roles, fn) {
  return (...args) => {
    assertRole(roles);
    return fn(...args);
  };
}

/** Ambil (dan hapus) path tujuan sebelum diarahkan ke login, bila sesuai role. */
export function consumeReturnPath(role) {
  const path = sessionStorage.getItem(RETURN_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  const base = dashboardPathFor(role);
  return path && (path === base || path.startsWith(`${base}/`)) ? path : null;
}
