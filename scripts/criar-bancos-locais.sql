-- Bancos para rodar no próprio PC. A senha abaixo é a do .env.example: troque nos dois lugares se o Postgres aceitar conexões de fora.
-- Rodar como superusuário: psql -U postgres -f scripts/criar-bancos-locais.sql
CREATE ROLE studioviral LOGIN PASSWORD 'studioviral';
ALTER ROLE studioviral SET timezone = 'UTC';
CREATE DATABASE studioviral_dev OWNER studioviral;
CREATE DATABASE studioviral_test OWNER studioviral;
REVOKE CONNECT ON DATABASE studioviral_dev FROM PUBLIC;
REVOKE CONNECT ON DATABASE studioviral_test FROM PUBLIC;
