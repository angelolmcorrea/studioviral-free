import { buildApp } from "./app.js";
import { config } from "./config.js";
import { removerSessoesExpiradas } from "./db/usuarios.js";
import { hashFicticio } from "./lib/senha.js";
import { registrarVoltaFalhou, registrarVoltaOk } from "./relogio/saude.js";
import { criarPing } from "./avisos/healthcheck.js";
import { registrarEvento } from "./db/eventos.js";
import { Rastreador, encerrarComCalma } from "./lib/encerramento.js";
import { pool } from "./db/pool.js";
import { depsPadraoTick, tick, type DepsTick } from "./relogio/tick.js";

const app = buildApp();
void hashFicticio();
const pingar = criarPing(config.healthcheckUrl);
const rastreador = new Rastreador();
const timers: NodeJS.Timeout[] = [];
let encerrando = false;

// Montado uma vez, antes de ouvir: NTFY_URL inválida derruba a subida em vez de falhar calada na 1ª volta.
const depsTick: DepsTick = {
  ...depsPadraoTick(),
  pausado: () => encerrando,
  despachar: (t) => {
    void rastreador.rastrear(
      t().catch((e: unknown) => {
        console.error("tarefa despachada:", e);
        const msg = e instanceof Error ? e.message : String(e);
        registrarEvento({ nivel: "erro", tipo: "tarefa_despachada_falhou", mensagem: `A tarefa despachada (publicação ou coleta) falhou: ${msg}` }).catch(() => {});
      }),
    );
  },
};

// Uma volta por vez: se uma demorar mais de 60 s, a seguinte é pulada, não empilhada.
let rodando = false;
async function voltaDoRelogio(): Promise<void> {
  if (rodando || encerrando) return;
  rodando = true;
  try {
    const agora = new Date();
    const r = await tick(agora, depsTick);
    // Passo que estourou não derruba a volta, mas o relógio não está são: a saúde reflete isso.
    if (r.passosFalhos > 0) await registrarVoltaFalhou(agora, `${r.passosFalhos} passo(s) do relógio falharam`);
    else {
      await registrarVoltaOk(agora);
      void pingar(); // fora do `await`: o ping lento não segura a próxima volta
    }
    if (Object.values(r).some((n) => n > 0)) app.log.info(r, "relógio");
  } catch (e) {
    app.log.error(e, "relógio falhou");
    await registrarVoltaFalhou(new Date(), String(e));
  } finally {
    rodando = false;
  }
}

app
  .listen({ port: config.port, host: config.host })
  .then((addr) => {
    app.log.info(`StudioViral API ouvindo em ${addr}`);
    void rastreador.rastrear(voltaDoRelogio());
    timers.push(setInterval(() => void rastreador.rastrear(voltaDoRelogio()), 60_000));
    const limpar = (): void => {
      removerSessoesExpiradas().catch((e: unknown) => app.log.error(e));
    };
    limpar();
    timers.push(setInterval(limpar, 24 * 60 * 60 * 1000));
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });

// 8 min + 30 s do HTTP + folga do banco < TimeoutStopSec=600 da unidade: uma publicação de reel espera até 10 min pelo processamento da Meta,
// mas o deploy.sh já recusa reiniciar com publicação em curso (trava), então isto cobre o restart fora do script.
for (const sinal of ["SIGTERM", "SIGINT"] as const) {
  process.once(sinal, () => {
    encerrando = true;
    app.log.warn(`${sinal}: encerrando com calma`);
    void encerrarComCalma({
      parar: () => timers.forEach(clearInterval),
      // Prazo de 30 s: um upload de 300 MB ou a Meta baixando um mp4 não podem segurar o encerramento além disso.
      fecharHttp: () => Promise.race([app.close(), new Promise<void>((r) => setTimeout(r, 30_000))]),
      rastreador,
      fecharBanco: () => pool.end(),
      timeoutMs: 8 * 60_000,
      log: (m) => app.log.warn(m),
    }).then((codigo) => process.exit(codigo));
  });
}
