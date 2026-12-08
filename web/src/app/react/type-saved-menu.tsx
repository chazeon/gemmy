// The saved type maps of the type map card: a "Saved" dropdown with one submenu per map (Use fills the card's box with the
// map's list, Rename opens a dialog, Delete removes the map), then "Export file…", which downloads the presets file. The
// card shows the menu only when a saved map exists.

import { ChevronDownIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "@/app/react/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/app/react/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/app/react/ui/dropdown-menu";
import { Input } from "@/app/react/ui/input";
import { deleteStoredPreset, downloadPresets, renameStoredPreset } from "@/app/tab/type-preset-store";
import { presetKey } from "@/app/tab/type-presets";
import { type TypePreset } from "@/core/model/trajectory";

// The dialog that renames one saved map. It is drawn only while a map is being renamed, so its draft starts from the name.
function RenameDialog({ preset, onClose }: { preset: TypePreset; onClose: () => void }) {
  const [draft, setDraft] = useState(preset.name);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim() === "") return;
    renameStoredPreset(presetKey(preset), draft.trim());
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form className="grid gap-4" onSubmit={save}>
          <DialogHeader>
            <DialogTitle>Rename the type map</DialogTitle>
            <DialogDescription>{preset.name} is the name it is listed under in the Saved menu.</DialogDescription>
          </DialogHeader>
          <Input aria-label="New name" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <DialogFooter>
            <Button type="submit" disabled={draft.trim() === ""}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SavedMenu({ presets, onUse }: { presets: TypePreset[]; onUse: (preset: TypePreset) => void }) {
  const [renaming, setRenaming] = useState<TypePreset | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" data-testid="type-saved">
            Saved
            <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {presets.map((preset) => (
            <DropdownMenuSub key={presetKey(preset)}>
              <DropdownMenuSubTrigger>{preset.name}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem onSelect={() => onUse(preset)}>Use</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setRenaming(preset)}>Rename</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => deleteStoredPreset(presetKey(preset))}>Delete</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => downloadPresets()}>Export file…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {renaming !== null && <RenameDialog preset={renaming} onClose={() => setRenaming(null)} />}
    </>
  );
}
