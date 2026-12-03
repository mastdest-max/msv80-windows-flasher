// Dev-only ESM resolver hook for the standalone `node --experimental-strip-types`
// verification scripts. The app's source uses extensionless relative imports
// (resolved by Vite/TanStack at build time); Node's type-stripping loader does
// not do that resolution, so this hook appends ".ts" to a relative specifier
// when the corresponding .ts file exists. Bare specifiers (node:*, @tanstack/*)
// and already-extensioned paths pass straight through.
//
// Usage: node --experimental-strip-types --loader ./scripts/ts-ext-loader.mjs <script.ts>
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function resolve(specifier, context, next) {
  if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    !/\.(ts|mts|cts|tsx|js|mjs|cjs|jsx|json)$/.test(specifier)
  ) {
    const candidate = new URL(specifier + ".ts", context.parentURL);
    try {
      if (existsSync(fileURLToPath(candidate))) {
        return next(specifier + ".ts", context);
      }
    } catch {
      /* fall through to default resolution */
    }
  }
  return next(specifier, context);
}
