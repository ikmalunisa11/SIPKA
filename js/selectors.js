/**
 * selectors.js — Turunan data (status pengajuan, progres penilaian) yang dipakai lintas modul.
 * Murni membaca dari csvStore; tidak ada efek samping.
 */
import { getTable } from './csvStore.js';

export const SUBMISSION_STATUS = Object.freeze({ EMPTY: 'BELUM DIISI', DRAFT: 'DRAFT', SUBMITTED: 'DIAJUKAN' });
export const ASSESSMENT_STATUS = Object.freeze({ NONE: 'BELUM DINILAI', DRAFT: 'DRAFT', DONE: 'SELESAI' });

export const getUserMap = () => new Map(getTable('users').map((u) => [u.id, u]));

export const getPlottingFor = (asesiId) => getTable('plotting').find((p) => p.asesi_id === asesiId) ?? null;

/** Status pengajuan seorang asesi + jumlah kegiatan yang terisi dan lengkap. */
export function getSubmissionSummary(asesiId) {
  const kegiatanIds = new Set(getTable('kegiatan').map((k) => k.id));
  const total = kegiatanIds.size;
  const rows = getTable('submissions').filter((s) => s.asesi_id === asesiId && kegiatanIds.has(s.kegiatan_id));
  const filled = rows.filter((s) => s.capaian.trim() !== '').length;
  const complete = rows.filter((s) => s.capaian.trim() !== '' && s.link_bukti.trim() !== '').length;
  const status = rows.some((s) => s.status === 'DIAJUKAN')
    ? SUBMISSION_STATUS.SUBMITTED
    : rows.length
      ? SUBMISSION_STATUS.DRAFT
      : SUBMISSION_STATUS.EMPTY;
  const latestUpdatedAt =
    rows
      .map((r) => r.updated_at)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
  return { status, filled, complete, total, rows, latestUpdatedAt };
}

/** Progres penilaian satu asesor terhadap satu asesi. */
export function getAssessmentSummary(asesiId, asesorId) {
  const kegiatanIds = new Set(getTable('kegiatan').map((k) => k.id));
  const total = kegiatanIds.size;
  const rows = getTable('assessments').filter(
    (a) => a.asesi_id === asesiId && a.asesor_id === asesorId && kegiatanIds.has(a.kegiatan_id)
  );
  const done = rows.filter((a) => a.status === 'SELESAI').length;
  const score = rows.reduce((sum, a) => sum + (Number(a.nilai) || 0), 0);
  const status =
    total > 0 && done >= total ? ASSESSMENT_STATUS.DONE : rows.length ? ASSESSMENT_STATUS.DRAFT : ASSESSMENT_STATUS.NONE;
  return { status, done, total, score, rows };
}

/**
 * Status progres menyeluruh untuk Dashboard Asesi (5 tahap real-time):
 * - Belum Mengisi
 * - Draft
 * - Diajukan - Menunggu Penilaian
 * - Dinilai 1/2 Asesor
 * - Penilaian Selesai
 */
