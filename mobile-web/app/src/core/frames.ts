/** Framing of one herdr-core connection (`hc connect`): see src/hc.rs. */

export const HEADER = 9;
export const DATA = 0;
export const CREDIT = 1;
export const CLOSE = 2;
export const RESIZE = 3;
export const FOCUS = 4;
export const FACTS = 5;
export const AUTOMATIC_INPUT = 6;

export interface Frame {
  channel: number;
  kind: number;
  payload: Uint8Array;
}

/** `u32 LE channel, u8 kind, u32 LE length, payload`. */
export function encodeFrame(channel: number, kind: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  const out = new Uint8Array(HEADER + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, channel, true);
  out[4] = kind;
  view.setUint32(5, payload.length, true);
  out.set(payload, HEADER);
  return out;
}

/** Turns arbitrary stdout chunks (split anywhere) into whole frames. */
export class FrameDecoder {
  private buf = new Uint8Array(0);

  push(chunk: Uint8Array): Frame[] {
    if (chunk.length) {
      const joined = new Uint8Array(this.buf.length + chunk.length);
      joined.set(this.buf, 0);
      joined.set(chunk, this.buf.length);
      this.buf = joined;
    }
    const frames: Frame[] = [];
    let at = 0;
    while (this.buf.length - at >= HEADER) {
      const view = new DataView(this.buf.buffer, this.buf.byteOffset + at, HEADER);
      const len = view.getUint32(5, true);
      if (this.buf.length - at - HEADER < len) break;
      frames.push({
        channel: view.getUint32(0, true),
        kind: this.buf[at + 4],
        payload: this.buf.slice(at + HEADER, at + HEADER + len),
      });
      at += HEADER + len;
    }
    if (at) this.buf = this.buf.slice(at);
    return frames;
  }
}
