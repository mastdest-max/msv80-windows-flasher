/**
 * Port of Straight Six internal/obd/allow.go CheckPayload.
 * Only documented read services may reach the cable through the assistant.
 */

export const ERR_FORBIDDEN = "refusing to send a request that is not a documented read";

const IDENT_OPTIONS = new Set([0x80, 0x90, 0x91, 0x92, 0x97]);
const MODE09_PIDS = new Set([0x00, 0x02, 0x04, 0x06, 0x0a]);

/** Allowlisted KWP fault-memory payloads (service 0x18). */
export const ALLOWED_FAULT_PAYLOADS: readonly Uint8Array[] = [
  Uint8Array.of(0x18, 0x02, 0xff, 0xff),
  Uint8Array.of(0x18, 0x02, 0xff, 0x00),
];

/**
 * Allow only: mode 01 +1 PID; 02 frame0; 03; 07; 09 PIDs 00/02/04/06/0A;
 * KWP 1A options 80/90/91/92/97; 18 02 FF FF|FF 00.
 * Reject everything else including 04, 10, 14, 27, 2C, 2E, 31, 34, 36, 37, 3E.
 */
export function checkPayload(p: Uint8Array | number[]): { ok: true } | { ok: false; error: string } {
  const bytes = p instanceof Uint8Array ? p : Uint8Array.from(p);
  if (bytes.length === 0) return { ok: false, error: `${ERR_FORBIDDEN}: empty` };
  const sid = bytes[0];
  switch (sid) {
    case 0x01:
      if (bytes.length !== 2) return { ok: false, error: `${ERR_FORBIDDEN}: mode 01` };
      return { ok: true };
    case 0x02:
      if (bytes.length !== 3 || bytes[2] !== 0x00) {
        return { ok: false, error: `${ERR_FORBIDDEN}: mode 02` };
      }
      return { ok: true };
    case 0x03:
    case 0x07:
      if (bytes.length !== 1) return { ok: false, error: `${ERR_FORBIDDEN}: mode ${hex2(sid)}` };
      return { ok: true };
    case 0x09:
      if (bytes.length !== 2) return { ok: false, error: `${ERR_FORBIDDEN}: mode 09` };
      if (!MODE09_PIDS.has(bytes[1])) {
        return { ok: false, error: `${ERR_FORBIDDEN}: mode 09 pid ${hex2(bytes[1])}` };
      }
      return { ok: true };
    case 0x1a:
      if (bytes.length !== 2) return { ok: false, error: `${ERR_FORBIDDEN}: identification` };
      if (!IDENT_OPTIONS.has(bytes[1])) {
        return { ok: false, error: `${ERR_FORBIDDEN}: identification option ${hex2(bytes[1])}` };
      }
      return { ok: true };
    case 0x18:
      if (
        bytes.length === 4 &&
        bytes[1] === 0x02 &&
        bytes[2] === 0xff &&
        (bytes[3] === 0xff || bytes[3] === 0x00)
      ) {
        return { ok: true };
      }
      return { ok: false, error: `${ERR_FORBIDDEN}: fault memory read` };
    default:
      return { ok: false, error: `${ERR_FORBIDDEN}: service ${hex2(sid)}` };
  }
}

/** Guard a write: returns the payload only when allowed. */
export function guardPayload(p: Uint8Array | number[]): Uint8Array {
  const bytes = p instanceof Uint8Array ? p : Uint8Array.from(p);
  const result = checkPayload(bytes);
  if (!result.ok) throw new Error(result.error);
  return bytes;
}

function hex2(n: number): string {
  return n.toString(16).toUpperCase().padStart(2, "0");
}
