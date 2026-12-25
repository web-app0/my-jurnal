# MyJurnal — Jurnal Trading Otomatis (PWA + Telegram + AI Vision)

Aplikasi jurnal trading ultra-simpel untuk mencatat **profit & loss** harian secara manual maupun otomatis melalui **Bot Telegram** (pesan teks & foto screenshot PnL), dilengkapi **PIN 6 angka**, **Tema Gelap/Terang**, **Kurs USD/IDR Live**, dan **PWA** yang bisa di-install di HP.

## Cara Setup & Deploy (Supabase + GitHub + Vercel + Telegram)

### 1. Siapkan Database di Supabase
1. Buat projek baru di [Supabase](https://supabase.com).
2. Buka menu **SQL Editor** → salin seluruh isi file `supabase/schema.sql` → klik **Run**.
3. Masuk ke **Project Settings → API**, catat:
   - `Project URL` → untuk `SUPABASE_URL`
   - `service_role` secret key → untuk `SUPABASE_SERVICE_ROLE_KEY`

### 2. Siapkan Bot Telegram & Gemini AI
1. Chat ke [@BotFather](https://t.me/BotFather) di Telegram → ketik `/newbot` → salin token bot untuk `TELEGRAM_BOT_TOKEN`.
2. Cek Chat ID Telegram Anda lewat [@userinfobot](https://t.me/userinfobot) → catat angkanya untuk `TELEGRAM_ALLOWED_CHAT_ID`.
3. Buat API Key gratis di [Google AI Studio](https://aistudio.google.com/apikey) → catat untuk `GEMINI_API_KEY` (dipakai untuk membaca angka profit/loss dari foto screenshot).

### 3. Upload ke GitHub & Deploy ke Vercel
1. Upload/push seluruh folder projek ini ke repositori GitHub Anda.
2. Buka [Vercel](https://vercel.com) → **Add New Project** → pilih repositori GitHub Anda.
3. Di bagian **Environment Variables**, isi variabel berikut (sesuai `.env.example`):
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SESSION_SECRET` (isi teks acak panjang minimal 32 karakter)
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_ALLOWED_CHAT_ID`
   - `TELEGRAM_WEBHOOK_SECRET` (isi kata sandi rahasia tanpa spasi)
   - `GEMINI_API_KEY`
4. Klik **Deploy**.

### 4. Aktifkan Webhook Telegram (Sekali Saja)
Setelah deploy Vercel selesai dan Anda mendapat domain (misal `https://myjurnal-anda.vercel.app`), buka URL berikut di browser (ganti `<TOKEN>`, `<DOMAIN_VERCEL>`, dan `<WEBHOOK_SECRET>`):

```text
https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<DOMAIN_VERCEL>/api/telegram/webhook&secret_token=<WEBHOOK_SECRET>
```

Jika muncul `"ok": true`, Bot Telegram Anda langsung aktif 24 jam!

### 5. Install sebagai Aplikasi di HP (PWA)
- **Android (Chrome):** Buka URL Vercel Anda → ketuk menu titik tiga → **Install app / Tambahkan ke layar utama**.
- **iPhone (Safari):** Buka URL Vercel Anda → ketuk ikon **Share** → **Add to Home Screen**.
- Saat pertama kali masuk, buat **PIN 6 angka** pribadi Anda langsung di layar kunci.
