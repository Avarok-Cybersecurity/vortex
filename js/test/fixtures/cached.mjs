// An ES module as the task file, run by a worker that started from the code cache.
export default () => ({ esm: true, from: globalThis[Symbol.for('@avarok/vortex.thread')].codeFrom });
