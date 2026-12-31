# Panduan Demonstrasi SIPKA (5 Menit)

Dokumen ini berisi daftar lengkap akun simulasi dan skenario urutan klik demonstrasi selama **5 menit** yang mencakup seluruh aspek fungsional sistem (**I.1 – I.6**).

---

## 1. Daftar Akun Demo

Seluruh akun tersedia di panel **"Akun Demo Cepat"** pada halaman Login (klik 1 kali untuk mengisi form otomatis).

| Peran | Nama Lengkap | NIP | Username | Password | Kondisi Data Simulasi Awal |
| --- | --- | --- | --- | --- | --- |
| **Administrator** | Administrator SIPKA | `198503122010011001` | `admin` | `admin123` | Akses penuh master data, plotting, monitoring, dan manajemen CSV |
| **Asesi 1** | Rina Kartika Sari, S.Hum. | `199004152015032001` | `asesi1` | `asesi123` | Pengajuan `DIAJUKAN` (5/5 lengkap); dinilai Asesor 1 (`SELESAI`, skor 88), menunggu Asesor 2 |
| **Asesi 2** | Budi Santoso, A.Md. | `199207222018011002` | `asesi2` | `asesi123` | Pengajuan `DRAFT` (3/5 terisi sebagian); ter-plotting ke Asesor 2 & Asesor 3 |
| **Asesi 3** | Dewi Lestari Putri, S.I.P. | `199511032020122003` | `asesi3` | `asesi123` | **Belum mengisi** & **Belum di-plotting** (disiapkan khusus untuk demo alur penuh end-to-end) |
| **Asesor 1** | Dr. Ahmad Fauzi, M.Hum. | `197806102003121001` | `asesor1` | `asesor123` | Sudah selesai menilai Asesi 1 (`SELESAI`, 88/100) |
| **Asesor 2** | Dra. Siti Rahmawati, M.Si. | `197502181999032002` | `asesor2` | `asesor123` | Ditugaskan ke Asesi 1 (belum dinilai) & Asesi 2 (menunggu pengajuan asesi) |
| **Asesor 3** | Hendra Wijaya, S.S., M.A. | `198109252006041003` | `asesor3` | `asesor123` | Ditugaskan ke Asesi 2 (menunggu pengajuan asesi) |

> **Persiapan sebelum demo dimulai:** Login sebagai `admin` → buka menu **Manajemen Data CSV** → klik **Reset ke Data Simulasi Awal** → konfirmasi, lalu **Logout** agar data kembali bersih seperti tabel di atas.

---

## 2. Skenario Demonstrasi 5 Menit (Urutan Klik I.1 – I.6)

### Menit 0:00 – 0:45 · **I.1 Autentikasi, RBAC, & Penyimpanan CSV**
1. Buka aplikasi (`http://127.0.0.1:8080/` atau URL publik). Tunjukkan halaman **Login** dan panel **Akun Demo Cepat**.
2. Uji validasi login: masukkan `admin` dengan password salah (`salah`) → klik **Masuk** → pesan error muncul dengan sisa percobaan.
3. Klik akun `admin / admin123` di **Akun Demo Cepat** → klik **Masuk** → diarahkan ke Dashboard Admin (`#/admin`).
4. Klik indikator **`CSV tersimpan`** di header kanan atas → tunjukkan kelima file CSV (`users`, `kegiatan`, `plotting`, `submissions`, `assessments`) tersimpan persisten di `localStorage`.
5. *(Opsional bukti RBAC)* Ubah hash URL ke `#/asesi` → sistem langsung menolak dan mengembalikan ke `#/admin` dengan toast *"Akses ditolak"*.

