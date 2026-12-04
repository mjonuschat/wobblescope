import { InfoHint } from "@/components/InfoHint";
import { Label } from "@mjonuschat/ui-kit/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@mjonuschat/ui-kit/ui/select";

import { MAX_FREQUENCIES } from "./maxFrequency";

const items = MAX_FREQUENCIES.map((hz) => ({ value: String(hz), label: `${hz} Hz` }));

export function MaxFrequencyPicker({ value, onChange }: { value: number; onChange: (hz: number) => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex items-center gap-1">
        <Label htmlFor="vibrations-max-frequency">Frequency range</Label>
        <InfoHint label="Frequency range">
          The highest frequency the profile analyses. Vibration above it is left out.
        </InfoHint>
      </span>
      <Select
        items={items}
        value={String(value)}
        onValueChange={(next) => {
          const hz = MAX_FREQUENCIES.find((f) => String(f) === next);
          if (hz !== undefined) onChange(hz);
        }}
      >
        <SelectTrigger id="vibrations-max-frequency" size="default" className="min-w-32">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value} label={item.label}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
