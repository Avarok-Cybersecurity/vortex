// Resolves the function a task calls, exactly as piscina 5.3.2 does: `import()` (a
// CommonJS module becomes a namespace, so `name` selects a property), then a real
// ESM import of the file URL; either may export a promise of the function.
type Handler = (task: unknown) => unknown;

const cache = new Map<string, Handler>();
/** piscina's bound on cached handlers (pathological cases only). */
const CACHE_LIMIT = 1000;

// Constant code: an `import()` that TypeScript's CommonJS output does not rewrite.
// eslint-disable-next-line no-new-func
const importESM = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<unknown>;

async function pick (namespace: unknown, name: string): Promise<unknown> {
  if (typeof namespace === 'function') return namespace;
  return await (namespace as Record<string, unknown>)[name];
}

export async function getHandler (filename: string, name: string): Promise<Handler | null> {
  const key = `${filename}/${name}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  let handler: unknown;
  try {
    handler = await pick(await import(filename), name);
  } catch {}
  if (typeof handler !== 'function') {
    // Only a file that `import()` above could not load gets here, so `node:url` loads here.
    const { pathToFileURL } = require('node:url') as typeof import('node:url');
    handler = await pick(await importESM(pathToFileURL(filename).href), name);
  }
  if (typeof handler !== 'function') return null;

  if (cache.size > CACHE_LIMIT) {
    const first = cache.keys().next();
    if (first.done !== true) cache.delete(first.value);
  }
  cache.set(key, handler as Handler);
  return handler as Handler;
}
