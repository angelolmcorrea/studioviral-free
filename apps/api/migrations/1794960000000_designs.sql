-- Up Migration
-- Biblioteca de designs: modelo de produção salvo (motor, formato, instruções em MD, miniatura).
CREATE TABLE design (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 60),
  descricao text NOT NULL DEFAULT '' CHECK (char_length(descricao) <= 300),
  motor text NOT NULL CHECK (motor IN ('carrossel')),
  formato text NOT NULL CHECK (formato IN ('carrossel', 'reel')),
  instrucoes_md text NOT NULL DEFAULT '' CHECK (octet_length(instrucoes_md) <= 32768),
  -- O que o design herda e exige do perfil da conta.
  cores text NOT NULL DEFAULT 'design' CHECK (cores IN ('conta', 'design', 'so_destaque')),
  fontes text NOT NULL DEFAULT 'design' CHECK (fontes IN ('conta', 'design')),
  exige text[] NOT NULL DEFAULT '{}' CHECK (exige <@ ARRAY['avatar', 'logo', 'fundos']::text[]),
  contas_permitidas text[], -- NULL = todas
  miniatura_png bytea CHECK (miniatura_png IS NULL OR octet_length(miniatura_png) <= 2097152),
  miniatura_estado text NOT NULL DEFAULT 'pendente' CHECK (miniatura_estado IN ('pendente', 'gerando', 'pronta', 'falhou')),
  miniatura_motivo text,
  miniatura_pedida_em timestamptz NOT NULL DEFAULT now(),
  arquivado boolean NOT NULL DEFAULT false,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE conta_design_padrao (
  conta_id text NOT NULL REFERENCES conta (id) ON DELETE CASCADE,
  formato text NOT NULL CHECK (formato IN ('carrossel', 'reel')),
  design_id uuid NOT NULL REFERENCES design (id),
  PRIMARY KEY (conta_id, formato)
);

ALTER TABLE slot ADD COLUMN design_id uuid REFERENCES design (id);
ALTER TABLE ocorrencia ADD COLUMN design_id uuid REFERENCES design (id);
ALTER TABLE pedido ADD COLUMN design_id uuid REFERENCES design (id);
ALTER TABLE pedido ADD COLUMN design_aviso text;
ALTER TABLE peca ADD COLUMN design_id uuid REFERENCES design (id);

INSERT INTO design (nome, descricao, motor, formato, cores, fontes) VALUES
  ('Carrossel editorial', 'Carrossel de 4 a 10 slides em modelos editoriais com as cores, fontes e imagens da conta; sem imagens na conta, usa fotos do Wikimedia Commons com crédito na legenda.', 'carrossel', 'carrossel', 'conta', 'conta');

-- Down Migration
ALTER TABLE peca DROP COLUMN design_id;
ALTER TABLE pedido DROP COLUMN design_aviso;
ALTER TABLE pedido DROP COLUMN design_id;
ALTER TABLE ocorrencia DROP COLUMN design_id;
ALTER TABLE slot DROP COLUMN design_id;
DROP TABLE conta_design_padrao;
DROP TABLE design;
