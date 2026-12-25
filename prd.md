# Blueprint Produk & Master Context: MyJurnal

---
## ZONA ATAS: SPESIFIKASI KEBUTUHAN PRODUK (BLUEPRINT AWAL)

### 1. Nama Projek & Problem Statement
- **Nama Aplikasi:** **MyJurnal**
- **Identitas Visual:** Menggunakan logo resmi `logo myjurnal.jpeg` dengan palet warna **Deep Navy & Champagne Gold** pada Tema Gelap, serta **Ivory & Slate Navy** yang bersih pada Tema Terang (desain modern Anti-AI dengan ikon SVG vektor tajam).
- **Masalah yang Diselesaikan:**
  Trader sering malas mencatat jurnal trading yang rumit (harus mengisi pair, lot, strategi, entry/exit, dan catatan panjang), sehingga riwayat profit/loss harian tidak terpantau dengan rapi. **MyJurnal** hadir sebagai aplikasi jurnal trading ultra-simpel berbentuk **PWA (Progressive Web App)** yang hanya mencatat hasil akhir keuangan (profit atau loss / hartanya saja), dilengkapi otomatisasi penuh melalui **Bot Telegram** (cukup kirim pesan teks atau foto screenshot hasil trading) serta tampilan kalender bulanan dan konversi mata uang **USD ↔ IDR** secara otomatis.

### 2. Peran Pengguna & Aktor Sistem
1. **Pemilik Akun (Trader / Pengguna Tunggal):**
   - Mengakses Web App PWA melalui HP (utama) maupun PC/Laptop (responsif).
   - Masuk menggunakan **PIN 6 angka** pribadi.
   - Mencatat, mengedit, atau menghapus entri profit/loss secara manual melalui halaman input `+` atau langsung dari tanggal di kalender.
   - Melihat ringkasan bulanan, Win Rate (WR), riwayat transaksi, mengganti tema (Gelap/Terang), mengganti mata uang tampilan (USD/IDR), menyembunyikan nominal (Mode Privasi), dan mengubah PIN.
   - Mengirimkan laporan teks atau foto screenshot profit/loss lewat chat pribadi ke Bot Telegram.
2. **Sistem Bot Telegram + AI Vision (Aktor Otomatisasi):**
   - Menerima webhook pesan teks dan foto dari Telegram secara real-time 24 jam.
   - Memverifikasi bahwa pengirim adalah pemilik akun sah (`TELEGRAM_ALLOWED_CHAT_ID`).
   - Membaca nominal profit/loss dari teks maupun gambar screenshot menggunakan Gemini AI Vision, mengonversi ke mata uang dasar USD jika input berupa IDR, menyimpan ke database, lalu mengirim balasan konfirmasi ke Telegram.

### 3. Arsitektur & Lingkungan Kerja
- **Saran & Pilihan Arsitektur:** **Modular Full-Stack Web App (Next.js App Router + TypeScript)** dalam satu repositori GitHub yang ter-deploy ke **Vercel**.
  - *Alasan pemilihan (Radar Batasan Teknis):* Berbeda dengan iframe Google Apps Script yang memblokir Service Worker, Next.js di Vercel memungkinkan **MyJurnal** berjalan sebagai **PWA asli** yang dapat di-install di layar beranda Android/iOS dengan ikon `logo myjurnal.jpeg`, sekaligus menyediakan Serverless API Routes untuk menerima **Telegram Webhook 24 jam** dan memanggil **Gemini AI Vision** secara aman di sisi server.
