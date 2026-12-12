/** Serializa filtros em formato de query para o cliente HTTP do painel. */
export function qs(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) {
      if (v.length) sp.set(k, v.join(","));
    } else sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Acrescenta a query já prefixada por `?` sem duplicar o separador. */
export function appendQuery(path: string, params: Record<string, unknown>): string {
  return `${path}${qs(params)}`;
}
