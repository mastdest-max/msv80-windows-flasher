/** Dependency-free WebSocket frame encode/decode for the xHP bridge. */

export const MAX_WS_PAYLOAD = 1024 * 1024; // 1 MiB

/**
 * Encode a server→client WebSocket frame (unmasked).
 * @param {number} opcode
 * @param {Buffer|Uint8Array|string} payload
 * @param {{fin?: boolean}} [opts]
 */
export function encodeWsFrame(opcode, payload, opts = {}) {
  const fin = opts.fin !== false;
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const length = data.length;
  let header;
  if (length < 126) {
    header = Buffer.alloc(2);
    header[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
    header[1] = length;
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(length >>> 0, 6);
  }
  return Buffer.concat([header, data]);
}

/**
 * Parse complete WebSocket frames from a buffer.
 * Client frames must be masked. Oversized or 64-bit lengths above 2^32-1 are rejected.
 *
 * @param {Buffer} buffer
 * @param {{maxPayload?: number, requireMasked?: boolean}} [opts]
 * @returns {{frames: Array<{opcode: number, fin: boolean, payload: Buffer}>, rest: Buffer, error?: string}}
 */
export function parseWsFrames(buffer, opts = {}) {
  const maxPayload = opts.maxPayload ?? MAX_WS_PAYLOAD;
  const requireMasked = opts.requireMasked !== false;
  const frames = [];
  let offset = 0;

  while (buffer.length - offset >= 2) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const fin = (first & 0x80) !== 0;
    const rsv = first & 0x70;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let headerLen = 2;

    // RFC 6455: we negotiate no extensions, so RSV must be clear.
    if (rsv !== 0) {
      return { frames, rest: buffer.subarray(offset), error: "RSV bits must be clear" };
    }
    // Reserved / unknown opcodes fail the connection (3–7 data, 0xB–0xF control).
    if ((opcode >= 0x3 && opcode <= 0x7) || (opcode >= 0xb && opcode <= 0xf)) {
      return { frames, rest: buffer.subarray(offset), error: "unknown opcode" };
    }

    if (length === 126) {
      if (buffer.length - offset < 4) break;
      length = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (length === 127) {
      if (buffer.length - offset < 10) break;
      const high = buffer.readUInt32BE(offset + 2);
      const low = buffer.readUInt32BE(offset + 6);
      if (high !== 0) {
        return { frames, rest: buffer.subarray(offset), error: "payload length exceeds 32-bit range" };
      }
      length = low;
      headerLen = 10;
    }

    if (!Number.isFinite(length) || length < 0) {
      return { frames, rest: buffer.subarray(offset), error: "invalid payload length" };
    }
    if (length > maxPayload) {
      return { frames, rest: buffer.subarray(offset), error: "payload too large" };
    }
    if (requireMasked && !masked) {
      return { frames, rest: buffer.subarray(offset), error: "unmasked client frame" };
    }

    const maskLen = masked ? 4 : 0;
    const total = headerLen + maskLen + length;
    if (buffer.length - offset < total) break;

    let payload = buffer.subarray(offset + headerLen + maskLen, offset + total);
    if (masked) {
      const mask = buffer.subarray(offset + headerLen, offset + headerLen + 4);
      payload = Buffer.from(payload);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    } else {
      payload = Buffer.from(payload);
    }

    frames.push({ opcode, fin, payload });
    offset += total;
  }

  return { frames, rest: offset === 0 ? buffer : buffer.subarray(offset) };
}

/**
 * Accumulate data/text frames across continuations.
 * Control frames (close/ping/pong) are yielded immediately and do not join the message.
 *
 * @param {{opcode: number, fin: boolean, payload: Buffer}[]} frames
 * @param {{opcode: number|null, parts: Buffer[], size: number}} state
 * @param {number} [maxPayload]
 * @returns {{messages: Array<{opcode: number, payload: Buffer}>, control: Array<{opcode: number, payload: Buffer}>, error?: string}}
 */
export function assembleWsMessages(frames, state, maxPayload = MAX_WS_PAYLOAD) {
  const messages = [];
  const control = [];

  for (const frame of frames) {
    if (frame.opcode === 0x8 || frame.opcode === 0x9 || frame.opcode === 0xa) {
      if (!frame.fin) {
        return { messages, control, error: "fragmented control frame" };
      }
      control.push({ opcode: frame.opcode, payload: frame.payload });
      continue;
    }

    if (frame.opcode === 0x0) {
      if (state.opcode === null) {
        return { messages, control, error: "unexpected continuation" };
      }
      state.size += frame.payload.length;
      if (state.size > maxPayload) {
        return { messages, control, error: "assembled payload too large" };
      }
      state.parts.push(frame.payload);
      if (frame.fin) {
        messages.push({ opcode: state.opcode, payload: Buffer.concat(state.parts, state.size) });
        state.opcode = null;
        state.parts = [];
        state.size = 0;
      }
      continue;
    }

    if (frame.opcode === 0x1 || frame.opcode === 0x2) {
      if (state.opcode !== null) {
        return { messages, control, error: "new message before prior finished" };
      }
      if (frame.fin) {
        if (frame.payload.length > maxPayload) {
          return { messages, control, error: "payload too large" };
        }
        messages.push({ opcode: frame.opcode, payload: frame.payload });
      } else {
        state.opcode = frame.opcode;
        state.parts = [frame.payload];
        state.size = frame.payload.length;
        if (state.size > maxPayload) {
          return { messages, control, error: "assembled payload too large" };
        }
      }
      continue;
    }

    return { messages, control, error: "unknown opcode" };
  }

  return { messages, control };
}

export function emptyAssembleState() {
  return { opcode: null, parts: [], size: 0 };
}