- **Database Cloud:** **Supabase (PostgreSQL)** via `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` (khusus di server API routes).
- **Pembaca Foto AI:** **Google Gemini API** (Multimodal Vision) di sisi server untuk mengekstrak angka profit/loss dan mata uang dari foto screenshot Telegram.
- **Sumber Kurs USD/IDR:** API kurs publik live (dengan caching ke tabel database sebagai cadangan jika koneksi API kurs sedang melambat/offline).
- **Keamanan & Akses:**
  - Seluruh kunci rahasia (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ALLOWED_CHAT_ID`, `GEMINI_API_KEY`, `SESSION_SECRET`) wajib disimpan di **Environment Variables** (`.env.local` / Vercel Environment Variables), tidak di-hardcode di kode sumber.
  - Autentikasi sesi menggunakan **HttpOnly Signed Cookie** setelah validasi **PIN 6 angka** di backend.

### 4. Alur Kerja Aplikasi (User Flow)
1. **Layar Kunci PIN 6 Angka:**
   - Saat aplikasi dibuka, pengguna melihat logo **MyJurnal** dan keypad PIN 6 angka.
   - *Penggunaan pertama kali:* Jika PIN belum pernah diatur di database, pengguna langsung diminta membuat PIN 6 angka baru dan mengonfirmasinya.
   - *Kunjungan berikutnya:* Pengguna memasukkan PIN 6 angka; setelah valid, sesi aktif dan pengguna masuk ke Halaman 1 (Kalender).
2. **Navigasi Bawah (Bottom Navigation Bar — 3 Halaman):**
   - Tersedia 3 tombol menu utama di bagian bawah (nyaman di jempol HP, tetap rapi dan terpusat saat dibuka di PC):
     1. **Kiri — Kalender** (Ikon Kalender SVG)
     2. **Tengah — Tambah `+`** (Ikon `+` SVG dengan ukuran lingkaran tombol lebih besar dan aksen Emas/Navy menonjol)
     3. **Kanan — Riwayat** (Ikon Daftar/Grafik Ringkasan SVG)
3. **Alur Halaman 1 (Kalender):**
   - Header menampilkan identitas **MyJurnal**, tombol **Mode Privasi** (ikon mata untuk blur/sensor nominal), tombol cepat **USD / IDR**, dan tombol **Tema Gelap / Terang**.
   - Di bawah header terdapat 2 kartu ringkasan sejajar (grid 2 kolom): **Total P/L Bulan Ini** dan **Win Rate (WR) Bulan Ini** (berbasis jumlah entri profit vs total entri).
   - Pengguna dapat berpindah bulan (Sebelumnya / Berikutnya).
   - Setiap tanggal menampilkan total bersih P/L hari tersebut (hijau jika net profit, merah jika net loss, netral jika belum ada/impas).
   - Klik salah satu tanggal → muncul panel/modal daftar entri di tanggal tersebut + tombol tambah entri cepat langsung untuk tanggal itu + opsi edit/hapus.
4. **Alur Halaman 2 (Input Profit / Loss `+`):**
   - Pengguna memilih status **Profit** atau **Loss**.
   - Memasukkan nominal angka (dengan opsi satuan input **USD** atau **IDR**; jika IDR otomatis dikonversi ke USD memakai kurs live saat simpan).
   - Memilih tanggal (default: hari ini GMT+7 / Asia/Jakarta, dapat diganti ke tanggal lain).
   - Menekan tombol simpan → backend membuat kode unik sekuensial `MJ-YYYYMMDD-XXX`, menyimpan ke Supabase, memperbarui tampilan secara instan (*Optimistic UI* + invalidasi cache klien), dan menampilkan notifikasi sukses kustom (toast).
5. **Alur Halaman 3 (Riwayat & Kesimpulan):**
   - Menampilkan kartu kesimpulan menyeluruh (Grid 2 kolom kompak: Total Net Keseluruhan, Win Rate Keseluruhan, Total Profit Kotor, Total Loss Kotor).
   - Filter berdasarkan bulan / jenis (Semua, Profit, Loss) + pencarian + pagination/muat lebih banyak yang diproses murni di backend.
   - Daftar riwayat menampilkan kode transaksi, tanggal, sumber input (`Manual`, `Telegram Teks`, `Telegram Foto`), nominal (dalam mata uang aktif USD/IDR), serta tombol **Edit** dan **Hapus**.
   - Bagian **Pengaturan**: Pengaturan Kurs USD/IDR (tampilkan kurs live terkini + tombol segarkan kurs), Ganti Tema (Gelap/Terang), Ubah PIN 6 Angka, serta status koneksi Bot Telegram & kunci sesi (Logout/Kunci Aplikasi).
6. **Alur Otomatisasi Bot Telegram (Teks & Foto):**
   - Pengguna mengirim pesan ke Bot Telegram pribadinya:
     - **Teks:** misalnya `+150`, `-45`, `profit 200 usd`, `loss 500rb`, `cuan 1.2jt`.
     - **Foto:** screenshot profit/loss dari aplikasi trading/broker (dengan atau tanpa caption teks).
   - Server webhook memverifikasi `chat.id` terhadap `TELEGRAM_ALLOWED_CHAT_ID`.
   - Server mengekstrak tipe (`profit`/`loss`), nominal, dan mata uang (`USD`/`IDR`), mengonversi ke `amountusd` jika aslinya IDR, menyimpannya ke tabel `tradeentries` dengan kode `MJ-YYYYMMDD-XXX`, dan membalas pesan Telegram berisi rincian yang berhasil dicatat (plus jumlah P/L hari ini).

### 5. Desain Basis Data (Supabase PostgreSQL — Tanpa Karakter `_`)
Seluruh nama tabel dan kolom dibuat bersih tanpa karakter underscore (`_`) dan dibaca menggunakan pemetaan konstanta baku.

1. **Tabel `tradeentries`** (Menyimpan seluruh catatan profit/loss)
   | Nama Kolom | Tipe Data | Keterangan & Contoh Isi |
   |---|---|---|
   | `id` | `uuid` (PK) | ID unik sistem (`gen_random_uuid()`) |
   | `entrycode` | `text` (UNIQUE) | Kode sekuensial harian (`MJ-20261225-001`) |
   | `tradedate` | `date` | Tanggal trading (`2026-12-25`) |
   | `entrytype` | `text` | `'profit'` atau `'loss'` |
   | `amountusd` | `numeric(14,2)` | Nilai selalu positif dalam USD (`150.00`) |
   | `signedusd` | `numeric(14,2)` | Nilai bertanda (`+150.00` atau `-45.00`) untuk kalkulasi cepat |
   | `originalamount` | `numeric(18,2)` | Nominal asli saat diinput (`2400000` atau `150`) |
   | `originalcurrency` | `text` | `'USD'` atau `'IDR'` |
   | `exchangerateused` | `numeric(14,2)` | Kurs USD/IDR saat transaksi dicatat (`16200.00`) |
   | `source` | `text` | `'web'`, `'telegramtext'`, atau `'telegramphoto'` |
   | `telegrammsgid` | `bigint` | ID pesan Telegram untuk mencegah duplikasi webhook (`98412`) |
   | `createdat` | `timestamptz` | Waktu dibuat (`2026-12-25T23:15:00+07:00`) |

2. **Tabel `appsettings`** (Menyimpan konfigurasi PIN & preferensi akun)
   | Nama Kolom | Tipe Data | Keterangan & Contoh Isi |
   |---|---|---|
   | `id` | `integer` (PK) | Selalu `1` (single-user config) |
   | `pinhash` | `text` | Hash kriptografis PBKDF2/scrypt dari PIN 6 angka |
   | `pinsalt` | `text` | Salt acak untuk hashing PIN |
   | `defaultcurrency` | `text` | `'USD'` atau `'IDR'` |
   | `theme` | `text` | `'dark'` atau `'light'` |
   | `updatedat` | `timestamptz` | Waktu pembaruan terakhir |

3. **Tabel `exchangerates`** (Cache kurs USD/IDR live)
   | Nama Kolom | Tipe Data | Keterangan & Contoh Isi |
   |---|---|---|
   | `currencycode` | `text` (PK) | `'USDIDR'` |
   | `rate` | `numeric(14,2)` | Nilai tukar 1 USD ke IDR (`16250.00`) |
   | `provider` | `text` | Sumber penyedia kurs (`open.er-api` / `frankfurter`) |
   | `fetchedat` | `timestamptz` | Waktu terakhir sinkronisasi kurs |

### 6. Aturan Validasi & Logika Khusus
1. **Validasi Input & Anti-Duplikasi:**
   - Nominal input harus angka lebih besar dari `0` (`> 0`).
   - Status wajib `'profit'` atau `'loss'`.
   - Tanggal wajib berformat `YYYY-MM-DD`.
   - Webhook Telegram mengecek `telegrammsgid` sebelum insert agar pengiriman ulang (retry) dari server Telegram tidak membuat data ganda.
2. **Penomoran Kode Unik Otomatis & Anti-Tabrakan:**
   - Format baku: `MJ-YYYYMMDD-XXX` (berdasarkan `tradedate`).
   - Backend memindai nilai `entrycode` tertinggi (`MAX`) pada tanggal terkait lalu menambah `+ 1` (bukan menghitung jumlah baris), dilengkapi retry otomatis jika terjadi konflik konkurensi (*unique constraint*).
3. **Logika Mata Uang & Kurs USD/IDR:**
   - Mata uang dasar adalah **USD** (`amountusd` & `signedusd`).
   - Jika input berasal dari IDR (manual maupun Telegram), nominal dibagi kurs USD/IDR live terbaru untuk menghasilkan `amountusd`.
   - Saat pengguna mengganti tampilan ke **IDR**, seluruh total kalender, metrik ringkasan, dan daftar riwayat dikalikan dengan kurs **USD/IDR live terkini** dari `/api/rates`.
4. **Formula Perhitungan Metrik & Win Rate (WR):**
   - **Net Harian (Kalender):** Jumlah seluruh `signedusd` pada `tradedate` tersebut.
   - **Total P/L Bulanan / Keseluruhan:** Jumlah seluruh `signedusd` pada rentang bulan / keseluruhan.
   - **Win Rate (WR):**
     `WR (%) = (Jumlah Entri Profit / Total Seluruh Entri Profit & Loss) × 100`
     (Ditampilkan dengan 1 angka desimal, misal `66.7%`, atau `0%` jika belum ada entri).
5. **Keamanan PIN 6 Angka & Anti-Bruteforce:**
   - PIN wajib tepat 6 digit angka (`^\d{6}$`).
   - Verifikasi PIN dilakukan di server menggunakan perbandingan timing-safe terhadap `pinhash`.
   - Diberikan batas percobaan gagal sementara (rate-limit per sesi/memori) untuk mencegah tebakan berulang.
6. **Performa & Anti-Freeze UI:**
   - Seluruh pencarian, filter, dan pagination Halaman 3 dieksekusi di backend Supabase (`limit` & `offset`).
   - Frontend memakai **In-Memory Caching** untuk berpindah antar 3 tab tanpa loading berulang, serta **Optimistic UI** dan **auto-invalidasi cache** saat ada transaksi baru/edit/hapus.
   - Semua form memakai `event.preventDefault()`, mengekstrak data primitif sebelum dikirim, dan mengembalikan status tombol aktif di handler error (`try/catch/finally`) agar tombol tidak pernah macet.

### 7. Rencana Antarmuka (3 Halaman + Layar PIN)
1. **Layar Kunci PIN (`LockScreen`):**
   - Logo bulat/berbingkai `logo myjurnal.jpeg`, judul **MyJurnal**, 6 titik indikator PIN, keypad angka 0–9 + hapus yang nyaman disentuh jari, serta alur pembuatan PIN awal jika belum diset.
2. **Header Global & Navigasi Bawah:**
   - **Header:** Logo kecil + teks `MyJurnal`, tombol ikon Mata (Mode Privasi blur angka), pill switch `USD | IDR`, tombol ikon Bulan/Matahari (Tema Gelap/Terang).
   - **Bottom Nav (3 Menu):**
     - Kiri: **Kalender** (ikon kalender SVG)
     - Tengah: **Tambah** (tombol lingkaran menonjol lebih besar dengan ikon `+` SVG)
     - Kanan: **Riwayat** (ikon ringkasan/list SVG)
3. **Halaman 1 — Kalender:**
   - Navigasi pemilih bulan & tahun (`< Desember 2026 >`).
   - 2 Kartu Metrik sejajar: **Profit/Loss Bulan Ini** & **Win Rate (WR)**.
   - Grid Kalender 7 kolom (Sen–Min) dengan badge warna hijau/merah & angka net harian yang proporsional (teks responsif agar tidak terpotong di layar HP).
   - Modal/Bottom-Sheet Detail Tanggal saat tanggal diklik (lihat daftar entri di tanggal tsb, tambah cepat di tanggal tsb, edit/hapus).
4. **Halaman 2 — Input Cepat (`+`):**
   - Toggle besar **Profit** (hijau emerald) vs **Loss** (merah rose).
   - Input nominal angka besar + toggle satuan **USD / IDR** (menampilkan pratinjau konversi otomatis di bawah input).
   - Pemilih tanggal (default hari ini).
   - Tombol **Simpan Catatan** ukuran penuh dengan loading spinner & toast konfirmasi kustom.
5. **Halaman 3 — Riwayat & Kesimpulan:**
   - Grid 2×2 Kartu Kesimpulan Keseluruhan: **Total Net P/L**, **Win Rate Keseluruhan**, **Total Profit**, **Total Loss**.
   - Filter bulan, filter tipe (`Semua`, `Profit`, `Loss`), dan tombol **Refresh Data**.
   - Daftar riwayat transaksi (kode `MJ-...`, tanggal, label sumber `Web` / `Telegram Teks` / `Telegram Foto`, nominal + tombol aksi Edit & Hapus).
   - Panel **Pengaturan**: Info Kurs USD/IDR live + tombol segarkan kurs, Pengaturan Tema & Mata Uang, Tombol **Ubah PIN 6 Angka**, Status Integrasi Bot Telegram, dan tombol **Kunci Aplikasi**.

### 8. Kriteria Pengujian (Checklist Pengujian Pengguna)
- [ ] **PWA & Logo:** Aplikasi dapat dibuka di browser HP, menampilkan ikon `logo myjurnal.jpeg`, dan muncul opsi *Install App / Add to Home Screen*.
- [ ] **PIN 6 Angka:** Saat pertama kali buka dapat membuat PIN 6 angka; setelah dikunci/muat ulang, PIN salah ditolak dan PIN benar masuk ke Halaman Kalender.
- [ ] **Tema & Mata Uang:** Ganti Tema Gelap ↔ Terang langsung mengubah tampilan; ganti USD ↔ IDR langsung mengonversi semua angka kalender dan riwayat sesuai kurs live.
- [ ] **Mode Privasi:** Klik ikon mata menyembunyikan/memburamkan seluruh angka nominal.
- [ ] **Halaman 1 (Kalender):** Dapat ganti bulan, klik tanggal untuk tambah/lihat catatan, serta menampilkan Total P/L bulan ini & WR dengan akurat.
- [ ] **Halaman 2 (`+` Input):** Tombol menu tengah bawah lebih besar, input profit/loss (baik USD maupun IDR) tersimpan dengan kode `MJ-YYYYMMDD-XXX` dan langsung muncul di Kalender & Riwayat.
- [ ] **Halaman 3 (Riwayat & Kesimpulan):** Filter, pagination, edit, hapus entri, dan ubah PIN berfungsi tanpa error.
- [ ] **Otomatisasi Telegram:** Kirim teks (misal `+100` atau `loss 250rb`) dan kirim foto screenshot profit/loss ke Bot Telegram → Bot membalas konfirmasi & data otomatis muncul di kalender dan riwayat Web App.

---
## ZONA BAWAH: MASTER CONTEXT & LOGIKA SISTEM TERKINI (LIVING CONTEXT)

- **Status Proyek Saat Ini:** Implementasi v1.0 Selesai (Siap Deploy ke GitHub → Vercel + Supabase + Telegram Webhook).
- **Status Arsitektur & Lingkungan Aktif:**
  - **Frontend PWA:** Vanilla Modular ES6+ (`public/index.html`, `public/styles.css`, `public/app.js`, `public/sw.js`, `public/manifest.webmanifest`) dengan ikon PWA dari `logo myjurnal.jpeg` (`public/icons/`).
  - **Backend Serverless:** Vercel Serverless Functions ESM (`api/` + `lib/`), menggunakan Node.js 20+ native `fetch` & `crypto` tanpa dependensi build berat.
  - **Database:** Supabase PostgreSQL (`supabase/schema.sql`) dengan RLS aktif dan akses melalui `SUPABASE_SERVICE_ROLE_KEY` di server.
  - **Otomatisasi:** Telegram Bot Webhook (`/api/telegram/webhook`) mendukung input teks (`parseTextPnL` + Gemini fallback) dan foto screenshot (`parsePhotoWithGemini`), dilindungi whitelist `TELEGRAM_ALLOWED_CHAT_ID` & `TELEGRAM_WEBHOOK_SECRET`.
- **Skema Kolom Database Terkini:**
  - `tradeentries`: `id`, `entrycode`, `tradedate`, `entrytype`, `amountusd`, `signedusd`, `originalamount`, `originalcurrency`, `exchangerateused`, `source`, `telegrammsgid`, `createdat`
  - `appsettings`: `id`, `pinhash`, `pinsalt`, `defaultcurrency`, `theme`, `updatedat`
  - `exchangerates`: `currencycode`, `rate`, `provider`, `fetchedat`
- **Logika Bisnis & Formula Hitung Aktif:**
  - Mata uang dasar `USD`; input `IDR` dikonversi ke `USD` saat simpan dengan kurs live terkini (`/api/rates` dengan cache 30 menit + fallback DB).
  - Multi-entri per hari; Kalender menampilkan akumulasi bersih (`SUM(signedusd)`) harian.
  - Win Rate (`WR`) = `(Jumlah Entri Profit / Total Entri Profit & Loss) × 100%`.
  - Penomoran unik: `MJ-YYYYMMDD-XXX` (MAX + 1 di backend per tanggal dengan retry loop jika terjadi tabrakan unik).
  - Keamanan PIN: Layar kunci 6 digit (`scrypt` + HMAC HttpOnly cookie session + rate-limit brute force).
- **Log Pembaruan Resmi:**
  - **v1.0 (2026-12-25):** Implementasi penuh MyJurnal PWA 3 halaman (Kalender, Input `+` tengah lebih besar, Riwayat & Pengaturan), PIN 6 angka, Tema Gelap/Terang, Kurs USD/IDR live, Mode Privasi, dan Webhook Telegram teks + AI Vision foto.
