-- Up Migration
-- Peça avulsa: ocorrência fora da grade. Ela aponta para um slot de uso único (avulso = true), que nunca é ativo,
-- então a materialização semanal e a grade do painel não o enxergam; o tema do pedido fica em ocorrencia.briefing.
ALTER TABLE slot ADD COLUMN avulso boolean NOT NULL DEFAULT false;
ALTER TABLE slot ADD CONSTRAINT slot_avulso_nunca_ativo CHECK (NOT (avulso AND ativo));

ALTER TABLE ocorrencia ADD COLUMN briefing text
  CHECK (briefing IS NULL OR char_length(briefing) BETWEEN 1 AND 2000);
-- Chave do cliente: repetir o mesmo pedido (clique duplo, nova tentativa) devolve a mesma ocorrência.
ALTER TABLE ocorrencia ADD COLUMN chave_idempotencia text;
CREATE UNIQUE INDEX ux_ocorrencia_idempotencia ON ocorrencia (chave_idempotencia) WHERE chave_idempotencia IS NOT NULL;

-- Down Migration
DROP INDEX ux_ocorrencia_idempotencia;
ALTER TABLE ocorrencia DROP COLUMN chave_idempotencia;
ALTER TABLE ocorrencia DROP COLUMN briefing;
ALTER TABLE slot DROP CONSTRAINT slot_avulso_nunca_ativo;
ALTER TABLE slot DROP COLUMN avulso;
