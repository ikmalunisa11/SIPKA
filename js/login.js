/**
 * login.js — Halaman Login + panel "Akun Demo Cepat".
 */
import { getTable } from './csvStore.js';
import { login, getLoginLockRemaining } from './auth.js';
import { escapeHtml, icon, ROLE_META } from './ui.js';

const ROLE_ORDER = ['admin', 'asesi', 'asesor'];

function demoAccountsHtml() {
  const users = getTable('users').filter((u) => ROLE_ORDER.includes(u.role));
  const groups = ROLE_ORDER.map((role) => ({ role, users: users.filter((u) => u.role === role) })).filter((g) => g.users.length);

  return groups
    .map(
      (g) => `
      <div>
        <p class="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
          <span class="h-1.5 w-1.5 rounded-full ${ROLE_META[g.role].dot}"></span>${escapeHtml(ROLE_META[g.role].label)}
        </p>
        <div class="space-y-1.5">
          ${g.users
            .map(
              (u) => `
            <button type="button" data-demo-user="${escapeHtml(u.username)}" data-demo-pass="${escapeHtml(u.password)}"
              class="demo-account w-full flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left hover:border-blue-300 hover:bg-blue-50/50 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors">
              <div class="min-w-0 flex-1">
                <p class="text-sm font-medium text-slate-800 truncate">${escapeHtml(u.nama)}</p>
                <p class="text-xs text-slate-500 font-mono">${escapeHtml(u.username)} / ${escapeHtml(u.password)}</p>
              </div>
              <span class="shrink-0 text-xs font-medium text-blue-700">Gunakan</span>
            </button>`
            )
            .join('')}
        </div>
      </div>`
    )
    .join('');
}

/**
 * Render halaman login.
 * @param {HTMLElement} root
 * @param {{onSuccess: (user: object) => void, notice?: {type: 'info'|'warning', text: string}}} opts
 */
