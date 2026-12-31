/**
 * asesor.js — Modul Asesor SIPKA (Penilaian Independen).
 *
 * Prinsip isolasi ketat:
 *  - Hanya mengambil Asesi di mana `plotting.asesor_1_id === currentUser.id || plotting.asesor_2_id === currentUser.id`.
 *  - Hanya membaca dan menulis baris `assessments.csv` milik `currentUser.id`.
 *    Nilai, catatan, dan status milik Asesor pasangan TIDAK PERNAH diakses atau ditampilkan.
 *  - Penilaian hanya diizinkan bila pengajuan Asesi berstatus `DIAJUKAN`.
 *  - Setiap skor divalidasi ketat: `0 <= nilai <= kegiatan.nilai_maks`.
 */
import { getTable, saveTable } from './csvStore.js';
import { AccessDeniedError, assertRole, withRole } from './auth.js';
import {
  ASSESSMENT_STATUS,
  SUBMISSION_STATUS,
  getUserMap,
  getSubmissionSummary,
  getAssessmentSummary,
} from './selectors.js';
import {
  card,
  emptyState,
  escapeHtml,
  formatDateTime,
  icon,
  openModal,
  pageHeader,
  safeUrl,
  statCard,
  statusBadge,
  toast,
} from './ui.js';

const ROLE = 'asesor';

/* ------------------------------------------------------------------ */
/* Error & helper validasi / kalkulasi                                 */
/* ------------------------------------------------------------------ */

export class AssessmentValidationError extends Error {
  /**
   * @param {string} message
   * @param {{fieldErrors?: Record<string, string>}} [meta]
   */
  constructor(message, { fieldErrors = {} } = {}) {
    super(message);
    this.name = 'AssessmentValidationError';
    this.fieldErrors = fieldErrors;
  }
}

const ASSESSMENT_LABEL = {
  [ASSESSMENT_STATUS.NONE]: 'Belum Dinilai',
  [ASSESSMENT_STATUS.DRAFT]: 'Draft Penilaian',
  [ASSESSMENT_STATUS.DONE]: 'Selesai',
};

const formatScore = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));

function formatPercent(score, maxScore) {
  if (!maxScore || maxScore <= 0) return '0%';
  const pct = (score / maxScore) * 100;
  return `${pct.toFixed(1).replace('.', ',')}%`;
}

