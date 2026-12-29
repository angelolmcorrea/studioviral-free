-- Up Migration
ALTER TABLE conta ADD COLUMN youtube_estado text NOT NULL DEFAULT 'ausente' CHECK (youtube_estado IN ('ausente', 'ok', 'invalido'));
ALTER TABLE conta ADD COLUMN youtube_canal_id text;
ALTER TABLE conta ADD COLUMN youtube_canal_nome text;
ALTER TABLE conta ADD COLUMN youtube_access_expira_em timestamptz;
-- state do OAuth em andamento (só o sha256); vale 10 min.
ALTER TABLE conta ADD COLUMN youtube_state_sha256 text;
ALTER TABLE conta ADD COLUMN youtube_state_expira_em timestamptz;

-- Um destino YouTube por peça. O vídeo só existe quando o último pedaço chega; a URL da sessão é gravada antes dos bytes.
CREATE TABLE publicacao_youtube (
  peca_id      uuid PRIMARY KEY REFERENCES peca(id) ON DELETE CASCADE,
  conta_id     text NOT NULL REFERENCES conta(id),
  estado       text NOT NULL DEFAULT 'pendente'
               CHECK (estado IN ('pendente', 'enviando', 'publicada', 'falhou', 'conferir_a_mao')),
  session_url  text,
  video_id     text,
  privacidade  text,
  tentativas   integer NOT NULL DEFAULT 0,
  erro         text,
  iniciada_em  timestamptz,
  lease_ate    timestamptz,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_publicacao_youtube_estado ON publicacao_youtube (estado);

-- Cota da YouTube Data API: o dia é o do fuso do Pacífico (a Google zera à meia-noite de lá).
CREATE TABLE youtube_cota_dia (
  dia      date PRIMARY KEY,
  unidades integer NOT NULL DEFAULT 0
);

-- Down Migration
DROP TABLE youtube_cota_dia;
DROP TABLE publicacao_youtube;
ALTER TABLE conta DROP COLUMN youtube_state_expira_em;
ALTER TABLE conta DROP COLUMN youtube_state_sha256;
ALTER TABLE conta DROP COLUMN youtube_access_expira_em;
ALTER TABLE conta DROP COLUMN youtube_canal_nome;
ALTER TABLE conta DROP COLUMN youtube_canal_id;
ALTER TABLE conta DROP COLUMN youtube_estado;
