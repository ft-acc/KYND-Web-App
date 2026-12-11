// Process-local TTL cache for read-heavy public endpoints.
//
// Every replica keeps its own copy, which is fine because an entry only ever
// holds rows read from MySQL a moment ago and expires in seconds: the worst case
// is one extra query per replica per window, never stale-forever data. A TTL of
// 0 (see `envInt('CATALOG_CACHE_SECONDS', ...)`) disables caching completely,
// which is also the escape hatch for a deployment that needs instant freshness.
type Entry<T> = { value: T; expiresAt: number };

export type TtlCache<T> = {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  clear(): void;
};

export function ttlCache<T>(ttlMs: number, maxEntries = 64): TtlCache<T> {
  const store = new Map<string, Entry<T>>();
  return {
    get(key) {
      if (ttlMs <= 0) return undefined;
      const hit = store.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= Date.now()) {
        store.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key, value) {
      if (ttlMs <= 0) return;
      if (!store.has(key) && store.size >= maxEntries) {
        // Map preserves insertion order, so the first key is the oldest entry.
        const oldest = store.keys().next();
        if (!oldest.done) store.delete(oldest.value);
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    clear() {
      store.clear();
    },
  };
}

/** Read `key` from `cache`, otherwise run `load` once and remember the result. */
export async function cached<T>(
  cache: TtlCache<T>,
  key: string,
  load: () => Promise<T>
): Promise<T> {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const value = await load();
  cache.set(key, value);
  return value;
}