### Menit 0:45 – 1:45 · **I.2 Modul Admin — Master Data & Plotting Asesor**
1. Buka menu **Kelola Pengguna**: tunjukkan filter peran (`Semua`, `Asesi`, `Asesor`, `Administrator`), pencarian, dan tombol **Hapus** yang dinonaktifkan pada akun Admin yang sedang aktif.
2. Buka menu **Kelola Kegiatan**: tunjukkan 5 kegiatan Arsiparis (`ARS-01` s.d. `ARS-05`) dengan total bobot otomatis **100 / 100 poin**. *(Opsional: tunjukkan modal Tambah/Edit kegiatan.)*
3. Buka menu **Plotting Asesor**:
   - Tunjukkan `Dewi Lestari Putri, S.I.P.` (**Asesi 3**) masih berstatus `BELUM DIPLOTTING`.
   - **Uji validasi ketat:** Pilih `Dr. Ahmad Fauzi, M.Hum. (asesor1)` pada **Asesor 1** dan **Asesor 2** → klik **Simpan** → sistem menolak dengan pesan *"Asesor 1 dan Asesor 2 harus berbeda."*
   - **Plotting valid:** Pilih **Asesor 1** = `Dr. Ahmad Fauzi, M.Hum. (asesor1)` dan **Asesor 2** = `Hendra Wijaya, S.S., M.A. (asesor3)` → klik **Simpan**.
   - Gulir ke seksi **Daftar Tanggung Jawab per Asesor** di bawahnya → tunjukkan beban Asesor 1 dan Asesor 3 langsung bertambah menjadi `2 Asesi` dan mencantumkan `Dewi Lestari Putri, S.I.P.`.
4. Klik **Logout**.

### Menit 1:45 – 2:45 · **I.3 Modul Asesi — Pengisian Capaian, Draft, Validasi URL, & Pengajuan**
1. Login sebagai **Asesi 3** (`asesi3 / asesi123` — `Dewi Lestari Putri, S.I.P.`).
2. Tunjukkan **Banner Status Pengajuan** (`Belum Mengisi`) dan **Tim Asesor Penilai** (`Dr. Ahmad Fauzi, M.Hum.` & `Hendra Wijaya, S.S., M.A.`, keduanya berstatus `Menunggu`).
3. Isi deskripsi capaian dan URL bukti dukung untuk ke-5 kegiatan (`ARS-01` s.d. `ARS-05`), contoh URL: `https://drive.google.com/drive/folders/1BuktiAsesi3K01`.
4. Klik **Simpan Draft** → status berubah menjadi `Draft`. Reload halaman (`F5`) → data draft tetap tersimpan.
5. **Uji validasi URL:** Ubah URL pada `ARS-05` menjadi `drive.google.com/tanpa-https` → klik **Kirim Pengajuan Penilaian** → ditolak dengan pesan error inline format URL wajib `http://` atau `https://`.
6. Perbaiki URL `ARS-05` menjadi `https://drive.google.com/file/d/1BuktiAsesi3K05/view` → klik **Kirim Pengajuan Penilaian** → tinjau modal konfirmasi → klik **Ya, Kirim Pengajuan**.
7. Tunjukkan status langsung berubah menjadi **`Diajukan - Menunggu Penilaian`** (`DIAJUKAN`) dan seluruh kolom form otomatis **terkunci (*read-only*)**.
8. Klik **Logout**.

### Menit 2:45 – 4:00 · **I.4 Modul Asesor — Penilaian Independen & Kalkulasi Real-Time**
1. Login sebagai **Asesor 1** (`asesor1 / asesor123` — `Dr. Ahmad Fauzi, M.Hum.`).
   - Pada **Daftar Asesi Tertugas**, hanya tampil Asesi 1 (`Selesai`, 88/100) dan Asesi 3 (`Belum Dinilai`, `DIAJUKAN`). Asesi 2 tidak muncul karena bukan tugasnya.
   - Klik **Periksa & Nilai** pada `Dewi Lestari Putri, S.I.P.`.
   - Input nilai untuk ke-5 kegiatan (mis. `18, 17, 22, 13, 16` → total real-time **86 / 100 · 86,0%**) dan catatan singkat → klik **Selesaikan Penilaian** → konfirmasi → status menjadi **`SELESAI`** & terkunci.
   - Klik **Logout**.
