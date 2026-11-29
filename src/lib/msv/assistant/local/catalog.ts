/**
 * Offline PID / DTC catalog — content verified against Straight Six
 * internal/obd/pids.go and dtc.go. Claims stay modest; unknown codes say so.
 *
 * Channel ids map to MSV Bench logger.ts CHANNELS where possible.
 */

export type PidSpec = {
  /** Mode 01 PID hex (uppercase 2 chars) */
  pid: string;
  /** MSV Bench logger channel id */
  channelId: string;
  name: string;
  unit: string;
  about: string;
  generic: string;
  n52: string;
  n54: string;
};

export const PID_CATALOG: PidSpec[] = [
  {
    pid: "04",
    channelId: "load",
    name: "Engine load",
    unit: "%",
    about: "How hard the DME thinks the engine is working, as a percent of its reference load.",
    generic: "Idle is usually under 30%. A hill or a highway pull climbs well above that.",
    n52: "On the N52 this follows the throttle and Valvetronic, not a turbo.",
    n54: "On the N54, load climbs quickly once the turbos are making pressure.",
  },
  {
    pid: "05",
    channelId: "coolant",
    name: "Coolant temperature",
    unit: "°C",
    about: "Temperature of the coolant the DME is using for its warm-up and protection maps.",
    generic: "After a proper warm-up, a gasoline straight six usually sits in the high 80s to about 100°C.",
    n52: "The N52's map-controlled thermostat is a common reason this number stays low. A low number is a reading, not by itself a parts order.",
    n54: "The N54 uses the same sort of reading. Boost and misfire complaints are easier to judge once this is warm.",
  },
  {
    pid: "06",
    channelId: "stft",
    name: "Short-term fuel trim, bank 1",
    unit: "%",
    about: "The fast fuel correction on bank 1. Positive means the DME is adding fuel because it saw a lean mixture.",
    generic: "A few percent either side of zero is ordinary. Double-digit numbers that stay there are worth watching.",
    n52: "On the N52, a lasting positive trim often shows up with unmetered air.",
    n54: "On the N54, trims move with boost leaks and with fuel pressure, so read them next to manifold pressure.",
  },
  {
    pid: "07",
    channelId: "ltft",
    name: "Long-term fuel trim, bank 1",
    unit: "%",
    about: "The learned fuel correction on bank 1. It moves slowly and remembers how this engine has been running.",
    generic: "Near zero means the long correction is small. A large stored correction is the DME compensating, not a command to change anything.",
    n52: "The N52 stores this across drives, so it is one of the numbers that gets more meaningful on this car over time.",
    n54: "On the N54 a large long-term correction plus a boost or rail-pressure code is a fuel or air-path clue.",
  },
  {
    pid: "0B",
    channelId: "map",
    name: "Manifold pressure",
    unit: "kPa",
    about: "Absolute pressure in the intake manifold. Outside air at sea level is about 101 kPa.",
    generic: "Below 101 kPa the intake is in vacuum. Above 101 kPa something is pushing air in.",
    n52: "The N52 is naturally aspirated. While it is running, this usually sits below outside air and only nears 101 kPa at wide throttle.",
    n54: "The N54's turbos are what push this above outside air. A highway pull that stays near 101 kPa is not making the boost the engine is built for.",
  },
  {
    pid: "0C",
    channelId: "rpm",
    name: "Engine speed",
    unit: "rpm",
    about: "Crankshaft speed.",
    generic: "Warm idle on these sixes is often roughly 600–750 rpm. The number rises with throttle.",
    n52: "On the N52, idle is managed with Valvetronic and the throttle. A hunting idle shows up here as a swing, not as a single high sample.",
    n54: "On the N54, idle should still be steady. A rough idle with misfire codes is about combustion, not about the rpm sensor by itself.",
  },
  {
    pid: "11",
    channelId: "plate",
    name: "Throttle position",
    unit: "%",
    about: "Throttle opening the DME reports.",
    generic: "A few percent at idle, high when you ask for power.",
    n52: "The N52 also uses Valvetronic, so a small throttle opening does not mean the engine is only lightly filled.",
    n54: "On the N54 this is the driver's request. Manifold pressure is what the turbos actually delivered.",
  },
  {
    pid: "23",
    channelId: "rail",
    name: "Fuel rail pressure",
    unit: "kPa",
    about: "High-pressure fuel rail, absolute, from the direct-injection PID.",
    generic: "This PID is a direct-injection reading. A port-injection engine often does not answer it.",
    n52: "The N52 is port injection. If this PID never answers, that is expected, and the profile remembers the absence.",
    n54: "The N54's high-pressure pump should raise this well above tank pressure once the engine is running, and higher still under load.",
  },
  {
    pid: "5C",
    channelId: "oil",
    name: "Engine oil temperature",
    unit: "°C",
    about: "Oil temperature the DME reports. You can give it another name on this car if the label is wrong.",
    generic: "Oil lags coolant after a start and often runs a little cooler or a little hotter once everything is warm.",
    n52: "VANOS on the N52 is oil-fed. Very cold oil and a VANOS code belong in the same note.",
    n54: "The N54's VANOS is oil-fed too. This is not fuel-rail temperature.",
  },
];

