/**
 * Local explainer — port of Straight Six internal/learn/explain.go,
 * mapped onto MSV Bench logger channel ids and knowledge baselines.
 */

import { lookupPidLabel } from "../knowledge.ts";
import { EDUCATIONAL, describeBmw, describeSae, engineNote, lookupPid, type PidSpec } from "./catalog.ts";

export type LiveRow = {
  pid: string;
  channelId: string;
  name: string;
  value: number;
  unit: string;
  text: string;
};

export type CodeLine = {
  code: string;
  title?: string;
  detail?: string;
  source?: string;
  expected?: boolean;
};

export type StatBand = {
  min: number;
  max: number;
  mean: number;
  n: number;
  warm?: boolean;
};

export type ExplainView = {
  connected: boolean;
  demo: boolean;
  dme: string;
  engine: string;
  protocol?: string;
  live: LiveRow[];
  codes: CodeLine[];
  labels: Record<string, string>;
  /** keyed by channelId or PID hex */
  stats: Record<string, StatBand>;
  samples: number;
};

export function explain(topic: string, hint: string, view: ExplainView): string {
  let engine = view.engine;
  if (hint === "n54") engine = "N54";
  if (hint === "n52") engine = "N52";

  if (topic === "sa2") return EDUCATIONAL.sa2;
  if (topic === "security") return EDUCATIONAL.security;
  if (topic === "seed") return EDUCATIONAL.seed;

  if (topic.startsWith("code:")) {
    const code = topic.slice(5);
    let out = writeCode(code, engine, view);
    if (hint === "both") out += `\n\n${bothEngines()}`;
    return out.trim();
  }

  switch (topic) {
    case "rpm":
      return finish(writePid("0C", view, hint), hint, topic);
    case "coolant":
      return finish(writePid("05", view, hint), hint, topic);
    case "oil":
      return finish(writePid("5C", view, hint), hint, topic);
    case "map":
      return finish(writePid("0B", view, hint), hint, topic);
    case "trim":
      return finish(`${writePid("06", view, hint)} ${writePid("07", view, hint)}`, hint, topic);
    case "rail":
      return finish(writePid("23", view, hint), hint, topic);
    case "codes": {
      if (view.codes.length === 0) {
        return "The latest read has no stored codes in the diagnostics snapshot.";
      }
      return view.codes.map((c) => writeCode(c.code, engine, view)).join("\n\n").trim();
    }
    default: {
      if (!view.connected && !view.demo) {
        return (
          "Nothing is connected, so there is no live number to put next to the words. " +
          "On an N52 (MSV80) the engine is a naturally aspirated straight six: manifold pressure stays at or below outside air, and there is no high-pressure fuel rail. " +
          "On an N54 (MSD80) the same manifold-pressure PID climbs above outside air when the turbos work, and fuel-rail pressure is a direct-injection reading the N52 usually will not answer. " +
          "MSD80/N54 is explanation-only in MSV Bench: no flash, coding or security support."
        );
      }
      let b = identitySentence(view) + " ";
      const rpm = find(view, "rpm", "0C");
      if (rpm) {
        b += `${rpm.text} is the engine speed. ${bandSentence("Engine speed", "rpm", rpm.value, "rpm", view)} `;
      }
      const cool = find(view, "coolant", "05");
      if (cool) {
        b += `${cool.text} coolant. ${bandSentence("Coolant", "coolant", cool.value, "°C", view)} `;
      }
      const map = find(view, "map", "0B");
      if (map) {
        b += `${map.text} manifold pressure. `;
        if (view.engine === "N54" || view.dme === "MSD80") {
          b += "Above about 101 kPa, the turbos are adding pressure. ";
        } else if (view.engine === "N52" || view.dme === "MSV80") {
          b += "This N52 should sit below outside air while it is running, except near wide throttle. ";
        }
      }
      if (view.codes.length > 0) {
        b +=
          "Codes in the latest read: " +
          view.codes
            .map((c) => (c.expected ? `${c.code} (you marked this expected)` : c.code))
            .join(", ") +
          ".";
      }
      return finish(b, hint, topic);
    }
  }
}

