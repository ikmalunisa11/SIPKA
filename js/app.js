/**
 * app.js — Entry point: inisialisasi data, router berbasis hash, dan guard RBAC per route.
 *
 * Lapisan proteksi:
 *  1. Router: setiap route mendeklarasikan `roles`; dicek via `requireRole()` sebelum render.
 *  2. Menu sidebar dibangun HANYA dari route milik role user (tidak ada tautan lintas peran).
 *  3. Setiap fungsi render & aksi modul memanggil `assertRole()` sendiri (defense in depth).
 */
import * as store from './csvStore.js';
import * as auth from './auth.js';
import { renderLogin } from './login.js';
import { bindStorageIndicator, escapeHtml, renderShell, roleLabel, toast } from './ui.js';
import {
  renderAdminDashboard,
  renderAdminRekap,
  renderAdminUsers,
  renderAdminKegiatan,
  renderAdminPlotting,
  renderAdminData,
} from './admin.js';
import { renderAsesiDashboard, renderAsesiCapaian, renderAsesiHasil } from './asesi.js';
import { renderAsesorDashboard, renderAsesorWorkspace } from './asesor.js';

const root = document.getElementById('app');
const { LOGIN_PATH } = auth;

/* ------------------------------------------------------------------ */
/* Definisi route & menu                                               */
/* ------------------------------------------------------------------ */

const ROUTES = Object.freeze({
  '/admin': { roles: ['admin'], title: 'Dashboard', render: renderAdminDashboard },
  '/admin/rekap': { roles: ['admin'], title: 'Monitoring & Rekapitulasi', render: renderAdminRekap },
  '/admin/pengguna': { roles: ['admin'], title: 'Kelola Pengguna', render: renderAdminUsers },
  '/admin/kegiatan': { roles: ['admin'], title: 'Kelola Kegiatan Penilaian', render: renderAdminKegiatan },
  '/admin/plotting': { roles: ['admin'], title: 'Plotting Asesor', render: renderAdminPlotting },
  '/admin/data': { roles: ['admin'], title: 'Manajemen Data CSV', render: renderAdminData },
  '/asesi': { roles: ['asesi'], title: 'Dashboard', render: renderAsesiDashboard },
  '/asesi/capaian': { roles: ['asesi'], title: 'Capaian Kegiatan', render: renderAsesiCapaian },
  '/asesi/hasil': { roles: ['asesi'], title: 'Hasil Penilaian', render: renderAsesiHasil },
  '/asesor': { roles: ['asesor'], title: 'Dashboard', render: renderAsesorDashboard },
  '/asesor/nilai': { roles: ['asesor'], title: 'Pemeriksaan & Penilaian', render: renderAsesorWorkspace },
});

const NAV_ITEMS = Object.freeze({
  admin: [
    { path: '/admin', label: 'Dashboard', icon: 'home' },
    { path: '/admin/rekap', label: 'Monitoring & Rekap', icon: 'chart' },
    { path: '/admin/pengguna', label: 'Kelola Pengguna', icon: 'users' },
    { path: '/admin/kegiatan', label: 'Kelola Kegiatan', icon: 'list' },
    { path: '/admin/plotting', label: 'Plotting Asesor', icon: 'arrows' },
    { path: '/admin/data', label: 'Manajemen Data CSV', icon: 'database' },
  ],
  asesi: [
    { path: '/asesi', label: 'Dashboard', icon: 'home' },
    { path: '/asesi/capaian', label: 'Capaian Kegiatan', icon: 'document' },
    { path: '/asesi/hasil', label: 'Hasil Penilaian', icon: 'chart' },
  ],
  asesor: [
    { path: '/asesor', label: 'Dashboard', icon: 'home' },
    { path: '/asesor/nilai', label: 'Form Penilaian', icon: 'clipboard' },
  ],
});

/** Menu hanya berisi item yang route-nya mengizinkan role tersebut. */
const navFor = (role) => (NAV_ITEMS[role] ?? []).filter((item) => item.soon || ROUTES[item.path]?.roles.includes(role));

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

let loginNotice = null;

