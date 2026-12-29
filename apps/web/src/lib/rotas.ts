export type Rota =
  | { tela: "inicio"; dia?: string | null }
  | { tela: "cronograma"; mes: string | null }
  | { tela: "peca"; id: string }
  | { tela: "analytics" }
  | { tela: "contas" }
  | { tela: "designs" }
  | { tela: "sistema" }
  | { tela: "usuarios" }
  | { tela: "senha" }
  | { tela: "nao-encontrada" };

const CONTA = /^[a-z0-9-]{2,30}$/;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function lerRota(pathname: string, search: string): { rota: Rota; conta: string | null } {
  const q = new URLSearchParams(search);
  const contaBruta = q.get("conta");
  const conta = contaBruta && CONTA.test(contaBruta) ? contaBruta : null;
  const caminho = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (caminho === "/") {
    const d = q.get("dia");
    return { rota: { tela: "inicio", dia: d && DIA.test(d) ? d : null }, conta };
  }
  if (caminho === "/cronograma") {
    const mes = q.get("mes");
    return { rota: { tela: "cronograma", mes: mes && MES.test(mes) ? mes : null }, conta };
  }
  if (caminho === "/analytics") return { rota: { tela: "analytics" }, conta };
  if (caminho === "/contas") return { rota: { tela: "contas" }, conta };
  if (caminho === "/designs") return { rota: { tela: "designs" }, conta };
  if (caminho === "/sistema") return { rota: { tela: "sistema" }, conta };
  if (caminho === "/usuarios") return { rota: { tela: "usuarios" }, conta };
  if (caminho === "/senha") return { rota: { tela: "senha" }, conta };
  const p = /^\/peca\/([^/]+)$/.exec(caminho);
  if (p && UUID.test(p[1]!)) return { rota: { tela: "peca", id: p[1]! }, conta };
  return { rota: { tela: "nao-encontrada" }, conta };
}

// Conta efetiva da tela: a da URL se existir; no Início (que sempre tem uma conta) sem conta válida
// vale a primeira conta ativa (ou a primeira da lista). Nas demais telas, conta inválida vira "todas".
export function contaEfetiva(rota: Rota, contaUrl: string | null, contas: { id: string; ativa: boolean }[]): string | null {
  if (contaUrl && contas.some((c) => c.id === contaUrl)) return contaUrl;
  if (rota.tela === "inicio") return (contas.find((c) => c.ativa) ?? contas[0])?.id ?? null;
  return null;
}

export function hrefDe(rota: Rota, conta: string | null): string {
  const q = new URLSearchParams();
  if (conta) q.set("conta", conta);
  let base = "/";
  if (rota.tela === "cronograma") {
    base = "/cronograma";
    if (rota.mes) q.set("mes", rota.mes);
  } else if (rota.tela === "peca") {
    base = `/peca/${rota.id}`;
  } else if (rota.tela === "inicio" && rota.dia) {
    q.set("dia", rota.dia);
  } else if (rota.tela === "analytics" || rota.tela === "contas" || rota.tela === "designs" || rota.tela === "sistema" || rota.tela === "usuarios" || rota.tela === "senha") {
    base = `/${rota.tela}`;
  }
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}
