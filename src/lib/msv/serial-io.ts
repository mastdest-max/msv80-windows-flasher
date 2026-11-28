/** Shared serial I/O helpers used by CableLink. No protocol imports. */

/** Shared with wifi-port WebSocket backpressure waits. */
export const WRITE_TIMEOUT_MS = 3000;

export type BasicSerialPort = {
  open(options: {
    baudRate: number;
    dataBits?: number;
    stopBits?: number;
    parity?: string;
    bufferSize?: number;
  }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
};

export class WriteTimeoutError extends Error {
  constructor(message = "USB write timed out. Unplug the lead, plug it back in, and Connect again.") {
    super(message);
    this.name = "WriteTimeoutError";
  }
}

export class RxBuffer {
  private store = new Uint8Array(8192);
  private length = 0;
  /** Absolute start index for the active exchange(); adjusted when the window slides. */
  exchangeStart = 0;
  /** Total bytes appended since clear(); keeps growing past the 64 KiB window. */
  received = 0;

  get bytes(): Uint8Array {
    return this.store.subarray(0, this.length);
  }

  get size(): number {
    return this.length;
  }

  clear(): void {
    this.length = 0;
    this.exchangeStart = 0;
    this.received = 0;
  }

  /** Drop already-buffered bytes so they are never part of this exchange's result. */
  markExchangeStart(): void {
    this.length = 0;
    this.exchangeStart = 0;
  }

  append(chunk: Uint8Array): void {
    if (!chunk.length) return;
    this.received += chunk.length;
    const need = this.length + chunk.length;
    if (need <= this.store.length) {
      this.store.set(chunk, this.length);
      this.length = need;
      return;
    }
    if (need <= 65536) {
      const next = new Uint8Array(Math.min(65536, Math.max(need * 2, 8192)));
      next.set(this.store.subarray(0, this.length));
      next.set(chunk, this.length);
      this.store = next;
      this.length = need;
      return;
    }
    const keep = 65536;
    const total = need;
    const drop = total - keep;
    const next = this.store.length >= keep ? this.store : new Uint8Array(keep);
    if (drop < this.length) {
      next.set(this.store.subarray(drop, this.length), 0);
      next.set(chunk, this.length - drop);
    } else {
      const fromChunk = drop - this.length;
      next.set(chunk.subarray(fromChunk), 0);
    }
    this.store = next;
    this.length = keep;
    if (this.exchangeStart >= drop) this.exchangeStart -= drop;
    else this.exchangeStart = 0;
  }

  sliceFromExchange(): Uint8Array {
    return this.bytes.subarray(this.exchangeStart).slice();
  }
}

export function isAlreadyOpenError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String((err as { name?: string }).name ?? "") : "";
  const message = "message" in err ? String((err as { message?: string }).message ?? "") : "";
  return name === "InvalidStateError" || /already open/i.test(message);
}

