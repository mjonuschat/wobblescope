import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Profile } from "@/lib/generated/Profile";
import type { Selection } from "@/lib/generated/Selection";
import type { SourceChoice } from "@/lib/generated/SourceChoice";

import { PROFILES } from "./selectionStore";

export const PROFILE_LABELS: Record<Profile, string> = {
  balanced: "Balanced",
  performance: "Performance",
  rethonance: "Rethonance",
};

const PROFILE_DESCRIPTIONS: Record<Profile, string> = {
  balanced: "Lowest vibrations and smoothing",
  performance: "Highest acceleration under 5% vibrations",
  rethonance: "Least vibrations, never ZV",
};

interface Props {
  profile: Profile;
  choice: SourceChoice;
  chips: string[];
  /** Names the chip behind Best Y once there is one. */
  selection: Selection | null;
  onProfile: (profile: Profile) => void;
  onChoice: (choice: SourceChoice) => void;
  disabled?: boolean;
}

function itemValue(choice: SourceChoice): string {
  return typeof choice === "string" ? choice : `chip:${choice.chip}`;
}

function choiceOf(value: string): SourceChoice {
  return value === "combined" || value === "best_y" ? value : { chip: value.slice("chip:".length) };
}

export function SelectionControls({ profile, choice, chips, selection, onProfile, onChoice, disabled }: Props) {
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
  const profileItems = PROFILES.map((p) => ({ value: p, label: PROFILE_LABELS[p] }));
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex items-center gap-3">
        <Label htmlFor="selection-profile">Profile</Label>
        <Select
          items={profileItems}
          value={profile}
          disabled={disabled}
          onValueChange={(value) => {
            const picked = PROFILES.find((p) => p === value);
            if (picked && picked !== profile) onProfile(picked);
          }}
        >
          <SelectTrigger id="selection-profile" size="default" className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} className="min-w-72">
            {profileItems.map((item) => (
              <SelectItem key={item.value} value={item.value} label={item.label}>
                <span className="flex flex-col">
                  <span>{item.label}</span>
                  <span className="text-xs text-muted-foreground">{PROFILE_DESCRIPTIONS[item.value]}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-3">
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
    </div>
  );
}
