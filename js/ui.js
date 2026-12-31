/**
 * ui.js — Komponen tampilan bersama: ikon, toast, badge, kartu, dan layout shell dashboard.
 * Semua data dinamis WAJIB melewati escapeHtml() sebelum disisipkan ke innerHTML.
 */
import { getStorageInfo, onStoreChange } from './csvStore.js';

/* ------------------------------------------------------------------ */
/* Util teks                                                           */
/* ------------------------------------------------------------------ */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** Hanya izinkan URL http/https (mencegah `javascript:` pada href dari data CSV). */
export function safeUrl(value) {
  try {
    const url = new URL(String(value ?? '').trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function formatDateTime(iso, opts = { dateStyle: 'medium', timeStyle: 'short' }) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', opts);
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/* ------------------------------------------------------------------ */
/* Ikon (Heroicons outline, MIT)                                       */
/* ------------------------------------------------------------------ */

const ICONS = {
  home: 'm2.25 12 8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25',
  database: 'M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125',
  users: 'M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z',
  document: 'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z',
  clipboard: 'M11.35 3.836c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m8.9-4.414c.376.023.75.05 1.124.08 1.131.094 1.976 1.057 1.976 2.192V16.5A2.25 2.25 0 0 1 18 18.75h-2.25m-7.5-10.5H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V18.75m-7.5-10.5h6.375c.621 0 1.125.504 1.125 1.125v9.375m-8.25-3 1.5 1.5 3-3.75',
  list: 'M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0ZM3.75 12h.007v.008H3.75V12Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm-.375 5.25h.007v.008H3.75v-.008Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z',
  arrows: 'M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5',
  logout: 'M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9',
  menu: 'M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5',
  x: 'M6 18 18 6M6 6l12 12',
  user: 'M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z',
  lock: 'M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z',
  eye: 'M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  eyeOff: 'M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88',
  alert: 'M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z',
  check: 'M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  info: 'm11.25 11.25.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z',
  chevronDown: 'm19.5 8.25-7.5 7.5-7.5-7.5',
  shield: 'M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z',
  archive: 'm20.25 7.5-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z',
  chart: 'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z',
  plus: 'M12 4.5v15m7.5-7.5h-15',
  pencil: 'm16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10',
  trash: 'm14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0',
  search: 'm21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z',
  externalLink: 'M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25',
  send: 'M6 12 3.269 3.125A59.769 59.769 0 0 1 21.485 12 59.768 59.768 0 0 1 3.27 20.875L5.999 12Zm0 0h7.5',
  link: 'M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244',
  arrowLeft: 'M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18',
  download: 'M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3',
  refresh: 'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99',
};

export function icon(name, cls = 'w-5 h-5') {
  return `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="${cls}" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${ICONS[name] ?? ''}"/></svg>`;
}

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

const TOAST_STYLE = {
  info: ['bg-slate-900', 'info'],
  success: ['bg-emerald-600', 'check'],
  error: ['bg-rose-600', 'alert'],
  warning: ['bg-amber-600', 'alert'],
};

export function toast(message, type = 'info') {
  let host = document.getElementById('toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toast-host';
    host.className = 'fixed top-20 right-4 z-[60] flex flex-col gap-2 w-[calc(100%-2rem)] max-w-sm pointer-events-none';
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  const [bg, ic] = TOAST_STYLE[type] ?? TOAST_STYLE.info;
  const el = document.createElement('div');
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.className = `${bg} text-white text-sm px-4 py-3 rounded-lg shadow-lg flex items-start gap-2 transition-opacity duration-300`;
  el.innerHTML = `${icon(ic, 'w-5 h-5 shrink-0')}<span>${escapeHtml(message)}</span>`;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 3800);
}

/* ------------------------------------------------------------------ */
/* Badge & kartu                                                       */
/* ------------------------------------------------------------------ */

export const ROLE_META = Object.freeze({
  admin: { label: 'Administrator', badge: 'bg-blue-50 text-blue-700 ring-blue-600/20', dot: 'bg-blue-500' },
  asesi: { label: 'Asesi', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', dot: 'bg-emerald-500' },
  asesor: { label: 'Asesor', badge: 'bg-amber-50 text-amber-700 ring-amber-600/20', dot: 'bg-amber-500' },
});

export const roleLabel = (role) => ROLE_META[role]?.label ?? role;

export function roleBadge(role) {
  const m = ROLE_META[role] ?? { label: role, badge: 'bg-slate-100 text-slate-700 ring-slate-500/20' };
  return `<span class="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${m.badge}">${escapeHtml(m.label)}</span>`;
}

/**
 * Kode warna badge status konsisten di seluruh aplikasi:
 *  - Abu (slate)  : Belum / Menunggu
 *  - Kuning (amber): Draft / Sedang dalam proses
 *  - Biru (blue)  : Diajukan
 *  - Hijau (emerald): Selesai / Terplotting
 */
const STATUS_STYLE = {
  // Biru: Diajukan
  DIAJUKAN: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  'Diajukan - Menunggu Penilaian': 'bg-blue-50 text-blue-700 ring-blue-600/20',
  // Kuning: Draft / Proses
  DRAFT: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  Draft: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  'Draft Penilaian': 'bg-amber-50 text-amber-700 ring-amber-600/20',
  'Draft Asesi': 'bg-amber-50 text-amber-700 ring-amber-600/20',
  'Dinilai (1/2)': 'bg-amber-50 text-amber-700 ring-amber-600/20',
  'Dinilai 1/2 Asesor': 'bg-amber-50 text-amber-700 ring-amber-600/20',
  // Hijau: Selesai
  SELESAI: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  Selesai: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  'Selesai (2/2)': 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  'Penilaian Selesai': 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  TERPLOTTING: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  // Abu: Belum / Menunggu
  'BELUM DIISI': 'bg-slate-100 text-slate-600 ring-slate-500/20',
  'BELUM DINILAI': 'bg-slate-100 text-slate-600 ring-slate-500/20',
  'BELUM DIPLOTTING': 'bg-slate-100 text-slate-600 ring-slate-500/20',
  'Belum Dinilai': 'bg-slate-100 text-slate-600 ring-slate-500/20',
  'Belum Mengisi': 'bg-slate-100 text-slate-600 ring-slate-500/20',
  'Belum Di-plotting': 'bg-slate-100 text-slate-600 ring-slate-500/20',
  Menunggu: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  'Menunggu Penilaian (0/2)': 'bg-slate-100 text-slate-600 ring-slate-500/20',
  'Menunggu Pengajuan Asesi': 'bg-slate-100 text-slate-600 ring-slate-500/20',
};

export function statusBadge(status) {
  const cls = STATUS_STYLE[status] ?? 'bg-slate-100 text-slate-600 ring-slate-500/20';
  return `<span class="inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}">${escapeHtml(status)}</span>`;
}

export function card(title, bodyHtml, { subtitle = '', actions = '' } = {}) {
  return `
    <section class="bg-white rounded-xl border border-slate-200 shadow-sm mb-6">
      <div class="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3 px-5 pt-5">
        <div class="min-w-0">
          <h2 class="text-base font-semibold text-slate-900">${escapeHtml(title)}</h2>
          ${subtitle ? `<p class="text-sm text-slate-500 mt-0.5">${escapeHtml(subtitle)}</p>` : ''}
        </div>
        ${actions}
      </div>
      <div class="p-5">${bodyHtml}</div>
    </section>`;
}

export function statCard({ label, value, hint = '', iconName = 'chart', tone = 'blue' }) {
  const tones = {
    blue: 'bg-blue-50 text-blue-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    slate: 'bg-slate-100 text-slate-600',
  };
  return `
    <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-5 flex items-start gap-4">
      <div class="rounded-lg p-2.5 ${tones[tone] ?? tones.blue}">${icon(iconName, 'w-6 h-6')}</div>
      <div class="min-w-0">
        <p class="text-sm text-slate-500">${escapeHtml(label)}</p>
        <p class="text-2xl font-semibold text-slate-900 leading-tight">${escapeHtml(value)}</p>
        ${hint ? `<p class="text-xs text-slate-400 mt-0.5">${escapeHtml(hint)}</p>` : ''}
      </div>
    </div>`;
}

export function pageHeader(title, description = '', { actions = '' } = {}) {
  return `
    <div class="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 class="text-2xl font-semibold text-slate-900">${escapeHtml(title)}</h1>
        ${description ? `<p class="text-sm text-slate-500 mt-1">${escapeHtml(description)}</p>` : ''}
      </div>
      ${actions ? `<div class="flex items-center gap-2 shrink-0">${actions}</div>` : ''}
    </div>`;
}

export const emptyState = (text) =>
  `<div class="text-center py-10 text-sm text-slate-500">${icon('archive', 'w-8 h-8 mx-auto mb-2 text-slate-300')}${escapeHtml(text)}</div>`;

/* ------------------------------------------------------------------ */
/* Layout shell dashboard                                              */
/* ------------------------------------------------------------------ */

const initials = (name) =>
  String(name)
    .replace(/^(Dr|Dra|Drs|Ir|Prof)\.?\s+/i, '')
    .split(/[\s,]+/)
    .filter((w) => /^[A-Za-z]/.test(w) && !w.includes('.'))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || 'U';

function navItemHtml(item, activePath) {
  if (item.soon) {
    return `
      <span class="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-500 cursor-not-allowed" title="Tersedia pada tahap berikutnya">
        ${icon(item.icon)}<span class="flex-1">${escapeHtml(item.label)}</span>
        <span class="text-[10px] uppercase tracking-wide rounded bg-slate-800 px-1.5 py-0.5 text-slate-400">Segera</span>
      </span>`;
  }
  const active = item.path === activePath;
  return `
    <a href="#${item.path}" data-nav class="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
      active ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
    }" ${active ? 'aria-current="page"' : ''}>
      ${icon(item.icon)}<span>${escapeHtml(item.label)}</span>
    </a>`;
}

/**
 * Render kerangka dashboard (sidebar + header). Mengembalikan elemen <main> untuk konten.
 * @param {HTMLElement} root
 * @param {{user: object, nav: Array, activePath: string, title: string, onLogout: Function}} opts
 */
export function renderShell(root, { user, nav, activePath, title, onLogout }) {
  const role = ROLE_META[user.role];
  root.innerHTML = `
    <div class="min-h-screen">
      <aside id="sidebar" class="fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 flex flex-col -translate-x-full lg:translate-x-0 transition-transform duration-200" aria-label="Navigasi utama">
        <div class="h-16 flex items-center gap-3 px-5 border-b border-slate-800">
          <div class="h-9 w-9 rounded-lg bg-blue-600 flex items-center justify-center text-white">${icon('archive', 'w-5 h-5')}</div>
          <div class="leading-tight">
            <p class="text-white font-semibold tracking-wide">SIPKA</p>
            <p class="text-[11px] text-slate-400">Penilaian Kinerja Arsiparis</p>
          </div>
          <button id="btn-close-sidebar" class="ml-auto lg:hidden text-slate-400 hover:text-white" aria-label="Tutup menu">${icon('x')}</button>
        </div>

        <div class="px-4 py-4">
          <div class="rounded-lg bg-slate-800/60 px-3 py-2.5">
            <div class="flex items-center gap-2">
              <span class="h-2 w-2 rounded-full ${role.dot}"></span>
              <span class="text-xs text-slate-300">Ruang kerja <span class="font-semibold text-white">${escapeHtml(role.label)}</span></span>
            </div>
            <p class="mt-1.5 text-xs text-slate-400 truncate sm:hidden">${escapeHtml(user.nama)}</p>
          </div>
        </div>

        <nav class="flex-1 overflow-y-auto px-3 space-y-1">
          <p class="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Menu</p>
          ${nav.map((item) => navItemHtml(item, activePath)).join('')}
        </nav>

        <div class="p-4 border-t border-slate-800 text-[11px] text-slate-500 leading-relaxed">
          ${icon('shield', 'w-4 h-4 inline -mt-0.5 mr-1')}Akses dibatasi sesuai peran.<br>Prototipe · data simulasi fiktif
        </div>
      </aside>
      <div id="sidebar-overlay" class="fixed inset-0 z-30 bg-slate-900/50 hidden lg:hidden"></div>

      <div class="lg:pl-64 min-w-0">
        <header class="sticky top-0 z-20 h-16 bg-white/90 backdrop-blur border-b border-slate-200 flex items-center gap-3 px-4 lg:px-8">
          <button id="btn-open-sidebar" class="lg:hidden -ml-1 p-2 rounded-lg text-slate-600 hover:bg-slate-100" aria-label="Buka menu">${icon('menu')}</button>
          <div class="min-w-0">
            <p class="text-xs text-slate-500 hidden sm:block">${escapeHtml(role.label)}</p>
            <p class="text-sm font-semibold text-slate-900 truncate">${escapeHtml(title)}</p>
          </div>

          <div class="ml-auto flex items-center gap-2 sm:gap-4">
            <div id="storage-indicator" class="relative"></div>
            <div class="hidden sm:flex items-center gap-3 pl-4 border-l border-slate-200">
              <div class="h-9 w-9 rounded-full bg-slate-800 text-white flex items-center justify-center text-sm font-semibold">${escapeHtml(initials(user.nama))}</div>
              <div class="leading-tight">
                <p class="text-sm font-medium text-slate-900 max-w-[14rem] truncate" data-testid="user-name">${escapeHtml(user.nama)}</p>
                <div class="flex items-center gap-2 mt-0.5">${roleBadge(user.role)}<span class="text-[11px] text-slate-400">NIP ${escapeHtml(user.nip || '-')}</span></div>
              </div>
            </div>
            <button id="btn-logout" class="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition-colors">
              ${icon('logout', 'w-4 h-4')}<span class="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        <main id="view" class="px-4 py-6 lg:px-8 lg:py-8 max-w-7xl" tabindex="-1"></main>
      </div>
    </div>`;

  const sidebar = root.querySelector('#sidebar');
  const overlay = root.querySelector('#sidebar-overlay');
  const setSidebar = (open) => {
    sidebar.classList.toggle('-translate-x-full', !open);
    overlay.classList.toggle('hidden', !open);
  };
  root.querySelector('#btn-open-sidebar').addEventListener('click', () => setSidebar(true));
  root.querySelector('#btn-close-sidebar').addEventListener('click', () => setSidebar(false));
  overlay.addEventListener('click', () => setSidebar(false));
  root.querySelectorAll('[data-nav]').forEach((a) => a.addEventListener('click', () => setSidebar(false)));
  root.querySelector('#btn-logout').addEventListener('click', onLogout);

  renderStorageIndicator();
  return root.querySelector('#view');
}

/* ------------------------------------------------------------------ */
/* Indikator status penyimpanan CSV                                    */
/* ------------------------------------------------------------------ */

let flashTimer = null;

/** Render ulang indikator di header (jika ada). `saving` = tampilkan animasi singkat. */
export function renderStorageIndicator({ saving = false } = {}) {
  const host = document.getElementById('storage-indicator');
  if (!host) return;
  const info = getStorageInfo();
  const wasOpen = host.querySelector('details')?.open ?? false;

  const state = saving
    ? { dot: 'bg-blue-500 animate-pulse', text: 'Menyimpan…', tone: 'text-blue-700' }
    : info.persistent
      ? { dot: 'bg-emerald-500', text: 'CSV tersimpan', tone: 'text-emerald-700' }
      : { dot: 'bg-amber-500', text: 'Mode memori', tone: 'text-amber-700' };

  const when = info.lastSavedAt
    ? `Perubahan terakhir ${formatDateTime(info.lastSavedAt, { dateStyle: 'short', timeStyle: 'short' })}`
    : 'Data awal (belum ada perubahan)';

  host.innerHTML = `
    <details class="group" ${wasOpen ? 'open' : ''}>
      <summary class="list-none cursor-pointer select-none inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium ${state.tone} hover:bg-slate-50" data-testid="storage-status" title="${escapeHtml(when)}">
        <span class="relative flex h-2 w-2"><span class="h-2 w-2 rounded-full ${state.dot}"></span></span>
        ${icon('database', 'w-4 h-4 hidden sm:block')}
        <span>${escapeHtml(state.text)}</span>
        ${icon('chevronDown', 'w-3 h-3 text-slate-400 group-open:rotate-180 transition-transform')}
      </summary>
      <div class="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white shadow-lg p-4 text-xs text-slate-600 z-30">
        <p class="font-semibold text-slate-900 text-sm mb-1">Status Penyimpanan CSV</p>
        <p class="mb-3">${
          info.persistent
            ? 'Data disimpan sebagai teks CSV di localStorage browser dan tetap ada setelah halaman dimuat ulang.'
            : 'localStorage tidak tersedia. Perubahan hanya tersimpan di memori dan hilang saat reload.'
        }</p>
        <table class="w-full">
          <tbody>
            ${Object.entries(info.tables)
              .map(
                ([name, t]) => `
              <tr class="border-t border-slate-100">
                <td class="py-1.5 font-mono text-slate-700">${escapeHtml(name)}.csv</td>
                <td class="py-1.5 text-right">${t.rows} baris</td>
                <td class="py-1.5 text-right text-slate-400 w-16">${formatBytes(t.bytes)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
        <p class="mt-3 pt-3 border-t border-slate-100 text-slate-500">${escapeHtml(when)} · total ${formatBytes(info.totalBytes)}</p>
      </div>
    </details>`;
}

/** Hubungkan indikator dengan event perubahan data. Dipanggil sekali saat bootstrap. */
export function bindStorageIndicator() {
  // tutup dropdown saat klik di luar
  document.addEventListener('click', (e) => {
    const details = document.querySelector('#storage-indicator details[open]');
    if (details && !details.contains(e.target)) details.open = false;
  });
  return onStoreChange((evt) => {
    if (evt.type === 'init') return renderStorageIndicator();
    renderStorageIndicator({ saving: true });
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => renderStorageIndicator(), 700);
  });
}

/* ------------------------------------------------------------------ */
/* Modal dialog bersama                                                */
/* ------------------------------------------------------------------ */

/**
 * Tampilkan modal dialog responsif. Klik backdrop atau tekan Escape untuk menutup.
 * @param {{title: string, subtitle?: string, bodyHtml: string, maxWidth?: string, onMount?: (el: HTMLElement, close: () => void) => void}} opts
 */
export function openModal({ title, subtitle = '', bodyHtml, maxWidth = 'max-w-lg', onMount } = {}) {
  document.getElementById('sipka-modal')?.remove();

  const wrap = document.createElement('div');
  wrap.id = 'sipka-modal';
  wrap.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.innerHTML = `
    <div class="w-full ${maxWidth} max-h-[90vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
      <div class="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-100">
        <div>
          <h3 class="text-base font-semibold text-slate-900">${escapeHtml(title)}</h3>
          ${subtitle ? `<p class="text-xs text-slate-500 mt-0.5">${escapeHtml(subtitle)}</p>` : ''}
        </div>
        <button type="button" data-modal-close class="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Tutup">${icon('x', 'w-5 h-5')}</button>
      </div>
      <div class="px-6 py-5 overflow-y-auto">${bodyHtml}</div>
    </div>`;

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  const close = () => {
    document.removeEventListener('keydown', onKey);
    wrap.remove();
  };

  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-modal-close]')) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(wrap);
  onMount?.(wrap, close);
  return { el: wrap, close };
}

/**
 * Modal konfirmasi pengganti window.confirm() bawaan browser.
 * @returns {Promise<boolean>}
 */
export function confirmModal({
  title = 'Konfirmasi',
  message,
  detail = '',
  confirmLabel = 'Ya, Lanjutkan',
  cancelLabel = 'Batal',
  tone = 'danger',
} = {}) {
  const btnCls =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 focus:ring-rose-500'
      : 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-500';
  const badgeBg = tone === 'danger' ? 'bg-rose-50 text-rose-600' : 'bg-blue-50 text-blue-600';

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val, close) => {
      if (settled) return;
      settled = true;
      close?.();
      resolve(val);
    };

    const { el, close } = openModal({
      title,
      maxWidth: 'max-w-md',
      bodyHtml: `
        <div class="space-y-4">
          <div class="flex items-start gap-3">
            <span class="rounded-lg p-2 shrink-0 ${badgeBg}">${icon('alert', 'w-5 h-5')}</span>
            <div class="text-sm text-slate-700 leading-relaxed">
              <p>${escapeHtml(message)}</p>
              ${detail ? `<p class="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">${escapeHtml(detail)}</p>` : ''}
            </div>
          </div>
          <div class="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" data-confirm-cancel class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">${escapeHtml(cancelLabel)}</button>
            <button type="button" data-confirm-ok class="rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 ${btnCls}">${escapeHtml(confirmLabel)}</button>
          </div>
        </div>`,
      onMount(modalEl, closeFn) {
        modalEl.querySelector('[data-confirm-ok]').addEventListener('click', () => finish(true, closeFn));
        modalEl.querySelector('[data-confirm-cancel]').addEventListener('click', () => finish(false, closeFn));
        modalEl.querySelector('[data-confirm-ok]').focus();
      },
    });

    // Pastikan klik backdrop / Escape / tombol X menyelesaikan promise dengan false
    const observer = new MutationObserver(() => {
      if (!el.isConnected) {
        observer.disconnect();
        if (!settled) {
          settled = true;
          resolve(false);
        }
      }
    });
    observer.observe(document.body, { childList: true });
    el.addEventListener('click', (e) => {
      if (e.target === el || e.target.closest('[data-modal-close]')) finish(false, close);
    });
  });
}