function scoreGrade(score, maxScore) {
  if (!maxScore) return { label: '-', cls: 'bg-slate-100 text-slate-600 ring-slate-500/20' };
  const pct = (score / maxScore) * 100;
  if (pct >= 90) return { label: 'Sangat Baik', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' };
  if (pct >= 75) return { label: 'Baik', cls: 'bg-blue-50 text-blue-700 ring-blue-600/20' };
  if (pct >= 60) return { label: 'Cukup', cls: 'bg-amber-50 text-amber-700 ring-amber-600/20' };
  return { label: 'Perlu Pembinaan', cls: 'bg-rose-50 text-rose-700 ring-rose-600/20' };
}

/**
 * Validasi skor satu kegiatan: wajib angka 0 <= nilai <= nilaiMaks.
 * Mengembalikan `{ ok: true, value: number|null }` atau `{ ok: false, message: string }`.
 */
export function validateScoreInput(rawValue, nilaiMaks, { required = false } = {}) {
  const max = Number(nilaiMaks);
  const str = String(rawValue ?? '').trim();
  if (str === '') {
    return required ? { ok: false, message: `Nilai wajib diisi (0–${formatScore(max)}).` } : { ok: true, value: null };
  }
  const num = Number(str);
  if (!Number.isFinite(num)) {
    return { ok: false, message: 'Nilai harus berupa angka yang valid.' };
  }
  if (num < 0) {
    return { ok: false, message: 'Nilai tidak boleh kurang dari 0.' };
  }
  if (num > max) {
    return { ok: false, message: `Nilai melebihi batas maksimal (${formatScore(max)}). Masukkan angka 0–${formatScore(max)}.` };
  }
  return { ok: true, value: num };
}

/** Hitung ringkasan skor real-time dari daftar input kegiatan. */
export function computeScoreTotals(kegiatanList, itemMap) {
  let totalScore = 0;
  let maxScore = 0;
  let scoredCount = 0;
  let invalidCount = 0;

  for (const k of kegiatanList) {
    const max = Number(k.nilai_maks) || 0;
    maxScore += max;
    const raw = itemMap.get(k.id)?.nilai ?? '';
    const check = validateScoreInput(raw, max, { required: false });
    if (!check.ok) {
      invalidCount++;
    } else if (check.value !== null) {
      totalScore += check.value;
      scoredCount++;
    }
  }
  const percentage = maxScore > 0 ? (totalScore / maxScore) * 100 : 0;
  return { totalScore, maxScore, scoredCount, totalKegiatan: kegiatanList.length, invalidCount, percentage };
}

/* ------------------------------------------------------------------ */
/* Isolasi & mutasi data (terproteksi RBAC)                            */
/* ------------------------------------------------------------------ */

/** Ambil plotting milik asesor ini saja untuk asesi tertentu; tolak jika bukan tugasnya. */
function requireAssignedPlot(asesorId, asesiId) {
  const plot = getTable('plotting').find(
    (p) => p.asesi_id === asesiId && (p.asesor_1_id === asesorId || p.asesor_2_id === asesorId)
  );
  if (!plot) {
    throw new AccessDeniedError('Anda tidak ditugaskan untuk menilai asesi tersebut.', 'FORBIDDEN');
  }
  return plot;
}

function normalizeAssessmentMap(items) {
  const map = new Map();
  if (Array.isArray(items)) {
    for (const item of items) {
      if (item?.kegiatan_id) {
        map.set(String(item.kegiatan_id), {
          nilai: String(item.nilai ?? '').trim(),
          catatan: String(item.catatan ?? '').trim(),
        });
      }
    }
  }
  return map;
}

function persistMyAssessments(asesorId, asesiId, kegiatanList, itemMap, targetStatus) {
  const now = new Date().toISOString();
  const all = getTable('assessments');
  // Pertahankan 100% baris milik asesor lain / asesi lain tanpa disentuh.
  const others = all.filter((a) => !(a.asesi_id === asesiId && a.asesor_id === asesorId));
  const mineByKegiatan = new Map(
    all.filter((a) => a.asesi_id === asesiId && a.asesor_id === asesorId).map((a) => [a.kegiatan_id, a])
  );

  const nextMine = [];
  for (const k of kegiatanList) {
    const entry = itemMap.get(k.id) ?? { nilai: '', catatan: '' };
    if (targetStatus === ASSESSMENT_STATUS.DRAFT && entry.nilai === '' && entry.catatan === '') continue;

    const prev = mineByKegiatan.get(k.id);
    const cleanNilai = entry.nilai === '' ? '' : formatScore(Number(entry.nilai));
    const unchanged =
      prev &&
      prev.nilai === cleanNilai &&
      prev.catatan === entry.catatan &&
      prev.status === targetStatus;

    nextMine.push({
      id: prev?.id ?? '',
      asesi_id: asesiId,
      asesor_id: asesorId,
      kegiatan_id: k.id,
      nilai: cleanNilai,
      catatan: entry.catatan,
      status: targetStatus,
      updated_at: unchanged ? prev.updated_at : now,
    });
  }

  saveTable('assessments', [...others, ...nextMine]);
  return { count: nextMine.length, updatedAt: now };
}

export const asesorActions = {
  /** Daftar asesi yang HANYA ditugaskan ke asesor login + progres penilaian milik asesor ini saja. */
  getAssignedAsesiList: withRole(ROLE, () => {
    const user = assertRole(ROLE);
    const users = getUserMap();
    const kegiatan = getTable('kegiatan');
    const maxScore = kegiatan.reduce((s, k) => s + (Number(k.nilai_maks) || 0), 0);

    // ISOLASI KETAT: hanya plotting di mana asesor login adalah asesor_1 atau asesor_2.
    const plots = getTable('plotting').filter((p) => p.asesor_1_id === user.id || p.asesor_2_id === user.id);

    return plots.map((p) => {
      const asesi = users.get(p.asesi_id);
      const sub = getSubmissionSummary(p.asesi_id);
      // ISOLASI KETAT: hanya baca penilaian milik user.id (tidak pernah baca asesor pasangan).
      const mine = getAssessmentSummary(p.asesi_id, user.id);
      const scoredCount = mine.rows.filter((r) => String(r.nilai).trim() !== '').length;
      return {
        asesiId: p.asesi_id,
        asesi: asesi ? { id: asesi.id, nama: asesi.nama, nip: asesi.nip } : { id: p.asesi_id, nama: p.asesi_id, nip: '-' },
        position: p.asesor_1_id === user.id ? 'Asesor 1' : 'Asesor 2',
        subStatus: sub.status,
        subSubmittedAt: sub.latestUpdatedAt,
        canAssess: sub.status === SUBMISSION_STATUS.SUBMITTED,
        myStatus: mine.status,
        myStatusLabel: ASSESSMENT_LABEL[mine.status] ?? mine.status,
        myScoredCount: scoredCount,
        myDoneCount: mine.done,
        totalKegiatan: mine.total,
        myScore: mine.score,
        maxScore,
        hasAnyScore: scoredCount > 0,
      };
    });
  }),

  /** Muat data workspace pemeriksaan untuk 1 asesi tertugas (hanya nilai milik asesor login). */
  getWorkspaceData: withRole(ROLE, (asesiId) => {
    const user = assertRole(ROLE);
    const plot = requireAssignedPlot(user.id, asesiId);
    const users = getUserMap();
    const asesi = users.get(asesiId);
    if (!asesi || asesi.role !== 'asesi') {
      throw new AccessDeniedError('Data asesi tidak ditemukan.', 'FORBIDDEN');
    }

    const kegiatan = getTable('kegiatan');
    const sub = getSubmissionSummary(asesiId);
    // ISOLASI KETAT: hanya penilaian milik user.id
    const mine = getAssessmentSummary(asesiId, user.id);
    const subByKegiatan = new Map(sub.rows.map((s) => [s.kegiatan_id, s]));
    const myByKegiatan = new Map(mine.rows.map((a) => [a.kegiatan_id, a]));

    return {
      asesi: { id: asesi.id, nama: asesi.nama, nip: asesi.nip },
      position: plot.asesor_1_id === user.id ? 'Asesor 1' : 'Asesor 2',
      sub,
      canAssess: sub.status === SUBMISSION_STATUS.SUBMITTED,
      myStatus: mine.status,
      myStatusLabel: ASSESSMENT_LABEL[mine.status] ?? mine.status,
      isLocked: mine.status === ASSESSMENT_STATUS.DONE,
      kegiatan,
      subByKegiatan,
      myByKegiatan,
      latestMyUpdatedAt:
        mine.rows
          .map((r) => r.updated_at)
          .filter(Boolean)
          .sort()
          .at(-1) ?? null,
    };
  }),

  /** Validasi pra-finalisasi (tanpa menulis storage) untuk dipakai sebelum modal konfirmasi. */
  validateBeforeFinalize: withRole(ROLE, (asesiId, items) => {
    const user = assertRole(ROLE);
    const ws = asesorActions.getWorkspaceData(asesiId);
    if (!ws.canAssess) {
      throw new AssessmentValidationError(
        'Asesi belum mengajukan kinerja (status masih Draft / Belum Mengisi). Penilaian belum dapat dilakukan.'
      );
    }
    if (ws.isLocked) {
      throw new AssessmentValidationError('Penilaian Anda untuk asesi ini sudah berstatus SELESAI dan terkunci.');
    }
    if (!ws.kegiatan.length) {
      throw new AssessmentValidationError('Belum ada kegiatan penilaian yang tersedia.');
    }

    const itemMap = normalizeAssessmentMap(items);
    const fieldErrors = {};
    for (const k of ws.kegiatan) {
      const check = validateScoreInput(itemMap.get(k.id)?.nilai ?? '', k.nilai_maks, { required: true });
      if (!check.ok) fieldErrors[k.id] = check.message;
    }

    const errCount = Object.keys(fieldErrors).length;
    if (errCount > 0) {
      throw new AssessmentValidationError(
        `Masih terdapat ${errCount} kegiatan dengan nilai kosong atau di luar rentang 0–nilai maksimal. Periksa kolom yang ditandai merah.`,
        { fieldErrors }
      );
    }

    const totals = computeScoreTotals(ws.kegiatan, itemMap);
    return { ws, itemMap, totals, asesorId: user.id };
  }),

  /** Simpan Sementara (status DRAFT; boleh sebagian terisi, nilai yang diisi wajib valid). */
  saveDraft: withRole(ROLE, (asesiId, items) => {
    const user = assertRole(ROLE);
    const ws = asesorActions.getWorkspaceData(asesiId);
    if (!ws.canAssess) {
      throw new AssessmentValidationError(
        'Asesi belum mengajukan kinerja (status masih Draft / Belum Mengisi). Penilaian belum dapat disimpan.'
      );
    }
    if (ws.isLocked) {
      throw new AssessmentValidationError('Penilaian Anda sudah berstatus SELESAI dan terkunci.');
    }

    const itemMap = normalizeAssessmentMap(items);
    const fieldErrors = {};
    for (const k of ws.kegiatan) {
      const check = validateScoreInput(itemMap.get(k.id)?.nilai ?? '', k.nilai_maks, { required: false });
      if (!check.ok) fieldErrors[k.id] = check.message;
    }
    const errCount = Object.keys(fieldErrors).length;
    if (errCount > 0) {
      throw new AssessmentValidationError(
        `Terdapat ${errCount} nilai yang tidak valid atau melebihi nilai maksimal. Perbaiki terlebih dahulu.`,
        { fieldErrors }
      );
    }

    const persisted = persistMyAssessments(user.id, asesiId, ws.kegiatan, itemMap, ASSESSMENT_STATUS.DRAFT);
    const totals = computeScoreTotals(ws.kegiatan, itemMap);
    return { savedCount: persisted.count, updatedAt: persisted.updatedAt, ...totals };
  }),

  /** Selesaikan Penilaian (status SELESAI; mengunci penilaian milik asesor ini). */
  finalizeAssessment: withRole(ROLE, (asesiId, items) => {
    const { ws, itemMap, totals, asesorId } = asesorActions.validateBeforeFinalize(asesiId, items);
    const persisted = persistMyAssessments(asesorId, asesiId, ws.kegiatan, itemMap, ASSESSMENT_STATUS.DONE);
    return { finalizedCount: persisted.count, updatedAt: persisted.updatedAt, ...totals };
  }),
};

/* ------------------------------------------------------------------ */
/* 1. Dashboard: Daftar Asesi Tertugas                                 */
/* ------------------------------------------------------------------ */

export function renderAsesorDashboard(view) {
  const user = assertRole(ROLE);
  const rows = asesorActions.getAssignedAsesiList();

  const readyToAssess = rows.filter((r) => r.canAssess && r.myStatus !== ASSESSMENT_STATUS.DONE).length;
  const doneCount = rows.filter((r) => r.myStatus === ASSESSMENT_STATUS.DONE).length;
  const waitingSub = rows.filter((r) => !r.canAssess).length;

  view.innerHTML = `
    ${pageHeader(`Selamat datang, ${user.nama}`, 'Daftar asesi yang ditetapkan kepada Anda untuk pemeriksaan dan penilaian independen.')}

    <div class="grid gap-4 sm:grid-cols-3 mb-6">
      ${statCard({ label: 'Asesi Ditugaskan', value: rows.length, hint: waitingSub ? `${waitingSub} menunggu pengajuan asesi` : 'Semua sudah diajukan', iconName: 'users', tone: 'blue' })}
      ${statCard({ label: 'Siap Dinilai', value: readyToAssess, hint: 'Pengajuan berstatus DIAJUKAN', iconName: 'clipboard', tone: 'amber' })}
      ${statCard({ label: 'Penilaian Selesai', value: doneCount, hint: 'Terkunci & tercatat', iconName: 'check', tone: 'emerald' })}
    </div>

    <div class="mb-6 flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-900">
      ${icon('shield', 'w-4 h-4 shrink-0 text-blue-600 mt-0.5')}
      <span><strong>Mode Penilaian Independen:</strong> Anda hanya melihat daftar asesi yang menjadi tugas Anda serta skor dan catatan penilaian milik Anda sendiri. Penilaian dari asesor pasangan bersifat terpisah dan tidak ditampilkan.</span>
    </div>

    ${card(
      'Daftar Asesi Tertugas',
      rows.length
        ? `<div class="overflow-x-auto -mx-5">
            <table class="min-w-full text-sm">
              <thead class="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th class="px-5 py-3">Asesi</th>
                  <th class="px-5 py-3">Peran</th>
                  <th class="px-5 py-3">Status Pengajuan</th>
                  <th class="px-5 py-3">Penilaian Saya</th>
                  <th class="px-5 py-3 text-right">Total Nilai Saya</th>
                  <th class="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${rows
                  .map((r) => {
                    const actionCell = !r.canAssess
                      ? `<button type="button" disabled title="Menunggu asesi mengirimkan pengajuan penilaian"
                            class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-400 cursor-not-allowed">
                            Menunggu Pengajuan
                          </button>`
                      : r.myStatus === ASSESSMENT_STATUS.DONE
                        ? `<a href="#/asesor/nilai/${encodeURIComponent(r.asesiId)}" data-open-asesi="${escapeHtml(r.asesiId)}"
                              class="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                              Lihat Penilaian
                            </a>`
                        : `<a href="#/asesor/nilai/${encodeURIComponent(r.asesiId)}" data-open-asesi="${escapeHtml(r.asesiId)}"
                              class="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-sm">
                              ${r.myStatus === ASSESSMENT_STATUS.DRAFT ? 'Lanjutkan Penilaian' : 'Periksa & Nilai'}
                            </a>`;

                    return `
                    <tr class="hover:bg-slate-50/60" data-asesi-row="${escapeHtml(r.asesiId)}">
                      <td class="px-5 py-3.5">
                        <p class="font-medium text-slate-900">${escapeHtml(r.asesi.nama)}</p>
                        <p class="text-xs text-slate-500 font-mono">NIP ${escapeHtml(r.asesi.nip)}</p>
                      </td>
                      <td class="px-5 py-3.5 text-xs font-medium text-slate-700">${escapeHtml(r.position)}</td>
                      <td class="px-5 py-3.5">
                        ${r.canAssess ? statusBadge('DIAJUKAN') : statusBadge('Menunggu Pengajuan Asesi')}
                        ${
                          !r.canAssess
                            ? `<p class="text-[11px] text-slate-400 mt-1">Status asesi: ${escapeHtml(r.subStatus)}</p>`
                            : r.subSubmittedAt
                              ? `<p class="text-[11px] text-slate-400 mt-1">${escapeHtml(formatDateTime(r.subSubmittedAt, { dateStyle: 'short', timeStyle: 'short' }))}</p>`
                              : ''
                        }
                      </td>
                      <td class="px-5 py-3.5">
                        ${statusBadge(r.myStatusLabel)}
                        <p class="text-[11px] text-slate-500 mt-1">${r.myScoredCount}/${r.totalKegiatan} kegiatan dinilai</p>
                      </td>
                      <td class="px-5 py-3.5 text-right tabular-nums">
                        ${
                          r.hasAnyScore
                            ? `<p class="font-semibold text-slate-900">${escapeHtml(formatScore(r.myScore))} <span class="font-normal text-slate-400">/ ${escapeHtml(formatScore(r.maxScore))}</span></p>
                               <p class="text-[11px] text-slate-500">${escapeHtml(formatPercent(r.myScore, r.maxScore))}</p>`
                            : '<span class="text-slate-400">—</span>'
                        }
                      </td>
                      <td class="px-5 py-3.5 text-right whitespace-nowrap">${actionCell}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`
        : emptyState('Belum ada asesi yang ditetapkan kepada Anda.'),
      { subtitle: 'Pilih asesi berstatus DIAJUKAN untuk memeriksa bukti dukung dan memberikan penilaian.' }
    )}`;
}

/* ------------------------------------------------------------------ */
/* 2. Workspace Pemeriksaan & Penilaian                                */
/* ------------------------------------------------------------------ */

export function renderAsesorWorkspace(view, _user, params = {}) {
  assertRole(ROLE);
  const assigned = asesorActions.getAssignedAsesiList();

  // Jika dibuka langsung via sidebar (#/asesor/nilai tanpa asesiId), pilih asesi DIAJUKAN pertama.
  let asesiId = params.asesiId ?? '';
  if (!asesiId) {
    const pick =
      assigned.find((r) => r.canAssess && r.myStatus !== ASSESSMENT_STATUS.DONE) ??
      assigned.find((r) => r.canAssess);
    if (!pick) {
      view.innerHTML = `
        ${pageHeader('Pemeriksaan & Penilaian', 'Pilih asesi yang sudah mengajukan kinerja untuk memulai penilaian.')}
        ${card(
          'Belum Ada Pengajuan yang Siap Dinilai',
          `${emptyState(
            assigned.length
              ? 'Seluruh asesi yang ditugaskan kepada Anda masih berstatus Menunggu Pengajuan Asesi (belum mengajukan).'
              : 'Belum ada asesi yang ditugaskan kepada Anda.'
          )}
          <div class="text-center pb-4">
            <a href="#/asesor" class="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">${icon('arrowLeft', 'w-4 h-4')}Kembali ke Daftar Asesi</a>
          </div>`
        )}`;
      return;
    }
    asesiId = pick.asesiId;
  }

  // Enforces strict plotting isolation (throws AccessDeniedError if not assigned to current asesor)
  const ws = asesorActions.getWorkspaceData(asesiId);
  const assessableList = assigned.filter((r) => r.canAssess);

  const switcherHtml =
    assessableList.length > 1
      ? `<select id="asesi-switcher" aria-label="Pindah asesi" class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
          ${assessableList
            .map(
              (r) =>
                `<option value="${escapeHtml(r.asesiId)}" ${r.asesiId === asesiId ? 'selected' : ''}>${escapeHtml(r.asesi.nama)} (${escapeHtml(r.myStatusLabel)})</option>`
            )
            .join('')}
        </select>`
      : '';

  // Jika asesi tertugas belum mengajukan (akses langsung ke URL asesi DRAFT)
  if (!ws.canAssess) {
    view.innerHTML = `
      ${pageHeader(`Pemeriksaan: ${ws.asesi.nama}`, `NIP ${ws.asesi.nip} · Peran Anda: ${ws.position}`, {
        actions: `<a href="#/asesor" class="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">${icon('arrowLeft', 'w-4 h-4')}Daftar Asesi</a>`,
      })}
      ${card(
        'Menunggu Pengajuan Asesi',
        `<div class="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          ${icon('alert', 'w-5 h-5 shrink-0 text-amber-600 mt-0.5')}
          <div>
            <p class="font-semibold">Penilaian Belum Dapat Dilakukan</p>
            <p class="text-xs text-amber-800 mt-1">Status pengajuan <strong>${escapeHtml(ws.asesi.nama)}</strong> saat ini masih <strong>${escapeHtml(ws.sub.status)}</strong>. Pemeriksaan dan penginputan nilai hanya dapat dilakukan setelah Asesi mengirimkan pengajuan (berstatus <strong>DIAJUKAN</strong>).</p>
          </div>
        </div>`
      )}`;
    return;
  }

  // Hitung skor awal dari nilai yang tersimpan milik asesor ini
  const initialMap = new Map(
    ws.kegiatan.map((k) => {
      const a = ws.myByKegiatan.get(k.id);
      return [k.id, { nilai: a?.nilai ?? '', catatan: a?.catatan ?? '' }];
    })
  );
  const initTotals = computeScoreTotals(ws.kegiatan, initialMap);
  const grade = scoreGrade(initTotals.totalScore, initTotals.maxScore);

  const lockBanner = ws.isLocked
    ? `<div class="mb-6 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3.5 text-sm text-emerald-900" data-testid="asesor-locked-banner">
        ${icon('lock', 'w-5 h-5 shrink-0 text-emerald-600 mt-0.5')}
        <div>
          <p class="font-semibold">Penilaian Selesai & Terkunci</p>
          <p class="text-xs text-emerald-800 mt-0.5">Penilaian Anda terhadap <strong>${escapeHtml(ws.asesi.nama)}</strong> telah difinalisasi dengan status <strong>SELESAI</strong>${ws.latestMyUpdatedAt ? ` pada ${escapeHtml(formatDateTime(ws.latestMyUpdatedAt))}` : ''}. Nilai dan catatan kini bersifat <em>read-only</em>.</p>
        </div>
      </div>`
    : '';

  const kegiatanCardsHtml = ws.kegiatan
    .map((k, idx) => {
      const subRow = ws.subByKegiatan.get(k.id);
      const myRow = ws.myByKegiatan.get(k.id);
      const buktiUrl = safeUrl(subRow?.link_bukti);
      const nilaiVal = myRow?.nilai ?? '';
      const catatanVal = myRow?.catatan ?? '';

      return `
        <article class="bg-white rounded-xl border border-slate-200 shadow-sm p-5" data-assess-card="${escapeHtml(k.id)}">
          <div class="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-slate-100">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">${idx + 1}</span>
                <span class="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">${escapeHtml(k.kode)}</span>
                <h3 class="text-base font-semibold text-slate-900">${escapeHtml(k.nama_kegiatan)}</h3>
              </div>
              <p class="mt-1 text-xs text-slate-500">${escapeHtml(k.deskripsi)}</p>
            </div>
            <span class="shrink-0 rounded-md bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-600/20">Nilai Maks: ${escapeHtml(k.nilai_maks)}</span>
          </div>

          <div class="mt-4 rounded-lg border border-slate-200 bg-slate-50/80 p-4">
            <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Capaian Kinerja & Bukti Dukung Asesi</p>
            <p class="text-sm text-slate-800 whitespace-pre-line leading-relaxed">${
              subRow?.capaian ? escapeHtml(subRow.capaian) : '<em class="text-slate-400">Tidak ada uraian capaian.</em>'
            }</p>
            <div class="mt-3 flex flex-wrap items-center gap-3">
              ${
                buktiUrl
                  ? `<a href="${escapeHtml(buktiUrl)}" target="_blank" rel="noopener noreferrer"
                      class="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 transition-colors">
                      ${icon('externalLink', 'w-4 h-4')}Buka Bukti Dukung
                    </a>
                    <span class="text-[11px] font-mono text-slate-400 truncate max-w-md">${escapeHtml(buktiUrl)}</span>`
                  : '<span class="text-xs text-amber-700">Tautan bukti dukung tidak tersedia.</span>'
              }
            </div>
          </div>

          <div class="mt-4 grid gap-4 md:grid-cols-[12rem_1fr]">
            <div>
              <label for="nilai-${escapeHtml(k.id)}" class="block text-sm font-medium text-slate-700">
                Nilai Asesor ${!ws.isLocked ? '<span class="text-rose-500">*</span>' : ''}
              </label>
              <div class="mt-1.5 flex items-center rounded-lg border border-slate-300 bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/30 overflow-hidden" data-score-box="${escapeHtml(k.id)}">
                <input id="nilai-${escapeHtml(k.id)}" name="nilai" type="number" min="0" max="${escapeHtml(k.nilai_maks)}" step="any"
                  data-field="nilai" data-kegiatan-id="${escapeHtml(k.id)}" data-max="${escapeHtml(k.nilai_maks)}"
                  value="${escapeHtml(nilaiVal)}" ${ws.isLocked ? 'readonly disabled' : ''}
                  placeholder="0"
                  class="w-full border-0 bg-transparent px-3 py-2 text-sm font-semibold text-slate-900 tabular-nums focus:outline-none disabled:bg-slate-50 disabled:text-slate-600 disabled:cursor-not-allowed">
                <span class="shrink-0 border-l border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-500 tabular-nums">/ ${escapeHtml(k.nilai_maks)}</span>
              </div>
              <p class="mt-1 text-xs text-rose-600 hidden" role="alert" data-err-nilai="${escapeHtml(k.id)}"></p>
            </div>

            <div>
              <label for="catatan-${escapeHtml(k.id)}" class="block text-sm font-medium text-slate-700">Catatan / Komentar Pemeriksaan</label>
              <textarea id="catatan-${escapeHtml(k.id)}" name="catatan" rows="2"
                data-field="catatan" data-kegiatan-id="${escapeHtml(k.id)}"
                ${ws.isLocked ? 'readonly disabled' : ''}
                placeholder="Berikan catatan verifikasi bukti, kualitas capaian, atau saran perbaikan…"
                class="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:bg-slate-50 disabled:text-slate-600 disabled:cursor-not-allowed">${escapeHtml(catatanVal)}</textarea>
            </div>
          </div>
        </article>`;
    })
    .join('');

  const actionBar = ws.isLocked
    ? `<div class="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50/50 px-5 py-4">
        <div class="flex items-center gap-2 text-sm text-emerald-900">
          ${icon('lock', 'w-4 h-4 text-emerald-600')}
          <span>Penilaian telah diselesaikan dengan total skor <strong>${escapeHtml(formatScore(initTotals.totalScore))} / ${escapeHtml(formatScore(initTotals.maxScore))}</strong> (${escapeHtml(formatPercent(initTotals.totalScore, initTotals.maxScore))}).</span>
        </div>
        ${statusBadge('SELESAI')}
      </div>`
    : `<div class="mt-6 sticky bottom-4 z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 bg-white/95 backdrop-blur px-5 py-4 shadow-lg">
        <div class="text-xs text-slate-600">
          <p class="font-medium text-slate-800">Simpan Sementara untuk melanjutkan nanti, atau Selesaikan jika semua nilai sudah final.</p>
          <p class="mt-0.5">Nilai wajib berada di antara <strong>0</strong> hingga <strong>nilai maksimal</strong> masing-masing kegiatan.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5 shrink-0">
          <button type="button" id="btn-save-assessment-draft"
            class="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            ${icon('document', 'w-4 h-4')}Simpan Sementara
          </button>
          <button type="button" id="btn-finalize-assessment"
            class="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700">
            ${icon('check', 'w-4 h-4')}Selesaikan Penilaian
          </button>
        </div>
      </div>`;

  view.innerHTML = `
    ${pageHeader(`Pemeriksaan & Penilaian`, `${ws.asesi.nama} · NIP ${ws.asesi.nip} · ${ws.position}`, {
      actions: `${switcherHtml}<a href="#/asesor" class="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">${icon('arrowLeft', 'w-4 h-4')}Daftar Asesi</a>`,
    })}

    ${lockBanner}

    <div class="grid gap-6 xl:grid-cols-[1fr_20rem] items-start">
      <form id="asesor-assessment-form" novalidate class="space-y-4 min-w-0">
        ${kegiatanCardsHtml}
        ${actionBar}
      </form>

      <aside class="xl:sticky xl:top-20 space-y-4 order-first xl:order-last" data-testid="live-score-panel">
        <section class="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
          <div class="flex items-center justify-between gap-2 mb-3">
            <p class="text-xs font-semibold uppercase tracking-wider text-slate-500">Kalkulasi Nilai Real-Time</p>
            ${statusBadge(ws.myStatusLabel)}
          </div>

          <div class="flex items-baseline justify-between gap-2">
            <div>
              <span class="text-4xl font-bold text-slate-900 tabular-nums" data-testid="live-total-score">${escapeHtml(formatScore(initTotals.totalScore))}</span>
              <span class="text-sm text-slate-500 tabular-nums"> / <span data-testid="live-max-score">${escapeHtml(formatScore(initTotals.maxScore))}</span></span>
            </div>
            <span class="text-xl font-semibold text-blue-700 tabular-nums" data-testid="live-percentage">${escapeHtml(formatPercent(initTotals.totalScore, initTotals.maxScore))}</span>
          </div>

          <div class="mt-3 h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div data-testid="live-progress-bar" class="h-full rounded-full bg-blue-600 transition-all duration-150" style="width:${Math.min(100, Math.max(0, initTotals.percentage))}%"></div>
          </div>

          <div class="mt-3 flex items-center justify-between text-xs">
            <span class="text-slate-500" data-testid="live-scored-count">${initTotals.scoredCount}/${initTotals.totalKegiatan} kegiatan dinilai</span>
            <span data-testid="live-grade" class="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${grade.cls}">${escapeHtml(grade.label)}</span>
          </div>

          <div data-testid="live-invalid-alert" class="${initTotals.invalidCount ? '' : 'hidden'} mt-3 flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            ${icon('alert', 'w-4 h-4 shrink-0')}
            <span data-testid="live-invalid-text">${initTotals.invalidCount} nilai di luar batas maksimal.</span>
          </div>

          <dl class="mt-4 pt-4 border-t border-slate-100 space-y-2 text-xs">
            <div class="flex justify-between gap-2"><dt class="text-slate-500">Asesi</dt><dd class="font-medium text-slate-800 text-right truncate">${escapeHtml(ws.asesi.nama)}</dd></div>
            <div class="flex justify-between gap-2"><dt class="text-slate-500">Peran Anda</dt><dd class="font-medium text-slate-800">${escapeHtml(ws.position)}</dd></div>
            <div class="flex justify-between gap-2"><dt class="text-slate-500">Status Asesi</dt><dd>${statusBadge('DIAJUKAN')}</dd></div>
          </dl>
        </section>

        <div class="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 leading-relaxed">
          <p class="font-semibold text-slate-800 mb-1 flex items-center gap-1.5">${icon('shield', 'w-4 h-4 text-blue-600')}Penilaian Independen</p>
          <p>Skor dan catatan yang Anda input bersifat rahasia dari asesor pasangan dan disimpan langsung ke <span class="font-mono">assessments.csv</span>.</p>
        </div>
      </aside>
    </div>`;

  // Switcher antar asesi tertugas
  view.querySelector('#asesi-switcher')?.addEventListener('change', (e) => {
    location.hash = `/asesor/nilai/${encodeURIComponent(e.target.value)}`;
  });

  bindAssessmentForm(view, ws, () => renderAsesorWorkspace(view, _user, { asesiId }));
}

function bindAssessmentForm(view, ws, onMutated) {
  const form = view.querySelector('#asesor-assessment-form');
  if (!form || ws.isLocked) return;

  const collectItems = () =>
    ws.kegiatan.map((k) => ({
      kegiatan_id: k.id,
      nilai: form.querySelector(`[data-field="nilai"][data-kegiatan-id="${k.id}"]`)?.value ?? '',
      catatan: form.querySelector(`[data-field="catatan"][data-kegiatan-id="${k.id}"]`)?.value ?? '',
    }));

  const setScoreError = (kegiatanId, message) => {
    const input = form.querySelector(`[data-field="nilai"][data-kegiatan-id="${kegiatanId}"]`);
    const box = form.querySelector(`[data-score-box="${kegiatanId}"]`);
    const errEl = form.querySelector(`[data-err-nilai="${kegiatanId}"]`);
    if (!input || !box || !errEl) return;
    if (message) {
      box.classList.add('border-rose-400', 'ring-2', 'ring-rose-500/20');
      input.setAttribute('aria-invalid', 'true');
      errEl.textContent = message;
      errEl.classList.remove('hidden');
    } else {
      box.classList.remove('border-rose-400', 'ring-2', 'ring-rose-500/20');
      input.removeAttribute('aria-invalid');
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
  };

  const applyFieldErrors = (fieldErrors) => {
    let first = null;
    for (const [kId, msg] of Object.entries(fieldErrors ?? {})) {
      setScoreError(kId, msg);
      first ??= form.querySelector(`[data-field="nilai"][data-kegiatan-id="${kId}"]`);
    }
    if (first) {
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      first.focus();
    }
  };

  // Pembaruan kalkulasi total & persentase secara REAL-TIME pada setiap ketikan angka
  const refreshLivePanel = () => {
    const itemMap = normalizeAssessmentMap(collectItems());
    const t = computeScoreTotals(ws.kegiatan, itemMap);
    const grade = scoreGrade(t.totalScore, t.maxScore);

    view.querySelector('[data-testid="live-total-score"]').textContent = formatScore(t.totalScore);
    view.querySelector('[data-testid="live-max-score"]').textContent = formatScore(t.maxScore);
    view.querySelector('[data-testid="live-percentage"]').textContent = formatPercent(t.totalScore, t.maxScore);
    view.querySelector('[data-testid="live-scored-count"]').textContent = `${t.scoredCount}/${t.totalKegiatan} kegiatan dinilai`;
    view.querySelector('[data-testid="live-progress-bar"]').style.width = `${Math.min(100, Math.max(0, t.percentage))}%`;

    const gradeEl = view.querySelector('[data-testid="live-grade"]');
    gradeEl.textContent = grade.label;
    gradeEl.className = `inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${grade.cls}`;

    const invBox = view.querySelector('[data-testid="live-invalid-alert"]');
    const invText = view.querySelector('[data-testid="live-invalid-text"]');
    if (t.invalidCount > 0) {
      invText.textContent = `${t.invalidCount} input nilai tidak valid atau melebihi batas maksimal.`;
      invBox.classList.remove('hidden');
    } else {
      invBox.classList.add('hidden');
    }
  };

  form.querySelectorAll('[data-field="nilai"]').forEach((input) =>
    input.addEventListener('input', () => {
      const kId = input.dataset.kegiatanId;
      const check = validateScoreInput(input.value, input.dataset.max, { required: false });
      setScoreError(kId, check.ok ? '' : check.message);
      refreshLivePanel();
    })
  );

  // Tombol Simpan Sementara (DRAFT)
  form.querySelector('#btn-save-assessment-draft')?.addEventListener('click', () => {
    for (const k of ws.kegiatan) setScoreError(k.id, '');
    try {
      const res = asesorActions.saveDraft(ws.asesi.id, collectItems());
      toast(
        `Draft penilaian disimpan (total sementara: ${formatScore(res.totalScore)}/${formatScore(res.maxScore)}).`,
        'success'
      );
      onMutated();
    } catch (err) {
      if (err instanceof AssessmentValidationError) applyFieldErrors(err.fieldErrors);
      toast(err.message, 'error');
    }
  });

  // Tombol Selesaikan Penilaian (validasi ketat -> modal konfirmasi -> SELESAI & kunci)
  form.querySelector('#btn-finalize-assessment')?.addEventListener('click', () => {
    for (const k of ws.kegiatan) setScoreError(k.id, '');
    const items = collectItems();
    let validated;
    try {
      validated = asesorActions.validateBeforeFinalize(ws.asesi.id, items);
    } catch (err) {
      if (err instanceof AssessmentValidationError) applyFieldErrors(err.fieldErrors);
      toast(err.message, 'error');
      return;
    }

    const { totals } = validated;
    openModal({
      title: 'Konfirmasi Selesaikan Penilaian',
      subtitle: `${ws.asesi.nama} · ${ws.position}`,
      bodyHtml: `
        <div class="space-y-4 text-sm text-slate-700">
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center justify-between">
            <div>
              <p class="text-xs text-slate-500">Total Nilai Akhir Anda</p>
              <p class="text-2xl font-bold text-slate-900 tabular-nums">${escapeHtml(formatScore(totals.totalScore))} <span class="text-sm font-normal text-slate-500">/ ${escapeHtml(formatScore(totals.maxScore))}</span></p>
            </div>
            <div class="text-right">
              <p class="text-xs text-slate-500">Persentase</p>
              <p class="text-xl font-semibold text-blue-700 tabular-nums">${escapeHtml(formatPercent(totals.totalScore, totals.maxScore))}</p>
            </div>
          </div>
          <div class="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            ${icon('lock', 'w-4 h-4 shrink-0 text-amber-600 mt-0.5')}
            <span>Setelah diselesaikan, status penilaian Anda berubah menjadi <strong>SELESAI</strong> dan seluruh nilai serta catatan akan <strong>terkunci (read-only)</strong>.</span>
          </div>
          <div class="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" data-modal-close class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Batal</button>
            <button type="button" id="btn-confirm-finalize" class="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">
              ${icon('check', 'w-4 h-4')}Ya, Selesaikan Penilaian
            </button>
          </div>
        </div>`,
      onMount(modalEl, close) {
        modalEl.querySelector('#btn-confirm-finalize').addEventListener('click', () => {
          try {
            const res = asesorActions.finalizeAssessment(ws.asesi.id, items);
            close();
            toast(
              `Penilaian selesai & terkunci (Total: ${formatScore(res.totalScore)}/${formatScore(res.maxScore)}).`,
              'success'
            );
            onMutated();
          } catch (err) {
            close();
            if (err instanceof AssessmentValidationError) applyFieldErrors(err.fieldErrors);
            toast(err.message, 'error');
          }
        });
      },
    });
  });
}
