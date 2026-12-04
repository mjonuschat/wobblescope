import type { ComponentProps } from "react";

import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@mjonuschat/ui-kit/ui/input-group";

interface Props extends Omit<ComponentProps<"input">, "type"> {
  unit: string;
}

export function UnitInput({ unit, className, ...props }: Props) {
  return (
    <InputGroup className={className}>
      <InputGroupInput type="number" step="any" inputMode="decimal" {...props} />
      {unit && (
        <InputGroupAddon align="inline-end">
          <InputGroupText className="text-xs">{unit}</InputGroupText>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
