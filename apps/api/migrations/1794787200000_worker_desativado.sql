-- Up Migration
-- O ícone de bandeja do PC avisa a API quando alguém desativa o worker de propósito; o painel mostra
-- "Desativado" em vez de esperar a janela de 2 min do sinal. O próximo sinal do worker limpa a marca.
ALTER TABLE worker_sinal ADD COLUMN desativado_em timestamptz;

-- Down Migration
ALTER TABLE worker_sinal DROP COLUMN desativado_em;
