// An ES module as the task file, run by a worker that started from the code cache.
export default () => ({ esm: true, cached: globalThis[Symbol.for('@avarok/vortex.thread')].codeCached });
