# Arsitektur Sistem SIPKA

**SIPKA** (*Sistem Informasi Penilaian Kinerja Jabatan Fungsional Arsiparis*) adalah prototipe aplikasi web statis (*zero build step*) berbasis **HTML5**, **Tailwind CSS (CDN)**, dan **Vanilla JavaScript (ES6 Modules)** tanpa backend server. Seluruh persistensi data menggunakan format **CSV** yang disimpan langsung di `localStorage` browser dengan sumber awal dari folder `/data/*.csv`.

---

## 1. Diagram Alur Data (CSV ↔ LocalStorage)

```mermaid
flowchart LR
    subgraph Static["File Statis (/data/*.csv)"]
        U["users.csv"]
        K["kegiatan.csv"]
        P["plotting.csv"]
        S["submissions.csv"]
        A["assessments.csv"]
    end

    subgraph Engine["Data Layer (js/csvStore.js)"]
        Init["initStore()"]
        Parser["parseCSV() / serializeCSV() (RFC 4180)"]
        Cache["In-Memory Cache (Map)"]
    end

    subgraph Browser["Penyimpanan Browser"]
        LS["localStorage (sipka:csv:<tabel> sebagai string CSV)"]
        SS["sessionStorage (sipka:session — sesi per tab)"]
    end

    subgraph Views["Modul UI & Logika Peran"]
        Auth["js/auth.js (RBAC Guard)"]
        Sel["js/selectors.js (Single Source of Truth)"]
        Admin["js/admin.js"]
        Asesi["js/asesi.js"]
        Asesor["js/asesor.js"]
    end

    Static -- "fetch() saat localStorage kosong / Reset" --> Init
    Init --> Parser
    LS <-- "Baca & Tulis String CSV" --> Parser
    Parser <--> Cache
    Cache --> Sel
    Sel --> Admin & Asesi & Asesor
    Admin & Asesi & Asesor -- "saveTable() / importTableFromCSV()" --> Parser
    Admin -- "exportTableToCSV() / exportRecapitulationCSV()" --> FileOut["Unduhan .csv (UTF-8 BOM, siap Excel)"]
    SS <--> Auth
    Auth -- "requireRole() / assertRole() / withRole()" --> Admin & Asesi & Asesor
```

### Siklus Hidup Data
1. **Boot (`initStore()`):** Membaca 5 tabel (`users`, `kegiatan`, `plotting`, `submissions`, `assessments`) dari `localStorage` (`sipka:csv:<tabel>`). Jika kosong, versi skema berubah, atau isi rusak, data diambil otomatis dari `data/<tabel>.csv` lalu ditulis kembali ke `localStorage` dalam bentuk string CSV.
2. **Operasi Baca/Tulis:** `getTable(name)` mengembalikan salinan (*shallow clone*) baris objek dari cache memori; `saveTable(name, rows)` memvalidasi skema & keunikan ID, memberi ID otomatis (`U008`, `K06`, `P003`, dst.) jika kosong, men-serialize menjadi string CSV RFC 4180, menyimpan ke `localStorage`, dan memancarkan event ke indikator header (`CSV tersimpan`) serta menyinkronkan antar-tab lewat `window` event `storage`.
3. **Ekspor, Impor & Reset:** Ekspor menyertakan **UTF-8 BOM (`\uFEFF`)** agar langsung terbaca rapi di Microsoft Excel. Impor bersifat atomik (header CSV divalidasi dulu sebelum menimpa data). Reset mengambil ulang seluruh 5 file default sebelum menulis agar tidak berhenti setengah jalan.

---

## 2. Struktur Folder & Peran Tiap File

