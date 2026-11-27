// The subset of the WebAssembly JS API the shim uses. TypeScript ships these types
// only with the DOM library, which a Node-only build must not pull in.
declare namespace WebAssembly {
  class Module {
    constructor (bytes: ArrayBufferView | ArrayBuffer);
  }
  interface MemoryDescriptor { initial: number, maximum?: number, shared?: boolean }
  class Memory {
    constructor (descriptor: MemoryDescriptor);
    readonly buffer: ArrayBuffer | SharedArrayBuffer;
  }
  class Global {
    value: number;
  }
  type Imports = Record<string, Record<string, unknown>>;
  class Instance {
    constructor (module: Module, imports?: Imports);
    readonly exports: Record<string, unknown>;
  }
}
