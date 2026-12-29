export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATA = /^\d{4}-\d{2}-\d{2}$/;

export function lerTexto(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}
