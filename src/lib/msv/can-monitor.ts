/**
 * Passive CAN monitor for MSV Bench.
 *
 * The cable's rx pump already buffers everything the lead forwards. This
 * module turns that byte stream into decoded CAN signals and watches a
 * chosen signal for an edge/level/toggle, so a steering-wheel button (for
 * example 0x1D6 IncVolume) can drive an action.
 *
 * Read-only by design: nothing here writes to the car. The write that a
 * live job performs lives in live-jobs.ts and goes through the ordinary
 * request/reply path.
 *
 * ────────────────────────────────────────────────────────────────────
 * HARDWARE SEAM — read before trusting this against a real cable.
 * Two things depend on the specific K+DCAN adapter firmware and are NOT
 * verifiable without the physical lead:
 *   1. monitorEnableTelegrams() — the command(s) that put the lead into a
 *      passive forward/monitor mode on K-CAN. Best-effort, built from the
 *      ISO-TP telegram shape this app already uses. May need adjusting.
 *   2. extractFrames() — how received broadcast frames are framed on the
 *      way back. Implemented for the most common passthrough shape, and
 *      written to be tolerant, but calibrate it with captureRaw() first.
 * Everything else in this file (signal watching, edge/toggle logic,
 * value tracking) is pure and unit-tested.
 * ────────────────────────────────────────────────────────────────────
 */

import { bmwChecksum } from "./kdcan";
import { decodeSignal, type DbcDatabase, type DbcSignal } from "./dbc";

export type CanFrame = { id: number; data: Uint8Array };

/**
 * Best-effort monitor-enable command for firmware 0x0009+ cables.
 * Mirrors createIsoTpTelegram's header but asks the lead to open the bus
 * read-only rather than address one module. The marker byte (out[4]) is
 * the uncertain part; 0x02 is used by several clone firmwares for a
 * listen/monitor channel. Validate with captureRaw() and adjust if the
 * lead stays silent.
 */
export function monitorEnableTelegrams(baud500: boolean): Uint8Array[] {
  const open = new Uint8Array(14);
  open[0] = 0x00;
  open[1] = 0x03; // telegram type (same family as the request/reply path)
  open[2] = 0x02;
  open[3] = baud500 ? 0x01 : 0x09; // 0x09 = 100 kbit/s K-CAN, where the MFL lives
  open[4] = 0x02; // listen/monitor marker — the seam to confirm
  open[open.length - 1] = bmwChecksum(open.subarray(0, open.length - 1));
  return [open];
}

/**
 * Pull CAN frames out of a raw adapter byte stream.
 *
 * Expected passthrough shape per frame (common clone format):
 *   [0x00, 0x03, <type>, <baud>, <?>, idHi, idLo, lenHi, lenLo, ...data, checksum]
 * i.e. the same envelope as a sent ISO-TP telegram, with the 11-bit id in
 * bytes 7..8 and the length in bytes 11..12. Returns every frame it can
 * validate by checksum and leaves the rest alone.
 *
 * If a real capture shows a different envelope, this is the ONE function to
 * change — nothing else in the monitor assumes a byte layout.
 */
export function extractFrames(buffer: Uint8Array): CanFrame[] {
  const frames: CanFrame[] = [];
  let i = 0;
  while (i + 14 <= buffer.length) {
    if (buffer[i] !== 0x00 || buffer[i + 1] !== 0x03) {
      i++;
      continue;
    }
    const id = (buffer[i + 7] << 8) | buffer[i + 8];
    const len = (buffer[i + 11] << 8) | buffer[i + 12];
    if (len < 0 || len > 8) {
      i++;
      continue;
    }
    const end = i + 13 + len + 1; // +1 checksum
    if (end > buffer.length) break;
    const frame = buffer.subarray(i, end);
    if (bmwChecksum(frame.subarray(0, frame.length - 1)) !== frame[frame.length - 1]) {
      i++;
      continue;
    }
    frames.push({ id, data: buffer.subarray(i + 13, i + 13 + len) });
    i = end;
  }
  return frames;
}

/**
 * Like extractFrames, but also returns the trailing bytes that did not form a
 * complete frame, so a caller polling the stream can prepend them next time
 * and never split a frame across a poll boundary.
 */
