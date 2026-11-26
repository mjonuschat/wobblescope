import { CopyButton } from "./CopyButton";

/** Each line with the offset it starts at, which identifies it, and whether it is a `#` comment. */
function linesOf(text: string) {
  let offset = 0;
  return text.split("\n").map((line, index, all) => {
    // The line break stays inside each piece, so the text reads exactly as it was written.
    const piece = { offset, text: index < all.length - 1 ? `${line}\n` : line, comment: line.startsWith("#") };
    offset += line.length + 1;
    return piece;
  });
}

/** The config as printer.cfg will hold it: the settings in full, the `#` comment lines quieter. */
export function SnippetBlock({ text }: { text: string }) {
  return (
    <div className="overflow-hidden rounded-lg bg-muted">
      <div className="flex h-10 items-center justify-between border-b border-border/60 pr-1 pl-3">
        <span className="font-mono text-xs text-muted-foreground">printer.cfg</span>
        <CopyButton text={text} />
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-sm select-text">
        {linesOf(text).map((line) =>
          line.comment ? (
            <span key={line.offset} className="text-muted-foreground">
              {line.text}
            </span>
          ) : (
            line.text
          ),
        )}
      </pre>
    </div>
  );
}
