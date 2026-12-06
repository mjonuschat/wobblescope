import { chartThemeFrom, type ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import brandCss from "@/brand.css?raw";
import tokensCss from "@mjonuschat/ui-kit/tokens.css?raw";

/** Every `:root { … }` custom property of `css`, by name. */
function rootDeclarations(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, body] of css.matchAll(/:root\s*\{([^}]*)\}/g)) {
    for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[name] = value.trim();
  }
  return out;
}

/** Brand first, as ui-kit's `test/tokens.ts` loads it, so `--chart-1` resolves to `--brand-ink`. */
const LIGHT_TOKENS: Record<string, string> = { ...rootDeclarations(brandCss), ...rootDeclarations(tokensCss) };

/** A token's light value, following `var(--x)` chains up to 5 deep. */
function resolve(token: string): string {
  let value = LIGHT_TOKENS[token];
  for (let i = 0; i < 5 && value?.startsWith("var("); i++) value = LIGHT_TOKENS[value.slice(4, -1)];
  return value ?? "";
}

/**
 * The light design tokens' chart theme, read once from the kit's and the app's `:root` blocks
 * and independent of the page's `dark` class, so a report looks the same in either app theme.
 */
export function lightChartTheme(): ChartTheme {
  return chartThemeFrom(resolve);
}
