-- Up Migration
-- Assinatura do rodapé dos slides, na ficha da conta.
ALTER TABLE conta_ficha ADD COLUMN assinatura text CHECK (assinatura IS NULL OR char_length(assinatura) BETWEEN 1 AND 60);

-- Down Migration
ALTER TABLE conta_ficha DROP COLUMN assinatura;
