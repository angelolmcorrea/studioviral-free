import { comTransacao } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";

// Melhor esforço: se o banco caiu, registrar a saúde também falha, e só isso. Nunca lança.
export async function registrarVoltaOk(agora: Date): Promise<void> {
  try {
    await comTransacao(async (c) => {
      const ant = await c.query<{ falhando: boolean }>("SELECT falhando FROM relogio_sinal WHERE id = 1 FOR UPDATE");
      await c.query(
        `INSERT INTO relogio_sinal (id, ultima_volta, falhando) VALUES (1, $1, false)
         ON CONFLICT (id) DO UPDATE SET ultima_volta = EXCLUDED.ultima_volta, falhando = false`,
        [agora],
      );
      if (ant.rows[0]?.falhando) {
        await registrarEvento({ nivel: "info", tipo: "relogio_voltou", mensagem: "O relógio voltou a funcionar." }, c);
      }
    });
  } catch (e) {
    console.error("relógio: não consegui registrar a volta:", e);
  }
}

export async function registrarVoltaFalhou(agora: Date, erro: string): Promise<void> {
  try {
    await comTransacao(async (c) => {
      const ant = await c.query<{ falhando: boolean }>("SELECT falhando FROM relogio_sinal WHERE id = 1 FOR UPDATE");
      await c.query(
        `INSERT INTO relogio_sinal (id, falhando, ultimo_erro, ultimo_erro_em) VALUES (1, true, left($1, 2000), $2)
         ON CONFLICT (id) DO UPDATE SET falhando = true, ultimo_erro = EXCLUDED.ultimo_erro, ultimo_erro_em = EXCLUDED.ultimo_erro_em`,
        [erro, agora],
      );
      // Só na transição: um evento por minuto encheria o painel.
      if (!ant.rows[0]?.falhando) {
        await registrarEvento({ nivel: "erro", tipo: "relogio_falhou", mensagem: `O relógio falhou: ${erro}` }, c);
      }
    });
  } catch (e) {
    console.error("relógio: não consegui registrar a falha:", e);
  }
}
