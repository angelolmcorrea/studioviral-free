-- Up Migration
-- Conta do TikTok sem Instagram: ig_user_id e token da Meta não existem para ela.
ALTER TABLE conta ADD COLUMN plataforma text NOT NULL DEFAULT 'instagram' CHECK (plataforma IN ('instagram', 'tiktok'));

-- Down Migration
ALTER TABLE conta DROP COLUMN plataforma;
