-- Up Migration
-- Uma linha só: quando o relógio completou a última volta e se está falhando.
CREATE TABLE relogio_sinal (
  id              smallint PRIMARY KEY CHECK (id = 1),
  ultima_volta    timestamptz,
  falhando        boolean NOT NULL DEFAULT false,
  ultimo_erro     text,
  ultimo_erro_em  timestamptz
);

-- Down Migration
DROP TABLE relogio_sinal;
