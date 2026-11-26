import type { Selection } from "@/lib/generated/Selection";

/**
 * The chips whose data supplies the recommendation: every contributor for Combined, the chip Best
 * Y chose, or the chosen chip when an axis has a pick from it.
 */
export function recommendedChips(selection: Selection | null): string[] {
  if (selection === null) return [];
  const { choice, axes, best_y } = selection;
  if (choice === "combined") return [...new Set(axes.flatMap((a) => a.contributors))];
  if (choice === "best_y") return best_y === null ? [] : [best_y];
  return axes.some((a) => a.chip === choice.chip && a.pick !== null) ? [choice.chip] : [];
}

export function SuppliesRecommendation() {
  return (
    <>
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
      <span className="sr-only">Supplies the recommendation </span>
    </>
  );
}
