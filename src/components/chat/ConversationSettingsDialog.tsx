// Per-conversation settings: system prompt, temperature, max tokens.

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { useChatStore } from "@/lib/chatStore";
import { useSettingsStore } from "@/lib/settingsStore";
import type { Conversation } from "@/lib/types";

interface ConversationSettingsDialogProps {
  conversation: Conversation | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function ConversationSettingsDialog({
  conversation,
  open,
  onOpenChange,
}: ConversationSettingsDialogProps) {
  const { setSystemPrompt, setTemperature, setMaxTokens } = useChatStore();
  const defaults = useSettingsStore();

  const [prompt, setPrompt] = useState("");
  const [temp, setTemp] = useState(0.7);
  const [maxTok, setMaxTok] = useState(0);

  useEffect(() => {
    if (!conversation || !open) return;
    setPrompt(conversation.systemPrompt ?? defaults.defaultSystemPrompt ?? "");
    setTemp(conversation.temperature ?? defaults.defaultTemperature ?? 0.7);
    setMaxTok(conversation.maxTokens ?? defaults.defaultMaxTokens ?? 0);
  }, [conversation, open, defaults]);

  const save = () => {
    if (!conversation) return;
    setSystemPrompt(conversation.id, prompt);
    setTemperature(conversation.id, temp);
    setMaxTokens(conversation.id, maxTok);
    toast.success("Conversation settings saved");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Conversation settings</DialogTitle>
          <DialogDescription>
            Tweak the system prompt, temperature, and max tokens for this chat only.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-2">
          <div className="space-y-2">
            <Label className="text-sm">System prompt</Label>
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. You are a senior TypeScript reviewer…"
              rows={4}
              className="resize-none text-sm"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-sm">Temperature</Label>
              <span className="text-xs text-muted-foreground tabular-nums">
                {temp.toFixed(2)}
              </span>
            </div>
            <Slider
              value={[temp]}
              min={0}
              max={2}
              step={0.05}
              onValueChange={(v) => setTemp(v[0])}
            />
            <p className="text-xs text-muted-foreground">
              Lower = focused. Higher = creative.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-sm">Max output tokens</Label>
              <span className="text-xs text-muted-foreground tabular-nums">
                {maxTok === 0 ? "Unlimited" : maxTok}
              </span>
            </div>
            <Slider
              value={[maxTok]}
              min={0}
              max={8000}
              step={100}
              onValueChange={(v) => setMaxTok(v[0])}
            />
            <p className="text-xs text-muted-foreground">0 = let the model decide.</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
