#!/usr/bin/env bash
# Deploy do StudioViral no servidor (servico systemd "studioviral-app").
# SEMPRE puxa origin/main antes de buildar: VPS == origin no mesmo commit.
# Uso (no servidor, como root): bash /srv/studioviral/app/scripts/deploy.sh
# FORCAR=1 ignora a trava de publicacao (so sabendo o que faz: reiniciar no meio de uma publicacao deixa a peca parada ate 20 min).
# Ordem: trava inicial, pull (+ HEAD==origin), install, build, trava 2, migrate:up, unidade systemd, restart, health.
# A trava roda duas vezes: no inicio (falha rapida, nada tocado) e depois do build, ANTES das migrations (o build leva minutos e a janela pode fechar).
# Sai 0 so se: trava livre + pull ok + VPS==origin + build ok + migrations ok + servico ativo + health ok.
# Sai 2 se a trava recusou ou nao deu para consultar a trava (fail-closed). No inicio nada foi tocado. Na 2a checagem o codigo e o build
# ja estao no disco (o painel novo ja e servido ao vivo) e as migrations NAO foram aplicadas; o processo em memoria e o antigo, mas qualquer
# restart carregara o codigo novo: basta rodar o deploy de novo.
# fail() nunca reinicia o servico: so garante que esta de pe (start se estiver parado) e sai com 1.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
PORTA="${PORTA:-3024}"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

fail() {
  echo "ERRO: $1" >&2
  # So garante que o servico esta de pe; nunca reinicia um servico ativo (nao passaria pela trava).
  systemctl is-active --quiet studioviral-app || systemctl start studioviral-app || echo "  (falha ao subir: systemctl start studioviral-app)" >&2
  exit 1
}

# pode-deployar sai 0 (livre), 3 (bloqueado pela regra de publicacao) ou outro codigo (erro ao consultar, ex.: banco fora do ar).
# $1 = "inicio" (nada tocado ainda) ou "build" (codigo e build ja no disco, migrations nao aplicadas). Nao chama fail: o servico segue como esta.
checar_trava() {
  local cod
  corepack pnpm --filter "@studioviral/api" pode-deployar
  cod=$?
  [ "$cod" -eq 0 ] && return 0
  if [ "$1" = "inicio" ]; then
    if [ "$cod" -eq 3 ]; then
      echo "Deploy adiado pela trava: ha publicacao em curso ou perto. Nada foi tocado. Rode de novo depois, ou FORCAR=1 se souber o que faz." >&2
    else
      echo "Nao consegui consultar a trava (banco fora do ar?). Nada foi tocado. FORCAR=1 ignora." >&2
    fi
  else
    if [ "$cod" -eq 3 ]; then
      echo "Deploy adiado pela trava: a janela de publicacao fechou durante o build." >&2
    else
      echo "Nao consegui consultar a trava antes do restart (banco fora do ar?)." >&2
    fi
    echo "O codigo e o build JA estao no disco: o painel novo ja e servido ao vivo (o @fastify/static le do disco). As migrations NAO foram aplicadas." >&2
    echo "O processo em memoria e o antigo, mas qualquer restart carregara o codigo novo. Basta rodar o deploy de novo. FORCAR=1 ignora a trava." >&2
  fi
  exit 2
}

echo "== Deploy studioviral-app =="
echo "HEAD antes : $(git rev-parse --short HEAD)"

# Trava: so quando o servico ja esta no ar e o codigo atual ja tem o script (no primeiro deploy nao ha o que proteger).
SERVICO_ATIVO=0
systemctl is-active --quiet studioviral-app && SERVICO_ATIVO=1
if [ "${FORCAR:-0}" != "1" ] && [ "$SERVICO_ATIVO" -eq 1 ] && [ -d node_modules ]; then
  checar_trava inicio
fi

[ -z "$(git status --porcelain)" ] || { echo "ERRO: a arvore do clone esta suja; nada foi tocado" >&2; git status --short >&2; exit 1; }

LOCK_ANTES="$(sha256sum pnpm-lock.yaml 2>/dev/null | cut -d' ' -f1)"
git fetch origin || fail "git fetch falhou"
git pull --ff-only origin main || fail "git pull --ff-only falhou (VPS divergiu de origin?)"

HEAD_VPS="$(git rev-parse HEAD)"
HEAD_ORIGIN="$(git rev-parse origin/main)"
[ "$HEAD_VPS" = "$HEAD_ORIGIN" ] || fail "VPS ($HEAD_VPS) != origin ($HEAD_ORIGIN) apos pull"
echo "HEAD depois: $(git rev-parse --short HEAD)  (== origin)"

LOCK_DEPOIS="$(sha256sum pnpm-lock.yaml 2>/dev/null | cut -d' ' -f1)"
if [ "$LOCK_ANTES" != "$LOCK_DEPOIS" ] || [ ! -d node_modules ]; then
  echo "dependencias -> install"
  corepack pnpm install --frozen-lockfile || fail "pnpm install falhou"
else
  echo "pnpm-lock.yaml inalterado -> pula install"
fi

echo "Build (api + painel)..."
corepack pnpm --filter "@studioviral/api" --filter "@studioviral/web" build || fail "build falhou. O dist no disco pode estar quebrado (o tsup limpa a pasta): NAO reinicie o servico antes de corrigir e rodar o deploy de novo"
# O codigo fica do root; o servico so escreve nas pastas de MEDIA_DIR e SECRETS_DIR.

# Segunda checagem da trava, antes das migrations e do restart: o build levou minutos e a janela pode ter fechado.
# So se o servico estava ativo no inicio (senao nao ha o que proteger).
if [ "${FORCAR:-0}" != "1" ] && [ "$SERVICO_ATIVO" -eq 1 ] && [ -d node_modules ]; then
  checar_trava build
fi

echo "Migrations..."
corepack pnpm --filter "@studioviral/api" migrate:up || fail "migrate:up falhou. O codigo novo ja esta no disco e o schema nao acompanhou: NAO reinicie o servico antes de corrigir e rodar o deploy de novo"

# Sincroniza a unidade systemd com a do repo (se mudou).
if ! cmp -s deploy/studioviral-app.service /etc/systemd/system/studioviral-app.service; then
  cp deploy/studioviral-app.service /etc/systemd/system/studioviral-app.service || fail "nao consegui copiar a unidade systemd"
  systemctl daemon-reload
  echo "unidade systemd atualizada (cp + daemon-reload)"
fi

echo "Reiniciando servico..."
systemctl restart studioviral-app
systemctl is-active --quiet studioviral-app || sleep 3
systemctl is-active --quiet studioviral-app || fail "servico nao ficou active apos o restart; veja: journalctl -u studioviral-app -n 100 --no-pager"

HEALTH=""
for _ in 1 2 3 4 5 6 7 8; do
  HEALTH="$(curl -s -m 15 "http://127.0.0.1:${PORTA}/health")" && echo "$HEALTH" | grep -q '"status":"ok"' && break
  sleep 2
done
echo "health: $HEALTH"
echo "$HEALTH" | grep -q '"status":"ok"' || fail "health check nao ficou ok apos o restart; veja: journalctl -u studioviral-app -n 100 --no-pager"

echo "Deploy OK. VPS em $(git rev-parse --short HEAD) (== origin)."
