/**
 * asesi.js — Modul Asesi SIPKA.
 *
 * Fitur:
 * 1. Banner Status Pengajuan real-time (Belum Mengisi, Draft, Diajukan - Menunggu Penilaian,
 *    Dinilai 1/2 Asesor, Penilaian Selesai) + info 2 Asesor yang ditugaskan (hanya nama &
 *    status Menunggu/Selesai, tanpa membocorkan detail skor).
 * 2. Form Capaian Kinerja per kegiatan: deskripsi capaian, URL bukti dukung (validasi
 *    http:// atau https://), dan tombol Test/Buka Link.
 * 3. Aksi Simpan Draft (parsial diperbolehkan) & Kirim Pengajuan Penilaian (dengan modal
 *    konfirmasi; wajib semua kegiatan lengkap & sudah di-plotting 2 Asesor).
 * 4. Setelah DIAJUKAN, seluruh form otomatis terkunci (read-only).
 */
import { getTable, saveTable } from './csvStore.js';
import { assertRole, withRole } from './auth.js';
import { SUBMISSION_STATUS, getAsesiProgress, getRecapitulationData } from './selectors.js';
import {
  card,
  emptyState,
  escapeHtml,
  formatDateTime,
  icon,
  openModal,
  pageHeader,
  statCard,
  statusBadge,
  toast,
} from './ui.js';

const ROLE = 'asesi';

/* ------------------------------------------------------------------ */
/* Validasi & aksi data (terproteksi RBAC)                             */
/* ------------------------------------------------------------------ */

export class SubmissionValidationError extends Error {
  /**
   * @param {string} message
   * @param {{fieldErrors?: Record<string, {capaian?: string, link_bukti?: string}>, plotting?: boolean}} [meta]
   */
  constructor(message, { fieldErrors = {}, plotting = false } = {}) {
    super(message);
    this.name = 'SubmissionValidationError';
    this.fieldErrors = fieldErrors;
    this.plotting = plotting;
  }
}

/**
 * Validasi URL bukti dukung: wajib berformat http:// atau https:// dengan host valid.
 * Mengembalikan URL ternormalisasi jika valid, atau null jika tidak valid.
 */
