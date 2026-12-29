-- Up Migration
-- Perfil da conta. Lista de fontes = FONTES_PERMITIDAS (apps/api/src/lib/perfil-regras.ts).
CREATE TABLE conta_identidade (
  conta_id      text PRIMARY KEY REFERENCES conta(id) ON DELETE CASCADE,
  cor_fundo     text NOT NULL CHECK (cor_fundo ~ '^#[0-9a-f]{6}$'),
  cor_texto     text NOT NULL CHECK (cor_texto ~ '^#[0-9a-f]{6}$'),
  cor_destaque  text NOT NULL CHECK (cor_destaque ~ '^#[0-9a-f]{6}$'),
  cor_destaque2 text NOT NULL CHECK (cor_destaque2 ~ '^#[0-9a-f]{6}$'),
  cor_neutro    text NOT NULL CHECK (cor_neutro ~ '^#[0-9a-f]{6}$'),
  fonte_titulo  text NOT NULL CHECK (fonte_titulo IN ('Archivo', 'Montserrat', 'Oswald', 'Playfair Display', 'Fredoka')),
  fonte_corpo   text NOT NULL CHECK (fonte_corpo IN ('Archivo', 'Montserrat', 'Oswald', 'Playfair Display', 'Fredoka')),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE conta_ficha (
  conta_id      text PRIMARY KEY REFERENCES conta(id) ON DELETE CASCADE,
  publico       text NOT NULL CHECK (char_length(publico) BETWEEN 1 AND 2000),
  tom           text NOT NULL CHECK (char_length(tom) BETWEEN 1 AND 2000),
  proibido      text NOT NULL CHECK (char_length(proibido) BETWEEN 1 AND 2000),
  cta           text NOT NULL CHECK (char_length(cta) BETWEEN 1 AND 2000),
  idioma        text NOT NULL CHECK (char_length(idioma) BETWEEN 1 AND 2000),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE conta_documento (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conta_id      text NOT NULL REFERENCES conta(id) ON DELETE CASCADE,
  titulo        text NOT NULL CHECK (char_length(titulo) BETWEEN 1 AND 120),
  conteudo_md   text NOT NULL CHECK (octet_length(conteudo_md) BETWEEN 1 AND 65536),
  ordem         int NOT NULL DEFAULT 0,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, titulo)
);
CREATE INDEX ix_conta_documento_conta ON conta_documento (conta_id, ordem);

-- Arquivo em MEDIA_DIR/contas/<conta_id>/<id>.<ext>.
CREATE TABLE conta_asset (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conta_id  text NOT NULL REFERENCES conta(id) ON DELETE CASCADE,
  tipo      text NOT NULL CHECK (tipo IN ('logo', 'avatar', 'fundo')),
  ext       text NOT NULL CHECK (ext IN ('png', 'jpeg', 'webp')),
  mime      text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes     int NOT NULL CHECK (bytes BETWEEN 1 AND 5242880),
  largura   int NOT NULL CHECK (largura > 0),
  altura    int NOT NULL CHECK (altura > 0),
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_conta_asset_unico ON conta_asset (conta_id, tipo) WHERE tipo IN ('logo', 'avatar');
CREATE INDEX ix_conta_asset_conta ON conta_asset (conta_id, tipo, criado_em);

-- Down Migration
DROP TABLE conta_asset;
DROP TABLE conta_documento;
DROP TABLE conta_ficha;
DROP TABLE conta_identidade;
