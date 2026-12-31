/**
 * admin.js — Modul Administrator SIPKA.
 * Mencakup: Dashboard ringkasan, Kelola Pengguna, Kelola Kegiatan Penilaian,
 * Plotting Asesor (+ Daftar Tanggung Jawab per Asesor), dan Manajemen Data CSV.
 *
 * Setiap fungsi render & aksi diawali guard `assertRole('admin')` / `withRole('admin')`
 * sebagai pertahanan lapis kedua setelah guard router.
 */
import {
  TABLE_NAMES,
  getTable,
  saveTable,
  serializeCSV,
  getStorageInfo,
  exportTableToCSV,
  importTableFromCSV,
  resetToDefaultCSV,
} from './csvStore.js';
import { ROLES, assertRole, withRole } from './auth.js';
import {
  getUserMap,
  getSubmissionSummary,
  getAssessmentSummary,
  getRecapitulationData,
} from './selectors.js';
import {
  card,
  confirmModal,
  emptyState,
  escapeHtml,
  formatBytes,
  formatDateTime,
  icon,
  openModal,
  pageHeader,
  roleBadge,
  roleLabel,
  safeUrl,
  statCard,
  statusBadge,
  toast,
} from './ui.js';

const ROLE = 'admin';

/* ------------------------------------------------------------------ */
/* Logika bisnis & mutasi data (terproteksi RBAC)                      */
/* ------------------------------------------------------------------ */

export const adminActions = {
  /** Tambah atau ubah pengguna dengan validasi ketat. */
  saveUser: withRole(ROLE, ({ id = '', nama, nip, username, password = '', role }) => {
    const currentUser = assertRole(ROLE);
    const cleanId = String(id ?? '').trim();
    const cleanNama = String(nama ?? '').trim();
    const cleanNip = String(nip ?? '').trim();
    const cleanUsername = String(username ?? '').trim();
    const cleanRole = String(role ?? '').trim();
    const rawPassword = String(password ?? '');

    if (!cleanNama) throw new Error('Nama lengkap wajib diisi.');
    if (!cleanNip) throw new Error('NIP wajib diisi.');
    if (!cleanUsername) throw new Error('Username wajib diisi.');
    if (/\s/.test(cleanUsername)) throw new Error('Username tidak boleh mengandung spasi.');
    if (!ROLES.includes(cleanRole)) throw new Error('Peran pengguna tidak valid.');

    const users = getTable('users');
    const duplicate = users.find(
      (u) => u.id !== cleanId && u.username.toLowerCase() === cleanUsername.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`Username "${cleanUsername}" sudah digunakan oleh ${duplicate.nama.replace(/\.$/, '')}.`);
    }

    if (!cleanId) {
      if (!rawPassword.trim()) throw new Error('Password wajib diisi untuk pengguna baru.');
      const saved = saveTable('users', [
        ...users,
        { id: '', username: cleanUsername, password: rawPassword, nama: cleanNama, role: cleanRole, nip: cleanNip },
      ]);
      return saved.at(-1);
    }

    const idx = users.findIndex((u) => u.id === cleanId);
    if (idx === -1) throw new Error('Pengguna tidak ditemukan.');
    const existing = users[idx];

    if (existing.id === currentUser.id && cleanRole !== 'admin') {
      throw new Error('Tidak dapat mengubah peran akun Administrator yang sedang login.');
    }
    if (existing.role !== cleanRole) {
      const plotting = getTable('plotting');
      if (
        existing.role === 'asesor' &&
        plotting.some((p) => p.asesor_1_id === cleanId || p.asesor_2_id === cleanId)
      ) {
        throw new Error('Peran asesor tidak dapat diubah karena masih ditugaskan pada plotting asesi.');
      }
      if (
        existing.role === 'asesi' &&
        (plotting.some((p) => p.asesi_id === cleanId) ||
          getTable('submissions').some((s) => s.asesi_id === cleanId) ||
          getTable('assessments').some((a) => a.asesi_id === cleanId))
      ) {
        throw new Error('Peran asesi tidak dapat diubah karena sudah memiliki data plotting atau pengajuan.');
      }
    }

    if (rawPassword !== '' && !rawPassword.trim()) {
      throw new Error('Password tidak boleh hanya berisi spasi.');
    }

    const updated = {
      ...existing,
      nama: cleanNama,
      nip: cleanNip,
      username: cleanUsername,
      role: cleanRole,
      password: rawPassword === '' ? existing.password : rawPassword,
    };
    const next = [...users];
    next[idx] = updated;
    saveTable('users', next);
    return updated;
  }),

  /** Hapus pengguna; cegah hapus admin aktif dan jaga integritas plotting. */
  deleteUser: withRole(ROLE, (userId) => {
    const currentUser = assertRole(ROLE);
    if (userId === currentUser.id) {
      throw new Error('Tidak dapat menghapus akun Administrator yang sedang login.');
    }
    const users = getTable('users');
    const target = users.find((u) => u.id === userId);
    if (!target) throw new Error('Pengguna tidak ditemukan.');

    if (target.role === 'asesor') {
      const assigned = getTable('plotting').filter((p) => p.asesor_1_id === userId || p.asesor_2_id === userId);
      if (assigned.length) {
        throw new Error(
          `Asesor "${target.nama}" tidak dapat dihapus karena masih ditugaskan pada ${assigned.length} plotting asesi. Ubah plotting terlebih dahulu.`
        );
      }
      const assessed = getTable('assessments').filter((a) => a.asesor_id === userId);
      if (assessed.length) {
        throw new Error(`Asesor "${target.nama}" tidak dapat dihapus karena sudah memiliki riwayat penilaian.`);
      }
    }

    if (target.role === 'asesi') {
      for (const table of ['plotting', 'submissions', 'assessments']) {
        const rows = getTable(table);
        const kept = rows.filter((r) => r.asesi_id !== userId);
        if (kept.length !== rows.length) saveTable(table, kept);
      }
    }

    saveTable(
      'users',
      users.filter((u) => u.id !== userId)
    );
    return target;
  }),

  /** Tambah atau ubah kegiatan penilaian beserta nilai maksimalnya. */
  saveKegiatan: withRole(ROLE, ({ id = '', kode, nama_kegiatan, deskripsi, nilai_maks }) => {
    const cleanId = String(id ?? '').trim();
    const cleanKode = String(kode ?? '').trim();
    const cleanNama = String(nama_kegiatan ?? '').trim();
    const cleanDesc = String(deskripsi ?? '').trim();
    const rawNilai = String(nilai_maks ?? '').trim();
    const nilaiNum = Number(rawNilai);

    if (!cleanKode) throw new Error('Kode kegiatan wajib diisi.');
    if (!cleanNama) throw new Error('Nama kegiatan wajib diisi.');
    if (!cleanDesc) throw new Error('Deskripsi kegiatan wajib diisi.');
    if (rawNilai === '' || !Number.isFinite(nilaiNum) || nilaiNum <= 0) {
      throw new Error('Nilai maksimal harus berupa angka lebih dari 0.');
    }

    const list = getTable('kegiatan');
    const dup = list.find((k) => k.id !== cleanId && k.kode.toLowerCase() === cleanKode.toLowerCase());
    if (dup) throw new Error(`Kode kegiatan "${cleanKode}" sudah digunakan.`);

    const record = {
      id: cleanId,
      kode: cleanKode,
      nama_kegiatan: cleanNama,
      deskripsi: cleanDesc,
      nilai_maks: String(nilaiNum),
    };

    if (!cleanId) {
      const saved = saveTable('kegiatan', [...list, record]);
      return saved.at(-1);
    }

    const idx = list.findIndex((k) => k.id === cleanId);
    if (idx === -1) throw new Error('Kegiatan tidak ditemukan.');
    const next = [...list];
    next[idx] = record;
    saveTable('kegiatan', next);
    return record;
  }),

  /** Hapus kegiatan dan bersihkan data pengajuan/penilaian terkait. */
  deleteKegiatan: withRole(ROLE, (kegiatanId) => {
    const list = getTable('kegiatan');
    const target = list.find((k) => k.id === kegiatanId);
    if (!target) throw new Error('Kegiatan tidak ditemukan.');

    saveTable(
      'kegiatan',
      list.filter((k) => k.id !== kegiatanId)
    );
    for (const table of ['submissions', 'assessments']) {
      const rows = getTable(table);
      const kept = rows.filter((r) => r.kegiatan_id !== kegiatanId);
      if (kept.length !== rows.length) saveTable(table, kept);
    }
    return target;
  }),

  /** Tetapkan tepat 2 asesor yang berbeda untuk 1 asesi. */
  savePlotting: withRole(ROLE, ({ asesi_id, asesor_1_id, asesor_2_id }) => {
    const asesiId = String(asesi_id ?? '').trim();
    const a1 = String(asesor_1_id ?? '').trim();
    const a2 = String(asesor_2_id ?? '').trim();

    const users = getUserMap();
    const asesi = users.get(asesiId);
    if (!asesi || asesi.role !== 'asesi') throw new Error('Asesi tidak ditemukan.');
    if (!a1 || !a2) throw new Error('Asesor 1 dan Asesor 2 wajib dipilih keduanya.');
    if (a1 === a2) {
      throw new Error('Asesor 1 dan Asesor 2 harus berbeda. Tidak boleh memilih asesor yang sama.');
    }

    const u1 = users.get(a1);
    const u2 = users.get(a2);
    if (!u1 || u1.role !== 'asesor' || !u2 || u2.role !== 'asesor') {
      throw new Error('Asesor yang dipilih tidak valid.');
    }

    const list = getTable('plotting');
    const idx = list.findIndex((p) => p.asesi_id === asesiId);
    if (idx >= 0) {
      const next = [...list];
      next[idx] = { ...list[idx], asesor_1_id: a1, asesor_2_id: a2 };
      saveTable('plotting', next);
      return next[idx];
    }

    const saved = saveTable('plotting', [
      ...list,
      { id: '', asesi_id: asesiId, asesor_1_id: a1, asesor_2_id: a2 },
    ]);
    return saved.at(-1);
  }),

  /** Hapus plotting untuk seorang asesi. */
  deletePlotting: withRole(ROLE, (asesiId) => {
    const list = getTable('plotting');
    const target = list.find((p) => p.asesi_id === asesiId);
    if (!target) throw new Error('Data plotting tidak ditemukan.');
    saveTable(
      'plotting',
      list.filter((p) => p.asesi_id !== asesiId)
    );
    return target;
  }),

  exportCSV: withRole(ROLE, (table) => exportTableToCSV(table, { download: true })),
  importCSV: withRole(ROLE, (table, text) => importTableFromCSV(table, text)),
  resetAll: withRole(ROLE, () => resetToDefaultCSV()),

  /** Bangun & ekspor laporan Rekapitulasi Penilaian siap buka di Excel (.csv + BOM UTF-8). */
  exportRecapitulationCSV: withRole(ROLE, ({ download = true } = {}) => {
    const recap = getRecapitulationData();
    const headers = [
      'nip_asesi',
      'nama_asesi',
      'status_pengajuan',
      'status_penilaian',
      'asesor_1_nama',
      'asesor_1_status',
      'asesor_1_total_nilai',
      'asesor_2_nama',
      'asesor_2_status',
      'asesor_2_total_nilai',
      'nilai_maks_total',
      'nilai_akhir_rata_rata',
      'persentase_akhir',
      'predikat',
    ];
    const csvRows = recap.rows.map((r) => ({
      nip_asesi: r.asesi.nip,
      nama_asesi: r.asesi.nama,
      status_pengajuan: r.sub.status,
      status_penilaian: r.overallStatus,
      asesor_1_nama: r.asesor1?.nama ?? '-',
      asesor_1_status: r.asesor1?.status ?? 'BELUM DIPLOTTING',
      asesor_1_total_nilai: r.asesor1?.hasScore ? formatNumber(r.asesor1.score) : '',
      asesor_2_nama: r.asesor2?.nama ?? '-',
      asesor_2_status: r.asesor2?.status ?? 'BELUM DIPLOTTING',
      asesor_2_total_nilai: r.asesor2?.hasScore ? formatNumber(r.asesor2.score) : '',
      nilai_maks_total: formatNumber(recap.maxScore),
      nilai_akhir_rata_rata: r.averageScore !== null ? formatNumber(r.averageScore) : '',
      persentase_akhir: r.averagePercent !== null ? `${r.averagePercent.toFixed(1)}%` : '',
      predikat: r.isComplete ? r.grade.label : '',
    }));

    const csv = serializeCSV(headers, csvRows);
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const filename = `rekapitulasi-penilaian-sipka-${today}.csv`;

    if (download && typeof document !== 'undefined') {
      const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }

    return { csv, filename, rows: csvRows.length, headers };
  }),
};