export function validateEvidenceUrl(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  if (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost') return null;
  return parsed.href;
}

const URL_ERROR_MSG = 'Format URL tidak valid. Gunakan awalan http:// atau https:// (mis. https://drive.google.com/...).';

function normalizeItemMap(items) {
  const map = new Map();
  if (Array.isArray(items)) {
    for (const item of items) {
      if (item?.kegiatan_id) {
        map.set(String(item.kegiatan_id), {
          capaian: String(item.capaian ?? '').trim(),
          link_bukti: String(item.link_bukti ?? '').trim(),
        });
      }
    }
  }
  return map;
}

function validateItems(kegiatanList, itemMap, { requireAll }) {
  const fieldErrors = {};
  for (const k of kegiatanList) {
    const entry = itemMap.get(k.id) ?? { capaian: '', link_bukti: '' };
    const errs = {};

    if (requireAll && !entry.capaian) {
      errs.capaian = 'Deskripsi capaian kinerja wajib diisi.';
    }
    if (entry.link_bukti) {
      if (!validateEvidenceUrl(entry.link_bukti)) errs.link_bukti = URL_ERROR_MSG;
    } else if (requireAll) {
      errs.link_bukti = 'URL bukti dukung wajib diisi.';
    }

    if (errs.capaian || errs.link_bukti) fieldErrors[k.id] = errs;
  }
  return fieldErrors;
}

function persistAsesiSubmissions(userId, kegiatanList, itemMap, targetStatus) {
  const now = new Date().toISOString();
  const existing = getTable('submissions');
  const others = existing.filter((s) => s.asesi_id !== userId);
  const mineByKegiatan = new Map(
    existing.filter((s) => s.asesi_id === userId).map((s) => [s.kegiatan_id, s])
  );

  const nextMine = [];
  for (const k of kegiatanList) {
    const entry = itemMap.get(k.id) ?? { capaian: '', link_bukti: '' };
    if (targetStatus === SUBMISSION_STATUS.DRAFT && !entry.capaian && !entry.link_bukti) continue;

    const prev = mineByKegiatan.get(k.id);
    const unchanged =
      prev &&
      prev.capaian === entry.capaian &&
      prev.link_bukti === entry.link_bukti &&
      prev.status === targetStatus;

    nextMine.push({
      id: prev?.id ?? '',
      asesi_id: userId,
      kegiatan_id: k.id,
      capaian: entry.capaian,
      link_bukti: entry.link_bukti,
      status: targetStatus,
      updated_at: unchanged ? prev.updated_at : now,
    });
  }

  saveTable('submissions', [...others, ...nextMine]);
  return { count: nextMine.length, updatedAt: now };
}

export const asesiActions = {
  /**
   * Validasi pra-pengajuan (tanpa menulis ke storage) untuk dipakai sebelum modal konfirmasi.
   */
  validateBeforeSubmit: withRole(ROLE, (items) => {
    const user = assertRole(ROLE);
    const progress = getAsesiProgress(user.id);
    if (progress.sub.status === SUBMISSION_STATUS.SUBMITTED) {
      throw new SubmissionValidationError('Pengajuan Anda sudah berstatus DIAJUKAN dan terkunci.');
    }
    if (!progress.isPlotted) {
      throw new SubmissionValidationError(
        'Pengajuan belum dapat dikirim karena Admin belum menetapkan 2 Asesor untuk akun Anda.',
        { plotting: true }
      );
    }

    const kegiatan = getTable('kegiatan');
    if (!kegiatan.length) {
      throw new SubmissionValidationError('Belum ada daftar kegiatan penilaian yang tersedia.');
    }

    const itemMap = normalizeItemMap(items);
    const fieldErrors = validateItems(kegiatan, itemMap, { requireAll: true });
    const errCount = Object.keys(fieldErrors).length;
    if (errCount > 0) {
      throw new SubmissionValidationError(
        `Masih terdapat ${errCount} kegiatan yang belum lengkap atau memiliki URL bukti dukung tidak valid. Periksa bagian yang ditandai merah.`,
        { fieldErrors }
      );
    }
    return { kegiatan, itemMap, progress };
  }),

  /** Simpan Draft (boleh terisi sebagian; URL yang diisi tetap divalidasi). */
  saveDraft: withRole(ROLE, (items) => {
    const user = assertRole(ROLE);
    const progress = getAsesiProgress(user.id);
    if (progress.sub.status === SUBMISSION_STATUS.SUBMITTED) {
      throw new SubmissionValidationError('Pengajuan sudah berstatus DIAJUKAN dan terkunci. Data tidak dapat diubah.');
    }

    const kegiatan = getTable('kegiatan');
    const itemMap = normalizeItemMap(items);
    const fieldErrors = validateItems(kegiatan, itemMap, { requireAll: false });
    const errCount = Object.keys(fieldErrors).length;
    if (errCount > 0) {
      throw new SubmissionValidationError(
        `Terdapat ${errCount} URL bukti dukung yang tidak valid. Perbaiki format URL (http:// atau https://) sebelum menyimpan draft.`,
        { fieldErrors }
      );
    }

    const result = persistAsesiSubmissions(user.id, kegiatan, itemMap, SUBMISSION_STATUS.DRAFT);
    return { savedCount: result.count, totalKegiatan: kegiatan.length, updatedAt: result.updatedAt };
  }),

  /** Kirim Pengajuan Penilaian: ubah status menjadi DIAJUKAN dan kunci form. */
  submitPengajuan: withRole(ROLE, (items) => {
    const user = assertRole(ROLE);
    const { kegiatan, itemMap } = asesiActions.validateBeforeSubmit(items);
    const result = persistAsesiSubmissions(user.id, kegiatan, itemMap, SUBMISSION_STATUS.SUBMITTED);
    return { submittedCount: result.count, updatedAt: result.updatedAt };
  }),
};

/* ------------------------------------------------------------------ */
/* Komponen tampilan                                                   */
/* ------------------------------------------------------------------ */

const BANNER_TONES = {
  slate: {
    wrap: 'border-slate-200 bg-white',
    pill: 'bg-slate-100 text-slate-700 ring-slate-500/20',
    iconBg: 'bg-slate-100 text-slate-600',
    iconName: 'document',
  },
  amber: {
    wrap: 'border-amber-200 bg-amber-50/50',
    pill: 'bg-amber-100 text-amber-800 ring-amber-600/20',
    iconBg: 'bg-amber-100 text-amber-700',
    iconName: 'pencil',
  },
  blue: {
    wrap: 'border-blue-200 bg-blue-50/50',
    pill: 'bg-blue-100 text-blue-800 ring-blue-600/20',
    iconBg: 'bg-blue-100 text-blue-700',
    iconName: 'clipboard',
  },
  emerald: {
    wrap: 'border-emerald-200 bg-emerald-50/60',
    pill: 'bg-emerald-100 text-emerald-800 ring-emerald-600/20',
    iconBg: 'bg-emerald-100 text-emerald-700',
    iconName: 'check',
  },
};

function renderStatusAndAsesorBanner(progress) {
  const { stage, isPlotted, asesorEntries, sub } = progress;
  const tone = BANNER_TONES[stage.tone] ?? BANNER_TONES.slate;
  const isSubmitted = sub.status === SUBMISSION_STATUS.SUBMITTED;

  return `
    <section class="rounded-xl border ${tone.wrap} shadow-sm p-5 mb-6" data-testid="asesi-status-banner">
      <div class="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div class="flex items-start gap-3.5 min-w-0">
          <div class="rounded-xl p-2.5 shrink-0 ${tone.iconBg}">${icon(tone.iconName, 'w-6 h-6')}</div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <p class="text-xs font-semibold uppercase tracking-wider text-slate-500">Status Pengajuan</p>
              <span class="inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${tone.pill}" data-testid="asesi-progress-label">${escapeHtml(stage.label)}</span>
              ${isSubmitted ? statusBadge('DIAJUKAN') : ''}
            </div>
            <p class="mt-1.5 text-sm text-slate-700 leading-relaxed">${escapeHtml(stage.description)}</p>
            ${
              sub.latestUpdatedAt
                ? `<p class="mt-1 text-xs text-slate-500">Pembaruan terakhir: ${escapeHtml(formatDateTime(sub.latestUpdatedAt))}</p>`
                : ''
            }
          </div>
        </div>

        <div class="lg:w-[24rem] shrink-0 rounded-xl border border-slate-200/80 bg-white p-4" data-testid="asesi-asesor-panel">
          <div class="flex items-center justify-between gap-2 mb-2.5">
            <p class="text-xs font-semibold uppercase tracking-wider text-slate-500">Tim Asesor Penilai</p>
            ${isPlotted ? statusBadge('TERPLOTTING') : statusBadge('BELUM DIPLOTTING')}
          </div>
          ${
            isPlotted
              ? `<ul class="space-y-2">
                  ${asesorEntries
                    .map(
                      (a) => `
                    <li class="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                      <div class="min-w-0">
                        <p class="text-[11px] font-medium text-slate-400">${escapeHtml(a.slot)}</p>
                        <p class="text-sm font-medium text-slate-800 truncate">${escapeHtml(a.nama)}</p>
                      </div>
                      <span class="shrink-0">${statusBadge(a.progressLabel)}</span>
                    </li>`
                    )
                    .join('')}
                </ul>`
              : `<div class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800 flex items-start gap-2">
                  ${icon('alert', 'w-4 h-4 shrink-0 mt-0.5')}
                  <span>Admin belum menetapkan 2 Asesor untuk akun Anda.</span>
                </div>`
          }
        </div>
      </div>

      ${
        !isPlotted
          ? `<div class="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status" data-testid="unplotted-banner">
              ${icon('info', 'w-5 h-5 shrink-0 text-amber-600 mt-0.5')}
              <div>
                <p class="font-semibold">Menunggu Penetapan 2 Asesor oleh Admin</p>
                <p class="text-xs text-amber-800 mt-0.5">Anda tetap dapat mengisi capaian kinerja dan menyimpannya sebagai <strong>Draft</strong>. Tombol <strong>Kirim Pengajuan Penilaian</strong> akan aktif setelah Admin menetapkan 2 Asesor berbeda untuk akun Anda.</p>
              </div>
            </div>`
          : ''
      }
    </section>`;
}

function renderCapaianFormSection(kegiatan, progress) {
  const { sub, isPlotted } = progress;
  const isLocked = sub.status === SUBMISSION_STATUS.SUBMITTED;
  const byKegiatan = new Map(sub.rows.map((r) => [r.kegiatan_id, r]));
  const totalNilaiMaks = kegiatan.reduce((sum, k) => sum + (Number(k.nilai_maks) || 0), 0);

  if (!kegiatan.length) {
    return card('Form Capaian Kinerja per Kegiatan', emptyState('Belum ada kegiatan penilaian yang ditetapkan Admin.'));
  }

  const lockBanner = isLocked
    ? `<div class="mb-5 flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3.5 text-sm text-blue-900" data-testid="form-locked-banner">
        ${icon('lock', 'w-5 h-5 shrink-0 text-blue-600 mt-0.5')}
        <div>
          <p class="font-semibold">Formulir Terkunci (Read-Only)</p>
          <p class="text-xs text-blue-800 mt-0.5">Pengajuan penilaian kinerja Anda sudah berstatus <strong>DIAJUKAN</strong> sehingga tidak dapat diubah selama proses pemeriksaan Asesor. Anda tetap dapat membuka tautan bukti dukung untuk melihat berkas yang diajukan.</p>
        </div>
      </div>`
    : `<div class="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
        <span>Isi <strong>Deskripsi Capaian Kinerja</strong> dan <strong>URL Bukti Dukung</strong> (diawali <code class="font-mono text-slate-800">http://</code> atau <code class="font-mono text-slate-800">https://</code>) untuk seluruh kegiatan.</span>
        <span class="font-medium text-slate-800" data-testid="live-completeness">${sub.complete}/${kegiatan.length} kegiatan lengkap</span>
      </div>`;

  const itemsHtml = kegiatan
    .map((k, idx) => {
      const s = byKegiatan.get(k.id);
      const capaianVal = s?.capaian ?? '';
      const linkVal = s?.link_bukti ?? '';
      const isRowComplete = Boolean(capaianVal.trim() && validateEvidenceUrl(linkVal));

      return `
        <article class="rounded-xl border border-slate-200 bg-white p-5 transition-colors" data-kegiatan-card="${escapeHtml(k.id)}">
          <div class="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-slate-100">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">${idx + 1}</span>
                <span class="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">${escapeHtml(k.kode)}</span>
                <h3 class="text-base font-semibold text-slate-900">${escapeHtml(k.nama_kegiatan)}</h3>
              </div>
              <p class="mt-1.5 text-xs text-slate-500 leading-relaxed">${escapeHtml(k.deskripsi)}</p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="rounded-md bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-600/20">Nilai Maks: ${escapeHtml(k.nilai_maks)}</span>
              <span data-row-state="${escapeHtml(k.id)}" class="rounded-md px-2 py-1 text-[11px] font-medium ring-1 ring-inset ${
                isRowComplete
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
                  : 'bg-slate-100 text-slate-500 ring-slate-500/20'
              }">${isRowComplete ? 'Lengkap' : 'Belum lengkap'}</span>
            </div>
          </div>

          <div class="mt-4 space-y-4">
            <div>
              <label for="capaian-${escapeHtml(k.id)}" class="block text-sm font-medium text-slate-700">
                Deskripsi Capaian Kinerja ${!isLocked ? '<span class="text-rose-500">*</span>' : ''}
              </label>
              <textarea id="capaian-${escapeHtml(k.id)}" name="capaian" data-field="capaian" data-kegiatan-id="${escapeHtml(k.id)}" rows="3"
                ${isLocked ? 'readonly disabled' : ''}
                placeholder="Uraikan realisasi kegiatan, volume/jumlah berkas yang diselesaikan, serta periode pelaksanaan…"
                class="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:bg-slate-50 disabled:text-slate-600 disabled:cursor-not-allowed">${escapeHtml(capaianVal)}</textarea>
              <p class="mt-1 text-xs text-rose-600 hidden" role="alert" data-err-capaian="${escapeHtml(k.id)}"></p>
            </div>

            <div>
              <label for="link-${escapeHtml(k.id)}" class="block text-sm font-medium text-slate-700">
                URL Bukti Dukung ${!isLocked ? '<span class="text-rose-500">*</span>' : ''}
              </label>
              <div class="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <div class="relative flex-1">
                  <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">${icon('link', 'w-4 h-4')}</span>
                  <input id="link-${escapeHtml(k.id)}" name="link_bukti" type="url" data-field="link_bukti" data-kegiatan-id="${escapeHtml(k.id)}"
                    value="${escapeHtml(linkVal)}"
                    ${isLocked ? 'readonly disabled' : ''}
                    placeholder="https://drive.google.com/drive/folders/..."
                    class="block w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:bg-slate-50 disabled:text-slate-600 disabled:cursor-not-allowed">
                </div>
                <button type="button" data-test-link="${escapeHtml(k.id)}"
                  class="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-700 hover:border-blue-300 transition-colors">
                  ${icon('externalLink', 'w-4 h-4')}<span>${isLocked ? 'Buka Link' : 'Test / Buka Link'}</span>
                </button>
              </div>
              <p class="mt-1 text-xs text-rose-600 hidden" role="alert" data-err-link="${escapeHtml(k.id)}"></p>
            </div>
          </div>

          ${
            s?.updated_at
              ? `<p class="mt-3 text-[11px] text-slate-400">Terakhir disimpan: ${escapeHtml(formatDateTime(s.updated_at))}</p>`
              : ''
          }
        </article>`;
    })
    .join('');

  const actionBar = isLocked
    ? `<div class="mt-6 flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
        <div class="flex items-center gap-2 text-sm text-slate-700">
          ${icon('lock', 'w-4 h-4 text-blue-600')}
          <span>Pengajuan terkunci dengan status <strong>DIAJUKAN</strong> (${kegiatan.length} kegiatan · total bobot ${totalNilaiMaks}).</span>
        </div>
        ${statusBadge('DIAJUKAN')}
      </div>`
    : `<div class="mt-6 sticky bottom-4 z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 bg-white/95 backdrop-blur px-5 py-4 shadow-lg">
        <div class="text-xs text-slate-600">
          <p class="font-medium text-slate-800">Simpan perubahan secara berkala sebagai Draft.</p>
          <p class="mt-0.5">${
            isPlotted
              ? 'Pastikan seluruh kegiatan lengkap sebelum mengirim pengajuan penilaian.'
              : 'Pengajuan penilaian baru dapat dikirim setelah Admin menetapkan 2 Asesor.'
          }</p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5 shrink-0">
          <button type="button" id="btn-save-draft"
            class="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400">
            ${icon('document', 'w-4 h-4')}Simpan Draft
          </button>
          <button type="button" id="btn-submit-pengajuan" ${!isPlotted ? 'disabled title="Admin belum menetapkan 2 Asesor"' : ''}
            class="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${
              isPlotted
                ? 'bg-blue-600 hover:bg-blue-700'
                : 'bg-slate-300 text-slate-500 cursor-not-allowed'
            }">
            ${icon('send', 'w-4 h-4')}Kirim Pengajuan Penilaian
          </button>
        </div>
      </div>`;

  return card(
    'Form Capaian Kinerja per Kegiatan',
    `${lockBanner}
     <form id="asesi-capaian-form" novalidate class="space-y-4">
       ${itemsHtml}
       ${actionBar}
     </form>`,
    {
      subtitle: `${kegiatan.length} butir kegiatan · Total nilai maksimal ${totalNilaiMaks} poin`,
      actions: statusBadge(sub.status),
    }
  );
}

function bindCapaianForm(view, kegiatan, onMutated) {
  const form = view.querySelector('#asesi-capaian-form');
  if (!form) return;

  const collectItems = () =>
    kegiatan.map((k) => ({
      kegiatan_id: k.id,
      capaian: form.querySelector(`[data-field="capaian"][data-kegiatan-id="${k.id}"]`)?.value ?? '',
      link_bukti: form.querySelector(`[data-field="link_bukti"][data-kegiatan-id="${k.id}"]`)?.value ?? '',
    }));

  const setFieldError = (kegiatanId, field, message) => {
    const input = form.querySelector(`[data-field="${field}"][data-kegiatan-id="${kegiatanId}"]`);
    const errEl = form.querySelector(
      field === 'capaian' ? `[data-err-capaian="${kegiatanId}"]` : `[data-err-link="${kegiatanId}"]`
    );
    if (!input || !errEl) return;
    if (message) {
      input.classList.add('border-rose-400', 'ring-2', 'ring-rose-500/20');
      input.setAttribute('aria-invalid', 'true');
      errEl.textContent = message;
      errEl.classList.remove('hidden');
    } else {
      input.classList.remove('border-rose-400', 'ring-2', 'ring-rose-500/20');
      input.removeAttribute('aria-invalid');
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
  };

  const clearAllErrors = () => {
    for (const k of kegiatan) {
      setFieldError(k.id, 'capaian', '');
      setFieldError(k.id, 'link_bukti', '');
    }
  };

  const applyFieldErrors = (fieldErrors) => {
    let firstEl = null;
    for (const [kId, errs] of Object.entries(fieldErrors ?? {})) {
      if (errs.capaian) {
        setFieldError(kId, 'capaian', errs.capaian);
        firstEl ??= form.querySelector(`[data-field="capaian"][data-kegiatan-id="${kId}"]`);
      }
      if (errs.link_bukti) {
        setFieldError(kId, 'link_bukti', errs.link_bukti);
        firstEl ??= form.querySelector(`[data-field="link_bukti"][data-kegiatan-id="${kId}"]`);
      }
    }
    if (firstEl) {
      firstEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      firstEl.focus();
    }
  };

  const updateCompleteness = () => {
    let complete = 0;
    for (const k of kegiatan) {
      const cap = form.querySelector(`[data-field="capaian"][data-kegiatan-id="${k.id}"]`)?.value.trim() ?? '';
      const lnk = form.querySelector(`[data-field="link_bukti"][data-kegiatan-id="${k.id}"]`)?.value.trim() ?? '';
      const ok = Boolean(cap && validateEvidenceUrl(lnk));
      if (ok) complete++;
      const pill = form.querySelector(`[data-row-state="${k.id}"]`);
      if (pill) {
        pill.textContent = ok ? 'Lengkap' : 'Belum lengkap';
        pill.className = `rounded-md px-2 py-1 text-[11px] font-medium ring-1 ring-inset ${
          ok
            ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
            : 'bg-slate-100 text-slate-500 ring-slate-500/20'
        }`;
      }
    }
    const badge = view.querySelector('[data-testid="live-completeness"]');
    if (badge) badge.textContent = `${complete}/${kegiatan.length} kegiatan lengkap`;
  };

  // Bersihkan error saat pengguna mengetik ulang + perbarui indikator kelengkapan live
  form.querySelectorAll('[data-field]').forEach((el) =>
    el.addEventListener('input', () => {
      setFieldError(el.dataset.kegiatanId, el.dataset.field, '');
      updateCompleteness();
    })
  );

  // Tombol Test / Buka Link per kegiatan
  form.querySelectorAll('[data-test-link]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const kId = btn.dataset.testLink;
      const input = form.querySelector(`[data-field="link_bukti"][data-kegiatan-id="${kId}"]`);
      const raw = input?.value.trim() ?? '';
      if (!raw) {
        setFieldError(kId, 'link_bukti', 'Masukkan URL bukti dukung terlebih dahulu.');
        toast('Masukkan URL bukti dukung terlebih dahulu.', 'warning');
        input?.focus();
        return;
      }
      const valid = validateEvidenceUrl(raw);
      if (!valid) {
        setFieldError(kId, 'link_bukti', URL_ERROR_MSG);
        toast(URL_ERROR_MSG, 'error');
        input?.focus();
        return;
      }
      setFieldError(kId, 'link_bukti', '');
      window.open(valid, '_blank', 'noopener,noreferrer');
    })
  );

  // Tombol Simpan Draft
  form.querySelector('#btn-save-draft')?.addEventListener('click', () => {
    clearAllErrors();
    try {
      const res = asesiActions.saveDraft(collectItems());
      toast(
        res.savedCount > 0
          ? `Draft berhasil disimpan (${res.savedCount}/${res.totalKegiatan} kegiatan terisi).`
          : 'Draft kosong disimpan.',
        'success'
      );
      onMutated();
    } catch (err) {
      if (err instanceof SubmissionValidationError) applyFieldErrors(err.fieldErrors);
      toast(err.message, 'error');
    }
  });

  // Tombol Kirim Pengajuan Penilaian (validasi dulu -> modal konfirmasi -> simpan DIAJUKAN)
  form.querySelector('#btn-submit-pengajuan')?.addEventListener('click', () => {
    clearAllErrors();
    const items = collectItems();
    let validated;
    try {
      validated = asesiActions.validateBeforeSubmit(items);
    } catch (err) {
      if (err instanceof SubmissionValidationError) applyFieldErrors(err.fieldErrors);
      toast(err.message, 'error');
      return;
    }

    const { progress } = validated;
    const totalNilai = kegiatan.reduce((s, k) => s + (Number(k.nilai_maks) || 0), 0);

    openModal({
      title: 'Konfirmasi Kirim Pengajuan Penilaian',
      subtitle: 'Periksa kembali kelengkapan sebelum mengunci formulir.',
      bodyHtml: `
        <div class="space-y-4 text-sm text-slate-700">
          <p>Anda akan mengirimkan pengajuan penilaian kinerja untuk <strong>${kegiatan.length} kegiatan</strong> (total bobot nilai maksimal <strong>${totalNilai}</strong> poin) kepada tim asesor berikut:</p>
          <ul class="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
            ${progress.asesorEntries
              .map(
                (a) =>
                  `<li class="flex items-center justify-between text-xs"><span class="text-slate-500">${escapeHtml(a.slot)}</span><span class="font-medium text-slate-900">${escapeHtml(a.nama)}</span></li>`
              )
              .join('')}
          </ul>
          <div class="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            ${icon('lock', 'w-4 h-4 shrink-0 text-amber-600 mt-0.5')}
            <span>Setelah dikirim, status berubah menjadi <strong>DIAJUKAN</strong> dan seluruh capaian serta tautan bukti akan <strong>terkunci (read-only)</strong> selama proses penilaian oleh Asesor.</span>
          </div>
          <div class="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" data-modal-close class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Batal</button>
            <button type="button" id="btn-confirm-submit" class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
              ${icon('send', 'w-4 h-4')}Ya, Kirim Pengajuan
            </button>
          </div>
        </div>`,
      onMount(modalEl, close) {
        modalEl.querySelector('#btn-confirm-submit').addEventListener('click', () => {
          try {
            asesiActions.submitPengajuan(items);
            close();
            toast('Pengajuan penilaian kinerja berhasil dikirim! Formulir kini terkunci.', 'success');
            onMutated();
          } catch (err) {
            close();
            if (err instanceof SubmissionValidationError) applyFieldErrors(err.fieldErrors);
            toast(err.message, 'error');
          }
        });
      },
    });
  });
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

export function renderAsesiDashboard(view) {
  const user = assertRole(ROLE);
  const progress = getAsesiProgress(user.id);
  const kegiatan = getTable('kegiatan');
  const { sub, isPlotted, doneAsesorCount } = progress;

  view.innerHTML = `
    ${pageHeader(`Selamat datang, ${user.nama}`, 'Pantau status penilaian, isi capaian kinerja, dan ajukan penilaian kinerja Anda.')}
    ${renderStatusAndAsesorBanner(progress)}
    <div class="grid gap-4 sm:grid-cols-3 mb-6">
      ${statCard({
        label: 'Status Pengajuan',
        value: sub.status,
        hint: progress.stage.label,
        iconName: 'document',
        tone: sub.status === SUBMISSION_STATUS.SUBMITTED ? 'blue' : sub.status === SUBMISSION_STATUS.DRAFT ? 'amber' : 'slate',
      })}
      ${statCard({
        label: 'Kegiatan Lengkap',
        value: `${sub.complete}/${sub.total}`,
        hint: `${sub.filled} capaian terisi`,
        iconName: 'list',
        tone: sub.complete === sub.total && sub.total > 0 ? 'emerald' : 'slate',
      })}
      ${statCard({
        label: 'Progres Asesor',
        value: isPlotted ? `${doneAsesorCount}/2 selesai` : 'Belum di-plotting',
        hint: isPlotted ? 'Penilaian independen' : 'Menunggu penetapan Admin',
        iconName: 'clipboard',
        tone: doneAsesorCount === 2 ? 'emerald' : 'blue',
      })}
    </div>
    ${renderCapaianFormSection(kegiatan, progress)}`;

  bindCapaianForm(view, kegiatan, () => renderAsesiDashboard(view));
}

export function renderAsesiCapaian(view) {
  const user = assertRole(ROLE);
  const progress = getAsesiProgress(user.id);
  const kegiatan = getTable('kegiatan');

  view.innerHTML = `
    ${pageHeader('Capaian Kegiatan', 'Lengkapi deskripsi capaian kinerja dan URL bukti dukung untuk setiap butir kegiatan.')}
    ${renderStatusAndAsesorBanner(progress)}
    ${renderCapaianFormSection(kegiatan, progress)}`;

  bindCapaianForm(view, kegiatan, () => renderAsesiCapaian(view));
}

/**
 * Halaman Hasil Penilaian Asesi:
 * - Selama penilaian belum tuntas 2/2, skor TIDAK dibocorkan (menjaga independensi).
 * - Setelah kedua asesor berstatus SELESAI, menampilkan Nilai Akhir rata-rata & umpan balik.
 */
export function renderAsesiHasil(view) {
  const user = assertRole(ROLE);
  const progress = getAsesiProgress(user.id);
  const recap = getRecapitulationData();
  const mine = recap.rows.find((r) => r.asesi.id === user.id);

  if (!mine || !mine.isComplete) {
    view.innerHTML = `
      ${pageHeader('Hasil Penilaian', 'Rekapitulasi nilai akhir dan catatan umpan balik setelah kedua asesor menyelesaikan penilaian.')}
      ${renderStatusAndAsesorBanner(progress)}
      ${card(
        'Hasil Penilaian Belum Tersedia',
        `<div class="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-sm text-blue-900">
          ${icon('shield', 'w-5 h-5 shrink-0 text-blue-600 mt-0.5')}
          <div>
            <p class="font-semibold">Menunggu Kedua Asesor Menyelesaikan Penilaian</p>
            <p class="text-xs text-blue-800 mt-1">Untuk menjaga objektivitas dan independensi penilaian, skor akhir serta catatan pemeriksaan baru akan ditampilkan secara otomatis setelah <strong>Asesor 1</strong> dan <strong>Asesor 2</strong> sama-sama berstatus <strong>Selesai</strong>.</p>
          </div>
        </div>`
      )}`;
    return;
  }

  const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));
  const pct = mine.averagePercent !== null ? `${mine.averagePercent.toFixed(1).replace('.', ',')}%` : '-';

  view.innerHTML = `
    ${pageHeader('Hasil Penilaian', 'Penilaian kinerja Anda telah tuntas dinilai oleh kedua asesor secara independen.')}
    ${renderStatusAndAsesorBanner(progress)}

    <div class="grid gap-4 sm:grid-cols-3 mb-6">
      ${statCard({ label: 'Nilai Akhir (Rata-Rata)', value: `${fmt(mine.averageScore)} / ${fmt(recap.maxScore)}`, hint: `${pct} · ${mine.grade.label}`, iconName: 'chart', tone: 'emerald' })}
      ${statCard({ label: `Skor Asesor 1`, value: `${fmt(mine.asesor1.score)} / ${fmt(recap.maxScore)}`, hint: mine.asesor1.nama, iconName: 'check', tone: 'blue' })}
      ${statCard({ label: `Skor Asesor 2`, value: `${fmt(mine.asesor2.score)} / ${fmt(recap.maxScore)}`, hint: mine.asesor2.nama, iconName: 'check', tone: 'blue' })}
    </div>

    ${card(
      'Rincian Skor & Umpan Balik per Kegiatan',
      `<div class="overflow-x-auto -mx-5">
        <table class="min-w-full text-sm">
          <thead class="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3">Kegiatan</th>
              <th class="px-5 py-3">Asesor 1</th>
              <th class="px-5 py-3">Asesor 2</th>
              <th class="px-5 py-3 text-right">Rata-Rata</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${mine.details
              .map(
                ({ kegiatan: k, a1Row, a2Row, avgItem }) => `
              <tr class="align-top">
                <td class="px-5 py-3.5">
                  <span class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700">${escapeHtml(k.kode)}</span>
                  <p class="font-medium text-slate-900 mt-1">${escapeHtml(k.nama_kegiatan)}</p>
                  <p class="text-xs text-slate-400">Nilai maks: ${escapeHtml(k.nilai_maks)}</p>
                </td>
                <td class="px-5 py-3.5">
                  <p class="font-semibold text-slate-900 tabular-nums">${escapeHtml(a1Row?.nilai ?? '-')} / ${escapeHtml(k.nilai_maks)}</p>
                  <p class="text-xs text-slate-600 mt-1 whitespace-pre-line">${a1Row?.catatan ? escapeHtml(a1Row.catatan) : '<em class="text-slate-400">Tanpa catatan</em>'}</p>
                </td>
                <td class="px-5 py-3.5">
                  <p class="font-semibold text-slate-900 tabular-nums">${escapeHtml(a2Row?.nilai ?? '-')} / ${escapeHtml(k.nilai_maks)}</p>
                  <p class="text-xs text-slate-600 mt-1 whitespace-pre-line">${a2Row?.catatan ? escapeHtml(a2Row.catatan) : '<em class="text-slate-400">Tanpa catatan</em>'}</p>
                </td>
                <td class="px-5 py-3.5 text-right font-bold text-emerald-700 tabular-nums">${avgItem !== null ? escapeHtml(fmt(avgItem)) : '—'}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`,
      { subtitle: 'Nilai akhir merupakan rata-rata skor Asesor 1 dan Asesor 2.' }
    )}`;
}
