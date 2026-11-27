// Lane 1 of the codec: values whose structured clone is fully determined by their
// bytes travel in the slot arena. Anything else goes to lane 3 (the MessagePort),
// which *is* structured clone. Record layout inside a slot:
//   [0] u8 lane   [4] u32 name id (requests)   [8] u8 type   [16] payload
import { Buffer } from 'node:buffer';

export const LANE_ARENA = 1;
export const LANE_PORT = 2;

const T_UNDEFINED = 0;
const T_NULL = 1;
const T_FALSE = 2;
const T_TRUE = 3;
const T_NUMBER = 4;
const T_STRING = 5;

const OFF_LANE = 0;
const OFF_NAME = 4;
const OFF_TYPE = 8;
const OFF_LEN = 12;
const OFF_DATA = 16;

/** Views over one region's arena. The memory never grows after creation. */
export class Arena {
  readonly bytes: Buffer;
  readonly view: DataView;

  constructor (memory: WebAssembly.Memory, readonly offset: number, readonly slotBytes: number) {
    this.bytes = Buffer.from(memory.buffer);
    this.view = new DataView(memory.buffer);
  }

  private at (ticket: number): number {
    return this.offset + (ticket & 0xFFFF) * this.slotBytes;
  }

  /** Writes `value` into the slot if lane 1 can carry it exactly; false otherwise. */
  write (ticket: number, value: unknown, nameId: number): boolean {
    const o = this.at(ticket);
    const v = this.view;
    if (value === undefined) v.setUint8(o + OFF_TYPE, T_UNDEFINED);
    else if (value === null) v.setUint8(o + OFF_TYPE, T_NULL);
    else if (value === false) v.setUint8(o + OFF_TYPE, T_FALSE);
    else if (value === true) v.setUint8(o + OFF_TYPE, T_TRUE);
    else if (typeof value === 'number') {
      v.setUint8(o + OFF_TYPE, T_NUMBER);
      v.setFloat64(o + OFF_DATA, value, true);
    } else if (typeof value === 'string') {
      const room = this.slotBytes - OFF_DATA;
      // Lone surrogates do not survive UTF-8; structured clone keeps them.
      if (value.length > room || !value.isWellFormed()) return false;
      // UTF-8 needs at most 3 bytes per UTF-16 unit; only count when that bound fails.
      if (value.length * 3 > room && Buffer.byteLength(value, 'utf8') > room) return false;
      const written = this.bytes.write(value, o + OFF_DATA, room, 'utf8');
      v.setUint8(o + OFF_TYPE, T_STRING);
      v.setUint32(o + OFF_LEN, written, true);
    } else return false;
    v.setUint32(o + OFF_NAME, nameId, true);
    v.setUint8(o + OFF_LANE, LANE_ARENA);
    return true;
  }

  /** Marks the slot as carried on the port (lane 3). */
  writePortLane (ticket: number, nameId: number): void {
    const o = this.at(ticket);
    this.view.setUint32(o + OFF_NAME, nameId, true);
    this.view.setUint8(o + OFF_LANE, LANE_PORT);
  }

  lane (ticket: number): number {
    return this.view.getUint8(this.at(ticket) + OFF_LANE);
  }

  nameId (ticket: number): number {
    return this.view.getUint32(this.at(ticket) + OFF_NAME, true);
  }

  /** Decodes a lane-1 value. */
  read (ticket: number): unknown {
    const o = this.at(ticket);
    const v = this.view;
    switch (v.getUint8(o + OFF_TYPE)) {
      case T_UNDEFINED: return undefined;
      case T_NULL: return null;
      case T_FALSE: return false;
      case T_TRUE: return true;
      case T_NUMBER: return v.getFloat64(o + OFF_DATA, true);
      case T_STRING: return this.bytes.toString('utf8', o + OFF_DATA, o + OFF_DATA + v.getUint32(o + OFF_LEN, true));
      default: throw new Error('vortex: corrupt arena record');
    }
  }
}