2. Login sebagai **Asesor 3** (`asesor3 / asesor123` — `Hendra Wijaya, S.S., M.A.`).
   - Tunjukkan isolasi daftar: hanya melihat Asesi 2 (`Menunggu Pengajuan Asesi`, tombol nonaktif) dan Asesi 3 (`DIAJUKAN`, `Periksa & Nilai`). Asesi 1 tidak terlihat.
   - Klik **Periksa & Nilai** pada `Dewi Lestari Putri, S.I.P.`.
   - **Tunjukkan isolasi penilaian independen:** Seluruh kolom nilai dan catatan kosong — skor `86` milik Asesor 1 sama sekali tidak ditampilkan.
   - **Uji validasi skor:** Ketik `25` pada `ARS-01` (nilai maks `20`) → pesan error langsung muncul & tidak bisa disimpan.
   - **Tunjukkan kalkulasi real-time:** Ubah `ARS-01` menjadi `19`, lalu isi `19, 24, 14, 18` → panel **Kalkulasi Nilai Real-Time** otomatis menjumlah menjadi **94 / 100 (94,0% · Sangat Baik)** tanpa tombol hitung.
   - Klik **Selesaikan Penilaian** → konfirmasi → status menjadi **`SELESAI`** & terkunci.
   - Klik **Logout**.

### Menit 4:00 – 4:45 · **I.5 Monitoring, Rekapitulasi, & Detail Perbandingan**
1. Login kembali sebagai **Admin** (`admin / admin123`).
2. Tunjukkan **4 Kartu KPI** di Dashboard: `Total Asesi: 3`, `Sudah Mengajukan: 2`, `Penilaian Selesai (2/2): 1`, dan `Rata-rata Skor Keseluruhan: 90` (`(86 + 94) / 2 = 90`).
3. Pada tabel **Monitoring & Rekapitulasi Hasil Penilaian**, tunjukkan baris `Dewi Lestari Putri, S.I.P.` berstatus **`Selesai (2/2)`** dengan Asesor 1 (`86/100`), Asesor 2 (`94/100`), dan Nilai Akhir **`90 / 100` (`90,0% · Sangat Baik`)**.
4. Klik **Lihat Detail** → tunjukkan **Modal Detail Penilaian** yang menampilkan capaian Asesi, tautan bukti dukung, serta nilai & catatan Asesor 1 vs Asesor 2 secara berdampingan per kegiatan.

### Menit 4:45 – 5:00 · **I.6 Pembuktian Teknis CSV & Reset**
1. Buka menu **Manajemen Data CSV** (`#/admin/data`).
2. Klik **Export Rekapitulasi (.csv)** → file `rekapitulasi-penilaian-sipka-YYYY-MM-DD.csv` langsung terunduh (siap dibuka di Excel).
3. Tunjukkan daftar 5 tabel CSV (`users`, `kegiatan`, `plotting`, `submissions`, `assessments`) dengan jumlah baris, ukuran, tombol **Export**, **Import**, serta tombol **Reset ke Data Simulasi Awal**.

---

## 3. Catatan Cepat & Troubleshooting

- **Jika aplikasi gagal memuat data CSV:** Pastikan membuka via server HTTP (mis. `http://127.0.0.1:8080/`), bukan dengan klik ganda `index.html` (`file://`), karena browser memblokir `fetch()` pada protokol `file://`.
- **Menampilkan hasil akhir di sisi Asesi:** Setelah kedua asesor selesai menilai Asesi 3, login sebagai `asesi3` lalu buka menu **Hasil Penilaian** untuk melihat nilai akhir rata-rata dan umpan balik kedua asesor (menu ini menyembunyikan skor selama penilaian belum tuntas 2/2).
- **Inspeksi DevTools (lokal):** Di `localhost`/`127.0.0.1`, objek `window.SIPKA` tersedia di Console (`SIPKA.store.getTable('assessments')`) untuk pembuktian teknis cepat.