export function compareSessions(
  last: {
    at: string;
    samples: number;
    ranges: Record<string, { min: number; max: number; mean?: number; n?: number }>;
    codes: string[];
  } | null,
  current: { samples: number; stats: Record<string, StatBand>; expected: string[]; codesPresent: string[] },
): string {
  if (!last) {
    return 'There is no saved session for this car yet. Say “save this as the profile for this car” and the next comparison will use that snapshot.';
  }
  let when = last.at;
  try {
    const t = new Date(last.at);
    if (!Number.isNaN(t.getTime())) {
      when = t.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    }
  } catch {
    /* keep raw */
  }
  let b = `Compared with the session saved ${when} (${last.samples} samples then, ${current.samples} samples now).`;
  const interest = ["rpm", "coolant", "map", "plate", "rail", "oil", "0C", "05", "0B", "11", "23", "5C"];
  let n = 0;
  for (const id of interest) {
    const prev = last.ranges[id];
    const st = current.stats[id];
    if (!prev || !st || st.n === 0) continue;
    const spec = lookupPid(id);
    const name = spec?.name ?? id;
    b += ` ${name} was ${fmt(prev.min)}–${fmt(prev.max)} and is now ${fmt(st.min)}–${fmt(st.max)}.`;
    n += 1;
    if (n >= 4) break;
  }
  if (n === 0) b += " The ranges have not moved in a way I can put a number on yet.";
  const then = new Set(last.codes.map((c) => c.toUpperCase()));
  const added = current.codesPresent.filter((c) => !then.has(c.toUpperCase()));
  if (added.length) b += ` New since that session: ${added.join(", ")}.`;
  if (current.expected.length) b += ` Marked expected on this car: ${current.expected.join(", ")}.`;
  return b;
}

export function learnedSummary(args: {
  name?: string;
  dme?: string;
  engine?: string;
  samples: number;
  supportedPids: string[];
  labels: Record<string, string>;
  expected: Array<{ code: string; reason: string }>;
  stats: Record<string, StatBand>;
  notes: string[];
}): string {
  const name = args.name?.trim() || "This car";
  let b = name;
  if (args.dme) b += ` is saved as ${args.dme}${args.engine ? ` (${args.engine})` : ""}`;
  b += `. ${args.samples} live samples are in the local file.`;
  if (args.supportedPids.length) b += ` ${args.supportedPids.length} PIDs/channels have answered.`;
  const labelEntries = Object.entries(args.labels);
  if (labelEntries.length) {
    b +=
      " Names you gave:" +
      labelEntries.map(([id, label]) => ` ${id} is ${label}`).join(";") +
      ".";
  }
  if (args.expected.length) {
    b += " Expected codes:";
    for (const e of args.expected) b += ` ${e.code} (${e.reason}).`;
  }
  for (const [id, st] of Object.entries(args.stats)) {
    if (!st || st.n < 8) continue;
    const spec = lookupPid(id);
    const label = lookupPidLabel(args.labels, id)?.label || spec?.name || id;
    b += ` ${label} ${fmt(st.min)}–${fmt(st.max)} over ${st.n} samples.`;
    break;
  }
  if (args.notes.length) b += ` Note: ${args.notes[args.notes.length - 1]}`;
  b += " Say undo to reverse the last thing you taught it. Observed ranges stay; they came from the readings.";
  return b;
}

function finish(body: string, hint: string, topic: string): string {
  let out = body.trim();
  if (hint === "both" && topic !== "codes") out += `\n\n${bothEngines()}`;
  return out.trim();
}

