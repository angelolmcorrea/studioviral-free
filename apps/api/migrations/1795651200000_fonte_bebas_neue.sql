-- Up Migration
-- Bebas Neue entra na lista fechada. Lista = FONTES_PERMITIDAS (apps/api/src/lib/perfil-regras.ts).
ALTER TABLE conta_identidade DROP CONSTRAINT conta_identidade_fonte_titulo_check;
ALTER TABLE conta_identidade DROP CONSTRAINT conta_identidade_fonte_corpo_check;
ALTER TABLE conta_identidade ADD CONSTRAINT conta_identidade_fonte_titulo_check
  CHECK (fonte_titulo IN ('Archivo', 'Montserrat', 'Oswald', 'Playfair Display', 'Fredoka', 'Bebas Neue'));
ALTER TABLE conta_identidade ADD CONSTRAINT conta_identidade_fonte_corpo_check
  CHECK (fonte_corpo IN ('Archivo', 'Montserrat', 'Oswald', 'Playfair Display', 'Fredoka', 'Bebas Neue'));

-- Down Migration
ALTER TABLE conta_identidade DROP CONSTRAINT conta_identidade_fonte_titulo_check;
ALTER TABLE conta_identidade DROP CONSTRAINT conta_identidade_fonte_corpo_check;
ALTER TABLE conta_identidade ADD CONSTRAINT conta_identidade_fonte_titulo_check
  CHECK (fonte_titulo IN ('Archivo', 'Montserrat', 'Oswald', 'Playfair Display', 'Fredoka'));
ALTER TABLE conta_identidade ADD CONSTRAINT conta_identidade_fonte_corpo_check
  CHECK (fonte_corpo IN ('Archivo', 'Montserrat', 'Oswald', 'Playfair Display', 'Fredoka'));