export function scanFrames(buffer: Uint8Array): { frames: CanFrame[]; rest: Uint8Array } {
  const frames: CanFrame[] = [];
  let i = 0;
  let consumed = 0;
  while (i + 14 <= buffer.length) {
    if (buffer[i] !== 0x00 || buffer[i + 1] !== 0x03) {
      i++;
      continue;
    }
    const id = (buffer[i + 7] << 8) | buffer[i + 8];
    const len = (buffer[i + 11] << 8) | buffer[i + 12];
    if (len < 0 || len > 8) {
      i++;
      continue;
    }
    const end = i + 13 + len + 1;
    if (end > buffer.length) break; // partial frame: keep from here as rest
    const frame = buffer.subarray(i, end);
    if (bmwChecksum(frame.subarray(0, frame.length - 1)) !== frame[frame.length - 1]) {
      i++;
      continue;
    }
    frames.push({ id, data: buffer.subarray(i + 13, i + 13 + len) });
    i = end;
    consumed = end;
  }
  // Keep from the first not-yet-consumed header candidate so a split frame survives.
  const rest = buffer.subarray(Math.max(consumed, i));
  return { frames, rest: rest.slice() };
}

// ── Signal watching (pure, tested) ───────────────────────────────────

export type WatchMode = "rising" | "falling" | "change" | "level";

export type SignalWatch = {
  messageId: number;
  signal: string;
  mode: WatchMode;
  /** For "level": fire while value >= threshold. For edges: the "pressed" cutoff. */
  threshold?: number;
};

/** Tracks one signal's history and reports when a watch condition fires. */
export class SignalWatcher {
  private last: number | null = null;
  private latched = false;

  constructor(private readonly watch: SignalWatch) {}

  /**
   * Feed a fresh value. Returns true on the sample where the condition fires.
   * Edge modes never fire on the first sample: with no prior value there is
   * no transition to detect. The bus settles for a frame or two before a real
   * press can register, which is the behaviour you want.
   */
  update(value: number): boolean {
    const cut = this.watch.threshold ?? 0.5;
    const high = value >= cut;
    const prev = this.last;
    this.last = value;

    switch (this.watch.mode) {
      case "rising":
        return prev !== null && prev < cut && high;
      case "falling":
        return prev !== null && prev >= cut && !high;
      case "change":
        return prev !== null && prev !== value;
      case "level":
        return high;
      default:
        return false;
    }
  }

  value(): number | null {
    return this.last;
  }
}

/** A latching toggle driven by rising edges: each press flips the state. */
export class EdgeToggle {
  private state = 0;
  private watcher: SignalWatcher;

  constructor(signal: SignalWatch, private readonly modes: number = 2, start = 0) {
    this.watcher = new SignalWatcher({ ...signal, mode: "rising" });
    this.state = start % modes;
  }

  /** Feed a value; returns the new mode index if a press flipped it, else null. */
  update(value: number): number | null {
    if (this.watcher.update(value)) {
      this.state = (this.state + 1) % this.modes;
      return this.state;
    }
    return null;
  }

  mode(): number {
    return this.state;
  }
}

// ── Live decode surface ──────────────────────────────────────────────

export type LiveValue = { value: number; unit: string; label?: string; at: number };

/**
 * Keeps the latest decoded value of every signal seen on the bus, so the
 * panel can show live gauges and watchers can read without re-decoding.
 */
export class LiveState {
  private latest = new Map<string, LiveValue>();

  constructor(private readonly db: DbcDatabase) {}

  /** Decode a batch of frames and update the latest-value table. */
  ingest(frames: CanFrame[], now = Date.now()): void {
    for (const frame of frames) {
      const message = this.db.messages.get(frame.id);
      if (!message) continue;
      for (const signal of message.signals) {
        const decoded = decodeSignal(frame.data, signal);
        this.latest.set(key(frame.id, signal.name), {
          value: decoded.value,
          unit: decoded.unit,
          label: decoded.label,
          at: now,
        });
      }
    }
  }

  get(messageId: number, signal: string): LiveValue | undefined {
    return this.latest.get(key(messageId, signal));
  }

  entries(): { messageId: number; signal: string; live: LiveValue }[] {
    const out: { messageId: number; signal: string; live: LiveValue }[] = [];
    for (const [composite, live] of this.latest) {
      const [idText, signal] = composite.split("#");
      out.push({ messageId: Number.parseInt(idText, 10), signal, live });
    }
    return out;
  }

  signalOf(messageId: number, name: string): DbcSignal | undefined {
    return this.db.messages.get(messageId)?.signals.find((s) => s.name === name);
  }
}

function key(id: number, signal: string): string {
  return `${id}#${signal}`;
}
