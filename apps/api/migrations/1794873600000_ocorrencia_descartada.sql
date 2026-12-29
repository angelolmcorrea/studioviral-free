-- Up Migration
-- Descartar uma peça a tira do cronograma. A ocorrência da grade não pode ser apagada (a materialização semanal
-- a recriaria como vaga); fica com esta marca e o cronograma não a lista.
ALTER TABLE ocorrencia ADD COLUMN descartada_em timestamptz;

-- Down Migration
ALTER TABLE ocorrencia DROP COLUMN descartada_em;
