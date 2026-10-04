import { useState } from "react";
import { Trash2, Plus, Brain } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useMemoryStore } from "@/lib/memoryStore";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MemoryDialog({ open, onOpenChange }: Props) {
  const { facts, addFact, removeFact, enabled, setEnabled, clear } = useMemoryStore();
  const [draft, setDraft] = useState("");

  const commit = () => {
    if (!draft.trim()) return;
    addFact(draft);
    setDraft("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Brain className="h-4 w-4" />
            Persistent memory
          </DialogTitle>
          <DialogDescription>
            Facts the assistant should remember across every chat — like your role, preferences, or
            tools you use.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div>
            <Label className="text-sm">Use memory in every chat</Label>
            <p className="text-xs text-muted-foreground">
              Injected silently into the system prompt.
            </p>
          </div>
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </div>

        <div className="flex gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="e.g. I'm a senior React + TypeScript dev"
            onKeyDown={(e) => e.key === "Enter" && commit()}
          />
          <Button onClick={commit} size="icon" title="Add">
            <Plus className="h-4 w-4" />
          </Button>
        </div>

        <div className="max-h-72 space-y-1.5 overflow-y-auto">
          {facts.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              No memories yet. Add one above, or type <code>/remember something</code> in chat.
            </p>
          ) : (
            facts.map((f) => (
              <div
                key={f.id}
                className="group flex items-start gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-sm"
              >
                <span className="flex-1 whitespace-pre-wrap break-words">{f.text}</span>
                <button
                  onClick={() => removeFact(f.id)}
                  className="opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                  title="Remove"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        {facts.length > 0 && (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={clear}
              className="text-xs text-muted-foreground"
            >
              Clear all
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
