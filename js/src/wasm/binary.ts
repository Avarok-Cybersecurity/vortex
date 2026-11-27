// Reads the limits of the module's imported memory straight from the binary, so the
// shim never restates numbers the build chose (scripts/build-wasm.sh).

export interface MemoryLimits { minPages: number, maxPages: number }

class Reader {
  constructor (private readonly bytes: Uint8Array, public pos: number) {}

  byte (): number {
    const b = this.bytes[this.pos++];
    if (b === undefined) throw new Error('vortex: truncated wasm binary');
    return b;
  }

  leb (): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const b = this.byte();
      result += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) return result;
      shift += 7;
    }
  }

  skip (n: number): void {
    if (this.pos + n > this.bytes.length) throw new Error('vortex: truncated wasm binary');
    this.pos += n;
  }

  limits (): { min: number, max: number | null } {
    const flags = this.byte();
    const min = this.leb();
    return { min, max: (flags & 1) !== 0 ? this.leb() : null };
  }
}

const IMPORT_SECTION = 2;

export function memoryImportLimits (bytes: Uint8Array): MemoryLimits {
  const r = new Reader(bytes, 8);
  while (r.pos < bytes.length) {
    const id = r.byte();
    const size = r.leb();
    if (id !== IMPORT_SECTION) {
      r.skip(size);
      continue;
    }
    const count = r.leb();
    for (let i = 0; i < count; i++) {
      r.skip(r.leb());
      r.skip(r.leb());
      const kind = r.byte();
      if (kind === 0) r.leb();
      else if (kind === 1) { r.byte(); r.limits(); }
      else if (kind === 3) r.skip(2);
      else if (kind === 2) {
        const { min, max } = r.limits();
        if (max === null) throw new Error('vortex: wasm memory import has no maximum');
        return { minPages: min, maxPages: max };
      } else throw new Error(`vortex: unsupported wasm import kind ${kind}`);
    }
  }
  throw new Error('vortex: wasm module imports no memory');
}