const byPid = new Map(PID_CATALOG.map((p) => [p.pid, p]));
const byChannel = new Map(PID_CATALOG.map((p) => [p.channelId, p]));

export function lookupPid(pidOrChannel: string): PidSpec | null {
  const key = pidOrChannel.trim();
  if (!key) return null;
  const upper = key.toUpperCase();
  return byPid.get(upper) ?? byChannel.get(key) ?? byChannel.get(key.toLowerCase()) ?? null;
}

type Text = { title: string; detail: string };

const SAE_TEXT: Record<string, Text> = {
  P0011: {
    title: "Intake cam timing over-advanced, bank 1",
    detail: "The intake camshaft spent too long too far advanced compared with where the DME commanded it.",
  },
  P0012: {
    title: "Intake cam timing over-retarded, bank 1",
    detail: "The intake camshaft did not reach the advanced position the DME commanded.",
  },
  P0087: {
    title: "Fuel rail pressure too low",
    detail: "Rail pressure fell below what the DME wanted. On an N54 this is the high-pressure side of the fuel system.",
  },
  P0088: {
    title: "Fuel rail pressure too high",
    detail: "Rail pressure rose above what the DME wanted.",
  },
  P0128: {
    title: "Coolant below the thermostat temperature",
    detail:
      "The engine is not reaching the coolant temperature the thermostat map expects. On the N52 this is a well-known thermostat complaint. The code says the coolant stayed cool. It does not program the DME.",
  },
  P0171: {
    title: "System too lean, bank 1",
    detail: "Bank 1 is burning with more air, or less fuel, than the DME can correct. Unmetered air and low fuel delivery are the two usual directions.",
  },
  P0174: {
    title: "System too lean, bank 2",
    detail: "Bank 2 is lean beyond the trim the DME will add.",
  },
  P0234: {
    title: "Turbocharger overboost",
    detail: "Manifold pressure went higher than the DME allowed. This is an N54-shaped code. An N52 has no turbo to overboost.",
  },
  P0299: {
    title: "Turbocharger underboost",
    detail:
      "Manifold pressure stayed below the boost the DME commanded. On the N54 that is the charge-air path: leaks, wastegates, or the control that drives them. The N52 does not build boost.",
  },
  P0300: {
    title: "Random or multiple misfire",
    detail: "The DME counted misfires on more than one cylinder, or could not pin them to one.",
  },
  P0301: { title: "Cylinder 1 misfire", detail: "Cylinder 1 is misfiring often enough for the DME to store it." },
  P0302: { title: "Cylinder 2 misfire", detail: "Cylinder 2 is misfiring often enough for the DME to store it." },
  P0303: { title: "Cylinder 3 misfire", detail: "Cylinder 3 is misfiring often enough for the DME to store it." },
  P0304: { title: "Cylinder 4 misfire", detail: "Cylinder 4 is misfiring often enough for the DME to store it." },
  P0305: { title: "Cylinder 5 misfire", detail: "Cylinder 5 is misfiring often enough for the DME to store it." },
  P0306: { title: "Cylinder 6 misfire", detail: "Cylinder 6 is misfiring often enough for the DME to store it." },
};

const BMW_TEXT: Record<string, Text> = {
  "2A82": {
    title: "VANOS intake, stiff or jammed",
    detail:
      "BMW's description is intake VANOS, mechanically stiff or not reaching position. Oil supply, the solenoid screen, and the VANOS unit are the usual places that produces this. It is common on the N52 and it also shows up on the N54. The code does not authorize coding the DME.",
  },
  "2A87": {
    title: "VANOS exhaust, stiff or jammed",
    detail: "Exhaust VANOS did not reach the position in time. The same oil-supply and solenoid story as the intake code, on the exhaust cam.",
  },
  "2A98": {
    title: "Crankshaft and exhaust cam correlation",
    detail: "The DME saw the exhaust cam and the crankshaft disagree. On these engines that is a timing-chain or VANOS position clue, read next to the VANOS codes.",
  },
  "2A99": {
    title: "Crankshaft and intake cam correlation",
    detail: "The DME saw the intake cam and the crankshaft disagree.",
  },
  "29CC": {
    title: "Misfire, several cylinders",
    detail:
      "Misfires on more than one cylinder. On the N54, cold-start misfires in this family often travel with injector or high-pressure fuel complaints. The code is the count, not a programming fault.",
  },
  "29CD": { title: "Cylinder 1 misfire", detail: "BMW misfire count for cylinder 1." },
  "29CE": { title: "Cylinder 2 misfire", detail: "BMW misfire count for cylinder 2." },
  "29CF": { title: "Cylinder 3 misfire", detail: "BMW misfire count for cylinder 3." },
  "29D0": { title: "Cylinder 4 misfire", detail: "BMW misfire count for cylinder 4." },
  "29D1": { title: "Cylinder 5 misfire", detail: "BMW misfire count for cylinder 5." },
  "29D2": { title: "Cylinder 6 misfire", detail: "BMW misfire count for cylinder 6." },
  "29DC": {
    title: "Injection cut out, high-pressure fuel too low",
    detail:
      "From BMW's N54 service information: cylinder injection was cut because pressure in the high-pressure system was too low. Read it with rail pressure and with any misfire codes, not as a request to program the DME.",
  },
  "29F1": {
    title: "High-pressure fuel, plausibility",
    detail: "The high-pressure fuel reading failed the DME's plausibility check on the N54.",
  },
  "29F2": {
    title: "High-pressure fuel undershot",
    detail: "High-pressure fuel fell below the threshold the DME was watching.",
  },
  "2FBF": {
    title: "Fuel pressure too low on release",
    detail: "BMW's N54 bulletin describes fuel pressure too low when injection is released. It sits in the same high-pressure pump story as 29DC.",
  },
  "30FF": {
    title: "Charge-air pressure too low",
    detail:
      "Underboost. The N54 did not make the charge-air pressure it commanded. Wastegate wear, a split charge pipe, and the boost control path are the usual shape of this code. An N52 does not set a turbo underboost code.",
  },
  "30FE": {
    title: "Charge-air pressure too high",
    detail: "Overboost. Manifold pressure exceeded what the N54 DME allowed.",
  },
  "3100": {
    title: "Boost control deactivated",
    detail:
      "The DME turned boost control off. On the N54 this is often stored beside a VANOS or charge-air fault, as a consequence, not as a separate part number.",
  },
};

