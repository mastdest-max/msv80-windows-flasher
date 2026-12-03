/**
 * Live jobs: a steering-wheel (or any bus) signal drives a write to the DME.
 *
 * This is the MHD-style "map switch" generalised: a job has N modes, each
 * mode is a bundle of write steps, and a trigger signal advances the mode.
 * The classic case is one button (0x1D6 IncVolume) cycling a decel-cutoff
 * parameter through off / soft / hard.
 *
 * Deliberately NOT included: any specific tune values. A job carries the
 * bytes the user supplies — this app does not know or invent what a given
 * parameter should be set to. It also assumes the DME is already unlocked
 * (an RSA-deleted / tuned car, as intended); it performs no security access.
 *
 * The write path mirrors the coding panel exactly, the one already proven
 * on these modules:
 *   read current  : 0x21 <localId>                 (for the mandatory backup)
 *   open session  : 0x10 0x86        -> positive 0x50
 *   write block   : 0x3B <localId> <bytes...>      -> positive 0x7B
 */

import { kwpBodies } from "./kdcan";

/** The slice of CableLink this module needs. Keeps it decoupled and testable. */
export interface DmeWriter {
  requestModule(target: number, payload: Uint8Array, timeoutMs?: number): Promise<Uint8Array>;
}

export const DME_TARGET = 0x12;
const SVC_READ_LOCAL = 0x21;
const SVC_OPEN_SESSION = 0x10;
const SESSION_CODING = 0x86;
const SVC_WRITE_LOCAL = 0x3b;
const POS_SESSION = 0x50;
const POS_WRITE = 0x7b;

/** One write: a nettodata/coding block for a local identifier. */
export type WriteStep = {
  localId: number;
  bytes: Uint8Array;
};

export type JobMode = {
  label: string;
  steps: WriteStep[];
};

export type LiveJob = {
  id: string;
  name: string;
  target: number;
  /** One mode = momentary action. Two or more = a toggle the trigger cycles. */
  modes: JobMode[];
};

function okFor(rx: Uint8Array, positiveService: number): boolean {
  return kwpBodies(rx).some((body) => body.kind === "ok" && body.service === positiveService);
}

function firstNrc(rx: Uint8Array): number | null {
  for (const body of kwpBodies(rx)) if (body.kind === "nrc") return body.nrc;
  return null;
}

function nrcText(nrc: number | null): string {
  if (nrc == null) return "The DME did not answer.";
  return `The DME refused with 0x${nrc.toString(16).toUpperCase().padStart(2, "0")}.`;
}

/** Every distinct localId a job touches, so a backup can cover all of them. */
export function touchedLocalIds(job: LiveJob): number[] {
  const ids = new Set<number>();
  for (const mode of job.modes) for (const step of mode.steps) ids.add(step.localId);
  return [...ids].sort((a, b) => a - b);
}

/** Read the current bytes of each touched local id, for backup/restore. */
export async function captureBackup(link: DmeWriter, job: LiveJob): Promise<Map<number, Uint8Array>> {
  const out = new Map<number, Uint8Array>();
  for (const localId of touchedLocalIds(job)) {
    const rx = await link.requestModule(job.target, Uint8Array.of(SVC_READ_LOCAL, localId), 800);
    const body = kwpBodies(rx).find((item) => item.kind === "ok");
    if (!body || body.kind !== "ok") {
      throw new Error(`Could not read local 0x${localId.toString(16)} for backup. ${nrcText(firstNrc(rx))} Nothing was written.`);
    }
    out.set(localId, body.data.slice());
  }
  return out;
}

export type JobProgress = (message: string) => void;

/** Open a coding session, then write every step of one mode, checking each reply. */
export async function applyMode(link: DmeWriter, job: LiveJob, modeIndex: number, say: JobProgress = () => {}): Promise<void> {
  const mode = job.modes[modeIndex];
  if (!mode) throw new Error(`Mode ${modeIndex} is not defined on this job.`);

  say(`Opening a coding session on 0x${job.target.toString(16)}.`);
  const session = await link.requestModule(job.target, Uint8Array.of(SVC_OPEN_SESSION, SESSION_CODING), 800);
  if (!okFor(session, POS_SESSION)) {
    throw new Error(`The coding session did not open. ${nrcText(firstNrc(session))} Nothing was written.`);
  }

  for (const step of mode.steps) {
    say(`Writing ${step.bytes.length} bytes to local 0x${step.localId.toString(16)} (${mode.label}).`);
    const payload = new Uint8Array(2 + step.bytes.length);
    payload[0] = SVC_WRITE_LOCAL;
    payload[1] = step.localId;
    payload.set(step.bytes, 2);
    const written = await link.requestModule(job.target, payload, 2500);
    if (!okFor(written, POS_WRITE)) {
      throw new Error(`Local 0x${step.localId.toString(16)} was refused. ${nrcText(firstNrc(written))}`);
    }
  }
  say(`Applied "${mode.label}".`);
}

/** Restore the exact bytes captured by captureBackup, mode-independent. */
export async function restoreBackup(link: DmeWriter, target: number, backup: Map<number, Uint8Array>, say: JobProgress = () => {}): Promise<void> {
  say(`Opening a coding session on 0x${target.toString(16)} to restore.`);
  const session = await link.requestModule(target, Uint8Array.of(SVC_OPEN_SESSION, SESSION_CODING), 800);
  if (!okFor(session, POS_SESSION)) throw new Error(`The coding session did not open for restore. ${nrcText(firstNrc(session))}`);
  for (const [localId, bytes] of backup) {
    const payload = new Uint8Array(2 + bytes.length);
    payload[0] = SVC_WRITE_LOCAL;
    payload[1] = localId;
    payload.set(bytes, 2);
    const written = await link.requestModule(target, payload, 2500);
    if (!okFor(written, POS_WRITE)) throw new Error(`Restore of local 0x${localId.toString(16)} was refused. ${nrcText(firstNrc(written))}`);
    say(`Restored local 0x${localId.toString(16)}.`);
  }
}