function showLogin() {
  document.title = 'Masuk · SIPKA';
  const notice = loginNotice;
  loginNotice = null;
  renderLogin(root, {
    notice,
    onSuccess(user) {
      toast(`Selamat datang, ${user.nama.replace(/\.$/, '')}!`, 'success');
      auth.navigate(auth.consumeReturnPath(user.role) ?? auth.dashboardPathFor(user.role), { replace: true });
    },
  });
}

function handleLogout() {
  auth.logout();
  loginNotice = { type: 'info', text: 'Anda telah keluar. Silakan login kembali untuk melanjutkan.' };
  auth.navigate(LOGIN_PATH, { replace: true });
}

function router() {
  const path = auth.currentPath();

  // Halaman login: jika sudah login, langsung arahkan ke dashboard sesuai role.
  if (path === '' || path === LOGIN_PATH) {
    const user = auth.getCurrentUser();
    if (user) return auth.navigate(auth.dashboardPathFor(user.role), { replace: true });
    if (path === '') return auth.navigate(LOGIN_PATH, { replace: true });
    return showLogin();
  }

  let route = ROUTES[path];
  let params = {};
  let activePath = path;

  if (!route && path.startsWith('/asesor/nilai/')) {
    const asesiId = decodeURIComponent(path.slice('/asesor/nilai/'.length));
    if (asesiId && !asesiId.includes('/')) {
      route = ROUTES['/asesor/nilai'];
      params = { asesiId };
      activePath = '/asesor/nilai';
    }
  }

  if (!route) {
    const user = auth.getCurrentUser();
    toast('Halaman tidak ditemukan.', 'warning');
    return auth.navigate(user ? auth.dashboardPathFor(user.role) : LOGIN_PATH, { replace: true });
  }

  const user = auth.requireRole(route.roles); // redirect otomatis bila tidak berhak
  if (!user) return;

  document.title = `${route.title} · SIPKA`;
  const view = renderShell(root, { user, nav: navFor(user.role), activePath, title: route.title, onLogout: handleLogout });
  try {
    route.render(view, user, params);
  } catch (err) {
    if (err instanceof auth.AccessDeniedError) {
      toast(err.message, 'error');
      return auth.redirectToDashboard();
    }
    console.error('[SIPKA] Gagal merender halaman:', err);
    view.innerHTML = `<div class="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
      <p class="font-semibold mb-1">Terjadi kesalahan saat memuat halaman.</p><pre class="whitespace-pre-wrap">${escapeHtml(err.message)}</pre></div>`;
  }
}

window.addEventListener('sipka:access-denied', (e) => {
  const { code, reason, role } = e.detail;
  if (code === 'FORBIDDEN') {
    toast(`Akses ditolak. Halaman tersebut bukan untuk peran ${roleLabel(role)}.`, 'error');
  } else if (code === 'UNAUTHENTICATED') {
    loginNotice =
      reason === 'EXPIRED'
        ? { type: 'warning', text: 'Sesi Anda telah berakhir karena tidak aktif. Silakan login kembali.' }
        : reason === 'INVALID'
          ? { type: 'warning', text: 'Sesi tidak valid atau akun telah berubah. Silakan login kembali.' }
          : { type: 'info', text: 'Silakan login terlebih dahulu untuk mengakses halaman tersebut.' };
  }
});

/* ------------------------------------------------------------------ */
/* Bootstrap                                                           */
/* ------------------------------------------------------------------ */

async function bootstrap() {
  try {
    const summary = await store.initStore();
    console.info('[SIPKA] initStore berhasil memuat seluruh tabel:');
    console.table(summary);
  } catch (err) {
    console.error('[SIPKA]', err);
    root.innerHTML = `
      <div class="max-w-xl mx-auto mt-16 p-5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800">
        <h1 class="font-semibold mb-2">Gagal memuat data</h1>
        <pre class="text-sm whitespace-pre-wrap">${escapeHtml(err.message)}</pre>
      </div>`;
    return;
  }

  bindStorageIndicator();
  // Perubahan data dari tab lain: render ulang agar tampilan & hak akses tetap konsisten.
  store.onStoreChange((evt) => evt.type === 'sync' && router());
  window.addEventListener('hashchange', router);
  router();
}

// Handle debug hanya untuk pengembangan lokal (atau ?debug=1).
const isDev = ['localhost', '127.0.0.1'].includes(location.hostname) || new URLSearchParams(location.search).has('debug');
if (isDev) window.SIPKA = { store, auth };

bootstrap();
