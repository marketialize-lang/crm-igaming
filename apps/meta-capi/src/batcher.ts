/**
 * Junta itens por chave (casa + pixel + codigo de teste) e despacha em lote quando enche (`maxBatch`) ou depois de
 * `lingerMs`. Cada `add` devolve a promessa do resultado do proprio item: o job da fila so termina quando o lote dele
 * foi respondido (nada se perde se o processo cair — o job volta para a fila).
 */
export class Batcher<I, R> {
  private groups = new Map<string, { items: { item: I; resolve: (r: R) => void; reject: (e: unknown) => void }[]; timer: NodeJS.Timeout | null }>();
  private inflight = new Set<Promise<void>>();

  constructor(
    private readonly opts: {
      maxBatch: number;
      lingerMs: number;
      flush: (key: string, items: I[]) => Promise<R[]>;
    },
  ) {}

  add(key: string, item: I): Promise<R> {
    return new Promise<R>((resolve, reject) => {
      let g = this.groups.get(key);
      if (!g) this.groups.set(key, (g = { items: [], timer: null }));
      g.items.push({ item, resolve, reject });
      if (g.items.length >= this.opts.maxBatch) this.flushKey(key);
      else if (!g.timer) g.timer = setTimeout(() => this.flushKey(key), this.opts.lingerMs);
    });
  }

  private flushKey(key: string): void {
    const g = this.groups.get(key);
    if (!g) return;
    this.groups.delete(key);
    if (g.timer) clearTimeout(g.timer);
    const p = (async () => {
      try {
        const results = await this.opts.flush(
          key,
          g.items.map((x) => x.item),
        );
        g.items.forEach((x, i) => x.resolve(results[i]!));
      } catch (e) {
        for (const x of g.items) x.reject(e);
      }
    })();
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p));
  }

  /** Despacha tudo o que esta esperando e aguarda os lotes em andamento (desligamento). */
  async drain(): Promise<void> {
    for (const key of [...this.groups.keys()]) this.flushKey(key);
    await Promise.all([...this.inflight]);
  }

  get pending(): number {
    let n = 0;
    for (const g of this.groups.values()) n += g.items.length;
    return n;
  }
}
