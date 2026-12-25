-- =============================================================================
-- MyJurnal Database Schema (Supabase PostgreSQL)
-- Standar ZettBOT: Nama tabel & kolom tanpa karakter underscore (_)
-- Aman dijalankan berulang kali (Idempoten & Non-Destruktif)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Tabel Catatan Profit / Loss
CREATE TABLE IF NOT EXISTS tradeentries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entrycode text NOT NULL UNIQUE,
  tradedate date NOT NULL,
  entrytype text NOT NULL CHECK (entrytype IN ('profit', 'loss')),
  amountusd numeric(14, 2) NOT NULL CHECK (amountusd > 0),
  signedusd numeric(14, 2) NOT NULL,
  originalamount numeric(18, 2) NOT NULL CHECK (originalamount > 0),
  originalcurrency text NOT NULL CHECK (originalcurrency IN ('USD', 'IDR')),
  exchangerateused numeric(14, 2) NOT NULL CHECK (exchangerateused > 0),
  source text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'telegramtext', 'telegramphoto')),
  telegrammsgid bigint,
  createdat timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idxtradeentriestradedate ON tradeentries (tradedate DESC, createdat DESC);
CREATE INDEX IF NOT EXISTS idxtradeentriesentrytype ON tradeentries (entrytype);
CREATE UNIQUE INDEX IF NOT EXISTS idxtradeentriestelegrammsgid
  ON tradeentries (telegrammsgid)
  WHERE telegrammsgid IS NOT NULL;

-- 2. Tabel Pengaturan Aplikasi & PIN
CREATE TABLE IF NOT EXISTS appsettings (
  id integer PRIMARY KEY CHECK (id = 1),
  pinhash text NOT NULL,
  pinsalt text NOT NULL,
  defaultcurrency text NOT NULL DEFAULT 'USD' CHECK (defaultcurrency IN ('USD', 'IDR')),
  theme text NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light')),
  updatedat timestamptz NOT NULL DEFAULT now()
);

-- 3. Tabel Cache Kurs USD/IDR Live
CREATE TABLE IF NOT EXISTS exchangerates (
  currencycode text PRIMARY KEY,
  rate numeric(14, 2) NOT NULL CHECK (rate > 0),
  provider text NOT NULL DEFAULT 'fallback',
  fetchedat timestamptz NOT NULL DEFAULT now()
);

INSERT INTO exchangerates (currencycode, rate, provider)
VALUES ('USDIDR', 16200.00, 'initial')
ON CONFLICT (currencycode) DO NOTHING;

-- Aktifkan Row Level Security (akses database hanya lewat Backend API Service Role)
ALTER TABLE tradeentries ENABLE ROW LEVEL SECURITY;
ALTER TABLE appsettings ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchangerates ENABLE ROW LEVEL SECURITY;
