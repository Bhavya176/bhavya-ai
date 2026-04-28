import { useState } from "react";
import { Plus, Trash2, Pencil, Check, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { usePromptsStore } from "@/lib/promptsStore";
import type { SavedPrompt } from "@/lib/types";

interface PromptsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);

export function PromptsDialog({ open, onOpenChange }: PromptsDialogProps) {
  const { prompts, addPrompt, updatePrompt, deletePrompt } = usePromptsStore();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Omit<SavedPrompt, "id">>({
    name: "",
    slug: "",
    body: "",
  });
  const [creating, setCreating] = useState(false);
  const [newDraft, setNewDraft] = useState({ name: "", body: "" });

  const startEdit = (p: SavedPrompt) => {
    setEditingId(p.id);
    setDraft({ name: p.name, slug: p.slug, body: p.body });
  };

  const saveEdit = () => {
    if (!editingId) return;
    updatePrompt(editingId, {
      name: draft.name.trim() || "Untitled",
      slug: slugify(draft.slug || draft.name) || "prompt",
      body: draft.body,
    });
    setEditingId(null);
  };

  const createNew = () => {
    if (!newDraft.name.trim()) return;
    addPrompt({
      name: newDraft.name.trim(),
      slug: slugify(newDraft.name) || "prompt",
      body: newDraft.body,
    });
    setNewDraft({ name: "", body: "" });
    setCreating(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Prompt library</DialogTitle>
          <DialogDescription>
            Saved prompts can be triggered in chat with <code>/slug</code>.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {prompts.length === 0 && !creating && (
            <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No prompts yet.
            </p>
          )}

          {prompts.map((p) =>
            editingId === p.id ? (
              <div key={p.id} className="rounded-lg border border-border bg-card p-3 space-y-2">
                <div className="flex gap-2">
                  <Input
                    placeholder="Name"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                  <Input
                    placeholder="slug"
                    value={draft.slug}
                    onChange={(e) =>
                      setDraft({ ...draft, slug: slugify(e.target.value) })
                    }
                    className="max-w-[160px]"
                  />
                </div>
                <Textarea
                  placeholder="Prompt body…"
                  rows={4}
                  value={draft.body}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                    <X className="mr-1 h-3.5 w-3.5" /> Cancel
                  </Button>
                  <Button size="sm" onClick={saveEdit}>
                    <Check className="mr-1 h-3.5 w-3.5" /> Save
                  </Button>
                </div>
              </div>
            ) : (
              <div
                key={p.id}
                className="group flex items-start gap-3 rounded-lg border border-border bg-card p-3"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="font-medium">{p.name}</span>
                    <code className="text-xs text-muted-foreground">/{p.slug}</code>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    {p.body}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    onClick={() => startEdit(p)}
                    title="Edit"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-destructive hover:text-destructive"
                    onClick={() => deletePrompt(p.id)}
                    title="Delete"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ),
          )}

          {creating ? (
            <div className="rounded-lg border border-border bg-card p-3 space-y-2">
              <Input
                placeholder="Name (e.g. Summarize)"
                value={newDraft.name}
                onChange={(e) => setNewDraft({ ...newDraft, name: e.target.value })}
              />
              <Textarea
                placeholder="Prompt body…"
                rows={4}
                value={newDraft.body}
                onChange={(e) => setNewDraft({ ...newDraft, body: e.target.value })}
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={createNew}>
                  Create
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="outline"
              className="w-full justify-center gap-2"
              onClick={() => setCreating(true)}
            >
              <Plus className="h-4 w-4" /> New prompt
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
