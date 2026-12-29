export const LIMITE_MP4_BYTES = 300 * 1024 * 1024;
const CABECALHO_MAX = 12_000; // folga sob os 16 KB de cabeçalhos do Node

export interface EntradaImportacao {
  nome: string; tipo: string; tamanho: number;
  titulo: string; legenda: string;
  horario: string; // valor de <input type="datetime-local"> ("" = sem horário)
}

// Devolve a mensagem do 1º problema ou null. Espelha a API (a API continua sendo a regra).
export function validarImportacao(e: EntradaImportacao, agora: Date = new Date()): string | null {
  if (!e.nome || e.tamanho <= 0) return "escolha o arquivo MP4";
  if (e.tipo !== "video/mp4" && !e.nome.toLowerCase().endsWith(".mp4")) return "o arquivo precisa ser MP4";
  if (e.tamanho > LIMITE_MP4_BYTES) return "o arquivo passa de 300 MB";
  const titulo = e.titulo.trim();
  if (!titulo || titulo.length > 200) return "título obrigatório, até 200 caracteres";
  const legenda = e.legenda.trim();
  if (!legenda || legenda.length > 2200) return "legenda obrigatória, até 2200 caracteres";
  if (encodeURIComponent(legenda).length > CABECALHO_MAX) return "a legenda tem símbolos/emojis demais: encurte";
  if (e.horario) {
    const t = new Date(e.horario).getTime();
    if (Number.isNaN(t) || t < agora.getTime() + 60_000) return "horário precisa estar pelo menos 1 min no futuro";
  }
  return null;
}

export function cabecalhosImportacao(
  e: Pick<EntradaImportacao, "titulo" | "legenda" | "horario">, chave: string,
): Record<string, string> {
  const h: Record<string, string> = {
    "content-type": "video/mp4",
    "x-titulo": encodeURIComponent(e.titulo.trim()),
    "x-legenda": encodeURIComponent(e.legenda.trim()),
    "x-chave": chave,
  };
  if (e.horario) h["x-horario"] = new Date(e.horario).toISOString();
  return h;
}
