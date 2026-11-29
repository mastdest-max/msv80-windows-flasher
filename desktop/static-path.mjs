import { isAbsolute, join, normalize, relative, sep } from "node:path";

/**
 * Resolve a URL pathname to a file under distDir.
 * Rejects bad percent-encoding, NUL bytes, and path traversal.
 *
 * @param {string} distDir absolute path to the static root
 * @param {string} pathname URL pathname (may be encoded)
 * @returns {{ok: true, file: string} | {ok: false, status: 400 | 404}}
 */
export function resolveStaticPath(distDir, pathname) {
  if (typeof pathname !== "string" || pathname.includes("\0")) {
    return { ok: false, status: 400 };
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { ok: false, status: 400 };
  }

  if (decoded.includes("\0")) {
    return { ok: false, status: 400 };
  }

  // Reject explicit traversal segments before normalize can paper over them.
  if (/(^|[\\/])\.\.([\\/]|$)/.test(decoded.replace(/\\/g, "/"))) {
    return { ok: false, status: 404 };
  }

  const cleaned = normalize(decoded.replace(/\\/g, "/"));
  const wanted = cleaned === "/" || cleaned === "" ? "index.html" : cleaned.replace(/^[/\\]+/, "");
  if (!wanted || wanted.includes("\0") || wanted.split(/[/\\]/).includes("..")) {
    return { ok: false, status: 404 };
  }

  const file = join(distDir, wanted);
  if (isAbsolute(wanted)) {
    return { ok: false, status: 404 };
  }

  const rel = relative(distDir, file);
  if (!rel || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) {
    return { ok: false, status: 404 };
  }

  // Containment via dist + sep (not startsWith(dist), which matches dist-evil).
  const root = distDir.endsWith(sep) ? distDir : distDir + sep;
  if (!file.startsWith(root)) {
    return { ok: false, status: 404 };
  }

  return { ok: true, file };
}