export function describeSae(code: string): { title: string; detail: string; known: boolean } {
  const c = code.toUpperCase();
  const hit = SAE_TEXT[c];
  if (hit) return { ...hit, known: true };
  if (c.length !== 5) {
    return { title: "Unrecognized code", detail: "This does not look like a 5-character OBD code.", known: false };
  }
  let kind = "powertrain";
  if (c[0] === "C") kind = "chassis";
  if (c[0] === "B") kind = "body";
  if (c[0] === "U") kind = "network";
  const scope = c[1] === "0" || c[1] === "2" ? "a standard" : "a manufacturer-specific";
  return {
    title: "No local write-up",
    detail: `${c} is ${scope} ${kind} code. The number is decoded. A plain-language note for it is not in the offline list, so nothing here invents a cause. Not sure beyond that.`,
    known: false,
  };
}

export function describeBmw(code: string): { title: string; detail: string; known: boolean } {
  const c = code.toUpperCase();
  const hit = BMW_TEXT[c];
  if (hit) return { ...hit, known: true };
  return {
    title: "BMW fault memory",
    detail: `${c} is in the DME's own fault memory. There is no sentence for it in the offline list — not sure of a specific cause. The code can still be named on this car's profile later.`,
    known: false,
  };
}

export function engineNote(code: string, engine: string): string {
  switch (code.toUpperCase()) {
    case "P0128":
      if (engine === "N52") {
        return "On this N52, a cool-running thermostat is the usual reason. Compare it with the coolant samples this car has learned.";
      }
      break;
    case "P0299":
    case "30FF":
    case "30FE":
    case "3100":
      if (engine === "N54") {
        return "This is a turbocharged N54 complaint. Manifold pressure on this car is the live number that sits next to it.";
      }
      if (engine === "N52") {
        return "This code is about boost. An N52 does not have turbos, so confirm you are on the engine you think you are on.";
      }
      break;
    case "P0301":
    case "P0302":
    case "P0303":
    case "P0304":
    case "P0305":
    case "P0306":
    case "29CC":
    case "29CD":
    case "29CE":
    case "29CF":
    case "29D0":
    case "29D1":
    case "29D2":
      if (engine === "N54") {
        return "On the N54, misfires often travel with the high-pressure injectors or the high-pressure pump, especially on a cold start.";
      }
      if (engine === "N52") {
        return "On the N52, a single-cylinder misfire is more often ignition or a mixture problem on that cylinder than a high-pressure pump, because this engine is port-injected.";
      }
      break;
    case "2A82":
    case "2A87":
      return "Both the N52 and the N54 use oil-pressure VANOS. Cold oil and a fresh code belong together in the note.";
    case "P0171":
    case "P0174":
    case "P2187":
    case "P2189":
      if (engine === "N52") {
        return "On the N52 a lean code is often unmetered air: the intake boot, the valve cover crankcase vent, or a boot clamp.";
      }
      break;
  }
  return "";
}

export const EDUCATIONAL = {
  sa2: "SA2 is BMW's name for a security-access level used before some workshop writes. In plain terms it is a seed-and-key challenge between the tester and the DME. MSV Bench will not calculate a key or walk through unlocking from this assistant — any security step stays a manual action you start yourself in the existing Cable / Flash / Read panels.",
  security:
    "Security access is the DME's lock that must be opened before certain programming or coding writes. The DME sends a seed; a valid key response unlocks a session. This assistant only explains the idea. It does not compute keys, send 0x27, or unlock anything.",
  seed: "A seed is a random (or session) challenge the DME returns when security access is requested. A matching key answer is required to unlock. Asking what a seed is is fine here. Asking this assistant to compute or obtain the key for a seed is refused — use the existing panels if you choose to unlock yourself.",
};
