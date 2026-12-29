-- Up Migration
ALTER TABLE conta ADD COLUMN tiktok_estado text NOT NULL DEFAULT 'ausente' CHECK (tiktok_estado IN ('ausente', 'ok', 'invalido'));
ALTER TABLE conta ADD COLUMN tiktok_open_id text;
ALTER TABLE conta ADD COLUMN tiktok_access_expira_em timestamptz;
ALTER TABLE conta ADD COLUMN tiktok_refresh_expira_em timestamptz;
ALTER TABLE conta ADD COLUMN tiktok_tentou_em timestamptz;
-- state do OAuth em andamento (só o sha256); vale 10 min.
ALTER TABLE conta ADD COLUMN tiktok_state_sha256 text;
ALTER TABLE conta ADD COLUMN tiktok_state_expira_em timestamptz;

-- Um destino TikTok por peça. O post só existe no TikTok quando o upload termina; o publish_id é gravado antes.
CREATE TABLE publicacao_tiktok (
  peca_id      uuid PRIMARY KEY REFERENCES peca(id) ON DELETE CASCADE,
  conta_id     text NOT NULL REFERENCES conta(id),
  estado       text NOT NULL DEFAULT 'pendente'
               CHECK (estado IN ('pendente', 'enviando', 'processando', 'publicada', 'falhou', 'conferir_a_mao')),
  publish_id   text,
  privacidade  text,
  erro         text,
  iniciada_em  timestamptz,
  lease_ate    timestamptz,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_publicacao_tiktok_estado ON publicacao_tiktok (estado);

-- Down Migration
DROP TABLE publicacao_tiktok;
ALTER TABLE conta DROP COLUMN tiktok_state_expira_em;
ALTER TABLE conta DROP COLUMN tiktok_state_sha256;
ALTER TABLE conta DROP COLUMN tiktok_tentou_em;
ALTER TABLE conta DROP COLUMN tiktok_refresh_expira_em;
ALTER TABLE conta DROP COLUMN tiktok_access_expira_em;
ALTER TABLE conta DROP COLUMN tiktok_open_id;
ALTER TABLE conta DROP COLUMN tiktok_estado;
