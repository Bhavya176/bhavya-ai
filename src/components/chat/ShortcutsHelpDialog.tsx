import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Keyboard } from "lucide-react";

interface ShortcutsHelpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const SHORTCUTS = [
  { keys: ["⌘ / Ctrl", "K"], label: "Open Command Palette / Search Models & Chats" },
  { keys: ["⌘ / Ctrl", "Shift", "O"], label: "Create a New Chat" },
  { keys: ["⌘ / Ctrl", "Shift", "S"], label: "Toggle Sidebar" },
  { keys: ["⌘ / Ctrl", "/"], label: "Open Keyboard Shortcuts Help" },
  { keys: ["Enter"], label: "Send message" },
  { keys: ["Shift", "Enter"], label: "Insert newline in chat input" },
  { keys: ["Esc"], label: "Close dialogs / Cancel stream" },
];

export function ShortcutsHelpDialog({ open, onOpenChange }: ShortcutsHelpDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Keyboard className="h-5 w-5 text-primary" />
            <span>Keyboard Shortcuts</span>
          </DialogTitle>
          <DialogDescription>
            Boost your productivity with quick keyboard navigation.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-2 divide-y divide-border/60">
          {SHORTCUTS.map((s, idx) => (
            <div key={idx} className="flex items-center justify-between py-2.5 text-xs">
              <span className="text-muted-foreground">{s.label}</span>
              <div className="flex items-center gap-1">
                {s.keys.map((k, i) => (
                  <kbd
                    key={i}
                    className="rounded border border-border bg-muted/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground shadow-xs"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
