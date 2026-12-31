/**
 * csvStore.js — Data layer SIPKA berbasis CSV.
 *
 * - Setiap tabel disimpan di localStorage sebagai STRING CSV (bukan JSON).
 * - Jika localStorage kosong / rusak, data awal di-fetch dari `data/<tabel>.csv`.
 * - Parser & serializer CSV mengikuti RFC 4180: mendukung koma, kutip ganda ("")
 *   dan baris baru di dalam field yang dikutip, CRLF/LF, serta BOM UTF-8.
 *
 * API utama:
 *   initStore(), getTable(name), saveTable(name, rows),
 *   exportTableToCSV(name), importTableFromCSV(name, csvText), resetToDefaultCSV()
 */

/* ------------------------------------------------------------------ */
/* Konfigurasi & skema                                                 */
/* ------------------------------------------------------------------ */

export const TABLE_NAMES = Object.freeze(['users', 'kegiatan', 'plotting', 'submissions', 'assessments']);

export const SCHEMAS = Object.freeze({
  users: Object.freeze(['id', 'username', 'password', 'nama', 'role', 'nip']),
  kegiatan: Object.freeze(['id', 'kode', 'nama_kegiatan', 'deskripsi', 'nilai_maks']),
  plotting: Object.freeze(['id', 'asesi_id', 'asesor_1_id', 'asesor_2_id']),
  submissions: Object.freeze(['id', 'asesi_id', 'kegiatan_id', 'capaian', 'link_bukti', 'status', 'updated_at']),
  assessments: Object.freeze(['id', 'asesi_id', 'asesor_id', 'kegiatan_id', 'nilai', 'catatan', 'status', 'updated_at']),
});

const ID_PREFIX = Object.freeze({ users: 'U', kegiatan: 'K', plotting: 'P', submissions: 'S', assessments: 'A' });

const STORAGE_PREFIX = 'sipka:csv:';
const META_KEY = 'sipka:meta';
/** Naikkan angka ini bila skema berubah agar data lama di browser di-reset otomatis. */
const STORE_VERSION = 1;
/** Relatif terhadap file modul ini, sehingga tetap benar di sub-path (mis. GitHub Pages). */
const DATA_DIR = new URL('../data/', import.meta.url);

/* ------------------------------------------------------------------ */
/* Storage (localStorage dengan fallback memori)                       */
/* ------------------------------------------------------------------ */

let persistent = true;
const storage = (() => {
  try {
    const ls = globalThis.localStorage;
    const probe = '__sipka_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    persistent = false;
    console.warn('[csvStore] localStorage tidak tersedia; data hanya disimpan di memori (hilang saat reload).');
    const mem = new Map();
    return {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => void mem.set(k, String(v)),
      removeItem: (k) => void mem.delete(k),
    };
  }
})();

const storageKey = (name) => STORAGE_PREFIX + name;

function writeStorage(name, csvText) {
  try {
    storage.setItem(storageKey(name), csvText);
  } catch (err) {
    const quota = err && (err.name === 'QuotaExceededError' || err.code === 22);
    throw new Error(
      quota
        ? `Penyimpanan browser penuh saat menyimpan tabel "${name}". Ekspor data lalu kosongkan sebagian data.`
        : `Gagal menyimpan tabel "${name}" ke localStorage: ${err?.message ?? err}`
    );
  }
}

/* ------------------------------------------------------------------ */
/* Parser & serializer CSV                                             */
/* ------------------------------------------------------------------ */

export class CSVParseError extends Error {
  constructor(message, line) {
    super(`CSV tidak valid (baris ${line}): ${message}`);
    this.name = 'CSVParseError';
    this.line = line;
  }
}

/**
 * Mengubah teks CSV menjadi matriks string (array of array).
 * Baris kosong diabaikan. Melempar CSVParseError jika ada kutip yang tidak ditutup.
 */
