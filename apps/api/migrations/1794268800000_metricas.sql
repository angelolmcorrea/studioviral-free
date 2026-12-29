-- Up Migration
-- Post da conta no Instagram, publicado pelo StudioViral ou não. Só metadados; os números ficam em metrica_post.
-- O vínculo com a peça é por peca.ig_media_id (sem FK: o post pode não ter peça).
CREATE TABLE post_ig (
  media_id      text PRIMARY KEY,
  conta_id      text NOT NULL REFERENCES conta(id),
  tipo          text NOT NULL,          -- media_product_type da Meta: FEED, REELS...
  publicado_em  timestamptz NOT NULL,
  permalink     text,
  legenda       text,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_post_ig_conta ON post_ig (conta_id, publicado_em DESC);

-- Retrato de um post num dia de São Paulo; a coleta de hora em hora sobrescreve o retrato do dia.
-- origem: 'api' (coleta própria) ou 'agente' (importado de outra fonte). A importação nunca sobrescreve a api.
CREATE TABLE metrica_post (
  media_id          text NOT NULL REFERENCES post_ig(media_id) ON DELETE CASCADE,
  dia               date NOT NULL,
  alcance           integer,
  curtidas          integer,
  comentarios       integer,
  salvos            integer,
  compartilhamentos integer,
  views             integer,
  origem            text NOT NULL CHECK (origem IN ('api', 'agente')),
  coletado_em       timestamptz NOT NULL,
  PRIMARY KEY (media_id, dia)
);

-- Números da conta num dia de São Paulo. seguidores é retrato do momento da coleta (a Meta não dá o histórico).
CREATE TABLE metrica_conta_dia (
  conta_id               text NOT NULL REFERENCES conta(id),
  dia                    date NOT NULL,
  seguidores             integer,
  alcance                integer,
  alcance_seguidores     integer,
  alcance_nao_seguidores integer,
  views                  integer,
  visitas_perfil         integer,
  contas_engajadas       integer,
  origem                 text NOT NULL CHECK (origem IN ('api', 'agente')),
  coletado_em            timestamptz NOT NULL,
  PRIMARY KEY (conta_id, dia)
);

ALTER TABLE conta ADD COLUMN metricas_conta_dia date;              -- dia (SP) da última coleta diária concluída
ALTER TABLE conta ADD COLUMN metricas_conta_tentou_em timestamptz; -- última tentativa da coleta diária (retenta em 1 h)
ALTER TABLE conta ADD COLUMN metricas_posts_tentou_em timestamptz; -- última coleta de hora em hora dos posts

-- Down Migration
ALTER TABLE conta DROP COLUMN metricas_posts_tentou_em;
ALTER TABLE conta DROP COLUMN metricas_conta_tentou_em;
ALTER TABLE conta DROP COLUMN metricas_conta_dia;
DROP TABLE metrica_conta_dia;
DROP TABLE metrica_post;
DROP TABLE post_ig;
