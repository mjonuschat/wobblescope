import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Profile } from "@/lib/generated/Profile";
import type { Selection } from "@/lib/generated/Selection";
import type { SourceChoice } from "@/lib/generated/SourceChoice";

import { PROFILES } from "./selectionStore";

const PROFILE_LABELS: Record<Profile, string> = {
  balanced: "Balanced",
  performance: "Performance",
  rethonance: "Rethonance",
};

interface Props {
  profile: Profile;
  choice: SourceChoice;
  /** The chips the session offers, by name. */
  chips: string[];
  /** Names the chip behind Best Y once there is one. */
  selection: Selection | null;
  onProfile: (profile: Profile) => void;
  onChoice: (choice: SourceChoice) => void;
  disabled?: boolean;
  /** True when the selection could not be computed. */
  selectionFailed?: boolean;
}

/** A choice as the value of a select item. */
function itemValue(choice: SourceChoice): string {
  return typeof choice === "string" ? choice : `chip:${choice.chip}`;
}

function choiceOf(value: string): SourceChoice {
  return value === "combined" || value === "best_y" ? value : { chip: value.slice("chip:".length) };
}

/** Profile as a segmented group, then Chip as a select. */
export function SelectionControls({
  profile,
  choice,
  chips,
  selection,
  onProfile,
  onChoice,
  disabled,
  selectionFailed,
}: Props) {
  const bestY = selection?.best_y ? `Best Y (${selection.best_y})` : "Best Y";
  const items = [
    { value: "combined", label: "Combined" },
    { value: "best_y", label: bestY },
    ...chips.map((chip) => ({ value: itemValue({ chip }), label: chip })),
  ];
  // A stored chip the session does not offer stays selected, so the choice is never changed silently.
  if (typeof choice === "object" && !chips.includes(choice.chip)) {
    items.push({ value: itemValue(choice), label: `${choice.chip} (unavailable)` });
  }
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div className="flex items-center gap-2">
        <span id="selection-profile" className="text-sm text-muted-foreground">
          Profile
        </span>
        <ToggleGroup
          aria-labelledby="selection-profile"
          variant="outline"
          spacing={0}
          value={[profile]}
          disabled={disabled}
          onValueChange={(next) => {
            const picked = PROFILES.find((p) => next.includes(p) && p !== profile);
            if (picked) onProfile(picked);
          }}
        >
          {PROFILES.map((p) => (
            <ToggleGroupItem key={p} value={p}>
              {PROFILE_LABELS[p]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex items-center gap-2">
        <Label htmlFor="selection-chip">Chip</Label>
        <Select
          items={items}
          value={itemValue(choice)}
          disabled={disabled}
          onValueChange={(value) => {
            if (value !== null) onChoice(choiceOf(value));
          }}
        >
          <SelectTrigger id="selection-chip" size="default" className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {selectionFailed && (
        <p role="alert" className="text-sm text-destructive">
          Could not compute the recommendation.
        </p>
      )}
    </div>
  );
}
