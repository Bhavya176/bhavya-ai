import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FolderPlus, FolderEdit } from "lucide-react";
import type { Folder } from "@/lib/types";

interface FolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folderToEdit?: Folder | null;
  onSave: (name: string, emoji: string) => void;
}

const EMOJI_OPTIONS = ["📁", "🚀", "💻", "💼", "🔬", "🎨", "📝", "📚", "⚡", "🌐", "🧠", "🎯"];

export function FolderDialog({
  open,
  onOpenChange,
  folderToEdit,
  onSave,
}: FolderDialogProps) {
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("📁");

  useEffect(() => {
    if (folderToEdit) {
      setName(folderToEdit.name);
      setEmoji(folderToEdit.emoji || "📁");
    } else {
      setName("");
      setEmoji("📁");
    }
  }, [folderToEdit, open]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave(name.trim(), emoji);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {folderToEdit ? (
              <>
                <FolderEdit className="h-5 w-5 text-primary" />
                <span>Rename Folder</span>
              </>
            ) : (
              <>
                <FolderPlus className="h-5 w-5 text-primary" />
                <span>New Project Folder</span>
              </>
            )}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 pt-2">
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">Select Icon</label>
            <div className="flex flex-wrap gap-1.5">
              {EMOJI_OPTIONS.map((e) => (
                <button
                  type="button"
                  key={e}
                  onClick={() => setEmoji(e)}
                  className={`h-9 w-9 rounded-lg text-lg flex items-center justify-center transition-all ${
                    emoji === e
                      ? "bg-primary text-primary-foreground ring-2 ring-primary ring-offset-2 ring-offset-background scale-105"
                      : "bg-muted/60 hover:bg-muted"
                  }`}
                >
                  {e}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">Folder Name</label>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. React Native Project, Research, Marketing"
              className="h-10"
            />
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              {folderToEdit ? "Save Changes" : "Create Folder"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
