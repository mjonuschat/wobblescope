import { readFileSync } from "node:fs";
import path from "node:path";

const tokensCss = readFileSync(path.resolve(import.meta.dirname, "../tokens.css"), "utf8");

function declarations(css: string, selector: ":root" | ".dark"): Record<string, string> {
  const out: Record<string, string> = {};
  const blocks = css.matchAll(/(:root|\.dark)\s*\{([^}]*)\}/g);
  for (const [, sel, body] of blocks) {
    if (sel !== selector) continue;
    for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[name] = value.trim();
  }
  return out;
}

export interface Tokens {
  light: Record<string, string>;
  dark: Record<string, string>;
}

/** Reads the kit's tokens.css together with a host's brand CSS (the accent variables). */
export function loadTokens(brandCss: string): Tokens {
  const css = `${brandCss}\n${tokensCss}`;
  const light = declarations(css, ":root");
  return { light, dark: { ...light, ...declarations(css, ".dark") } };
}

export function resolve(vars: Record<string, string>, name: string): string {
  let value = vars[name];
  for (let i = 0; i < 5 && value?.startsWith("var("); i++) value = vars[value.slice(4, -1)];
  if (!value) throw new Error(`no value for ${name}`);
  return value;
}

/** The sample accent in brand.fixture.css, for the kit's own tests. */
export function readBrandFixture(): string {
  return readFileSync(path.resolve(import.meta.dirname, "brand.fixture.css"), "utf8");
}
