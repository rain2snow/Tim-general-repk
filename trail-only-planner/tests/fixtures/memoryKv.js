/**
 * An in-memory stand-in for a Cloudflare KV namespace: get (text / json), getWithMetadata, put with
 * metadata (rejected above 1024 bytes, like KV), delete and list (prefix, sorted, paged by cursor).
 * `values` holds the stored text; `writes` counts puts.
 */
export function memoryKv({ pageSize = 1000 } = {}) {
  const values = new Map(), meta = new Map();
  const read = (k, type) => {
    const v = values.get(k);
    if (v == null) return null;
    return (typeof type === 'string' ? type : type && type.type) === 'json' ? JSON.parse(v) : v;
  };
  const kv = {
    values, writes: 0,
    async get(k, type) { return read(k, type); },
    async getWithMetadata(k, type) { return { value: read(k, type), metadata: meta.has(k) ? meta.get(k) : null }; },
    async put(k, v, opts = {}) {
      if (opts.metadata !== undefined && new TextEncoder().encode(JSON.stringify(opts.metadata)).length > 1024) throw new Error('KV metadata over 1024 bytes');
      kv.writes++;
      values.set(k, String(v));
      if (opts.metadata !== undefined) meta.set(k, JSON.parse(JSON.stringify(opts.metadata))); else meta.delete(k);
    },
    async delete(k) { values.delete(k); meta.delete(k); },
    async list({ prefix = '', limit = pageSize, cursor } = {}) {
      const names = [...values.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0, end = start + Math.min(limit, pageSize);
      const done = end >= names.length;
      return {
        keys: names.slice(start, end).map((name) => ({ name, ...(meta.has(name) ? { metadata: meta.get(name) } : {}) })),
        list_complete: done, ...(done ? {} : { cursor: String(end) }),
      };
    },
  };
  return kv;
}
