/**
 * The 27 Unicode code points cp1252 (WinAnsi) maps into the byte range 0x80-0x9F, outside the
 * ASCII and Latin-1 ranges it otherwise shares with Unicode.
 */
const CP1252_EXTRAS = new Set([
  "\u20AC", // €
  "\u201A", // ‚
  "\u0192", // ƒ
  "\u201E", // „
  "\u2026", // …
  "\u2020", // †
  "\u2021", // ‡
  "\u02C6", // ˆ
  "\u2030", // ‰
  "\u0160", // Š
  "\u2039", // ‹
  "\u0152", // Œ
  "\u017D", // Ž
  "\u2018", // ‘
  "\u2019", // ’
  "\u201C", // “
  "\u201D", // ”
  "\u2022", // •
  "\u2013", // –
  "\u2014", // —
  "\u02DC", // ˜
  "\u2122", // ™
  "\u0161", // š
  "\u203A", // ›
  "\u0153", // œ
  "\u017E", // ž
  "\u0178", // Ÿ
]);

/** A handful of common symbols with an obvious ASCII reading, folded before the cp1252 check. */
const DIRECT_MAP = new Map<string, string>([
  ["\u2192", "->"], // →
  ["\u2190", "<-"], // ←
  ["\u2264", "<="], // ≤
  ["\u2265", ">="], // ≥
  ["\u2212", "-"], // − (minus sign)
]);

/** Marks that NFKD decomposition splits accented letters into, stripped to recover the base letter. */
const COMBINING_MARKS = /[\u0300-\u036f]/g;

function isCp1252(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  if (code <= 0x7f) return true;
  if (code >= 0xa0 && code <= 0xff) return true;
  return CP1252_EXTRAS.has(char);
}

/**
 * `text`, with every character jsPDF's built-in fonts (cp1252/WinAnsi) cannot encode replaced:
 * a few common symbols get an ASCII reading, an accented letter outside cp1252 folds to its base
 * letter when that is encodable, and anything else becomes `?`. One unmappable character would
 * otherwise make jsPDF re-encode the whole string as UCS-2, corrupting it entirely.
 */
export function toWinAnsi(text: string): string {
  let result = "";
  for (const char of text) {
    const mapped = DIRECT_MAP.get(char);
    if (mapped !== undefined) {
      result += mapped;
      continue;
    }
    if (isCp1252(char)) {
      result += char;
      continue;
    }
    const base = char.normalize("NFKD").replace(COMBINING_MARKS, "");
    if (base.length > 0 && [...base].every(isCp1252)) {
      result += base;
      continue;
    }
    result += "?";
  }
  return result;
}