export async function writeWithTimeout(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  bytes: Uint8Array,
  ms: number = WRITE_TIMEOUT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = writer.write(bytes);
  // If the timeout wins, the abandoned write may still reject later — swallow it.
  write.catch(() => undefined);
  try {
    await Promise.race([
      write,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new WriteTimeoutError()), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function openSerialPort(port: BasicSerialPort, baudRate: number): Promise<void> {
  const options = { baudRate, dataBits: 8 as const, stopBits: 1 as const, parity: "none", bufferSize: 4096 };
  try {
    await port.open(options);
  } catch (err) {
    if (!isAlreadyOpenError(err)) throw err;
    try {
      await port.close();
    } catch {
      /* already closed */
    }
    await port.open(options);
  }
}

export type PortSessionAttachOptions = {
  /** Runs after port.open and before getReader/getWriter (e.g. setSignals). */
  afterOpen?: () => Promise<void>;
};

/**
 * Own reader/writer for one open cycle. Used by CableLink and unit-tested without
 * pulling in protocol modules (Node strip-types cannot resolve extensionless imports).
 */
export class PortSession {
  reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  readonly rx = new RxBuffer();
  private gen = 0;
  private closed = false;
  private opened = false;
  private linkConnected = false;
  private disconnectLogged = false;
  private writeTimeoutLogged = false;
  private readonly port: BasicSerialPort;
  private readonly log: (line: string) => void;

  constructor(port: BasicSerialPort, log: (line: string) => void) {
    this.port = port;
    this.log = log;
  }

  get connected(): boolean {
    return this.linkConnected && !this.closed;
  }

  get isOpened(): boolean {
    return this.opened;
  }

  get generation(): number {
    return this.gen;
  }

  beginOpen(): void {
    this.closed = false;
    this.disconnectLogged = false;
    this.writeTimeoutLogged = false;
  }

  async attach(baudRate: number, releasePrevious: boolean, options?: PortSessionAttachOptions): Promise<void> {
    if (releasePrevious) await this.stopIo();
    this.linkConnected = false;
    try {
      await openSerialPort(this.port, baudRate);
      if (options?.afterOpen) await options.afterOpen();
      if (!this.port.readable || !this.port.writable) throw new Error("The serial port has no data streams.");
      this.writer = this.port.writable.getWriter();
      this.reader = this.port.readable.getReader();
      this.opened = true;
      this.linkConnected = true;
      this.closed = false;
      this.disconnectLogged = false;
      this.writeTimeoutLogged = false;
      this.rx.clear();
      void this.pump(this.gen);
    } catch (err) {
      await this.releaseAfterFailedBind();
      throw err;
    }
  }

  async close(): Promise<void> {
    if (this.closed && !this.opened && !this.reader && !this.writer) return;
    const wasOpened = this.opened;
    this.closed = true;
    this.linkConnected = false;
    await this.stopIo();
    if (wasOpened) this.log("Port closed.");
  }

  /**
   * Mark the link dead after a write timeout so the stuck writer is never reused.
   * stopIo is started without awaiting (drivers may hang on cancel/close).
   */
  noteWriteTimeout(): void {
    this.linkConnected = false;
    if (!this.writeTimeoutLogged) {
      this.writeTimeoutLogged = true;
      this.log("USB write timed out.");
    }
    void this.stopIoBounded();
  }

  async stopIo(): Promise<void> {
    this.gen += 1;
    const reader = this.reader;
    const writer = this.writer;
    this.reader = null;
    this.writer = null;
    try {
      await reader?.cancel();
    } catch {
      /* already closed */
    }
    try {
      reader?.releaseLock();
    } catch {
      /* already released */
    }
    try {
      writer?.releaseLock();
    } catch {
      /* already released */
    }
    try {
      await this.port.close();
    } catch {
      /* already closed */
    }
    this.opened = false;
  }

  /** Fire-and-forget stopIo with an internal deadline so a stuck driver cannot hang forever. */
  private stopIoBounded(): Promise<void> {
    return Promise.race([
      this.stopIo().catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, WRITE_TIMEOUT_MS)),
    ]).then(() => undefined);
  }

  private async releaseAfterFailedBind(): Promise<void> {
    this.linkConnected = false;
    await this.stopIo();
  }

  private async pump(generation: number): Promise<void> {
    const reader = this.reader;
    if (!reader) return;
    while (!this.closed && generation === this.gen) {
      let next: ReadableStreamReadResult<Uint8Array>;
      try {
        next = await reader.read();
      } catch {
        break;
      }
      if (generation !== this.gen || this.closed) break;
      if (next.done) break;
      if (!next.value?.length) continue;
      this.rx.append(next.value);
    }
    if (!this.closed && generation === this.gen) {
      this.linkConnected = false;
      if (!this.disconnectLogged) {
        this.disconnectLogged = true;
        this.log("Lead disconnected.");
      }
    }
  }
}