function writePid(pid: string, view: ExplainView, hint: string): string {
  const spec = lookupPid(pid);
  if (!spec) return "";
  const name = labeledName(spec, view);
  const row = find(view, spec.channelId, spec.pid);
  let b = "";
  if (row) {
    b += `${name} is ${row.text}. ${spec.about} ${bandSentence(spec.name, spec.channelId, row.value, spec.unit, view)} `;
  } else if (view.connected || view.demo) {
    b += `${spec.name} has not come back in this session. ${spec.about} `;
  } else {
    b += `${spec.name}. ${spec.about} `;
  }
  b += `${spec.generic} `;
  if (hint === "both") b += `${spec.n52} ${spec.n54}`;
  else if (view.engine === "N54" || view.dme === "MSD80" || hint === "n54") b += spec.n54;
  else b += spec.n52;
  return b;
}

function labeledName(spec: PidSpec, view: ExplainView): string {
  const custom =
    lookupPidLabel(view.labels, spec.pid)?.label || lookupPidLabel(view.labels, spec.channelId)?.label;
  if (custom) return `${custom} (you named this ${spec.name})`;
  return spec.name;
}

function writeCode(code: string, engine: string, view: ExplainView): string {
  const c = code.toUpperCase();
  const desc = c.length === 4 && !/^[PCBU]/i.test(c) ? describeBmw(c) : describeSae(c);
  let b = `${c} — ${desc.title}. ${desc.detail}`;
  const note = engineNote(c, engineName(engine, view));
  if (note) b += ` ${note}`;
  for (const line of view.codes) {
    if (line.code.toUpperCase() === c && line.expected) {
      b +=
        " You marked this code as expected on this car. It is still listed. It has not been cleared, because this app does not clear codes.";
    }
  }
  return b;
}

function bothEngines(): string {
  return (
    "On an N52 with the MSV80, the engine is naturally aspirated and port-injected. Manifold pressure is vacuum, oil-temperature and VANOS codes are about oil supply, and a cool coolant reading is the thermostat story this engine is known for. " +
    "On an N54 with the MSD80, manifold pressure above outside air is boost, fuel-rail pressure is the high-pressure pump, and codes such as 30FF or 29DC belong to that turbo and direct-injection system. " +
    "MSD80/N54 is explanation-only in MSV Bench: no flash, coding or security support."
  );
}

function identitySentence(view: ExplainView): string {
  if (!view.dme) {
    return "The adapter is connected, and the DME has not named itself as MSV80 or MSD80 yet.";
  }
  const demo = view.demo ? " This is the demo car, not a cable." : "";
  return `This is the ${view.engine || "engine"}, the ${view.dme} DME.${demo}`;
}

function engineName(hint: string, view: ExplainView): string {
  if (hint === "N54" || hint === "N52") return hint;
  if (view.engine) return view.engine;
  if (view.dme === "MSD80") return "N54";
  if (view.dme === "MSV80") return "N52";
  return "";
}

function find(view: ExplainView, channelId: string, pid: string): LiveRow | null {
  for (const row of view.live) {
    if (row.channelId === channelId || row.pid.toUpperCase() === pid.toUpperCase()) return row;
  }
  return null;
}

function bandSentence(name: string, key: string, value: number, unit: string, view: ExplainView): string {
  const st = view.stats[key] || view.stats[key.toUpperCase()];
  if (!st || st.n === 0) {
    return `This car has no saved samples of ${name.toLowerCase()} yet.`;
  }
  if (st.n < 8) {
    return `This car has ${st.n} samples of ${name.toLowerCase()}, not enough yet to call a usual range.`;
  }
  const kind = st.warm ? "warm samples" : "samples";
  if (value < st.min - 0.4) {
    return `${name} is below the range this car has shown (${fmt(st.min)} to ${fmt(st.max)} ${unit} over ${st.n} ${kind}).`;
  }
  if (value > st.max + 0.4) {
    return `${name} is above the range this car has shown (${fmt(st.min)} to ${fmt(st.max)} ${unit} over ${st.n} ${kind}).`;
  }
  return `${name} is inside the range this car has shown (${fmt(st.min)} to ${fmt(st.max)} ${unit} over ${st.n} ${kind}).`;
}

function fmt(v: number): string {
  return Number.isFinite(v) ? String(Math.round(v)) : "?";
}
