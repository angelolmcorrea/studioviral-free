// ATENÇÃO: este servidor chama resetar() no MESMO banco _test da suíte e2e (pnpm e2e). Nunca rode os dois ao mesmo tempo
// (nem a suíte da API): um apaga os dados do outro. Encerre a porta 4180 antes de rodar o e2e.
// SÓ PARA COMPARAÇÃO VISUAL. Nunca roda em produção: recusa NODE_ENV=production e qualquer banco que não termine em "_test".
// Sobe API + painel (o `dist` da web: rode `pnpm build` em apps/web ANTES) na porta PORTA_E2E (padrão 4180), com dados ricos
// (métricas de 35 dias, posts, peças com capa real, uma falha, worker online) para comparar o painel com a prévia.
// Uso: pnpm visual:servidor   (depois, em outro terminal: pnpm visual:capturas <pasta>)
if (process.env.NODE_ENV === "production") throw new Error("servidor-visual recusado: NODE_ENV=production");

await import("./env.js");
const { resetar, semear, novoApp } = await import("../../api/test/helpers.js");
const { pool } = await import("../../api/src/db/pool.js");
const { materializarOcorrencias } = await import("../../api/src/agenda/ocorrencias.js");
const { dirPeca } = await import("../../api/src/fila/deposito.js");
const { createHash } = await import("node:crypto");
const { mkdir, writeFile } = await import("node:fs/promises");
const path = await import("node:path");
const sharp = (await import("../../api/node_modules/sharp/lib/index.js")).default as (entrada: Buffer) => { png(): { toBuffer(): Promise<Buffer> } };

const PORTA = Number(process.env.PORTA_E2E || 4180);
const db = (await pool.query<{ db: string }>("SELECT current_database() AS db")).rows[0]!.db;
if (!db.endsWith("_test")) throw new Error(`servidor-visual recusado: banco ${db} não é de teste`);

await resetar();
await semear();
await pool.query("UPDATE conta SET token_estado = 'ok', token_expira_em = now() + interval '54 days' WHERE id = 'outraconta'");
await pool.query("UPDATE conta SET token_estado = 'ok', token_expira_em = now() + interval '40 days' WHERE id = 'lojaexemplo'");

// Ocorrências: 14 dias atrás até +35 dias.
await materializarOcorrencias(new Date(Date.now() - 14 * 86_400_000), 14);
await materializarOcorrencias(new Date());

// Métricas diárias (35 dias), determinísticas.
const contas = [
  { id: "lojaexemplo", base: 190, fim: 218, escala: 1 },
  { id: "outraconta", base: 120, fim: 141, escala: 0.8 },
];
for (const c of contas) {
  for (let i = 34; i >= 0; i--) {
    const k = 34 - i;
    const seguidores = Math.round(c.base + ((c.fim - c.base) * k) / 34);
    const ruido = ((k * 37 + (c.id === "outraconta" ? 11 : 0)) % 17) / 17; // 0..1
    const alcance = Math.round((100 + 120 * ruido) * c.escala + (k % 7 === 2 ? 25 : 0));
    const naoSeg = Math.round(alcance * 0.64);
    const views = Math.round(alcance * (1.4 + ruido * 0.5));
    await pool.query(
      `INSERT INTO metrica_conta_dia (conta_id, dia, seguidores, alcance, alcance_seguidores, alcance_nao_seguidores, views, visitas_perfil, contas_engajadas, origem, coletado_em)
       VALUES ($1, (now() AT TIME ZONE 'America/Sao_Paulo')::date - $2::int, $3, $4, $5, $6, $7, $8, $9, 'api', now())`,
      [c.id, i, seguidores, alcance, alcance - naoSeg, naoSeg, views, Math.round(alcance * 0.12), Math.round(alcance * 0.08)],
    );
  }
}

// Posts dos últimos 30 dias (o mais recente primeiro; nenhum com peça).
const legendas = [
  "Reel · Já tentou desligar e ligar?", "Carrossel · Senha de Wi-Fi: não passe a sua", "Reel · Seu PC está lento? Teste isto",
  "Carrossel · 3 golpes de WhatsApp que viram prejuízo", "Reel · Backup não é cópia na mesma pasta", "Carrossel · O que é um firewall, sem jargão",
  "Reel · Impressora que nunca funciona", "Carrossel · Copiou e perdeu? O Windows guardou.",
];
for (let n = 0; n < legendas.length; n++) {
  const dias = 1 + n * 3.6;
  const mediaId = `1789${String(n).padStart(4, "0")}00000`;
  const reel = legendas[n]!.startsWith("Reel");
  await pool.query(
    `INSERT INTO post_ig (media_id, conta_id, tipo, publicado_em, permalink, legenda)
     VALUES ($1, 'lojaexemplo', $2, now() - make_interval(secs => $3), $4, $5)`,
    [mediaId, reel ? "REELS" : "FEED", Math.round(dias * 86_400), `https://instagram.com/p/visual${n}/`, legendas[n]],
  );
  const alcance = 180 + ((n * 53) % 140);
  await pool.query(
    `INSERT INTO metrica_post (media_id, dia, alcance, curtidas, comentarios, salvos, compartilhamentos, views, origem, coletado_em)
     VALUES ($1, (now() AT TIME ZONE 'America/Sao_Paulo')::date, $2, $3, $4, $5, $6, $7, 'api', now())`,
    [mediaId, alcance, 9 + ((n * 7) % 14), 1 + (n % 4), 3 + ((n * 5) % 9), 2 + ((n * 3) % 6), Math.round(alcance * 1.6)],
  );
}

