import "./env.js";
import { resetar, semear, pecaPronta, novoApp } from "../../api/test/helpers.js";
import { pool } from "../../api/src/db/pool.js";
import { materializarOcorrencias } from "../../api/src/agenda/ocorrencias.js";
import { limitePorIp } from "../../api/src/lib/rate-limit.js";

// A suíte inteira faz mais de 30 logins do mesmo 127.0.0.1 em 15 min e o limite por IP (30) passava a
// responder 429 no meio dela. Só neste servidor de teste; o limite por login segue valendo.
limitePorIp.reservar = () => ({ permitido: true });

const PORTA = Number(process.env.PORTA_E2E || 4180);

// Estado conhecido: contas e grade do seed (Loja Exemplo em ensaio, Outra Conta em direto), vagas de hoje até +35 dias
// e uma peça de carrossel do Outra Conta, programada para daqui a ~3 h.
await resetar();
await semear();
await pool.query("UPDATE conta SET token_estado = 'ok' WHERE id = 'outraconta'");
await materializarOcorrencias(new Date());
const app = await novoApp();
const { pecaId } = await pecaPronta(app);
console.log(`e2e: peça programada ${pecaId}`);
await app.listen({ port: PORTA, host: "127.0.0.1" });
console.log(`e2e: API + painel em http://127.0.0.1:${PORTA}`);