/* ------------------------------------------------------------------ */
/* Helper bersama modul Admin                                          */
/* ------------------------------------------------------------------ */

const sumBobot = (kegiatan) => kegiatan.reduce((acc, k) => acc + (Number(k.nilai_maks) || 0), 0);

function suggestNextKode(kegiatan) {
  let max = 0;
  for (const k of kegiatan) {
    const m = /^ARS-(\d+)$/i.exec(String(k.kode).trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `ARS-${String(max + 1).padStart(2, '0')}`;
}

function formatNumber(n) {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function formatPercentID(pct) {
  return pct === null || pct === undefined ? '-' : `${pct.toFixed(1).replace('.', ',')}%`;
}

/* ------------------------------------------------------------------ */
/* 1. Dashboard Ringkasan & Monitoring Rekapitulasi Penilaian          */
/* ------------------------------------------------------------------ */

let rekapFilter = 'all'; // 'all' | 'complete' | 'in_progress' | 'not_submitted'
let rekapSearch = '';

function renderAdminKpiGrid(recap) {
  const { kpi, maxScore } = recap;
  const avgDisplay = kpi.overallAverage !== null ? formatNumber(kpi.overallAverage) : '—';
  const avgHint =
    kpi.overallAverage !== null
      ? `dari ${kpi.completedCount} penilaian selesai (${formatPercentID(kpi.overallPercent)} · maks ${formatNumber(maxScore)})`
      : 'Belum ada penilaian selesai 2/2';

  return `
    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 mb-6" data-testid="admin-kpi-grid">
      ${statCard({
        label: 'Total Asesi',
        value: kpi.totalAsesi,
        hint: `${kpi.totalAsesor} asesor · ${kpi.plottedCount}/${kpi.totalAsesi} terplotting`,
        iconName: 'users',
        tone: 'blue',
      })}
      ${statCard({
        label: 'Sudah Mengajukan',
        value: kpi.submittedCount,
        hint: `dari ${kpi.totalAsesi} total asesi`,
        iconName: 'document',
        tone: 'amber',
      })}
      ${statCard({
        label: 'Penilaian Selesai (2/2)',
        value: kpi.completedCount,
        hint: 'Kedua asesor berstatus SELESAI',
        iconName: 'check',
        tone: 'emerald',
      })}
      ${statCard({
        label: 'Rata-rata Skor Keseluruhan',
        value: avgDisplay,
        hint: avgHint,
        iconName: 'chart',
        tone: 'slate',
      })}
    </div>`;
}

function renderAsesorSummaryCell(side, maxScore) {
  if (!side) return '<span class="text-xs text-slate-400 italic">Belum ditetapkan</span>';
  const scoreHtml = side.hasScore
    ? `<span class="font-semibold text-slate-900 tabular-nums">${escapeHtml(formatNumber(side.score))}</span><span class="text-slate-400 tabular-nums">/${escapeHtml(formatNumber(maxScore))}</span>`
    : '<span class="text-slate-400">—</span>';
  return `
    <p class="font-medium text-slate-800">${escapeHtml(side.nama)}</p>
    <div class="mt-1 flex flex-wrap items-center gap-2 text-xs">
      ${statusBadge(side.status)}
      <span class="text-slate-500">(${side.done}/${side.total})</span>
      <span>Nilai: ${scoreHtml}</span>
    </div>`;
}

function renderRekapSection(recap) {
  const counts = {
    all: recap.rows.length,
    complete: recap.rows.filter((r) => r.isComplete).length,
    in_progress: recap.rows.filter((r) => !r.isComplete && r.sub.status === 'DIAJUKAN').length,
    not_submitted: recap.rows.filter((r) => r.sub.status !== 'DIAJUKAN').length,
  };

  const q = rekapSearch.trim().toLowerCase();
  const filtered = recap.rows.filter((r) => {
    if (rekapFilter === 'complete' && !r.isComplete) return false;
    if (rekapFilter === 'in_progress' && !(!r.isComplete && r.sub.status === 'DIAJUKAN')) return false;
    if (rekapFilter === 'not_submitted' && r.sub.status === 'DIAJUKAN') return false;
    if (!q) return true;
    return (
      r.asesi.nama.toLowerCase().includes(q) ||
      r.asesi.nip.toLowerCase().includes(q) ||
      (r.asesor1?.nama ?? '').toLowerCase().includes(q) ||
      (r.asesor2?.nama ?? '').toLowerCase().includes(q)
    );
  });

  const filterTabs = [
    { key: 'all', label: 'Semua' },
    { key: 'complete', label: 'Selesai (2/2)' },
    { key: 'in_progress', label: 'Menunggu / 1/2' },
    { key: 'not_submitted', label: 'Belum Mengajukan' },
  ];

  const tableHtml = filtered.length
    ? `<div class="overflow-x-auto -mx-5">
        <table class="min-w-full text-sm">
          <thead class="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3">Nama Asesi</th>
              <th class="px-5 py-3">Status Pengajuan</th>
              <th class="px-5 py-3">Asesor 1</th>
              <th class="px-5 py-3">Asesor 2</th>
              <th class="px-5 py-3 text-right">Nilai Akhir / Rata-Rata</th>
              <th class="px-5 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${filtered
              .map(
                (r) => `
              <tr class="align-top hover:bg-slate-50/60" data-rekap-row="${escapeHtml(r.asesi.id)}">
                <td class="px-5 py-3.5">
                  <p class="font-medium text-slate-900">${escapeHtml(r.asesi.nama)}</p>
                  <p class="text-xs text-slate-500 font-mono">NIP ${escapeHtml(r.asesi.nip)}</p>
                  <div class="mt-1.5">${statusBadge(r.overallStatus)}</div>
                </td>
                <td class="px-5 py-3.5">
                  ${statusBadge(r.sub.status)}
                  <p class="text-xs text-slate-500 mt-1">${r.sub.filled}/${r.sub.total} kegiatan</p>
                </td>
                ${
                  r.isPlotted
                    ? `<td class="px-5 py-3.5">${renderAsesorSummaryCell(r.asesor1, recap.maxScore)}</td>
                       <td class="px-5 py-3.5">${renderAsesorSummaryCell(r.asesor2, recap.maxScore)}</td>`
                    : `<td class="px-5 py-3.5" colspan="2">
                        <div class="flex flex-wrap items-center gap-2">
                          ${statusBadge('BELUM DIPLOTTING')}
                          <a href="#/admin/plotting" class="text-xs font-medium text-blue-600 hover:underline">Atur Plotting →</a>
                        </div>
                        <p class="text-xs text-slate-500 mt-1">Asesor 1 & 2 belum ditetapkan.</p>
                      </td>`
                }
                <td class="px-5 py-3.5 text-right tabular-nums">
                  ${
                    r.isComplete
                      ? `<p class="text-lg font-bold text-emerald-700" data-rekap-avg="${escapeHtml(r.asesi.id)}">${escapeHtml(formatNumber(r.averageScore))} <span class="text-xs font-normal text-slate-400">/ ${escapeHtml(formatNumber(recap.maxScore))}</span></p>
                         <p class="text-xs text-slate-500">${escapeHtml(formatPercentID(r.averagePercent))} · ${escapeHtml(r.grade.label)}</p>`
                      : `<p class="text-slate-400 font-medium">—</p>
                         <p class="text-[11px] text-slate-400">Menunggu 2/2 selesai</p>`
                  }
                </td>
                <td class="px-5 py-3.5 text-right whitespace-nowrap">
                  <button type="button" data-detail-asesi="${escapeHtml(r.asesi.id)}"
                    class="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300 transition-colors">
                    ${icon('eye', 'w-4 h-4')}Lihat Detail
                  </button>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : emptyState('Tidak ada data asesi pada filter ini.');

  const filtersHtml = `
    <div class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter status rekapitulasi">
        ${filterTabs
          .map((t) => {
            const active = rekapFilter === t.key;
            return `<button type="button" role="tab" aria-selected="${active}" data-rekap-filter="${t.key}"
              class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }">
              <span>${escapeHtml(t.label)}</span>
              <span class="rounded-full px-1.5 py-0.5 text-[11px] ${active ? 'bg-white/20 text-white' : 'bg-white text-slate-600'}">${counts[t.key]}</span>
            </button>`;
          })
          .join('')}
      </div>
      <div class="relative sm:w-64">
        <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">${icon('search', 'w-4 h-4')}</span>
        <input id="rekap-search" type="search" value="${escapeHtml(rekapSearch)}" placeholder="Cari asesi, NIP, atau asesor…"
          class="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
      </div>
    </div>`;

  return card(
    'Monitoring & Rekapitulasi Hasil Penilaian',
    `${filtersHtml}<div id="rekap-table-host">${tableHtml}</div>`,
    {
      subtitle: 'Skor dihitung dinamis dari assessments.csv & kegiatan.csv. Nilai akhir merupakan rata-rata Asesor 1 & 2 setelah keduanya berstatus SELESAI.',
      actions: `<button type="button" data-export-rekap
        class="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 transition-colors">
        ${icon('download', 'w-4 h-4')}Export Rekapitulasi (.csv)
      </button>`,
    }
  );
}

function openDetailPenilaianModal(row, maxScore) {
  const asesorBox = (label, side) => {
    if (!side) {
      return `
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">${label}</p>
          <p class="mt-1 text-sm text-slate-500 italic">Belum ditetapkan</p>
        </div>`;
    }
    return `
      <div class="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <div class="flex items-center justify-between gap-2">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">${label}</p>
          ${statusBadge(side.status)}
        </div>
        <p class="mt-1 text-sm font-semibold text-slate-900 truncate">${escapeHtml(side.nama)}</p>
        <p class="mt-2 text-xl font-bold text-slate-900 tabular-nums">${
          side.hasScore
            ? `${escapeHtml(formatNumber(side.score))} <span class="text-xs font-normal text-slate-500">/ ${escapeHtml(formatNumber(maxScore))}</span>`
            : '<span class="text-slate-400 font-normal text-sm">Belum ada nilai</span>'
        }</p>
      </div>`;
  };

  const finalBox = row.isComplete
    ? `<div class="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
        <div class="flex items-center justify-between gap-2">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">Nilai Akhir (Rata-Rata)</p>
          ${statusBadge('Selesai (2/2)')}
        </div>
        <p class="mt-2 text-2xl font-bold text-emerald-800 tabular-nums">${escapeHtml(formatNumber(row.averageScore))} <span class="text-xs font-normal text-emerald-700">/ ${escapeHtml(formatNumber(maxScore))}</span></p>
        <p class="text-xs font-medium text-emerald-700 mt-0.5">${escapeHtml(formatPercentID(row.averagePercent))} · ${escapeHtml(row.grade.label)}</p>
      </div>`
    : `<div class="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <div class="flex items-center justify-between gap-2">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Nilai Akhir (Rata-Rata)</p>
          ${statusBadge(row.overallStatus)}
        </div>
        <p class="mt-2 text-sm text-slate-500">Tersedia otomatis setelah Asesor 1 dan Asesor 2 berstatus <strong>SELESAI</strong>.</p>
      </div>`;

  const sideNoteCell = (label, side, itemRow, nilaiMaks) => {
    if (!side) {
      return `<div class="rounded-lg border border-dashed border-slate-200 p-3 text-xs text-slate-400 italic">${label} belum ditetapkan.</div>`;
    }
    const hasVal = itemRow && String(itemRow.nilai).trim() !== '';
    return `
      <div class="rounded-lg border border-slate-200 bg-white p-3.5">
        <div class="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div class="min-w-0">
            <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">${label}</p>
            <p class="text-xs font-semibold text-slate-800 truncate">${escapeHtml(side.nama)}</p>
          </div>
          <div class="text-right shrink-0">
            <p class="text-base font-bold text-slate-900 tabular-nums">${
              hasVal
                ? `${escapeHtml(itemRow.nilai)}<span class="text-xs font-normal text-slate-400"> / ${escapeHtml(nilaiMaks)}</span>`
                : '<span class="text-slate-400 font-normal text-xs">—</span>'
            }</p>
            ${itemRow ? statusBadge(itemRow.status) : statusBadge('BELUM DINILAI')}
          </div>
        </div>
        <p class="mt-2 text-xs text-slate-600 whitespace-pre-line leading-relaxed">${
          itemRow?.catatan ? escapeHtml(itemRow.catatan) : '<em class="text-slate-400">Tidak ada catatan.</em>'
        }</p>
      </div>`;
  };

  const itemsHtml = row.details
    .map(({ kegiatan: k, subRow, a1Row, a2Row, avgItem }, idx) => {
      const buktiUrl = safeUrl(subRow?.link_bukti);
      return `
        <article class="rounded-xl border border-slate-200 bg-slate-50/40 p-4 space-y-3" data-detail-kegiatan="${escapeHtml(k.id)}">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[11px] font-semibold text-white">${idx + 1}</span>
                <span class="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700">${escapeHtml(k.kode)}</span>
                <h4 class="text-sm font-semibold text-slate-900">${escapeHtml(k.nama_kegiatan)}</h4>
              </div>
              <p class="mt-1 text-xs text-slate-500">${escapeHtml(k.deskripsi)}</p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-600/20">Maks: ${escapeHtml(k.nilai_maks)}</span>
              ${
                avgItem !== null
                  ? `<span class="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20">Rata-rata: ${escapeHtml(formatNumber(avgItem))}</span>`
                  : ''
              }
            </div>
          </div>

          <div class="rounded-lg border border-slate-200 bg-white p-3">
            <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">Capaian Kinerja & Bukti Asesi</p>
            <p class="text-xs text-slate-700 whitespace-pre-line leading-relaxed">${
              subRow?.capaian ? escapeHtml(subRow.capaian) : '<em class="text-slate-400">Belum diisi oleh Asesi.</em>'
            }</p>
            <div class="mt-2 flex flex-wrap items-center gap-3 text-xs">
              ${
                buktiUrl
                  ? `<a href="${escapeHtml(buktiUrl)}" target="_blank" rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline">
                      ${icon('externalLink', 'w-3.5 h-3.5')}Buka Bukti Dukung
                    </a>`
                  : '<span class="text-slate-400">Tautan bukti belum tersedia</span>'
              }
              ${subRow?.updated_at ? `<span class="text-[11px] text-slate-400">Diperbarui ${escapeHtml(formatDateTime(subRow.updated_at))}</span>` : ''}
            </div>
          </div>

          <div class="grid gap-3 md:grid-cols-2">
            ${sideNoteCell('Asesor 1', row.asesor1, a1Row, k.nilai_maks)}
            ${sideNoteCell('Asesor 2', row.asesor2, a2Row, k.nilai_maks)}
          </div>
        </article>`;
    })
    .join('');

  openModal({
    title: `Detail Penilaian — ${row.asesi.nama}`,
    subtitle: `NIP ${row.asesi.nip} · Pengajuan: ${row.sub.status} · Status: ${row.overallStatus}`,
    maxWidth: 'max-w-5xl',
    bodyHtml: `
      <div class="space-y-5" data-testid="detail-penilaian-modal">
        <div class="grid gap-3 md:grid-cols-3">
          ${asesorBox('Asesor 1', row.asesor1)}
          ${asesorBox('Asesor 2', row.asesor2)}
          ${finalBox}
        </div>
        <div class="space-y-3">
          <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-500">Rincian Penilaian per Kegiatan (${row.details.length} kegiatan)</h3>
          ${itemsHtml}
        </div>
        <div class="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <button type="button" data-modal-close class="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">Tutup</button>
        </div>
      </div>`,
  });
}

function bindRekapEvents(view, recap, onRerender) {
  view.querySelectorAll('[data-rekap-filter]').forEach((btn) =>
    btn.addEventListener('click', () => {
      rekapFilter = btn.dataset.rekapFilter;
      onRerender();
    })
  );

  const searchInput = view.querySelector('#rekap-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      rekapSearch = e.target.value;
      const pos = e.target.selectionStart ?? rekapSearch.length;
      onRerender();
      const nextInput = view.querySelector('#rekap-search');
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(pos, pos);
      }
    });
  }

  view.querySelectorAll('[data-detail-asesi]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const target = recap.rows.find((r) => r.asesi.id === btn.dataset.detailAsesi);
      if (target) openDetailPenilaianModal(target, recap.maxScore);
    })
  );

  view.querySelectorAll('[data-export-rekap]').forEach((btn) =>
    btn.addEventListener('click', () => {
      try {
        const res = adminActions.exportRecapitulationCSV({ download: true });
        toast(`Laporan ${res.filename} berhasil diunduh (${res.rows} asesi).`, 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    })
  );
}

export function renderAdminDashboard(view) {
  const user = assertRole(ROLE);
  const recap = getRecapitulationData();
  const totalUsers = getTable('users').length;
  const unplotted = recap.kpi.totalAsesi - recap.kpi.plottedCount;

  view.innerHTML = `
    ${pageHeader(`Selamat datang, ${user.nama}`, 'Pantau KPI kinerja, rekapitulasi hasil penilaian kedua asesor, dan kelola data SIPKA.')}
    ${renderAdminKpiGrid(recap)}

    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
      <a href="#/admin/pengguna" class="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 hover:bg-blue-50/30 transition-colors flex items-center gap-3">
        <span class="rounded-lg bg-blue-50 p-2.5 text-blue-600">${icon('users', 'w-5 h-5')}</span>
        <div class="min-w-0">
          <p class="text-sm font-semibold text-slate-900 group-hover:text-blue-700">Kelola Pengguna</p>
          <p class="text-xs text-slate-500">${totalUsers} akun terdaftar</p>
        </div>
      </a>
      <a href="#/admin/kegiatan" class="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 hover:bg-blue-50/30 transition-colors flex items-center gap-3">
        <span class="rounded-lg bg-emerald-50 p-2.5 text-emerald-600">${icon('list', 'w-5 h-5')}</span>
        <div class="min-w-0">
          <p class="text-sm font-semibold text-slate-900 group-hover:text-blue-700">Kelola Kegiatan</p>
          <p class="text-xs text-slate-500">${recap.kegiatan.length} kegiatan · maks ${formatNumber(recap.maxScore)}</p>
        </div>
      </a>
      <a href="#/admin/plotting" class="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 hover:bg-blue-50/30 transition-colors flex items-center gap-3">
        <span class="rounded-lg bg-amber-50 p-2.5 text-amber-600">${icon('arrows', 'w-5 h-5')}</span>
        <div class="min-w-0">
          <p class="text-sm font-semibold text-slate-900 group-hover:text-blue-700">Plotting Asesor</p>
          <p class="text-xs text-slate-500">${unplotted > 0 ? `${unplotted} asesi belum di-plotting` : 'Semua asesi terplotting'}</p>
        </div>
      </a>
      <a href="#/admin/data" class="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 hover:bg-blue-50/30 transition-colors flex items-center gap-3">
        <span class="rounded-lg bg-slate-100 p-2.5 text-slate-600">${icon('database', 'w-5 h-5')}</span>
        <div class="min-w-0">
          <p class="text-sm font-semibold text-slate-900 group-hover:text-blue-700">Manajemen Data CSV</p>
          <p class="text-xs text-slate-500">Ekspor, impor & reset data</p>
        </div>
      </a>
    </div>

    ${renderRekapSection(recap)}`;

  bindRekapEvents(view, recap, () => renderAdminDashboard(view));
}

export function renderAdminRekap(view) {
  assertRole(ROLE);
  const recap = getRecapitulationData();

  view.innerHTML = `
    ${pageHeader(
      'Monitoring & Rekapitulasi Penilaian',
      'Pantau progres penilaian independen Asesor 1 & Asesor 2 serta unduh laporan rekapitulasi CSV.'
    )}
    ${renderAdminKpiGrid(recap)}
    ${renderRekapSection(recap)}`;

  bindRekapEvents(view, recap, () => renderAdminRekap(view));
}

/* ------------------------------------------------------------------ */
/* 2. Kelola Pengguna                                                  */
/* ------------------------------------------------------------------ */

let userFilterRole = 'all';
let userSearchQuery = '';

export function renderAdminUsers(view) {
  const currentUser = assertRole(ROLE);
  const allUsers = getTable('users');
  const counts = {
    all: allUsers.length,
    asesi: allUsers.filter((u) => u.role === 'asesi').length,
    asesor: allUsers.filter((u) => u.role === 'asesor').length,
    admin: allUsers.filter((u) => u.role === 'admin').length,
  };

  const tabs = [
    { key: 'all', label: 'Semua' },
    { key: 'asesi', label: 'Asesi' },
    { key: 'asesor', label: 'Asesor' },
    { key: 'admin', label: 'Administrator' },
  ];

  view.innerHTML = `
    ${pageHeader('Kelola Pengguna', 'Tambah, ubah, atau hapus akun Asesi, Asesor, dan Administrator.', {
      actions: `<button type="button" id="btn-add-user" class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700">${icon('plus', 'w-4 h-4')}Tambah Pengguna</button>`,
    })}

    <div class="bg-white rounded-xl border border-slate-200 shadow-sm mb-6">
      <div class="px-5 pt-4 pb-3 border-b border-slate-100 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter peran pengguna">
          ${tabs
            .map((t) => {
              const active = userFilterRole === t.key;
              return `<button type="button" role="tab" aria-selected="${active}" data-role-filter="${t.key}"
                class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }">
                <span>${escapeHtml(t.label)}</span>
                <span class="rounded-full px-1.5 py-0.5 text-[11px] ${active ? 'bg-white/20 text-white' : 'bg-white text-slate-600'}">${counts[t.key]}</span>
              </button>`;
            })
            .join('')}
        </div>
        <div class="relative sm:w-64">
          <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">${icon('search', 'w-4 h-4')}</span>
          <input id="user-search" type="search" value="${escapeHtml(userSearchQuery)}" placeholder="Cari nama, NIP, username…"
            class="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
        </div>
      </div>
      <div id="users-table-host"></div>
    </div>`;

  const renderTable = () => {
    const users = getTable('users');
    const plotting = getTable('plotting');
    const q = userSearchQuery.trim().toLowerCase();
    const filtered = users.filter((u) => {
      if (userFilterRole !== 'all' && u.role !== userFilterRole) return false;
      if (!q) return true;
      return (
        u.nama.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.nip.toLowerCase().includes(q)
      );
    });

    const host = view.querySelector('#users-table-host');
    if (!filtered.length) {
      host.innerHTML = `<div class="p-5">${emptyState('Tidak ada pengguna yang sesuai dengan filter.')}</div>`;
      return;
    }

    const detailCell = (u) => {
      if (u.id === currentUser.id) {
        return '<span class="inline-flex items-center gap-1 text-xs font-medium text-blue-700"><span class="h-1.5 w-1.5 rounded-full bg-blue-600"></span>Sedang login</span>';
      }
      if (u.role === 'asesi') {
        const plot = plotting.find((p) => p.asesi_id === u.id);
        return plot ? statusBadge('TERPLOTTING') : statusBadge('BELUM DIPLOTTING');
      }
      if (u.role === 'asesor') {
        const load = plotting.filter((p) => p.asesor_1_id === u.id || p.asesor_2_id === u.id).length;
        return `<span class="text-xs text-slate-600">Beban: <strong class="text-slate-900">${load} asesi</strong></span>`;
      }
      return '<span class="text-xs text-slate-400">Administrator</span>';
    };

    host.innerHTML = `
      <div class="overflow-x-auto">
        <table class="min-w-full text-sm">
          <thead class="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3">Nama & NIP</th>
              <th class="px-5 py-3">Username</th>
              <th class="px-5 py-3">Peran</th>
              <th class="px-5 py-3">Status / Keterangan</th>
              <th class="px-5 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${filtered
              .map((u) => {
                const isSelf = u.id === currentUser.id;
                return `
                <tr class="hover:bg-slate-50/60">
                  <td class="px-5 py-3">
                    <p class="font-medium text-slate-900">${escapeHtml(u.nama)}</p>
                    <p class="text-xs text-slate-500 font-mono">NIP ${escapeHtml(u.nip)}</p>
                  </td>
                  <td class="px-5 py-3 font-mono text-slate-700">${escapeHtml(u.username)}</td>
                  <td class="px-5 py-3">${roleBadge(u.role)}</td>
                  <td class="px-5 py-3">${detailCell(u)}</td>
                  <td class="px-5 py-3 text-right whitespace-nowrap space-x-1.5">
                    <button type="button" data-edit-user="${escapeHtml(u.id)}"
                      class="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      ${icon('pencil', 'w-3.5 h-3.5')}Edit
                    </button>
                    <button type="button" data-delete-user="${escapeHtml(u.id)}" ${isSelf ? 'disabled title="Tidak dapat menghapus akun yang sedang login"' : ''}
                      class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                        isSelf
                          ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                          : 'border-rose-200 bg-white text-rose-700 hover:bg-rose-50'
                      }">
                      ${icon('trash', 'w-3.5 h-3.5')}Hapus
                    </button>
                  </td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>`;

    host.querySelectorAll('[data-edit-user]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const target = getTable('users').find((u) => u.id === btn.dataset.editUser);
        if (target) openUserModal(target, () => renderAdminUsers(view));
      })
    );

    host.querySelectorAll('[data-delete-user]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const target = getTable('users').find((u) => u.id === btn.dataset.deleteUser);
        if (!target) return;
        const ok = await confirmModal({
          title: 'Hapus Pengguna',
          message: `Hapus pengguna "${target.nama}" (${target.username})?`,
          detail:
            target.role === 'asesi'
              ? 'Data plotting, pengajuan, dan penilaian terkait asesi ini juga akan dihapus.'
              : '',
          confirmLabel: 'Ya, Hapus Pengguna',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          adminActions.deleteUser(target.id);
          toast(`Pengguna "${target.nama}" berhasil dihapus.`, 'success');
          renderAdminUsers(view);
        } catch (err) {
          toast(err.message, 'error');
        }
      })
    );
  };

  view.querySelector('#btn-add-user').addEventListener('click', () =>
    openUserModal(null, () => renderAdminUsers(view))
  );

  view.querySelectorAll('[data-role-filter]').forEach((btn) =>
    btn.addEventListener('click', () => {
      userFilterRole = btn.dataset.roleFilter;
      renderAdminUsers(view);
    })
  );

  view.querySelector('#user-search').addEventListener('input', (e) => {
    userSearchQuery = e.target.value;
    renderTable();
  });

  renderTable();
}

