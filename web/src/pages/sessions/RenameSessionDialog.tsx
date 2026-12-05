import { type FormEvent, useState } from "react";

import { Button } from "@mjonuschat/ui-kit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@mjonuschat/ui-kit/ui/dialog";
import { Input } from "@mjonuschat/ui-kit/ui/input";
import { Label } from "@mjonuschat/ui-kit/ui/label";
import { useRenameSession } from "@/lib/api/queries";
import type { Summary } from "@/lib/generated/Summary";

const MAX_NAME_LENGTH = 80;

interface Props {
  /** The session to rename, or null while the dialog is closed. */
  session: Summary | null;
  onClose: () => void;
}

export function RenameSessionDialog({ session, onClose }: Props) {
  const rename = useRenameSession();
  const current = session?.name ?? "";
  const [name, setName] = useState(current);

  const close = () => {
    rename.reset();
    onClose();
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (session) rename.mutate({ id: session.id, name: name === "" ? null : name }, { onSuccess: close });
  }

  return (
    <Dialog open={session !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Rename session {session?.id}</DialogTitle>
            <DialogDescription>Leave empty to show the session id</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="rename-session-name">Name</Label>
            <Input
              id="rename-session-name"
              value={name}
              maxLength={MAX_NAME_LENGTH}
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {rename.isError && (
            <p role="alert" className="text-sm text-destructive">
              {rename.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={rename.isPending || name === current}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