```text
SIPKA/
├── index.html              # Shell HTML tunggal, font Inter, Tailwind CDN, load js/app.js
├── ARCHITECTURE.md         # Dokumentasi arsitektur & peta lokasi kode (file ini)
├── DEMO_GUIDE.md           # Daftar akun demo & skenario presentasi 5 menit
├── data/
│   ├── users.csv           # id,username,password,nama,role,nip
│   ├── kegiatan.csv        # id,kode,nama_kegiatan,deskripsi,nilai_maks
│   ├── plotting.csv        # id,asesi_id,asesor_1_id,asesor_2_id
│   ├── submissions.csv     # id,asesi_id,kegiatan_id,capaian,link_bukti,status,updated_at
│   └── assessments.csv     # id,asesi_id,asesor_id,kegiatan_id,nilai,catatan,status,updated_at
└── js/
    ├── csvStore.js         # CSV parser/serializer RFC 4180 + persistensi localStorage
    ├── auth.js             # Autentikasi, sesi sessionStorage, lockout, guard RBAC
    ├── selectors.js        # Agregasi & kalkulasi turunan (single source of truth)
    ├── ui.js               # Komponen UI bersama: shell sidebar/header, toast, modal, badge
    ├── login.js            # Halaman Login + panel Akun Demo Cepat (1-klik)
    ├── admin.js            # Modul Admin: KPI, Rekap, Pengguna, Kegiatan, Plotting, Data CSV
    ├── asesi.js            # Modul Asesi: Banner progres, Form capaian, Draft/Ajukan, Hasil
    ├── asesor.js           # Modul Asesor: Daftar tertugas, Workspace independen, Kalkulasi live
    └── app.js              # Entry point: bootstrap store, hash router, dan guard rute
```

---

## 3. Peta Lokasi Logika Kunci (Panduan Tanya Jawab Penguji)

Gunakan tabel ini untuk langsung membuka baris kode terkait jika penguji menanyakan cara kerja atau meminta modifikasi langsung:

| Area Logika | File | Fungsi / Simbol Kunci | Penjelasan Singkat |
| --- | --- | --- | --- |
| **CSV Engine (Parser & Serializer)** | `js/csvStore.js` | `parseCSV()`, `serializeCSV()`, `SCHEMAS` | Parser RFC 4180 tanpa library: mendukung koma, kutip ganda (`""`), newline dalam field, CRLF/LF, dan BOM UTF-8. |
| **Persistensi & Storage API** | `js/csvStore.js` | `initStore()`, `getTable()`, `saveTable()`, `exportTableToCSV()`, `importTableFromCSV()`, `resetToDefaultCSV()`, `getStorageInfo()` | Menyimpan tiap tabel sebagai string CSV di `localStorage` dengan key `sipka:csv:<tabel>`. |
| **RBAC Lapis 1 (Router & Menu)** | `js/app.js` | `ROUTES`, `NAV_ITEMS`, `navFor()`, `router()` | Setiap rute mendeklarasikan `roles`. Menu sidebar hanya membangun item milik peran aktif. |
| **RBAC Lapis 2 (Sesi & Guard)** | `js/auth.js` | `login()`, `getCurrentUser()`, `requireRole()`, `assertRole()`, `withRole()` | Sesi di `sessionStorage` selalu divalidasi ulang terhadap `users.csv` (mencegah manipulasi role manual), plus lockout 5 percobaan gagal. |
| **Validasi Plotting (2 Asesor Berbeda)** | `js/admin.js` | `adminActions.savePlotting()` | Menolak jika `asesor_1_id` atau `asesor_2_id` kosong, `asesor_1_id === asesor_2_id`, atau ID bukan peran `asesor`. |
| **Proteksi Admin Aktif & Username Unik** | `js/admin.js` | `adminActions.saveUser()`, `adminActions.deleteUser()` | Menolak username duplikat (case-insensitive), mencegah hapus/turun peran Admin yang sedang login, dan melindungi asesor yang masih ter-plotting. |
| **Validasi URL Bukti & Kunci Form Asesi** | `js/asesi.js` | `validateEvidenceUrl()`, `asesiActions.validateBeforeSubmit()`, `saveDraft()`, `submitPengajuan()` | Wajib `http://` atau `https://` dengan host valid. Wajib semua kegiatan lengkap + sudah di-plotting 2 asesor sebelum berubah menjadi `DIAJUKAN` (*read-only*). |
| **Isolasi Ketat Asesor (Independen)** | `js/asesor.js` | `requireAssignedPlot()`, `asesorActions.getAssignedAsesiList()`, `getWorkspaceData()`, `persistMyAssessments()` | Hanya mengambil Asesi di mana `asesor_1_id === currentUser.id \|\| asesor_2_id === currentUser.id` dan hanya membaca/menulis baris `assessments.csv` milik `currentUser.id`. |
| **Validasi Skor & Kalkulasi Real-Time** | `js/asesor.js` | `validateScoreInput()`, `computeScoreTotals()`, `refreshLivePanel()` | Validasi `0 <= nilai <= nilai_maks` secara langsung saat event `input`; akumulasi total skor, persentase, progress bar, dan predikat otomatis tanpa tombol hitung. |
| **Rekapitulasi & Rata-Rata 2 Asesor** | `js/selectors.js` | `getRecapitulationData()`, `getScoreGrade()`, `getAsesiProgress()` | Single source of truth: menjumlah skor dinamis dari `assessments.csv` & `kegiatan.csv`; menghitung rata-rata `(skor1 + skor2) / 2` hanya jika keduanya `SELESAI`. |
| **Export Rekapitulasi Excel (.csv)** | `js/admin.js` | `adminActions.exportRecapitulationCSV()` | Menghasilkan CSV 14 kolom dengan UTF-8 BOM (`rekapitulasi-penilaian-sipka-YYYY-MM-DD.csv`). |
| **Notifikasi & Modal Konfirmasi** | `js/ui.js` | `toast()`, `openModal()`, `confirmModal()`, `STATUS_STYLE` | Menggantikan seluruh `alert()`/`confirm()` bawaan browser; kode warna badge konsisten (Abu=Belum, Kuning=Draft/Proses, Biru=Diajukan, Hijau=Selesai). |

