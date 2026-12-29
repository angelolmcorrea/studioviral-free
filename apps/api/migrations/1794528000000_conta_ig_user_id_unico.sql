-- Up Migration
-- Um perfil do Instagram pertence a uma conta só; vale também na corrida de duas criações.
CREATE UNIQUE INDEX ux_conta_ig_user_id ON conta (ig_user_id) WHERE ig_user_id IS NOT NULL;

-- Down Migration
DROP INDEX ux_conta_ig_user_id;
