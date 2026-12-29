-- Up Migration
-- Métricas do vídeo no YouTube: um retrato por peça e dia de São Paulo; a coleta sobrescreve o retrato do dia.
-- (As métricas do Instagram são post_ig/metrica_post e não servem aqui.)
CREATE TABLE metrica_youtube (
  peca_id     uuid NOT NULL REFERENCES peca(id) ON DELETE CASCADE,
  dia         date NOT NULL,
  views       integer,
  curtidas    integer,
  comentarios integer,
  coletado_em timestamptz NOT NULL,
  PRIMARY KEY (peca_id, dia)
);

-- Marcada antes de chamar o Google: cada vídeo sai no máximo uma vez por intervalo, mesmo com voltas a cada minuto.
ALTER TABLE publicacao_youtube ADD COLUMN metricas_tentou_em timestamptz;

-- Down Migration
ALTER TABLE publicacao_youtube DROP COLUMN metricas_tentou_em;
DROP TABLE metrica_youtube;
