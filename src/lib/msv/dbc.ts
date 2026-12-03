/**
 * Minimal DBC parser and CAN frame decoder.
 *
 * Covers the subset of the DBC grammar the E90 K-CAN database uses:
 *   BO_ <id> <name>: <dlc> <transmitter>
 *    SG_ <name> : <start>|<len>@<order><sign> (<factor>,<offset>) [min|max] "unit" <rx>
 *   VAL_ <id> <signal> <int> "label" ... ;
 *
 * Bit ordering follows the usual DBC convention and matches cantools:
 *   @1 = little-endian (Intel), start bit is the LSB, bits run upward.
 *   @0 = big-endian (Motorola), start bit is the MSB, bits run downward
 *        and cross into the next byte at its bit 7.
 *
 * This file is pure: no serial, no DOM. It is unit-tested against the
 * real bmw-e90.dbc, so the live monitor can rely on it.
 */

export type ByteOrder = "little" | "big";

export type DbcSignal = {
  name: string;
  startBit: number;
  length: number;
  order: ByteOrder;
  signed: boolean;
  factor: number;
  offset: number;
  min: number;
  max: number;
  unit: string;
  /** Enum labels from a VAL_ line, keyed by raw integer value. */
  values?: Record<number, string>;
};

export type DbcMessage = {
  id: number;
  name: string;
  dlc: number;
  transmitter: string;
  signals: DbcSignal[];
};

export type DbcDatabase = {
  version: string;
  messages: Map<number, DbcMessage>;
  byName: Map<string, DbcMessage>;
};

const BO = /^BO_\s+(\d+)\s+([A-Za-z0-9_]+)\s*:\s*(\d+)\s+([A-Za-z0-9_]+)/;
// The colon after the signal name is optional: this DBC omits it on the PDC sensor rows.
const SG =
  /^\s*SG_\s+([A-Za-z0-9_]+)\s*:?\s*(\d+)\|(\d+)@([01])([+-])\s*\(([^,]+),([^)]+)\)\s*\[([^|]*)\|([^\]]*)\]\s*"([^"]*)"/;
const VAL = /^VAL_\s+(\d+)\s+([A-Za-z0-9_]+)\s+(.+);$/;

export function parseDbc(text: string): DbcDatabase {
  const messages = new Map<number, DbcMessage>();
  const byName = new Map<string, DbcMessage>();
  let version = "";
  let current: DbcMessage | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, "");
    if (line.startsWith("VERSION")) {
      version = line.match(/"([^"]*)"/)?.[1] ?? "";
      continue;
    }
    const bo = BO.exec(line);
    if (bo) {
      current = {
        id: Number.parseInt(bo[1], 10),
        name: bo[2],
        dlc: Number.parseInt(bo[3], 10),
        transmitter: bo[4],
        signals: [],
      };
      messages.set(current.id, current);
      byName.set(current.name, current);
      continue;
    }
    const sg = SG.exec(line);
    if (sg && current) {
      current.signals.push({
        name: sg[1],
        startBit: Number.parseInt(sg[2], 10),
        length: Number.parseInt(sg[3], 10),
        order: sg[4] === "1" ? "little" : "big",
        signed: sg[5] === "-",
        factor: Number.parseFloat(sg[6]),
        offset: Number.parseFloat(sg[7]),
        min: Number.parseFloat(sg[8]) || 0,
        max: Number.parseFloat(sg[9]) || 0,
        unit: sg[10],
      });
      continue;
    }
    // A blank line between messages ends the current message block.
    if (line.length === 0) {
      current = null;
      continue;
    }
    const val = VAL.exec(line);
    if (val) {
      const id = Number.parseInt(val[1], 10);
      const message = messages.get(id);
      const signal = message?.signals.find((item) => item.name === val[2]);
      if (signal) {
        const map: Record<number, string> = {};
        const pairs = val[3].matchAll(/(-?\d+)\s+"([^"]*)"/g);
        for (const pair of pairs) map[Number.parseInt(pair[1], 10)] = pair[2];
        signal.values = map;
      }
    }
  }

  return { version, messages, byName };
}

/** Read one bit from the frame using byte*8 + bit-in-byte indexing (bit 0 = LSB). */
function bitAt(data: Uint8Array, index: number): number {
  const byte = index >>> 3;
  const bit = index & 7;
  if (byte >= data.length) return 0;
  return (data[byte] >>> bit) & 1;
}

/** Extract a signal's raw (pre-scaling) integer from the frame bytes. */
export function rawValue(data: Uint8Array, signal: DbcSignal): number {
  let raw = 0;
  if (signal.order === "little") {
    for (let i = 0; i < signal.length; i++) {
      raw += bitAt(data, signal.startBit + i) * 2 ** i;
    }
  } else {
    let pos = signal.startBit;
    for (let i = 0; i < signal.length; i++) {
      raw = raw * 2 + bitAt(data, pos);
      if ((pos & 7) === 0) pos += 15;
      else pos -= 1;
    }
  }
  if (signal.signed && signal.length > 0) {
    const sign = 2 ** (signal.length - 1);
    if (raw >= sign) raw -= 2 ** signal.length;
  }
  return raw;
}

export type DecodedSignal = {
  name: string;
  raw: number;
  value: number;
  unit: string;
  label?: string;
};

/** Decode one signal to its physical value (raw * factor + offset). */
export function decodeSignal(data: Uint8Array, signal: DbcSignal): DecodedSignal {
  const raw = rawValue(data, signal);
  const value = raw * signal.factor + signal.offset;
  return {
    name: signal.name,
    raw,
    value,
    unit: signal.unit,
    label: signal.values?.[raw],
  };
}

/** Decode every signal in a message into a name->decoded map. */
export function decodeMessage(message: DbcMessage, data: Uint8Array): Map<string, DecodedSignal> {
  const out = new Map<string, DecodedSignal>();
  for (const signal of message.signals) out.set(signal.name, decodeSignal(data, signal));
  return out;
}
