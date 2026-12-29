import type pg from "pg";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { ErroIg } from "../instagram/cliente.js";
import { gravarToken } from "../instagram/tokens.js";
import { formatarSP } from "../lib/datas.js";
import { AVISO_TOKEN_DIAS, RENOVAR_TOKEN_DIAS, TOKEN_RETENTAR_MIN } from "../relogio/regras.js";
import type { DepsPublicacao } from "./deps.js";

// Arquivo primeiro, banco depois: se o banco falhar, o arquivo já tem o token novo e a próxima renovação corrige a data.
// token_renovado_em = validade − 60 dias: um token importado já com semanas de vida não parece "recém-renovado"
// e é renovado a tempo. Para token novo (60 dias de vida) dá o próprio instante da emissão.
export async function definirToken(contaId: string, accessToken: string, expiraEm: Date, cli?: pg.PoolClient): Promise<void> {
  await gravarToken(contaId, accessToken);
  await (cli ?? pool).query(
    `UPDATE conta SET token_estado = 'ok', token_expira_em = $2::timestamptz, token_renovado_em = $2::timestamptz - interval '60 days',
            token_tentou_em = NULL, token_aviso_em = NULL
      WHERE id = $1`,
    [contaId, expiraEm],
  );
}

// Inválido bloqueia as publicações da conta até um token novo ser importado.
export async function marcarTokenInvalido(contaId: string, motivo: string): Promise<void> {
  await comTransacao(async (c) => {
    const r = await c.query<{ handle: string }>(
      "UPDATE conta SET token_estado = 'invalido' WHERE id = $1 AND token_estado <> 'invalido' RETURNING handle",
      [contaId],
    );
    if (r.rows[0]) {
      await registrarEvento(
        {
          nivel: "erro", tipo: "token_invalido", contaId,
          mensagem: `O token do Instagram de @${r.rows[0].handle} está inválido; publicações da conta bloqueadas até importar um novo. ${motivo}`,
        },
        c,
      );
    }
  });
}

// Renova os tokens com 7+ dias. Marca a tentativa antes de chamar a Meta: falha retenta só depois de 1 h.
export async function renovarTokens(agora: Date, d: Pick<DepsPublicacao, "ig" | "lerToken">): Promise<number> {
  const r = await pool.query<{ id: string; handle: string }>(
    `UPDATE conta SET token_tentou_em = $1
      WHERE token_estado = 'ok' AND ativa
        AND (token_renovado_em IS NULL OR token_renovado_em <= $1::timestamptz - make_interval(days => $2::int))
        AND (token_tentou_em IS NULL OR token_tentou_em <= $1::timestamptz - make_interval(mins => $3::int))
      RETURNING id, handle`,
    [agora, RENOVAR_TOKEN_DIAS, TOKEN_RETENTAR_MIN],
  );
  let renovados = 0;
  for (const c of r.rows) {
    try {
      const token = await d.lerToken(c.id);
      if (!token) {
        await marcarTokenInvalido(c.id, "O arquivo do token sumiu do servidor.");
        continue;
      }
      const novo = await d.ig.renovarToken(token);
      const expira = new Date(agora.getTime() + novo.expiraEmSeg * 1000);
      await definirToken(c.id, novo.accessToken, expira);
      renovados++;
      // Falha só no registro não é falha de renovação: o token já foi trocado.
      try {
        await registrarEvento({ nivel: "info", tipo: "token_renovado", contaId: c.id, mensagem: `Token de @${c.handle} renovado; vence em ${formatarSP(expira)}.` });
      } catch (e) {
        console.error("token_renovado: evento não registrado:", e);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof ErroIg && e.tokenInvalido) await marcarTokenInvalido(c.id, msg);
      else {
        await registrarEvento({
          nivel: "aviso", tipo: "token_renovacao_falhou", contaId: c.id,
          mensagem: `A renovação do token de @${c.handle} falhou; tento de novo em 1 h. ${msg}`,
        });
      }
    }
  }
  return renovados;
}

// Vencido vira inválido; vencendo em menos de 14 dias avisa (erro, vai ao celular) uma vez a cada 24 h.
export async function avisarTokens(agora: Date): Promise<number> {
  return comTransacao(async (c) => {
    const vencidos = await c.query<{ id: string; handle: string }>(
      "UPDATE conta SET token_estado = 'invalido' WHERE token_estado = 'ok' AND token_expira_em <= $1 RETURNING id, handle",
      [agora],
    );
    for (const v of vencidos.rows) {
      await registrarEvento(
        { nivel: "erro", tipo: "token_invalido", contaId: v.id, mensagem: `O token do Instagram de @${v.handle} venceu; publicações da conta bloqueadas até importar um novo.` },
        c,
      );
    }
    const vencendo = await c.query<{ id: string; handle: string; token_expira_em: Date }>(
      `UPDATE conta SET token_aviso_em = $1
        WHERE token_estado = 'ok' AND ativa
          AND token_expira_em <= $1::timestamptz + make_interval(days => $2::int)
          AND (token_aviso_em IS NULL OR token_aviso_em <= $1::timestamptz - interval '24 hours')
        RETURNING id, handle, token_expira_em`,
      [agora, AVISO_TOKEN_DIAS],
    );
    for (const v of vencendo.rows) {
      const dias = Math.max(0, Math.ceil((v.token_expira_em.getTime() - agora.getTime()) / 86_400_000));
      await registrarEvento(
        {
          nivel: "erro", tipo: "token_vencendo", contaId: v.id,
          mensagem: `O token de @${v.handle} vence em ${dias} dias (${formatarSP(v.token_expira_em)}) e a renovação automática não deu certo; importe um novo se continuar.`,
        },
        c,
      );
    }
    return (vencidos.rowCount ?? 0) + (vencendo.rowCount ?? 0);
  });
}