export function getAsesiProgress(asesiId) {
  const users = getUserMap();
  const sub = getSubmissionSummary(asesiId);
  const plot = getPlottingFor(asesiId);

  const asesorEntries = plot
    ? [
        { slot: 'Asesor 1', id: plot.asesor_1_id },
        { slot: 'Asesor 2', id: plot.asesor_2_id },
      ]
        .filter((e) => e.id)
        .map((e) => {
          const user = users.get(e.id);
          const ass = getAssessmentSummary(asesiId, e.id);
          return {
            slot: e.slot,
            id: e.id,
            nama: user?.nama ?? e.id,
            nip: user?.nip ?? '-',
            valid: user?.role === 'asesor',
            done: ass.status === ASSESSMENT_STATUS.DONE,
            progressLabel: ass.status === ASSESSMENT_STATUS.DONE ? 'Selesai' : 'Menunggu',
          };
        })
    : [];

  const isPlotted =
    asesorEntries.length === 2 &&
    asesorEntries[0].id !== asesorEntries[1].id &&
    asesorEntries.every((a) => a.valid);

  const doneAsesorCount = asesorEntries.filter((a) => a.done).length;

  let stage;
  if (sub.status === SUBMISSION_STATUS.EMPTY) {
    stage = {
      key: 'EMPTY',
      label: 'Belum Mengisi',
      tone: 'slate',
      description: 'Silakan isi deskripsi capaian kinerja dan tautan bukti dukung pada seluruh kegiatan di bawah.',
    };
  } else if (sub.status === SUBMISSION_STATUS.DRAFT) {
    stage = {
      key: 'DRAFT',
      label: 'Draft',
      tone: 'amber',
      description: `Tersimpan ${sub.complete} dari ${sub.total} kegiatan lengkap (capaian & tautan bukti). Lengkapi seluruh kegiatan lalu kirim pengajuan.`,
    };
  } else if (isPlotted && doneAsesorCount >= 2) {
    stage = {
      key: 'COMPLETED',
      label: 'Penilaian Selesai',
      tone: 'emerald',
      description: 'Kedua asesor telah menyelesaikan penilaian kinerja Anda.',
    };
  } else if (doneAsesorCount > 0) {
    stage = {
      key: 'PARTIAL',
      label: `Dinilai ${doneAsesorCount}/2 Asesor`,
      tone: 'amber',
      description: `${doneAsesorCount} dari 2 asesor telah menyelesaikan penilaian. Menunggu asesor lainnya menyelesaikan penilaian.`,
    };
  } else {
    stage = {
      key: 'SUBMITTED',
      label: 'Diajukan - Menunggu Penilaian',
      tone: 'blue',
      description: 'Pengajuan kinerja Anda telah dikirim dan terkunci. Menunggu penilaian dari kedua asesor.',
    };
  }

  return { sub, plot, isPlotted, asesorEntries, doneAsesorCount, stage };
}

