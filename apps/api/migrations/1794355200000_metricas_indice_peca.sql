-- Up Migration
-- A tabela de posts do Analytics liga o post à peça por ig_media_id.
CREATE INDEX ix_peca_ig_media_id ON peca (ig_media_id) WHERE ig_media_id IS NOT NULL;

-- Down Migration
DROP INDEX ix_peca_ig_media_id;