export function parseCSV(text, { delimiter = ',' } = {}) {
  if (typeof text !== 'string') throw new TypeError('parseCSV: input harus berupa string.');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // buang BOM

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldWasQuoted = false;
  let line = 1;
  let quoteStartLine = 1;

  const endField = () => {
    row.push(field);
    field = '';
    fieldWasQuoted = false;
  };
  const endRow = () => {
    const quoted = fieldWasQuoted;
    endField();
    // abaikan baris yang benar-benar kosong (bukan `""` eksplisit)
    if (!(row.length === 1 && row[0] === '' && !quoted)) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'; // kutip ganda yang di-escape
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (c === '\n') line++;
        field += c;
      }
      continue;
    }

    if (c === '"' && field === '' && !fieldWasQuoted) {
      inQuotes = true;
      fieldWasQuoted = true;
      quoteStartLine = line;
    } else if (c === delimiter) {
      endField();
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
    } else {
      field += c; // termasuk kutip "liar" di tengah field (diperlakukan literal)
    }
  }

  if (inQuotes) throw new CSVParseError('tanda kutip pembuka tidak ditutup.', quoteStartLine);
  if (field !== '' || row.length > 0 || fieldWasQuoted) endRow();
  return rows;
}

function escapeField(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Mengubah array objek menjadi teks CSV dengan urutan kolom `headers`. */
export function serializeCSV(headers, rows) {
  const lines = [headers.map(escapeField).join(',')];
  for (const r of rows) lines.push(headers.map((h) => escapeField(r?.[h])).join(','));
  return lines.join('\r\n') + '\r\n';
}

/* ------------------------------------------------------------------ */
/* Konversi matriks <-> objek sesuai skema                             */
/* ------------------------------------------------------------------ */

function assertTable(name) {
  if (!Object.prototype.hasOwnProperty.call(SCHEMAS, name)) {
    throw new Error(`Tabel "${name}" tidak dikenal. Tabel yang tersedia: ${TABLE_NAMES.join(', ')}.`);
  }
}

/** Parse teks CSV menjadi array objek; validasi header terhadap skema tabel. */
function csvToRows(name, csvText) {
  const matrix = parseCSV(csvText);
  if (matrix.length === 0) throw new Error(`CSV tabel "${name}" kosong (tidak ada baris header).`);

  const header = matrix[0].map((h) => h.trim().toLowerCase());
  const schema = SCHEMAS[name];
  const missing = schema.filter((col) => !header.includes(col));
  if (missing.length) {
    throw new Error(`Header CSV tabel "${name}" tidak lengkap. Kolom hilang: ${missing.join(', ')}.`);
  }
  const extra = header.filter((h) => h && !schema.includes(h));
  if (extra.length) console.warn(`[csvStore] Kolom tidak dikenal di "${name}" diabaikan: ${extra.join(', ')}`);

  const index = Object.fromEntries(schema.map((col) => [col, header.indexOf(col)]));
  return matrix
    .slice(1)
    .filter((cells) => cells.some((v) => v.trim() !== ''))
    .map((cells) => Object.fromEntries(schema.map((col) => [col, cells[index[col]] ?? ''])));
}

/** Normalisasi baris: hanya kolom skema, nilai string, id otomatis, id unik. */
function normalizeRows(name, rows) {
  if (!Array.isArray(rows)) throw new TypeError(`saveTable("${name}"): rows harus berupa array.`);
  const schema = SCHEMAS[name];
  const out = rows.map((r, i) => {
    if (!r || typeof r !== 'object') throw new TypeError(`saveTable("${name}"): baris ke-${i + 1} bukan objek.`);
    return Object.fromEntries(schema.map((col) => [col, r[col] === null || r[col] === undefined ? '' : String(r[col])]));
  });

  // id kosong -> buat otomatis
  for (const r of out) if (r.id.trim() === '') r.id = generateId(name, out);

  const seen = new Set();
  for (const r of out) {
    if (seen.has(r.id)) throw new Error(`saveTable("${name}"): id duplikat "${r.id}".`);
    seen.add(r.id);
  }
  return out;
}

function generateId(name, rows) {
  const prefix = ID_PREFIX[name];
  const pattern = new RegExp(`^${prefix}(\\d+)$`);
  let max = 0;
  let width = 0;
  for (const r of rows) {
    const m = pattern.exec(String(r.id ?? ''));
    if (m) {
      max = Math.max(max, Number(m[1]));
      width = Math.max(width, m[1].length);
    }
  }
  return prefix + String(max + 1).padStart(width || 3, '0');
}

/* ------------------------------------------------------------------ */
/* State, event, dan util                                              */
/* ------------------------------------------------------------------ */

/** @type {Map<string, Array<Record<string,string>>>} */
const cache = new Map();
const listeners = new Set();
let initPromise = null;
let ready = false;

const clone = (rows) => rows.map((r) => ({ ...r }));

function emit(detail) {
  for (const fn of listeners) {
    try {
      fn(detail);
    } catch (err) {
      console.error('[csvStore] listener error:', err);
    }
  }
}

function ensureReady() {
  if (!ready) throw new Error('csvStore belum siap. Panggil `await initStore()` terlebih dahulu.');
}

async function fetchDefaultCSV(name) {
  const url = new URL(`${name}.csv`, DATA_DIR);
  let res;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch (err) {
    const hint = globalThis.location?.protocol === 'file:' ? ' Jalankan aplikasi melalui static server (bukan file://).' : '';
    throw new Error(`Gagal mengambil ${url.pathname}: ${err.message}.${hint}`);
  }
  if (!res.ok) throw new Error(`Gagal mengambil ${url.pathname} (HTTP ${res.status}).`);
  return res.text();
}

/* ------------------------------------------------------------------ */
/* API publik                                                          */
/* ------------------------------------------------------------------ */

/**
 * Memuat seluruh tabel ke memori. Sumber: localStorage, atau file default jika kosong/rusak.
 * Aman dipanggil berkali-kali (hasil di-memoize). Gunakan `{ force: true }` untuk memuat ulang.
 * @returns {Promise<Record<string, {source: 'localStorage'|'default', rows: number}>>}
 */
export function initStore({ force = false } = {}) {
  if (initPromise && !force) return initPromise;

  initPromise = (async () => {
    const meta = safeJSON(storage.getItem(META_KEY));
    if (!meta || meta.version !== STORE_VERSION) {
      if (meta) console.info(`[csvStore] Versi data berubah (${meta.version} → ${STORE_VERSION}); memuat ulang data default.`);
      for (const name of TABLE_NAMES) storage.removeItem(storageKey(name));
    }

    const results = await Promise.allSettled(
      TABLE_NAMES.map(async (name) => {
        const stored = storage.getItem(storageKey(name));
        if (stored !== null) {
          try {
            return { name, source: 'localStorage', rows: csvToRows(name, stored) };
          } catch (err) {
            console.warn(`[csvStore] Data "${name}" di localStorage rusak, memakai default. (${err.message})`);
          }
        }
        const text = await fetchDefaultCSV(name);
        return { name, source: 'default', rows: csvToRows(name, text), text };
      })
    );

    const errors = results.filter((r) => r.status === 'rejected').map((r) => r.reason?.message ?? String(r.reason));
    if (errors.length) throw new Error(`initStore gagal:\n- ${errors.join('\n- ')}`);

    const summary = {};
    for (const { value } of results) {
      cache.set(value.name, value.rows);
      if (value.source === 'default') writeStorage(value.name, serializeCSV(SCHEMAS[value.name], value.rows));
      summary[value.name] = { source: value.source, rows: value.rows.length };
    }
    writeMeta({ version: STORE_VERSION, initializedAt: new Date().toISOString() });
    ready = true;
    emit({ type: 'init', tables: [...TABLE_NAMES] });
    return summary;
  })();

  initPromise.catch(() => {
    initPromise = null; // izinkan retry
  });
  return initPromise;
}

/** Mengembalikan salinan seluruh baris tabel (aman dimodifikasi). */
export function getTable(name) {
  assertTable(name);
  ensureReady();
  return clone(cache.get(name));
}

/**
 * Menyimpan seluruh isi tabel (replace). Baris tanpa id akan diberi id otomatis.
 * @returns {Array<Record<string,string>>} salinan baris yang telah dinormalisasi.
 */
export function saveTable(name, rows) {
  assertTable(name);
  ensureReady();
  const normalized = normalizeRows(name, rows);
  writeStorage(name, serializeCSV(SCHEMAS[name], normalized));
  cache.set(name, normalized);
  writeMeta({ lastSavedAt: new Date().toISOString() });
  emit({ type: 'save', table: name });
  return clone(normalized);
}

/**
 * Mengembalikan isi tabel sebagai teks CSV.
 * Opsi `{ download: true }` sekaligus mengunduh file `<tabel>.csv` di browser.
 */
export function exportTableToCSV(name, { download = false, filename = `${name}.csv` } = {}) {
  assertTable(name);
  ensureReady();
  const csv = serializeCSV(SCHEMAS[name], cache.get(name));
  if (download && typeof document !== 'undefined') {
    // BOM agar Excel membaca UTF-8 dengan benar
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return csv;
}

/**
 * Mengganti seluruh isi tabel dengan data dari teks CSV (atomik: gagal = tidak ada perubahan).
 * @returns {{table: string, rows: number}}
 */
export function importTableFromCSV(name, csvText) {
  assertTable(name);
  ensureReady();
  const rows = csvToRows(name, csvText);
  const saved = saveTable(name, rows);
  return { table: name, rows: saved.length };
}

/**
 * Mengembalikan tabel ke data default dari `data/*.csv`.
 * Tanpa argumen: semua tabel. Semua file diambil dulu sebelum menulis (tidak setengah jalan).
 */
export async function resetToDefaultCSV(names = TABLE_NAMES) {
  const list = Array.isArray(names) ? names : [names];
  list.forEach(assertTable);

  const loaded = await Promise.all(list.map(async (name) => ({ name, rows: csvToRows(name, await fetchDefaultCSV(name)) })));

  const summary = {};
  for (const { name, rows } of loaded) {
    writeStorage(name, serializeCSV(SCHEMAS[name], rows));
    cache.set(name, rows);
    summary[name] = { source: 'default', rows: rows.length };
  }
  const now = new Date().toISOString();
  writeMeta({ version: STORE_VERSION, lastSavedAt: now, resetAt: now });
  ready = ready || list.length === TABLE_NAMES.length;
  emit({ type: 'reset', tables: list });
  return summary;
}

/* ------------------------------------------------------------------ */
/* Helper tambahan                                                     */
/* ------------------------------------------------------------------ */

/** Id berikutnya untuk tabel, mis. "S009". */
export function nextId(name) {
  assertTable(name);
  ensureReady();
  return generateId(name, cache.get(name));
}

export const getSchema = (name) => (assertTable(name), [...SCHEMAS[name]]);
export const isReady = () => ready;

/** Daftarkan listener perubahan data. Mengembalikan fungsi untuk berhenti berlangganan. */
export function onStoreChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Info status penyimpanan untuk indikator UI.
 * @returns {{persistent: boolean, ready: boolean, totalBytes: number, lastSavedAt: string|null,
 *   initializedAt: string|null, resetAt: string|null, tables: Record<string, {rows: number, bytes: number}>}}
 */
export function getStorageInfo() {
  const meta = safeJSON(storage.getItem(META_KEY)) ?? {};
  const encoder = new TextEncoder();
  const tables = {};
  let totalBytes = 0;
  for (const name of TABLE_NAMES) {
    const bytes = encoder.encode(storage.getItem(storageKey(name)) ?? '').length;
    totalBytes += bytes;
    tables[name] = { rows: cache.get(name)?.length ?? 0, bytes };
  }
  return {
    persistent,
    ready,
    totalBytes,
    lastSavedAt: meta.lastSavedAt ?? null,
    initializedAt: meta.initializedAt ?? null,
    resetAt: meta.resetAt ?? null,
    tables,
  };
}

function writeMeta(patch) {
  const current = safeJSON(storage.getItem(META_KEY)) ?? {};
  try {
    storage.setItem(META_KEY, JSON.stringify({ ...current, ...patch }));
  } catch (err) {
    console.warn('[csvStore] Gagal menulis metadata:', err?.message ?? err);
  }
}

function safeJSON(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

// Sinkronisasi antar-tab: jika tab lain mengubah data, perbarui cache di tab ini.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (!ready || !e.key || !e.key.startsWith(STORAGE_PREFIX)) return;
    const name = e.key.slice(STORAGE_PREFIX.length);
    if (!SCHEMAS[name] || e.newValue === null) return;
    try {
      cache.set(name, csvToRows(name, e.newValue));
      emit({ type: 'sync', table: name });
    } catch (err) {
      console.warn(`[csvStore] Gagal sinkronisasi tabel "${name}" dari tab lain:`, err.message);
    }
  });
}
