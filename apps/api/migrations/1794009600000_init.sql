-- Up Migration
CREATE TABLE usuario (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  login      text NOT NULL UNIQUE,
  nome       text NOT NULL,
  senha_hash text NOT NULL,
  criado_em  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessao (
  token      text PRIMARY KEY,
  usuario_id uuid NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  expira_em  timestamptz NOT NULL
);
CREATE INDEX ix_sessao_usuario ON sessao (usuario_id);

-- Perfil de rede social. O id é curto e estável (ex.: minhaloja).
CREATE TABLE conta (
  id                text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,30}$'),
  nome              text NOT NULL,
  handle            text NOT NULL,
  ig_user_id        text,
  cor               text NOT NULL CHECK (cor ~ '^#[0-9A-Fa-f]{6}$'),
  modo              text NOT NULL DEFAULT 'ensaio'
                    CHECK (modo IN ('ensaio', 'direto', 'veto', 'aprovar', 'desligado')),
  ativa             boolean NOT NULL DEFAULT true,
  token_estado      text NOT NULL DEFAULT 'ausente' CHECK (token_estado IN ('ausente', 'ok', 'invalido')),
  token_expira_em   timestamptz,
  token_renovado_em timestamptz,
  criado_em         timestamptz NOT NULL DEFAULT now()
);

-- Grade recorrente. dia_semana: 0 = domingo (igual a extract(dow)). chave = id do slot no motor (ex.: Ter-1200).
CREATE TABLE slot (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conta_id   text NOT NULL REFERENCES conta(id),
  chave      text NOT NULL,
  dia_semana smallint NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),
  hora       time NOT NULL,
  formato    text NOT NULL CHECK (formato IN ('carrossel', 'reel')),
  pilar      text NOT NULL,
  ativo      boolean NOT NULL DEFAULT true,
  criado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, chave)
);

-- Uma data concreta de um slot. data_original identifica a ocorrência; horario pode ser movido no cronograma.
CREATE TABLE ocorrencia (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id       uuid NOT NULL REFERENCES slot(id),
  data_original date NOT NULL,
  horario       timestamptz NOT NULL,
  pulada        boolean NOT NULL DEFAULT false,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (slot_id, data_original)
);
CREATE INDEX ix_ocorrencia_horario ON ocorrencia (horario);

-- Peça só existe com conteúdo. Falha de geração fica no pedido, não aqui.
CREATE TABLE peca (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ocorrencia_id   uuid NOT NULL UNIQUE REFERENCES ocorrencia(id),
  estado          text NOT NULL
                  CHECK (estado IN ('ensaio', 'programada', 'publicando', 'publicada', 'falhou', 'vetada')),
  titulo          text,
  legenda         text,
  post            jsonb,
  ig_container_id text,
  ig_media_id     text,
  permalink       text,
  erro            text,
  publicada_em    timestamptz,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);

-- Arquivo em MEDIA_DIR/pecas/<peca_id>/<ordem>.<tipo>.
CREATE TABLE midia (
  peca_id uuid NOT NULL REFERENCES peca(id) ON DELETE CASCADE,
  ordem   smallint NOT NULL CHECK (ordem BETWEEN 1 AND 20),
  tipo    text NOT NULL CHECK (tipo IN ('png', 'jpeg', 'mp4')),
  bytes   bigint NOT NULL,
  sha256  text NOT NULL,
  PRIMARY KEY (peca_id, ordem)
);

CREATE TABLE pedido (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo           text NOT NULL CHECK (tipo IN ('gerar_peca')),
  ocorrencia_id  uuid NOT NULL REFERENCES ocorrencia(id),
  prioridade     smallint NOT NULL DEFAULT 0,
  estado         text NOT NULL DEFAULT 'pendente'
                 CHECK (estado IN ('pendente', 'em_execucao', 'concluido', 'falhou', 'cancelado')),
  disponivel_em  timestamptz NOT NULL,
  prazo_limite   timestamptz NOT NULL,
  tentativas     smallint NOT NULL DEFAULT 0,
  max_tentativas smallint NOT NULL DEFAULT 2,
  lease_ate      timestamptz,
  erro           text,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);
-- Um pedido de geração vivo por ocorrência; reprogramar cancela o antigo e libera um novo.
CREATE UNIQUE INDEX ux_pedido_gerar ON pedido (ocorrencia_id) WHERE tipo = 'gerar_peca' AND estado <> 'cancelado';
CREATE INDEX ix_pedido_fila ON pedido (estado, prioridade DESC, disponivel_em);

CREATE TABLE worker_sinal (
  id       smallint PRIMARY KEY CHECK (id = 1),
  visto_em timestamptz NOT NULL,
  versao   text
);

-- Registro do que aconteceu (tela Sistema). nivel 'erro' vira aviso no celular (notificado_em).
CREATE TABLE evento (
  id            bigserial PRIMARY KEY,
  em            timestamptz NOT NULL DEFAULT now(),
  nivel         text NOT NULL CHECK (nivel IN ('info', 'aviso', 'erro')),
  tipo          text NOT NULL,
  conta_id      text REFERENCES conta(id),
  pedido_id     uuid REFERENCES pedido(id) ON DELETE SET NULL,
  peca_id       uuid REFERENCES peca(id) ON DELETE SET NULL,
  mensagem      text NOT NULL,
  notificado_em timestamptz
);
CREATE INDEX ix_evento_em ON evento (em DESC);

-- Down Migration
DROP TABLE evento;
DROP TABLE worker_sinal;
DROP TABLE pedido;
DROP TABLE midia;
DROP TABLE peca;
DROP TABLE ocorrencia;
DROP TABLE slot;
DROP TABLE conta;
DROP TABLE sessao;
DROP TABLE usuario;
