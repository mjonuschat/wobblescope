import { readdirSync, statSync } from "node:fs";
import path from "node:path";

/** Every file under `dir` whose name matches `accept`, without descending into directories named in `skipDirs`. */
export function sources(dir: string, skipDirs: ReadonlySet<string>, accept: (name: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return skipDirs.has(name) ? [] : sources(full, skipDirs, accept);
    return accept(name) ? [full] : [];
  });
}
