// Fails the build when the vibrations export chunk outgrows its budget.
//
// `vite build` code-splits the lazy `exportReport` import into
// `dist/assets/exportReport-*.js`. The browser downloads the chunk gzipped, so the budget is in
// gzipped bytes: the chunk, the files its `__vite__mapDeps` preload manifest lists (jsPDF and
// friends, which the chunk reaches through `import()` too late to follow statically), and every
// chunk those reach through static `import ... from` / `import` edges, summed after gzip (level 9).
// Runtime `import()` calls are not evaluated, so libraries those lazily load even later do not
// count; neither do the chunks of other lazy features, which this closure never reaches.
//
// The manifest also lists files the app shell already loads (the main entry chunk and its CSS).
// The main entry chunk is not counted: the shell loads it with or without the export. The small
// shared files stay counted conservatively instead of splitting shared bytes between chunks.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/** Gzipped bytes the export closure (and everything it statically pulls in) must stay within. */
export const LIMIT_BYTES = 250_000;

/**
 * The static `import ... from "./x.js"` and `import "./x.js"` targets in `code`. Dynamic
 * `import("./x.js")` and `import.meta` are not matches.
 */
export function staticImports(code) {
  const found = new Set();
  const pattern = /(?:^|[^$\w])import\s*(?:[\w${}*, \n]+?\s*from\s*)?["'](\.[^"']+)["']/g;
  let match = pattern.exec(code);
  while (match !== null) {
    found.add(match[1]);
    match = pattern.exec(code);
  }
  return [...found];
}

/** The files the chunk's `__vite__mapDeps` preload manifest lists, relative like `./x.js`. */
export function manifestDeps(code) {
  const manifest = /m\.f=\[([^\]]*)\]/.exec(code);
  if (!manifest) return [];
  return [...manifest[1].matchAll(/["'](\.[^"']+)["']/g)].map((match) => match[1]);
}

/** The one `exportReport-*.js` chunk in `names`, throwing when there is not exactly one. */
export function findEntry(names) {
  const entries = names.filter((name) => /^exportReport-[^.]+\.js$/.test(name));
  if (entries.length !== 1) {
    throw new Error(`expected one dist/assets/exportReport-*.js chunk, found ${entries.length}`);
  }
  return entries[0];
}

/** The basename of the `<script src>` chunk `dist/index.html` loads, or null without one. */
export function mainEntry(html) {
  const script = /<script[^>]+src="\.\/assets\/([^"]+)"/.exec(html);
  return script ? script[1] : null;
}

/**
 * `entry` plus its manifest files plus everything those reach through static imports (`files`
 * maps basename to code). The manifest is only read from `entry`: manifests of other chunks
 * belong to other lazy features.
 */
export function closure(entry, files) {
  const seen = [entry];
  const queue = [entry];
  while (queue.length > 0) {
    const name = queue.pop();
    const targets = [...staticImports(files.get(name))];
    if (name === entry) targets.push(...manifestDeps(files.get(name)));
    for (const target of targets) {
      const base = path.posix.basename(target);
      if (files.has(base) && !seen.includes(base)) {
        seen.push(base);
        queue.push(base);
      }
    }
  }
  return seen;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const assets = path.join(root, "dist", "assets");
  const names = readdirSync(assets);
  const entry = findEntry(names.filter((name) => name.endsWith(".js")));
  const files = new Map(
    names
      .filter((name) => name.endsWith(".js") || name.endsWith(".css"))
      .map((name) => [name, readFileSync(path.join(assets, name), "utf8")]),
  );
  const shell = mainEntry(readFileSync(path.join(root, "dist", "index.html"), "utf8"));
  const counted = closure(entry, files).filter((name) => name !== shell);
  let total = 0;
  for (const name of counted) {
    const bytes = gzipSync(files.get(name), { level: 9 }).length;
    console.log(`${name} ${bytes}`);
    total += bytes;
  }
  console.log(`total ${total} (limit ${LIMIT_BYTES})`);
  if (total > LIMIT_BYTES) {
    console.error(
      `export chunk too big: ${total} gzipped bytes exceed the ${LIMIT_BYTES} limit; ` +
        `split the export code or raise the limit`,
    );
    process.exit(1);
  }
}

const invokedAsScript = path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);
if (invokedAsScript) main();
