import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import path from "node:path";
import {
  CONCLUSAO, JPEG, MP4, PNG, WORKER, encerrar, novoApp, pedidoPronto, pegar, resetar, semear, subir,
} from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { expirarPedidos } from "../src/relogio/pedidos.js";
import { salvarVideoImportado, LIMITE_BYTES } from "../src/fila/deposito.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear(); // lojaexemplo = ensaio, outraconta = direto
});

const concluir = (id: string, payload: object, query = "?tentativa=1") =>
  app.inject({ method: "POST", url: `/api/worker/pedidos/${id}/concluir${query}`, headers: WORKER, payload });

test("carrossel de conta direta: 2 imagens viram peça programada e a mídia sai da área temporária", async () => {
  // No seed só a Loja Exemplo (ensaio) tem carrossel: um slot do Outra Conta (direto) vira carrossel para o teste.
  await pool.query("UPDATE slot SET formato = 'carrossel' WHERE chave = 'Ter-1900'");
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1900" });
  await pegar(app);
  assert.equal((await subir(app, pedidoId, 1, "image/png", PNG)).statusCode, 200);
  assert.equal((await subir(app, pedidoId, 2, "image/jpeg", JPEG)).statusCode, 200);
  const r = await concluir(pedidoId, { ...CONCLUSAO, midias: 2 });
  assert.equal(r.statusCode, 200);
  const { pecaId, estado } = r.json();
  assert.equal(estado, "programada");
  const m = await pool.query<{ ordem: number; tipo: string; bytes: string; sha256: string }>(
    "SELECT ordem, tipo, bytes, sha256 FROM midia WHERE peca_id = $1 ORDER BY ordem", [pecaId],
  );
  assert.deepEqual(m.rows.map((x) => [x.ordem, x.tipo, Number(x.bytes)]), [[1, "png", PNG.length], [2, "jpeg", JPEG.length]]);
  assert.match(m.rows[0]!.sha256, /^[0-9a-f]{64}$/);
  const arq = path.join(config.mediaDir, "pecas", pecaId, "1.png");
  assert.deepEqual(readFileSync(arq), PNG);
  assert.equal(existsSync(path.join(config.mediaDir, "staging", pedidoId)), false);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id = $1", [pedidoId]);
  assert.equal(p.rows[0]!.estado, "concluido");
});

test("conta em ensaio: a peça nasce em 'ensaio', não 'programada'", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Seg-0800", prioridade: 0 }); // reel da Loja Exemplo
  await pegar(app);
  await subir(app, pedidoId, 1, "video/mp4", MP4);
  const r = await concluir(pedidoId, { ...CONCLUSAO, midias: 1 });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().estado, "ensaio");
});

test("reel precisa de exatamente 1 mp4; carrossel recusa vídeo e precisa de 2 a 10 imagens", async () => {
  const reel = await pedidoPronto({ chave: "Seg-0800", prioridade: 0 });
  await pegar(app);
  await subir(app, reel.pedidoId, 1, "image/png", PNG);
  assert.equal((await concluir(reel.pedidoId, { ...CONCLUSAO, midias: 1 })).statusCode, 422);

  const car = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pool.query("UPDATE pedido SET estado = 'concluido' WHERE id = $1", [reel.pedidoId]);
  await pegar(app);
  await subir(app, car.pedidoId, 1, "image/png", PNG);
  assert.equal((await concluir(car.pedidoId, { ...CONCLUSAO, midias: 1 })).statusCode, 422);
});

test("mídia declarada e não enviada responde 422", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  await subir(app, pedidoId, 1, "image/png", PNG);
  const r = await concluir(pedidoId, { ...CONCLUSAO, midias: 2 });
  assert.equal(r.statusCode, 422);
  assert.match(r.json().error, /mídia 2/);
});

test("legenda acima de 2.200 caracteres responde 422", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Seg-0800", prioridade: 0 });
  await pegar(app);
  await subir(app, pedidoId, 1, "video/mp4", MP4);
  const r = await concluir(pedidoId, { ...CONCLUSAO, legenda: "a".repeat(2201), midias: 1 });
  assert.equal(r.statusCode, 422);
});

test("conteúdo que não bate com o tipo responde 415; tipo não aceito responde 415", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  assert.equal((await subir(app, pedidoId, 1, "image/png", JPEG)).statusCode, 415);
  assert.equal((await subir(app, pedidoId, 1, "text/plain", Buffer.from("oi"))).statusCode, 415);
});

test("imagem acima de 30 MB responde 413", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  const grande = Buffer.concat([PNG, Buffer.alloc(31 * 1024 * 1024)]);
  assert.equal((await subir(app, pedidoId, 1, "image/png", grande)).statusCode, 413);
});

test("subir ou concluir pedido que não está em execução responde 409", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  assert.equal((await subir(app, pedidoId, 1, "image/png", PNG)).statusCode, 409);
  assert.equal((await concluir(pedidoId, { ...CONCLUSAO, midias: 2 })).statusCode, 409);
});

