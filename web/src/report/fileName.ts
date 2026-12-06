/** Kept out of `exportReport.ts` so it is testable without pulling in jsPDF. */
export type ReportFormat = "png" | "pdf";

/** A file system safe stem: runs of characters other than letters, digits, `.`, `_` or `-` become one `-`. */
const UNSAFE_RUN = /[^\p{L}\p{N}._-]+/gu;
const DASH_EDGES = /^-+|-+$/g;
const TRAILING_DASH = /-+$/;
const MAX_STEM_LENGTH = 80;

function sanitizedStem(stem: string): string {
  const collapsed = stem.replace(UNSAFE_RUN, "-").replace(DASH_EDGES, "");
  const cut = collapsed.slice(0, MAX_STEM_LENGTH).replace(TRAILING_DASH, "");
  return cut === "" ? "report" : cut;
}

function isoDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `wobblescope-<stem>-<YYYY-MM-DD>.<format>`, with `stem` made safe and cut to 80 characters. */
export function reportFileName(stem: string, format: ReportFormat, date: Date): string {
  return `wobblescope-${sanitizedStem(stem)}-${isoDate(date)}.${format}`;
}