---

## 4. Resep Modifikasi Cepat Saat Sesi Tanya Jawab

- **Mengubah ambang batas Predikat Nilai (`Sangat Baik` / `Baik` / `Cukup`):**
  Edit fungsi `getScoreGrade()` di `js/selectors.js` dan `scoreGrade()` di `js/asesor.js`.
- **Menambah batas percobaan gagal login atau durasi sesi:**
  Edit konstanta `MAX_ATTEMPTS`, `LOCK_MS`, dan `SESSION_IDLE_MS` di bagian atas `js/auth.js`.
- **Menambah kolom baru pada tabel CSV:**
  1. Tambahkan nama kolom ke header file di `data/<tabel>.csv` dan ke `SCHEMAS` di `js/csvStore.js`.
  2. Naikkan `STORE_VERSION` di `js/csvStore.js` agar cache lama di `localStorage` otomatis diperbarui.
- **Menambah aturan validasi baru pada Plotting atau Penilaian:**
  Tambahkan pengecekan di `adminActions.savePlotting()` (`js/admin.js`) atau `validateScoreInput()` (`js/asesor.js`); pesan error yang di-`throw` otomatis ditampilkan lewat alert inline dan toast.

---

## 5. Cara Menjalankan & Publikasi (Zero Build Step)

Karena menggunakan ES6 Modules dan `fetch()` untuk memuat `data/*.csv`, aplikasi **harus dijalankan melalui HTTP server** (bukan `file://`):

- **Lokal (Python):**
  ```bash
  cd /path/ke/SIPKA
  python3 -m http.server 8080
  # Buka http://127.0.0.1:8080/
  ```
- **Lokal (Node):**
  ```bash
  npx serve .
  ```
- **GitHub Pages / Vercel / Netlify:**
  Langsung deploy root folder proyek apa adanya (tanpa `npm run build`). Path `data/*.csv` dihitung relatif terhadap `import.meta.url`, sehingga tetap berjalan baik di root domain maupun sub-path repository GitHub Pages.
