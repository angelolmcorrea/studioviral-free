-- Up Migration
-- Chat do painel com o agente. A conversa é do usuário e da conta; o turno de resposta vive na mensagem
-- do usuário (turno/tentativas/lease_ate), no mesmo contrato do pedido de geração (tentativa = fencing).
CREATE TABLE conversa (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conta_id   text NOT NULL REFERENCES conta(id),
  usuario_id uuid NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  encerrada  boolean NOT NULL DEFAULT false,
  criado_em  timestamptz NOT NULL DEFAULT now()
);
-- No máximo uma conversa aberta por usuário e conta.
CREATE UNIQUE INDEX ux_conversa_aberta ON conversa (usuario_id, conta_id) WHERE NOT encerrada;

CREATE TABLE mensagem (
  id            bigserial PRIMARY KEY,
  conversa_id   uuid NOT NULL REFERENCES conversa(id) ON DELETE CASCADE,
  papel         text NOT NULL CHECK (papel IN ('usuario', 'agente')),
  texto         text NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 4000),
  turno         text CHECK (turno IN ('pendente', 'em_execucao', 'respondido', 'falhou')),
  tentativas    smallint NOT NULL DEFAULT 0,
  lease_ate     timestamptz,
  erro          text,
  pedido_pronto jsonb,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  CHECK ((papel = 'usuario') = (turno IS NOT NULL))
);
CREATE INDEX ix_mensagem_conversa ON mensagem (conversa_id, id);
CREATE INDEX ix_mensagem_fila ON mensagem (id) WHERE turno IN ('pendente', 'em_execucao');

-- Down Migration
DROP TABLE mensagem;
DROP TABLE conversa;