/** Predikat skor berdasarkan persentase terhadap nilai maksimal. */
export function getScoreGrade(score, maxScore) {
  if (score === null || score === undefined || !maxScore || maxScore <= 0) {
    return { label: '-', cls: 'bg-slate-100 text-slate-600 ring-slate-500/20' };
  }
  const pct = (score / maxScore) * 100;
  if (pct >= 90) return { label: 'Sangat Baik', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' };
  if (pct >= 75) return { label: 'Baik', cls: 'bg-blue-50 text-blue-700 ring-blue-600/20' };
  if (pct >= 60) return { label: 'Cukup', cls: 'bg-amber-50 text-amber-700 ring-amber-600/20' };
  return { label: 'Perlu Pembinaan', cls: 'bg-rose-50 text-rose-700 ring-rose-600/20' };
}

/**
 * Rekapitulasi & KPI penilaian seluruh Asesi (single source of truth).
 * Seluruh total nilai dan rata-rata dihitung dinamis dari `assessments.csv` & `kegiatan.csv`.
 */
export function getRecapitulationData() {
  const users = getUserMap();
  const kegiatan = getTable('kegiatan');
  const maxScore = kegiatan.reduce((s, k) => s + (Number(k.nilai_maks) || 0), 0);
  const asesiList = [...users.values()].filter((u) => u.role === 'asesi');
  const asesorCount = [...users.values()].filter((u) => u.role === 'asesor').length;

  const buildAsesorSide = (asesiId, asesorId) => {
    if (!asesorId) return null;
    const u = users.get(asesorId);
    const ass = getAssessmentSummary(asesiId, asesorId);
    const scoredCount = ass.rows.filter((r) => String(r.nilai).trim() !== '').length;
    const byKegiatan = new Map(ass.rows.map((r) => [r.kegiatan_id, r]));
    const statusLabel =
      ass.status === ASSESSMENT_STATUS.DONE
        ? 'Selesai'
        : ass.status === ASSESSMENT_STATUS.DRAFT
          ? 'Draft Penilaian'
          : 'Belum Dinilai';
    return {
      id: asesorId,
      nama: u?.nama ?? asesorId,
      nip: u?.nip ?? '-',
      status: ass.status,
      statusLabel,
      done: ass.done,
      scoredCount,
      total: ass.total,
      score: ass.score,
      hasScore: scoredCount > 0,
      byKegiatan,
    };
  };

  const rows = asesiList.map((asesi) => {
    const sub = getSubmissionSummary(asesi.id);
    const subByKegiatan = new Map(sub.rows.map((r) => [r.kegiatan_id, r]));
    const plot = getPlottingFor(asesi.id);
    const asesor1 = buildAsesorSide(asesi.id, plot?.asesor_1_id);
    const asesor2 = buildAsesorSide(asesi.id, plot?.asesor_2_id);
    const isPlotted = Boolean(asesor1 && asesor2 && asesor1.id !== asesor2.id);

    const doneAsesorCount = [asesor1, asesor2].filter((x) => x?.status === ASSESSMENT_STATUS.DONE).length;
    const isComplete = isPlotted && doneAsesorCount === 2;
    const averageScore = isComplete ? (asesor1.score + asesor2.score) / 2 : null;
    const averagePercent = isComplete && maxScore > 0 ? (averageScore / maxScore) * 100 : null;
    const grade = getScoreGrade(averageScore, maxScore);

    let overallStatus;
    if (isComplete) {
      overallStatus = 'Selesai (2/2)';
    } else if (!isPlotted) {
      overallStatus = 'Belum Di-plotting';
    } else if (sub.status !== SUBMISSION_STATUS.SUBMITTED) {
      overallStatus = sub.status === SUBMISSION_STATUS.DRAFT ? 'Draft Asesi' : 'Belum Mengisi';
    } else if (doneAsesorCount === 1) {
      overallStatus = 'Dinilai (1/2)';
    } else {
      overallStatus = 'Menunggu Penilaian (0/2)';
    }

    const details = kegiatan.map((k) => {
      const subRow = subByKegiatan.get(k.id) ?? null;
      const a1Row = asesor1?.byKegiatan.get(k.id) ?? null;
      const a2Row = asesor2?.byKegiatan.get(k.id) ?? null;
      const bothDone =
        a1Row?.status === ASSESSMENT_STATUS.DONE &&
        a2Row?.status === ASSESSMENT_STATUS.DONE &&
        String(a1Row.nilai).trim() !== '' &&
        String(a2Row.nilai).trim() !== '';
      const avgItem = bothDone ? (Number(a1Row.nilai) + Number(a2Row.nilai)) / 2 : null;
      return { kegiatan: k, subRow, a1Row, a2Row, avgItem };
    });

    return {
      asesi,
      sub,
      plot,
      isPlotted,
      asesor1,
      asesor2,
      doneAsesorCount,
      isComplete,
      averageScore,
      averagePercent,
      grade,
      overallStatus,
      details,
    };
  });

  const submittedCount = rows.filter((r) => r.sub.status === SUBMISSION_STATUS.SUBMITTED).length;
  const plottedCount = rows.filter((r) => r.isPlotted).length;
  const completedRows = rows.filter((r) => r.isComplete);
  const completedCount = completedRows.length;
  const overallAverage =
    completedCount > 0 ? completedRows.reduce((sum, r) => sum + r.averageScore, 0) / completedCount : null;
  const overallPercent = overallAverage !== null && maxScore > 0 ? (overallAverage / maxScore) * 100 : null;

  return {
    kegiatan,
    maxScore,
    rows,
    kpi: {
      totalAsesi: rows.length,
      totalAsesor: asesorCount,
      plottedCount,
      submittedCount,
      completedCount,
      overallAverage,
      overallPercent,
    },
  };
}
