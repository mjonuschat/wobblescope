import { type FormEvent, type ReactNode, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  /** What the name field holds each time the dialog opens. */
  defaultName?: string;
  /** The label of the submit button while it is idle. */
  submitLabel: string;
  pending: boolean;
  /** The message of a failed submit, when there is one. */
  error: string | null;
  /** Called with the name as typed; an empty name means no label. */
  onSubmit: (name: string) => void;
}

/** The dialog that asks for a result's name before it is written. */
export function ResultNameDialog({
  open,
  onOpenChange,
  title,
  description,
  defaultName = "",
  submitLabel,
  pending,
  error,
  onSubmit,
}: Props) {
  const [name, setName] = useState(defaultName);

  useEffect(() => {
    if (!open) setName(defaultName);
  }, [open, defaultName]);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(name.trim());
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="save-result-name">Name</Label>
            <Input
              id="save-result-name"
              value={name}
              placeholder="Optional, such as after belt swap"
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {error !== null && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