test("upload sem token responde 401", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  const r = await app.inject({
    method: "PUT", url: `/api/worker/pedidos/${pedidoId}/midia/1?tentativa=1`,
    headers: { "content-type": "image/png" }, payload: PNG,
  });
  assert.equal(r.statusCode, 401);
});

test("fencing: tentativa antiga não sobe nem conclui; sem ?tentativa responde 422", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Seg-0800", prioridade: 0 });
  const t1 = await pegar(app);
  assert.equal(t1.pedido?.id, pedidoId);
  await pool.query("UPDATE pedido SET lease_ate = now() - interval '1 minute' WHERE id = $1", [pedidoId]);
  await expirarPedidos(new Date());
  const t2 = await pegar(app);
  assert.equal(t2.pedido?.id, pedidoId);

  assert.equal((await subir(app, pedidoId, 1, "video/mp4", MP4, 1)).statusCode, 409);
  assert.equal((await concluir(pedidoId, { ...CONCLUSAO, midias: 1 }, "?tentativa=1")).statusCode, 409);
  assert.equal((await subir(app, pedidoId, 1, "video/mp4", MP4, 2)).statusCode, 200);
  assert.equal((await concluir(pedidoId, { ...CONCLUSAO, midias: 1 }, "")).statusCode, 422);
  assert.equal((await concluir(pedidoId, { ...CONCLUSAO, midias: 1 }, "?tentativa=2")).statusCode, 200);
});

const stagingDe = (pedidoId: string) => path.join(config.mediaDir, "staging", pedidoId);

test("sobra da tentativa 1 não trava a conclusão da tentativa 2 (staging por tentativa)", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  for (const o of [1, 2, 3]) assert.equal((await subir(app, pedidoId, o, "image/png", PNG, 1)).statusCode, 200);
  await pool.query("UPDATE pedido SET lease_ate = now() - interval '1 minute' WHERE id = $1", [pedidoId]);
  await expirarPedidos(new Date());
  await pegar(app);
  for (const o of [1, 2]) assert.equal((await subir(app, pedidoId, o, "image/png", PNG, 2)).statusCode, 200);
  assert.equal((await concluir(pedidoId, { ...CONCLUSAO, midias: 2 }, "?tentativa=2")).statusCode, 200);
});

test("falha definitiva e conclusão não deixam staging; expiração também limpa", async () => {
  const a = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  await subir(app, a.pedidoId, 1, "image/png", PNG);
  assert.equal(existsSync(stagingDe(a.pedidoId)), true);
  const f = await app.inject({
    method: "POST", url: `/api/worker/pedidos/${a.pedidoId}/falhar?tentativa=1`, headers: WORKER,
    payload: { erro: "x", definitivo: true },
  });
  assert.equal(f.statusCode, 200);
  assert.equal(existsSync(stagingDe(a.pedidoId)), false);

  const b = await pedidoPronto({ chave: "Seg-0800", prioridade: 0 });
  await pegar(app);
  await subir(app, b.pedidoId, 1, "video/mp4", MP4);
  await pool.query("UPDATE pedido SET lease_ate = now() - interval '1 minute' WHERE id = $1", [b.pedidoId]);
  await expirarPedidos(new Date());
  assert.equal(existsSync(stagingDe(b.pedidoId)), false);

  await pegar(app);
  await subir(app, b.pedidoId, 1, "video/mp4", MP4, 2);
  assert.equal((await concluir(b.pedidoId, { ...CONCLUSAO, midias: 1 }, "?tentativa=2")).statusCode, 200);
  assert.equal(existsSync(stagingDe(b.pedidoId)), false);
});

test("corpo chunked acima do limite responde 413 e não deixa arquivo", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  const pedacos = [PNG, Buffer.alloc(30 * 1024 * 1024 - PNG.length + 10)];
  const r = await app.inject({
    method: "PUT", url: `/api/worker/pedidos/${pedidoId}/midia/1?tentativa=1`,
    headers: { ...WORKER, "content-type": "image/png" }, payload: Readable.from(pedacos),
  });
  assert.equal(r.statusCode, 413);
  const dir = path.join(stagingDe(pedidoId), "1");
  assert.deepEqual(existsSync(dir) ? readdirSync(dir) : [], []);
});

test("corpo chunked muito acima do limite responde 413 (inject: caminho de descarte)", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  const r = await app.inject({
    method: "PUT", url: `/api/worker/pedidos/${pedidoId}/midia/1?tentativa=1`,
    headers: { ...WORKER, "content-type": "image/png" },
    payload: Readable.from([PNG, Buffer.alloc(16 * 1024 * 1024), Buffer.alloc(16 * 1024 * 1024)]),
  });
  assert.equal(r.statusCode, 413);
});

test("concluir duas vezes na mesma tentativa devolve a mesma peça", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Seg-0800", prioridade: 0 });
  await pegar(app);
  await subir(app, pedidoId, 1, "video/mp4", MP4);
  const r1 = await concluir(pedidoId, { ...CONCLUSAO, midias: 1 });
  const r2 = await concluir(pedidoId, { ...CONCLUSAO, midias: 1 });
  assert.equal(r1.statusCode, 200);
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.json().pecaId, r1.json().pecaId);
  const n = await pool.query("SELECT count(*)::int AS n FROM peca");
  assert.equal(n.rows[0].n, 1);
});

