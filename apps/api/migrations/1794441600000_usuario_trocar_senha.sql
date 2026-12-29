-- Up Migration
-- Verdadeiro enquanto o usuário usa uma senha provisória: o painel só libera a troca.
ALTER TABLE usuario ADD COLUMN trocar_senha boolean NOT NULL DEFAULT false;

-- Down Migration
ALTER TABLE usuario DROP COLUMN trocar_senha;
