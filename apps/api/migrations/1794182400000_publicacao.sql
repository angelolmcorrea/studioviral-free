-- Up Migration
-- O formato vale o da hora da conclusão: mudar a grade depois não manda carrossel como reel.
ALTER TABLE peca ADD COLUMN formato text CHECK (formato IN ('carrossel', 'reel'));
UPDATE peca pc SET formato = s.formato FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE o.id = pc.ocorrencia_id;
ALTER TABLE peca ALTER COLUMN formato SET NOT NULL;

-- Horário próprio da peça ("publicar agora", reprogramar); nulo = horário da ocorrência.
ALTER TABLE peca ADD COLUMN publicar_em timestamptz;
-- Lease da publicação: quem publica renova a cada passo; vencido = o processo morreu no meio.
ALTER TABLE peca ADD COLUMN publicando_ate timestamptz;
ALTER TABLE peca ADD COLUMN publicacao_iniciada_em timestamptz;
-- Quantas vezes media_publish foi chamado para o contêiner atual (máximo 2).
ALTER TABLE peca ADD COLUMN publicar_tentativas smallint NOT NULL DEFAULT 0;
-- Não deu para saber se o post saiu: nada republica sozinho, nem o "publicar agora".
ALTER TABLE peca ADD COLUMN conferir_a_mao boolean NOT NULL DEFAULT false;
CREATE INDEX ix_peca_estado ON peca (estado);

ALTER TABLE conta ADD COLUMN token_tentou_em timestamptz;  -- última tentativa de renovar (retenta em 1 h)
ALTER TABLE conta ADD COLUMN token_aviso_em timestamptz;   -- último aviso de "vencendo" (1 por dia)
ALTER TABLE ocorrencia ADD COLUMN perdida_avisada_em timestamptz;
ALTER TABLE pedido ADD COLUMN parado_avisado_em timestamptz;

-- Link público temporário que a Meta usa para buscar a mídia. Só o sha256 do token fica no banco.
CREATE TABLE link_midia (
  token_sha256 text PRIMARY KEY,
  peca_id      uuid NOT NULL REFERENCES peca(id) ON DELETE CASCADE,
  ordem        smallint NOT NULL,
  expira_em    timestamptz NOT NULL
);
CREATE INDEX ix_link_midia_peca ON link_midia (peca_id);

-- Down Migration
DROP TABLE link_midia;
ALTER TABLE pedido DROP COLUMN parado_avisado_em;
ALTER TABLE ocorrencia DROP COLUMN perdida_avisada_em;
ALTER TABLE conta DROP COLUMN token_aviso_em;
ALTER TABLE conta DROP COLUMN token_tentou_em;
DROP INDEX ix_peca_estado;
ALTER TABLE peca DROP COLUMN conferir_a_mao;
ALTER TABLE peca DROP COLUMN publicar_tentativas;
ALTER TABLE peca DROP COLUMN publicacao_iniciada_em;
ALTER TABLE peca DROP COLUMN publicando_ate;
ALTER TABLE peca DROP COLUMN publicar_em;
ALTER TABLE peca DROP COLUMN formato;