export function renderLogin(root, { onSuccess, notice = null }) {
  root.innerHTML = `
    <div class="min-h-screen grid lg:grid-cols-[1fr_1.1fr]">
      <section class="relative hidden lg:flex flex-col justify-between overflow-hidden bg-gradient-to-br from-slate-900 via-blue-900 to-blue-800 p-12 text-white">
        <div class="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-blue-500/20 blur-3xl"></div>
        <div class="absolute -left-16 bottom-0 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl"></div>
        <div class="relative flex items-center gap-3">
          <div class="h-11 w-11 rounded-xl bg-white/10 ring-1 ring-white/20 flex items-center justify-center">${icon('archive', 'w-6 h-6')}</div>
          <div class="leading-tight">
            <p class="font-semibold tracking-wide text-lg">SIPKA</p>
            <p class="text-xs text-blue-200">Sistem Informasi Penilaian Kinerja Arsiparis</p>
          </div>
        </div>
        <div class="relative max-w-md">
          <h1 class="text-3xl font-semibold leading-tight">Penilaian Kinerja Jabatan Fungsional Arsiparis</h1>
          <p class="mt-4 text-blue-100/90 leading-relaxed">Pengajuan capaian kegiatan, penetapan asesor, dan penilaian independen dalam satu sistem yang tertib dan terdokumentasi.</p>
          <ul class="mt-8 space-y-3 text-sm text-blue-50">
            <li class="flex items-center gap-3">${icon('document', 'w-5 h-5 text-emerald-300')}Asesi mengajukan capaian & tautan bukti</li>
            <li class="flex items-center gap-3">${icon('users', 'w-5 h-5 text-emerald-300')}Dua asesor menilai secara independen</li>
            <li class="flex items-center gap-3">${icon('database', 'w-5 h-5 text-emerald-300')}Data tersimpan dalam format CSV</li>
          </ul>
        </div>
        <p class="relative text-xs text-blue-200/80">Prototipe · Seluruh data merupakan data simulasi fiktif.</p>
      </section>

      <section class="flex items-center justify-center px-4 py-10 sm:px-8 bg-slate-50">
        <div class="w-full max-w-md space-y-5">
          <div class="lg:hidden flex items-center gap-3">
            <div class="h-10 w-10 rounded-xl bg-blue-600 text-white flex items-center justify-center">${icon('archive', 'w-5 h-5')}</div>
            <div class="leading-tight">
              <p class="font-semibold text-slate-900">SIPKA</p>
              <p class="text-xs text-slate-500">Penilaian Kinerja Jabatan Fungsional Arsiparis</p>
            </div>
          </div>

          <form id="login-form" novalidate class="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-5">
            <div>
              <h2 class="text-xl font-semibold text-slate-900">Masuk ke akun Anda</h2>
              <p class="text-sm text-slate-500 mt-1">Gunakan username dan password yang terdaftar.</p>
            </div>

            ${
              notice
                ? `<div class="flex gap-2 rounded-lg border px-3 py-2.5 text-sm ${
                    notice.type === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-blue-200 bg-blue-50 text-blue-800'
                  }">${icon('info', 'w-5 h-5 shrink-0')}<span>${escapeHtml(notice.text)}</span></div>`
                : ''
            }
            <div id="login-error" role="alert" aria-live="assertive" class="hidden flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700"></div>

            <div>
              <label for="username" class="block text-sm font-medium text-slate-700">Username</label>
              <div class="relative mt-1.5">
                <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">${icon('user', 'w-5 h-5')}</span>
                <input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required
                  class="block w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 aria-[invalid=true]:border-rose-400"
                  placeholder="mis. asesi1">
              </div>
            </div>

            <div>
              <label for="password" class="block text-sm font-medium text-slate-700">Password</label>
              <div class="relative mt-1.5">
                <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">${icon('lock', 'w-5 h-5')}</span>
                <input id="password" name="password" type="password" autocomplete="current-password" required
                  class="block w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 aria-[invalid=true]:border-rose-400"
                  placeholder="••••••••">
                <button type="button" id="toggle-password" class="absolute inset-y-0 right-2 flex items-center px-1 text-slate-400 hover:text-slate-600" aria-label="Tampilkan password">${icon('eye', 'w-5 h-5')}</button>
              </div>
            </div>

            <button id="btn-login" type="submit" class="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-60">
              Masuk
            </button>
          </form>

          <details id="demo-panel" open class="group bg-white rounded-2xl border border-slate-200 shadow-sm">
            <summary class="list-none cursor-pointer select-none flex items-center justify-between gap-3 px-6 py-4">
              <span class="flex items-center gap-2">
                <span class="rounded-md bg-emerald-50 p-1.5 text-emerald-600">${icon('users', 'w-4 h-4')}</span>
                <span>
                  <span class="block text-sm font-semibold text-slate-900">Akun Demo Cepat</span>
                  <span class="block text-xs text-slate-500">Klik akun untuk mengisi form login otomatis</span>
                </span>
              </span>
              ${icon('chevronDown', 'w-4 h-4 text-slate-400 group-open:rotate-180 transition-transform')}
            </summary>
            <div class="px-6 pb-6 space-y-4 border-t border-slate-100 pt-4">${demoAccountsHtml()}</div>
          </details>
        </div>
      </section>
    </div>`;

  const form = root.querySelector('#login-form');
  const uInput = form.querySelector('#username');
  const pInput = form.querySelector('#password');
  const errorBox = form.querySelector('#login-error');
  const submitBtn = form.querySelector('#btn-login');

  const clearError = () => {
    errorBox.classList.add('hidden');
    uInput.removeAttribute('aria-invalid');
    pInput.removeAttribute('aria-invalid');
  };
  const showError = (message, fields = []) => {
    errorBox.innerHTML = `${icon('alert', 'w-5 h-5 shrink-0')}<span>${escapeHtml(message)}</span>`;
    errorBox.classList.remove('hidden');
    for (const f of fields) f.setAttribute('aria-invalid', 'true');
  };

  root.querySelector('#toggle-password').addEventListener('click', (e) => {
    const show = pInput.type === 'password';
    pInput.type = show ? 'text' : 'password';
    e.currentTarget.innerHTML = icon(show ? 'eyeOff' : 'eye', 'w-5 h-5');
    e.currentTarget.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
  });

  [uInput, pInput].forEach((el) => el.addEventListener('input', clearError));

  root.querySelectorAll('[data-demo-user]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uInput.value = btn.dataset.demoUser;
      pInput.value = btn.dataset.demoPass;
      clearError();
      root.querySelectorAll('.demo-account').forEach((b) => b.classList.remove('ring-2', 'ring-blue-500', 'border-blue-300'));
      btn.classList.add('ring-2', 'ring-blue-500', 'border-blue-300');
      submitBtn.focus();
    })
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearError();
    try {
      const user = login(uInput.value, pInput.value);
      onSuccess(user);
    } catch (err) {
      const fields = { EMPTY_USERNAME: [uInput], EMPTY_PASSWORD: [pInput] }[err.code] ?? [uInput, pInput];
      showError(err.message, fields);
      if (err.code === 'LOCKED') lockSubmit(submitBtn);
      (err.code === 'EMPTY_USERNAME' ? uInput : pInput).focus();
      if (err.code === 'INVALID_CREDENTIALS') pInput.select();
    }
  });

  if (getLoginLockRemaining() > 0) lockSubmit(submitBtn);
  uInput.focus();
}

function lockSubmit(btn) {
  const tick = () => {
    const ms = getLoginLockRemaining();
    if (ms <= 0 || !btn.isConnected) {
      btn.disabled = false;
      btn.textContent = 'Masuk';
      return;
    }
    btn.disabled = true;
    btn.textContent = `Coba lagi dalam ${Math.ceil(ms / 1000)} detik`;
    setTimeout(tick, 500);
  };
  tick();
}