function openUserModal(user, onSaved) {
  const isEdit = Boolean(user);
  const currentUser = assertRole(ROLE);
  const isSelf = isEdit && user.id === currentUser.id;
  const defaultRole = isEdit ? user.role : userFilterRole === 'asesor' ? 'asesor' : userFilterRole === 'admin' ? 'admin' : 'asesi';

  openModal({
    title: isEdit ? 'Edit Pengguna' : 'Tambah Pengguna Baru',
    subtitle: isEdit ? `ID ${user.id} · Perbarui data akun pengguna.` : 'Akun baru langsung dapat digunakan untuk login.',
    bodyHtml: `
      <form id="user-form" novalidate class="space-y-4">
        <div id="modal-error" role="alert" class="hidden flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700"></div>

        <div>
          <label for="u-nama" class="block text-sm font-medium text-slate-700">Nama Lengkap</label>
          <input id="u-nama" name="nama" required value="${escapeHtml(user?.nama ?? '')}" placeholder="mis. Dr. Budi Hartono, M.Si."
            class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
        </div>

        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label for="u-nip" class="block text-sm font-medium text-slate-700">NIP</label>
            <input id="u-nip" name="nip" required value="${escapeHtml(user?.nip ?? '')}" placeholder="18 digit NIP"
              class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
          </div>
          <div>
            <label for="u-role" class="block text-sm font-medium text-slate-700">Peran</label>
            <select id="u-role" name="role" ${isSelf ? 'disabled' : ''}
              class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:bg-slate-100 disabled:text-slate-500">
              ${ROLES.map(
                (r) => `<option value="${r}" ${defaultRole === r ? 'selected' : ''}>${escapeHtml(roleLabel(r))}</option>`
              ).join('')}
            </select>
            ${isSelf ? '<input type="hidden" name="role" value="admin"><p class="text-[11px] text-slate-500 mt-1">Peran akun aktif tidak dapat diubah.</p>' : ''}
          </div>
        </div>

        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label for="u-username" class="block text-sm font-medium text-slate-700">Username</label>
            <input id="u-username" name="username" required autocomplete="off" autocapitalize="none" spellcheck="false" value="${escapeHtml(user?.username ?? '')}" placeholder="tanpa spasi, unik"
              class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
          </div>
          <div>
            <label for="u-password" class="block text-sm font-medium text-slate-700">Password${isEdit ? ' <span class="font-normal text-slate-400">(opsional)</span>' : ''}</label>
            <input id="u-password" name="password" type="password" autocomplete="new-password" placeholder="${isEdit ? 'Kosongkan jika tidak diubah' : 'Masukkan password'}"
              class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <button type="button" data-modal-close class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Batal</button>
          <button type="submit" class="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">${isEdit ? 'Simpan Perubahan' : 'Tambah Pengguna'}</button>
        </div>
      </form>`,
    onMount(modalEl, close) {
      const form = modalEl.querySelector('#user-form');
      const errBox = modalEl.querySelector('#modal-error');
      modalEl.querySelector('#u-nama').focus();

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        errBox.classList.add('hidden');
        const fd = new FormData(form);
        try {
          const saved = adminActions.saveUser({
            id: user?.id ?? '',
            nama: fd.get('nama'),
            nip: fd.get('nip'),
            username: fd.get('username'),
            password: fd.get('password'),
            role: fd.get('role'),
          });
          toast(
            isEdit ? `Data pengguna "${saved.nama}" berhasil diperbarui.` : `Pengguna "${saved.nama}" berhasil ditambahkan.`,
            'success'
          );
          close();
          onSaved();
        } catch (err) {
          errBox.innerHTML = `${icon('alert', 'w-5 h-5 shrink-0')}<span>${escapeHtml(err.message)}</span>`;
          errBox.classList.remove('hidden');
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ */
/* 3. Kelola Kegiatan Penilaian                                        */
/* ------------------------------------------------------------------ */

export function renderAdminKegiatan(view) {
  assertRole(ROLE);
  const kegiatan = getTable('kegiatan');
  const total = sumBobot(kegiatan);
  const exact100 = Math.abs(total - 100) < 1e-9;

  const bobotBadge = exact100
    ? '<span class="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">Total bobot ideal (100)</span>'
    : total < 100
      ? `<span class="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">Kurang ${escapeHtml(formatNumber(100 - total))} poin dari 100</span>`
      : `<span class="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">Melebihi 100 (+${escapeHtml(formatNumber(total - 100))} poin)</span>`;

  const pct = Math.min(100, Math.max(0, total));

  view.innerHTML = `
    ${pageHeader('Kelola Kegiatan Penilaian', 'Atur butir kegiatan Arsiparis beserta bobot nilai maksimalnya.', {
      actions: `<button type="button" id="btn-add-kegiatan" class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700">${icon('plus', 'w-4 h-4')}Tambah Kegiatan</button>`,
    })}

    <section class="bg-white rounded-xl border border-slate-200 shadow-sm p-5 mb-6">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p class="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Bobot Nilai Maksimal</p>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-3xl font-bold ${exact100 ? 'text-emerald-700' : 'text-slate-900'}" data-testid="total-nilai-maks">${escapeHtml(formatNumber(total))}</span>
            <span class="text-sm text-slate-500">/ 100 poin · ${kegiatan.length} kegiatan</span>
          </div>
        </div>
        ${bobotBadge}
      </div>
      <div class="mt-3 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
        <div class="h-full rounded-full transition-all ${exact100 ? 'bg-emerald-500' : total > 100 ? 'bg-amber-500' : 'bg-blue-500'}" style="width:${pct}%"></div>
      </div>
    </section>

    ${card(
      'Daftar Kegiatan Penilaian',
      kegiatan.length
        ? `<div class="overflow-x-auto -mx-5">
            <table class="min-w-full text-sm">
              <thead class="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th class="px-5 py-3 w-28">Kode</th>
                  <th class="px-5 py-3">Nama Kegiatan & Deskripsi</th>
                  <th class="px-5 py-3 text-right w-32">Nilai Maks</th>
                  <th class="px-5 py-3 text-right w-40">Aksi</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${kegiatan
                  .map(
                    (k) => `
                  <tr class="align-top hover:bg-slate-50/60" data-kegiatan-row="${escapeHtml(k.id)}">
                    <td class="px-5 py-3.5"><span class="inline-block rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">${escapeHtml(k.kode)}</span></td>
                    <td class="px-5 py-3.5">
                      <p class="font-medium text-slate-900">${escapeHtml(k.nama_kegiatan)}</p>
                      <p class="text-xs text-slate-500 mt-1 leading-relaxed">${escapeHtml(k.deskripsi)}</p>
                    </td>
                    <td class="px-5 py-3.5 text-right font-semibold text-slate-900 tabular-nums">${escapeHtml(k.nilai_maks)}</td>
                    <td class="px-5 py-3.5 text-right whitespace-nowrap space-x-1.5">
                      <button type="button" data-edit-kegiatan="${escapeHtml(k.id)}"
                        class="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                        ${icon('pencil', 'w-3.5 h-3.5')}Edit
                      </button>
                      <button type="button" data-delete-kegiatan="${escapeHtml(k.id)}"
                        class="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50">
                        ${icon('trash', 'w-3.5 h-3.5')}Hapus
                      </button>
                    </td>
                  </tr>`
                  )
                  .join('')}
              </tbody>
              <tfoot class="bg-slate-50 border-t border-slate-200">
                <tr>
                  <td colspan="2" class="px-5 py-3 text-sm font-semibold text-slate-700">Total Nilai Maksimal (${kegiatan.length} kegiatan)</td>
                  <td class="px-5 py-3 text-right text-base font-bold ${exact100 ? 'text-emerald-700' : 'text-slate-900'} tabular-nums">${escapeHtml(formatNumber(total))}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>`
        : emptyState('Belum ada kegiatan penilaian. Klik "Tambah Kegiatan" untuk memulai.'),
      { subtitle: 'Nilai maksimal menjadi batas atas skor yang dapat diberikan asesor pada tiap butir kegiatan.' }
    )}`;

  view.querySelector('#btn-add-kegiatan').addEventListener('click', () =>
    openKegiatanModal(null, () => renderAdminKegiatan(view))
  );

  view.querySelectorAll('[data-edit-kegiatan]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const target = getTable('kegiatan').find((k) => k.id === btn.dataset.editKegiatan);
      if (target) openKegiatanModal(target, () => renderAdminKegiatan(view));
    })
  );

  view.querySelectorAll('[data-delete-kegiatan]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const target = getTable('kegiatan').find((k) => k.id === btn.dataset.deleteKegiatan);
      if (!target) return;
      const subCount = getTable('submissions').filter((s) => s.kegiatan_id === target.id).length;
      const assCount = getTable('assessments').filter((a) => a.kegiatan_id === target.id).length;
      const ok = await confirmModal({
        title: 'Hapus Kegiatan Penilaian',
        message: `Hapus kegiatan "${target.kode} — ${target.nama_kegiatan}"?`,
        detail:
          subCount || assCount
            ? `${subCount} data capaian dan ${assCount} data penilaian terkait kegiatan ini juga akan dihapus.`
            : '',
        confirmLabel: 'Ya, Hapus Kegiatan',
        tone: 'danger',
      });
      if (!ok) return;
      try {
        adminActions.deleteKegiatan(target.id);
        toast(`Kegiatan "${target.nama_kegiatan}" berhasil dihapus.`, 'success');
        renderAdminKegiatan(view);
      } catch (err) {
        toast(err.message, 'error');
      }
    })
  );
}

function openKegiatanModal(kegiatan, onSaved) {
  const isEdit = Boolean(kegiatan);
  const existingList = getTable('kegiatan');
  const suggestedKode = isEdit ? kegiatan.kode : suggestNextKode(existingList);

  openModal({
    title: isEdit ? 'Edit Kegiatan Penilaian' : 'Tambah Kegiatan Penilaian',
    subtitle: isEdit ? `ID ${kegiatan.id} · Perbarui detail dan bobot nilai maksimal.` : 'Tambahkan butir kegiatan baru ke daftar penilaian.',
    bodyHtml: `
      <form id="kegiatan-form" novalidate class="space-y-4">
        <div id="modal-error" role="alert" class="hidden flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700"></div>

        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label for="k-kode" class="block text-sm font-medium text-slate-700">Kode Kegiatan</label>
            <input id="k-kode" name="kode" required value="${escapeHtml(suggestedKode)}" placeholder="mis. ARS-06"
              class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
          </div>
          <div>
            <label for="k-nilai" class="block text-sm font-medium text-slate-700">Nilai Maksimal</label>
            <input id="k-nilai" name="nilai_maks" type="number" min="1" step="any" required value="${escapeHtml(kegiatan?.nilai_maks ?? '10')}" placeholder="mis. 15"
              class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
          </div>
        </div>

        <div>
          <label for="k-nama" class="block text-sm font-medium text-slate-700">Nama Kegiatan</label>
          <input id="k-nama" name="nama_kegiatan" required value="${escapeHtml(kegiatan?.nama_kegiatan ?? '')}" placeholder="mis. Pembinaan Kearsipan Unit Pengolah"
            class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
        </div>

        <div>
          <label for="k-deskripsi" class="block text-sm font-medium text-slate-700">Deskripsi</label>
          <textarea id="k-deskripsi" name="deskripsi" rows="3" required placeholder="Uraian singkat ruang lingkup dan keluaran kegiatan"
            class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">${escapeHtml(kegiatan?.deskripsi ?? '')}</textarea>
        </div>

        <div class="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <button type="button" data-modal-close class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Batal</button>
          <button type="submit" class="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">${isEdit ? 'Simpan Perubahan' : 'Tambah Kegiatan'}</button>
        </div>
      </form>`,
    onMount(modalEl, close) {
      const form = modalEl.querySelector('#kegiatan-form');
      const errBox = modalEl.querySelector('#modal-error');
      modalEl.querySelector('#k-nama').focus();

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        errBox.classList.add('hidden');
        const fd = new FormData(form);
        try {
          const saved = adminActions.saveKegiatan({
            id: kegiatan?.id ?? '',
            kode: fd.get('kode'),
            nama_kegiatan: fd.get('nama_kegiatan'),
            deskripsi: fd.get('deskripsi'),
            nilai_maks: fd.get('nilai_maks'),
          });
          toast(
            isEdit ? `Kegiatan "${saved.nama_kegiatan}" berhasil diperbarui.` : `Kegiatan "${saved.nama_kegiatan}" berhasil ditambahkan.`,
            'success'
          );
          close();
          onSaved();
        } catch (err) {
          errBox.innerHTML = `${icon('alert', 'w-5 h-5 shrink-0')}<span>${escapeHtml(err.message)}</span>`;
          errBox.classList.remove('hidden');
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ */
/* 4. Plotting Asesor & Daftar Tanggung Jawab per Asesor               */
/* ------------------------------------------------------------------ */

let plottingTab = 'all'; // 'all' | 'assign' | 'responsibility'

export function renderAdminPlotting(view) {
  assertRole(ROLE);
  const users = getTable('users');
  const userMap = getUserMap();
  const asesiList = users.filter((u) => u.role === 'asesi');
  const asesorList = users.filter((u) => u.role === 'asesor');
  const plottingList = getTable('plotting');
  const plotByAsesi = new Map(plottingList.map((p) => [p.asesi_id, p]));

  const plottedCount = asesiList.filter((a) => plotByAsesi.has(a.id)).length;
  const unplottedCount = asesiList.length - plottedCount;

  const optionsHtml = (selectedId, placeholder) =>
    `<option value="">${escapeHtml(placeholder)}</option>` +
    asesorList
      .map(
        (as) =>
          `<option value="${escapeHtml(as.id)}" ${as.id === selectedId ? 'selected' : ''}>${escapeHtml(as.nama)} (${escapeHtml(as.username)})</option>`
      )
      .join('');

  const plottingSectionHtml = card(
    'Penetapan Plotting Asesor',
    asesiList.length
      ? `<div class="mb-4 flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-800">
          ${icon('info', 'w-4 h-4 shrink-0 mt-0.5')}
          <span>Setiap Asesi wajib memiliki <strong>tepat 2 Asesor yang berbeda</strong> (Asesor 1 ≠ Asesor 2). Perubahan langsung tersimpan ke <span class="font-mono">plotting.csv</span> dan memperbarui daftar tanggung jawab asesor.</span>
        </div>
        ${
          asesorList.length < 2
            ? `<div class="mb-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">${icon('alert', 'w-4 h-4 shrink-0 mt-0.5')}<span>Minimal diperlukan 2 akun Asesor untuk melakukan plotting. Tambahkan asesor di menu <a href="#/admin/pengguna" class="underline font-semibold">Kelola Pengguna</a>.</span></div>`
            : ''
        }
        <div class="overflow-x-auto -mx-5">
          <table class="min-w-full text-sm">
            <thead class="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th class="px-5 py-3">Asesi</th>
                <th class="px-5 py-3 min-w-[14rem]">Asesor 1</th>
                <th class="px-5 py-3 min-w-[14rem]">Asesor 2</th>
                <th class="px-5 py-3">Status</th>
                <th class="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${asesiList
                .map((a) => {
                  const p = plotByAsesi.get(a.id);
                  const sub = getSubmissionSummary(a.id);
                  return `
                  <tr class="align-top hover:bg-slate-50/60" data-plot-row="${escapeHtml(a.id)}">
                    <td class="px-5 py-3.5">
                      <p class="font-medium text-slate-900">${escapeHtml(a.nama)}</p>
                      <p class="text-xs text-slate-500 font-mono">NIP ${escapeHtml(a.nip)}</p>
                      <div class="mt-1">${statusBadge(sub.status)}</div>
                    </td>
                    <td class="px-5 py-3.5">
                      <select aria-label="Asesor 1 untuk ${escapeHtml(a.nama)}" data-asesor-1="${escapeHtml(a.id)}"
                        class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
                        ${optionsHtml(p?.asesor_1_id ?? '', '-- Pilih Asesor 1 --')}
                      </select>
                    </td>
                    <td class="px-5 py-3.5">
                      <select aria-label="Asesor 2 untuk ${escapeHtml(a.nama)}" data-asesor-2="${escapeHtml(a.id)}"
                        class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
                        ${optionsHtml(p?.asesor_2_id ?? '', '-- Pilih Asesor 2 --')}
                      </select>
                    </td>
                    <td class="px-5 py-3.5">
                      ${p ? statusBadge('TERPLOTTING') : statusBadge('BELUM DIPLOTTING')}
                      ${p ? `<p class="text-[11px] text-slate-400 font-mono mt-1">${escapeHtml(p.id)}</p>` : ''}
                    </td>
                    <td class="px-5 py-3.5 text-right whitespace-nowrap space-x-1.5">
                      <button type="button" data-save-plot="${escapeHtml(a.id)}"
                        class="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">
                        Simpan
                      </button>
                      ${
                        p
                          ? `<button type="button" data-delete-plot="${escapeHtml(a.id)}"
                              class="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                              title="Hapus plotting">Hapus</button>`
                          : ''
                      }
                    </td>
                  </tr>
                  <tr data-plot-error-row="${escapeHtml(a.id)}" class="hidden bg-rose-50/70">
                    <td colspan="5" class="px-5 py-2 text-xs text-rose-700">
                      <div class="flex items-center gap-2" role="alert" data-plot-error="${escapeHtml(a.id)}"></div>
                    </td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`
      : emptyState('Belum ada pengguna dengan peran Asesi.'),
    { subtitle: 'Tetapkan Asesor 1 dan Asesor 2 untuk setiap Asesi.' }
  );

  // Hitung daftar tanggung jawab per Asesor
  const asesorCards = asesorList.map((as) => {
    const assignments = plottingList
      .filter((p) => p.asesor_1_id === as.id || p.asesor_2_id === as.id)
      .map((p) => {
        const asesi = userMap.get(p.asesi_id);
        const rolePos = p.asesor_1_id === as.id ? 'Asesor 1' : 'Asesor 2';
        const sub = getSubmissionSummary(p.asesi_id);
        const ass = getAssessmentSummary(p.asesi_id, as.id);
        return { p, asesi, rolePos, sub, ass };
      });
    const as1Count = assignments.filter((x) => x.rolePos === 'Asesor 1').length;
    const as2Count = assignments.filter((x) => x.rolePos === 'Asesor 2').length;
    const doneCount = assignments.filter((x) => x.ass.status === 'SELESAI').length;
    const loadBadgeCls =
      assignments.length === 0
        ? 'bg-slate-100 text-slate-600 ring-slate-500/20'
        : assignments.length <= 2
          ? 'bg-blue-50 text-blue-700 ring-blue-600/20'
          : 'bg-amber-50 text-amber-700 ring-amber-600/20';

    return `
      <div class="rounded-xl border border-slate-200 bg-slate-50/40 p-4 flex flex-col" data-asesor-card="${escapeHtml(as.id)}">
        <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200/80">
          <div class="min-w-0">
            <p class="font-semibold text-slate-900 truncate">${escapeHtml(as.nama)}</p>
            <p class="text-xs text-slate-500 font-mono">NIP ${escapeHtml(as.nip)} · ${escapeHtml(as.username)}</p>
          </div>
          <span class="shrink-0 inline-flex items-center rounded-md px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${loadBadgeCls}" data-asesor-load="${escapeHtml(as.id)}">
            ${assignments.length} Asesi
          </span>
        </div>

        <div class="flex flex-wrap gap-3 text-[11px] text-slate-500 py-2.5 border-b border-slate-100">
          <span>Asesor 1: <strong class="text-slate-700">${as1Count}</strong></span>
          <span>Asesor 2: <strong class="text-slate-700">${as2Count}</strong></span>
          <span>Selesai dinilai: <strong class="text-emerald-700">${doneCount}/${assignments.length}</strong></span>
        </div>

        <div class="pt-3 flex-1">
          ${
            assignments.length
              ? `<ul class="space-y-2">
                  ${assignments
                    .map(
                      ({ p, asesi, rolePos, sub, ass }) => `
                    <li class="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <p class="text-sm font-medium text-slate-900 truncate">${escapeHtml(asesi?.nama ?? p.asesi_id)}</p>
                          <p class="text-[11px] text-slate-500 font-mono">NIP ${escapeHtml(asesi?.nip ?? '-')}</p>
                        </div>
                        <span class="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">${rolePos}</span>
                      </div>
                      <div class="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span class="text-slate-400">Pengajuan:</span>${statusBadge(sub.status)}
                        <span class="text-slate-400 ml-1">Penilaian:</span>${statusBadge(ass.status)}
                        <span class="text-slate-500">(${ass.done}/${ass.total})</span>
                      </div>
                    </li>`
                    )
                    .join('')}
                </ul>`
              : '<p class="text-xs text-slate-400 italic py-4 text-center">Belum ada asesi yang ditugaskan.</p>'
          }
        </div>
      </div>`;
  });

  const responsibilitySectionHtml = card(
    'Daftar Tanggung Jawab per Asesor',
    asesorList.length
      ? `<div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">${asesorCards.join('')}</div>`
      : emptyState('Belum ada pengguna dengan peran Asesor.'),
    { subtitle: 'Menampilkan beban penugasan dan daftar asesi yang menjadi tanggung jawab tiap asesor.' }
  );

  const subTabs = [
    { key: 'all', label: 'Semua' },
    { key: 'assign', label: 'Penetapan Plotting' },
    { key: 'responsibility', label: 'Daftar Tanggung Jawab per Asesor' },
  ];

  view.innerHTML = `
    ${pageHeader('Plotting Asesor', 'Tetapkan 2 asesor berbeda untuk setiap asesi dan pantau distribusi beban penugasan asesor.')}

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 mb-6">
      ${statCard({ label: 'Total Asesi', value: asesiList.length, iconName: 'users', tone: 'blue' })}
      ${statCard({ label: 'Sudah Di-plotting', value: plottedCount, hint: `${asesiList.length ? Math.round((plottedCount / asesiList.length) * 100) : 0}% dari total asesi`, iconName: 'check', tone: 'emerald' })}
      ${statCard({ label: 'Belum Di-plotting', value: unplottedCount, hint: unplottedCount ? 'Perlu ditetapkan' : 'Semua lengkap', iconName: 'alert', tone: unplottedCount ? 'amber' : 'slate' })}
      ${statCard({ label: 'Total Asesor', value: asesorList.length, hint: `Total ${plottingList.length * 2} slot penugasan`, iconName: 'arrows', tone: 'slate' })}
    </div>

    <div class="mb-5 flex flex-wrap gap-1.5" role="tablist" aria-label="Tampilan plotting">
      ${subTabs
        .map((t) => {
          const active = plottingTab === t.key;
          return `<button type="button" role="tab" aria-selected="${active}" data-plot-tab="${t.key}"
            class="rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
              active
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
            }">${escapeHtml(t.label)}</button>`;
        })
        .join('')}
    </div>

    ${plottingTab === 'all' || plottingTab === 'assign' ? plottingSectionHtml : ''}
    ${plottingTab === 'all' || plottingTab === 'responsibility' ? responsibilitySectionHtml : ''}
  `;

  view.querySelectorAll('[data-plot-tab]').forEach((btn) =>
    btn.addEventListener('click', () => {
      plottingTab = btn.dataset.plotTab;
      renderAdminPlotting(view);
    })
  );

  // Hapus pesan error baris saat user mengubah pilihan dropdown
  const clearRowError = (asesiId) => {
    const errRow = view.querySelector(`[data-plot-error-row="${asesiId}"]`);
    const s1 = view.querySelector(`[data-asesor-1="${asesiId}"]`);
    const s2 = view.querySelector(`[data-asesor-2="${asesiId}"]`);
    errRow?.classList.add('hidden');
    for (const s of [s1, s2]) {
      s?.classList.remove('border-rose-400', 'ring-2', 'ring-rose-500/30');
    }
  };

  view.querySelectorAll('[data-asesor-1], [data-asesor-2]').forEach((sel) =>
    sel.addEventListener('change', () => {
      const asesiId = sel.dataset.asesor1 ?? sel.dataset.asesor2;
      clearRowError(asesiId);
    })
  );

  view.querySelectorAll('[data-save-plot]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const asesiId = btn.dataset.savePlot;
      const s1 = view.querySelector(`[data-asesor-1="${asesiId}"]`);
      const s2 = view.querySelector(`[data-asesor-2="${asesiId}"]`);
      clearRowError(asesiId);

      try {
        adminActions.savePlotting({
          asesi_id: asesiId,
          asesor_1_id: s1.value,
          asesor_2_id: s2.value,
        });
        const asesiName = userMap.get(asesiId)?.nama ?? asesiId;
        toast(`Plotting untuk ${asesiName} berhasil disimpan.`, 'success');
        renderAdminPlotting(view);
      } catch (err) {
        const errRow = view.querySelector(`[data-plot-error-row="${asesiId}"]`);
        const errBox = view.querySelector(`[data-plot-error="${asesiId}"]`);
        if (errBox && errRow) {
          errBox.innerHTML = `${icon('alert', 'w-4 h-4 shrink-0')}<span>${escapeHtml(err.message)}</span>`;
          errRow.classList.remove('hidden');
        }
        for (const s of [s1, s2]) {
          s.classList.add('border-rose-400', 'ring-2', 'ring-rose-500/30');
        }
        toast(err.message, 'error');
      }
    })
  );

  view.querySelectorAll('[data-delete-plot]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const asesiId = btn.dataset.deletePlot;
      const asesiName = userMap.get(asesiId)?.nama ?? asesiId;
      const ok = await confirmModal({
        title: 'Hapus Plotting Asesor',
        message: `Hapus penetapan asesor untuk "${asesiName}"?`,
        detail: 'Asesi tidak akan bisa mengirim pengajuan penilaian sebelum 2 asesor ditetapkan kembali.',
        confirmLabel: 'Ya, Hapus Plotting',
        tone: 'danger',
      });
      if (!ok) return;
      try {
        adminActions.deletePlotting(asesiId);
        toast(`Plotting untuk ${asesiName} dihapus.`, 'success');
        renderAdminPlotting(view);
      } catch (err) {
        toast(err.message, 'error');
      }
    })
  );
}

/* ------------------------------------------------------------------ */
/* 5. Manajemen Data CSV                                               */
/* ------------------------------------------------------------------ */

export function renderAdminData(view) {
  assertRole(ROLE);
  const info = getStorageInfo();
  const recap = getRecapitulationData();

  const tableDescriptions = {
    users: 'Data akun pengguna (Admin, Asesi, Asesor)',
    kegiatan: 'Master kegiatan penilaian & bobot nilai maksimal',
    plotting: 'Penetapan 2 asesor berbeda per asesi',
    submissions: 'Capaian kinerja & tautan bukti dukung asesi',
    assessments: 'Skor & catatan penilaian independen per asesor',
  };

  view.innerHTML = `
    ${pageHeader('Manajemen Data CSV', 'Unduh laporan rekapitulasi, ekspor/impor per tabel CSV, atau reset data simulasi awal.')}

    ${card(
      'Laporan Rekapitulasi Penilaian (.csv)',
      `<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div class="space-y-1">
          <p class="text-sm text-slate-700">Unduh laporan gabungan berisi seluruh Asesi (${recap.kpi.totalAsesi} baris), status pengajuan, skor Asesor 1 & Asesor 2 secara terpisah, nilai rata-rata akhir, persentase, dan predikat.</p>
          <p class="text-xs text-slate-500">Format RFC 4180 dengan UTF-8 BOM — langsung rapi saat dibuka di Microsoft Excel maupun Google Sheets.</p>
        </div>
        <button type="button" id="btn-export-rekap"
          class="shrink-0 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 transition-colors">
          ${icon('download', 'w-4 h-4')}Export Rekapitulasi (.csv)
        </button>
      </div>`,
      { subtitle: `${recap.kpi.completedCount}/${recap.kpi.totalAsesi} asesi selesai dinilai 2/2 asesor.` }
    )}

    ${card(
      'Export / Import per Tabel CSV',
      `<div class="overflow-x-auto -mx-5">
        <table class="min-w-full text-sm">
          <thead class="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3">File Tabel</th>
              <th class="px-5 py-3">Keterangan</th>
              <th class="px-5 py-3 text-right">Baris</th>
              <th class="px-5 py-3 text-right">Ukuran</th>
              <th class="px-5 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${TABLE_NAMES.map(
              (t) => `
              <tr class="hover:bg-slate-50/60">
                <td class="px-5 py-3"><span class="inline-flex items-center gap-2 font-mono text-slate-800">${icon('document', 'w-4 h-4 text-slate-400')}${t}.csv</span></td>
                <td class="px-5 py-3 text-xs text-slate-500">${escapeHtml(tableDescriptions[t] ?? '')}</td>
                <td class="px-5 py-3 text-right font-medium text-slate-800 tabular-nums">${info.tables[t]?.rows ?? 0}</td>
                <td class="px-5 py-3 text-right text-xs text-slate-500 tabular-nums">${escapeHtml(formatBytes(info.tables[t]?.bytes ?? 0))}</td>
                <td class="px-5 py-3 text-right whitespace-nowrap space-x-2">
                  <button type="button" data-export="${t}" class="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700">${icon('download', 'w-3.5 h-3.5')}Export</button>
                  <label class="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                    Import<input type="file" accept=".csv,text/csv" data-import="${t}" class="sr-only">
                  </label>
                </td>
              </tr>`
            ).join('')}
          </tbody>
        </table>
      </div>`,
      {
        subtitle: `Total penyimpanan browser: ${formatBytes(info.totalBytes)}. Header CSV divalidasi otomatis sebelum impor disimpan.`,
      }
    )}

    ${card(
      'Reset ke Data Simulasi Awal',
      `<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <p class="text-sm text-slate-600">Kembalikan kelima tabel ke isi file <span class="font-mono">data/*.csv</span> bawaan. Seluruh perubahan yang tersimpan di browser ini akan dihapus.</p>
        <button type="button" id="btn-reset" class="shrink-0 inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700">
          ${icon('refresh', 'w-4 h-4')}Reset ke Data Simulasi Awal
        </button>
      </div>`
    )}`;

  view.querySelector('#btn-export-rekap').addEventListener('click', () => {
    try {
      const res = adminActions.exportRecapitulationCSV({ download: true });
      toast(`Laporan ${res.filename} berhasil diunduh (${res.rows} asesi).`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  view.querySelectorAll('[data-export]').forEach((btn) =>
    btn.addEventListener('click', () => {
      try {
        adminActions.exportCSV(btn.dataset.export);
        toast(`Tabel ${btn.dataset.export}.csv berhasil diekspor.`, 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    })
  );

  view.querySelectorAll('[data-import]').forEach((input) =>
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const { table, rows } = adminActions.importCSV(input.dataset.import, await file.text());
        toast(`Impor ${table}.csv berhasil (${rows} baris).`, 'success');
        renderAdminData(view);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        input.value = '';
      }
    })
  );

  view.querySelector('#btn-reset').addEventListener('click', async () => {
    const ok = await confirmModal({
      title: 'Reset ke Data Simulasi Awal',
      message: 'Kembalikan seluruh 5 tabel CSV ke data simulasi awal?',
      detail: 'Semua perubahan yang tersimpan di browser ini (pengguna, kegiatan, plotting, capaian, dan penilaian) akan diganti dengan data awal dari data/*.csv.',
      confirmLabel: 'Ya, Reset Data',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await adminActions.resetAll();
      toast('Data berhasil di-reset ke kondisi simulasi awal.', 'success');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}