// Capas reais (1080x1350) e peças.
const quebrar = (t: string, max = 16): string[] => {
  const linhas: string[] = [];
  let atual = "";
  for (const p of t.split(" ")) {
    if ((atual + " " + p).trim().length > max) {
      linhas.push(atual);
      atual = p;
    } else atual = (atual + " " + p).trim();
  }
  if (atual) linhas.push(atual);
  return linhas;
};
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
async function capa(titulo: string, selo: string, cor: string): Promise<Buffer> {
  const linhas = quebrar(titulo);
  const texto = linhas.map((l, i) => `<tspan x="90" dy="${i === 0 ? 0 : 104}">${esc(l)}</tspan>`).join("");
  const larguraSelo = 40 + selo.length * 22;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350">
    <rect width="1080" height="1350" fill="#F9F9FA"/>
    <rect x="90" y="110" width="${larguraSelo}" height="56" rx="28" fill="${cor}"/>
    <text x="${90 + larguraSelo / 2}" y="148" font-family="Arial, Helvetica, sans-serif" font-size="28" font-weight="700" fill="#fff" text-anchor="middle">${esc(selo)}</text>
    <text x="90" y="420" font-family="Arial, Helvetica, sans-serif" font-size="92" font-weight="700" fill="#14171C">${texto}</text>
    <text x="90" y="1230" font-family="Arial, Helvetica, sans-serif" font-size="34" fill="#6B7280">@lojaexemplo</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const titulos = [
  "Copiou e perdeu? O Windows guardou.",
  "Visita pediu o Wi-Fi? Não passe a sua senha.",
  "Seu PC demora para ligar? Veja o que cortar.",
  "Esse e-mail do banco é golpe. Veja o sinal.",
];
const passadas = await pool.query<{ id: string }>(
  `SELECT o.id FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
    WHERE s.conta_id = 'lojaexemplo' AND o.horario < now() - interval '1 hour' AND o.horario > now() - interval '14 days'
    ORDER BY o.horario DESC`,
);
if (passadas.rows.length < 8) throw new Error("poucas ocorrências passadas da Loja Exemplo");
// k = 0: a falha (a mais recente); k = 1..4: peças em ensaio, espalhadas pelos 14 dias.
const posicoes = [0, 1, 3, 5, 7];
for (let k = 0; k < posicoes.length; k++) {
  const ocId = passadas.rows[posicoes[k]!]!.id;
  const falhou = k === 0;
  const titulo = falhou ? "Dica de segurança que ficou pela metade" : titulos[k - 1]!;
  const p = await pool.query<{ id: string }>(
    `INSERT INTO peca (ocorrencia_id, estado, titulo, legenda, post, formato, erro)
     VALUES ($1, $2, $3, $4, $5, 'carrossel', $6) RETURNING id`,
    [
      ocId, falhou ? "falhou" : "ensaio", titulo, "Legenda de exemplo para a comparação visual.", JSON.stringify({ tema: "visual" }),
      falhou ? "Limite de uso do Opus; a retentativa passaria do prazo. Nada foi publicado." : null,
    ],
  );
  const pecaId = p.rows[0]!.id;
  const dir = dirPeca(pecaId);
  await mkdir(dir, { recursive: true });
  for (const ordem of [1, 2]) {
    const buf = await capa(ordem === 1 ? titulo : "Passo a passo no próximo slide", ordem === 1 ? "DICA" : "2 / 2", "#00A3C4");
    await writeFile(path.join(dir, `${ordem}.png`), buf);
    await pool.query("INSERT INTO midia (peca_id, ordem, tipo, bytes, sha256) VALUES ($1, $2, 'png', $3, $4)", [
      pecaId, ordem, buf.length, createHash("sha256").update(buf).digest("hex"),
    ]);
  }
}

// Worker online e relógio recente; o sinal é renovado enquanto o servidor estiver no ar.
await pool.query("INSERT INTO worker_sinal (id, visto_em, versao) VALUES (1, now() - interval '12 seconds', 'visual') ON CONFLICT (id) DO UPDATE SET visto_em = EXCLUDED.visto_em");
await pool.query("INSERT INTO relogio_sinal (id, ultima_volta, falhando) VALUES (1, now() - interval '20 seconds', false) ON CONFLICT (id) DO UPDATE SET ultima_volta = EXCLUDED.ultima_volta");
setInterval(() => {
  pool.query("UPDATE worker_sinal SET visto_em = now() - interval '12 seconds' WHERE id = 1").catch(() => undefined);
  pool.query("UPDATE relogio_sinal SET ultima_volta = now() - interval '20 seconds' WHERE id = 1").catch(() => undefined);
}, 15_000).unref();

const app = await novoApp();
await app.listen({ port: PORTA, host: "127.0.0.1" });
console.log(`visual: API + painel em http://127.0.0.1:${PORTA}  (login usuario / senha-de-teste-do-painel)`);