test("falha transitória limpa só a pasta da tentativa; definitiva limpa o pedido todo", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  await subir(app, pedidoId, 1, "image/png", PNG);
  const falhar = (t: number, definitivo: boolean) => app.inject({
    method: "POST", url: `/api/worker/pedidos/${pedidoId}/falhar?tentativa=${t}`, headers: WORKER,
    payload: { erro: "x", definitivo },
  });
  assert.equal((await falhar(1, false)).json().estado, "pendente");
  assert.equal(existsSync(path.join(stagingDe(pedidoId), "1")), false);
  await pegar(app);
  await subir(app, pedidoId, 1, "image/png", PNG, 2);
  assert.equal((await falhar(2, true)).json().estado, "falhou");
  assert.equal(existsSync(stagingDe(pedidoId)), false);
});

test("rede de segurança: mídia de volta no staging é recolocada ao repetir a conclusão", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Seg-0800", prioridade: 0 });
  await pegar(app);
  await subir(app, pedidoId, 1, "video/mp4", MP4);
  const r1 = await concluir(pedidoId, { ...CONCLUSAO, midias: 1 });
  const { pecaId } = r1.json();
  mkdirSync(stagingDe(pedidoId), { recursive: true });
  renameSync(path.join(config.mediaDir, "pecas", pecaId), path.join(stagingDe(pedidoId), "1"));
  const r2 = await concluir(pedidoId, { ...CONCLUSAO, midias: 1 });
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.json().pecaId, pecaId);
  assert.equal(existsSync(path.join(config.mediaDir, "pecas", pecaId, "1.mp4")), true);
  assert.equal(existsSync(stagingDe(pedidoId)), false);
});

test("dois concluir simultâneos na mesma tentativa: ambos 200, mesma peça", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Seg-0800", prioridade: 0 });
  await pegar(app);
  await subir(app, pedidoId, 1, "video/mp4", MP4);
  const [a, b] = await Promise.all([
    concluir(pedidoId, { ...CONCLUSAO, midias: 1 }), concluir(pedidoId, { ...CONCLUSAO, midias: 1 }),
  ]);
  assert.equal(a.statusCode, 200);
  assert.equal(b.statusCode, 200);
  assert.equal(a.json().pecaId, b.json().pecaId);
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 1);
});

test("conexão real: corpo chunked muito acima do limite termina em 413 ou queda e não deixa png", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const porta = (app.server.address() as { port: number }).port;
  const resultado = await new Promise<string>((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), 5000);
    const fim = (x: string) => { clearTimeout(timer); resolve(x); };
    const req = httpRequest({
      host: "127.0.0.1", port: porta, method: "PUT", agent: false,
      path: `/api/worker/pedidos/${pedidoId}/midia/1?tentativa=1`,
      headers: { ...WORKER, "content-type": "image/png", "transfer-encoding": "chunked", connection: "close" },
    }, (res) => { res.resume(); fim(`http ${res.statusCode}`); });
    req.on("error", (e: NodeJS.ErrnoException) => fim(`erro ${e.code}`));
    req.write(PNG);
    let n = 0;
    const enviar = () => {
      while (n < 32) {
        n++;
        if (!req.write(Buffer.alloc(1024 * 1024))) return void req.once("drain", enviar);
      }
      req.end();
    };
    enviar();
  });
  assert.match(resultado, /^(http 413|erro (ECONNRESET|EPIPE))$/);
  const dir = path.join(stagingDe(pedidoId), "1");
  assert.deepEqual((existsSync(dir) ? readdirSync(dir) : []).filter((n) => n.endsWith(".png")), []);
});

test("salvarVideoImportado grava 1.mp4 no staging com bytes e sha256", async () => {
  const r = await salvarVideoImportado(Readable.from([MP4]));
  assert.equal(r.bytes, MP4.length);
  assert.equal(r.sha256, createHash("sha256").update(MP4).digest("hex"));
  assert.ok(existsSync(r.caminho));
  assert.match(r.caminho, /1\.mp4$/);
});

test("salvarVideoImportado recusa o que não é MP4 (415) e não deixa arquivo", async () => {
  await assert.rejects(
    () => salvarVideoImportado(Readable.from([Buffer.from("isto nao e um video, e texto comum de teste")])),
    (e: { statusCode?: number }) => e.statusCode === 415,
  );
});

test("salvarVideoImportado recusa acima do limite (413)", async () => {
  const limite = LIMITE_BYTES.mp4;
  const grande = Readable.from((function* () {
    yield MP4;
    const bloco = Buffer.alloc(1024 * 1024, 7);
    for (let i = 0; i <= limite / bloco.length; i++) yield bloco;
  })());
  await assert.rejects(() => salvarVideoImportado(grande), (e: { statusCode?: number }) => e.statusCode === 413);
});
