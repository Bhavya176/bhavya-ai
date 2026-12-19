// Per-conversation settings: system prompt, temperature, max tokens.

import { useEffect, useRef, useState } from "react";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { useChatStore } from "@/lib/chatStore";
import { useSettingsStore } from "@/lib/settingsStore";
import { REASONING_EFFORT_LABELS, type ReasoningEffort } from "@/lib/reasoningControl";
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
  const {
    setSystemPrompt,
    setTemperature,
    setMaxTokens,
    setReasoningEffort,
    setResponseFormatJson,
  } = useChatStore();
  const defaultSystemPrompt = useSettingsStore((s) => s.defaultSystemPrompt);
  const defaultTemperature = useSettingsStore((s) => s.defaultTemperature);
  const defaultMaxTokens = useSettingsStore((s) => s.defaultMaxTokens);
  const defaultReasoningEffort = useSettingsStore((s) => s.defaultReasoningEffort);

  const [prompt, setPrompt] = useState("");
  const [temp, setTemp] = useState(0.7);
  const [maxTok, setMaxTok] = useState(0);
  const [effort, setEffort] = useState<ReasoningEffort>("default");
  const [jsonMode, setJsonMode] = useState(false);

  const convId = conversation?.id;
  const prevKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !conversation) {
      prevKeyRef.current = null;
      return;
    }
    const nextKey = `${conversation.id}`;
    if (prevKeyRef.current === nextKey) return;
    prevKeyRef.current = nextKey;
    setPrompt(conversation.systemPrompt ?? defaultSystemPrompt ?? "");
    setTemp(conversation.temperature ?? defaultTemperature ?? 0.7);
    setMaxTok(conversation.maxTokens ?? defaultMaxTokens ?? 0);
    setEffort(conversation.reasoningEffort ?? defaultReasoningEffort ?? "default");
    setJsonMode(Boolean(conversation.responseFormatJson));
  }, [
    open,
    convId,
    conversation,
    defaultSystemPrompt,
    defaultTemperature,
    defaultMaxTokens,
    defaultReasoningEffort,
  ]);

  const save = () => {
    if (!conversation) return;
    setSystemPrompt(conversation.id, prompt);
    setTemperature(conversation.id, temp);
    setMaxTokens(conversation.id, maxTok);
    setReasoningEffort(conversation.id, effort);
    setResponseFormatJson(conversation.id, jsonMode);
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
              <span className="text-xs text-muted-foreground tabular-nums">{temp.toFixed(2)}</span>
            </div>
            <Slider
              value={[temp]}
              min={0}
              max={2}
              step={0.05}
              onValueChange={(v) => setTemp(v[0])}
            />
            <p className="text-xs text-muted-foreground">Lower = focused. Higher = creative.</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-sm">Max output tokens</Label>
              <span className="text-xs text-muted-foreground tabular-nums">
                {maxTok === 0 ? "Auto" : maxTok}
              </span>
            </div>
            <Slider
              value={[maxTok]}
              min={0}
              max={16000}
              step={200}
              onValueChange={(v) => setMaxTok(v[0])}
            />
            <p className="text-xs text-muted-foreground">
              0 = smart per-model default (16K for Gemini, 8K for OpenRouter/NVIDIA/Gemma).
            </p>
          </div>

          <div className="space-y-2">
            <Label className="text-sm">Reasoning effort / Gemini thinking budget</Label>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(REASONING_EFFORT_LABELS) as ReasoningEffort[]).map((key) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={effort === key ? "default" : "outline"}
                  onClick={() => setEffort(key)}
                  className="h-7 px-2.5 text-xs"
                >
                  {REASONING_EFFORT_LABELS[key]}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Automatically translates for Gemini 2.5 thinking budgets, Gemini 3/4, OpenRouter, and
              Groq reasoning models.
            </p>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 p-3">
            <div className="space-y-0.5 pr-3">
              <Label className="text-sm font-medium">Structured JSON Mode</Label>
              <p className="text-xs text-muted-foreground">
                Sends <code>response_format: {`{ type: "json_object" }`}</code> for strict valid
                JSON replies.
              </p>
            </div>
            <Switch checked={jsonMode} onCheckedChange={setJsonMode} />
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
