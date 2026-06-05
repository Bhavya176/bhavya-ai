// Global settings dialog: API keys for OpenRouter, Groq, NVIDIA + global defaults.
// Keys are stored in localStorage and forwarded per-request via header.

import { useState } from "react";
import { Eye, EyeOff, ExternalLink, Trash2, Check } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { useSettingsStore } from "@/lib/settingsStore";
import { PROVIDER_KEY_HELP, PROVIDER_LABELS, type Provider } from "@/lib/models";
import { ThemePicker } from "./ThemePicker";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

const KEY_PROVIDERS: Provider[] = ["gemini", "openrouter", "groq", "nvidia", "ollama"];

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            Manage API keys and default chat behavior. Keys are stored only in your browser.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="keys" className="mt-2">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="keys">API Keys</TabsTrigger>
            <TabsTrigger value="defaults">Defaults</TabsTrigger>
            <TabsTrigger value="appearance">Appearance</TabsTrigger>
          </TabsList>

          <TabsContent value="keys" className="mt-4 space-y-5">
            <p className="text-xs text-muted-foreground">
              Lovable AI models work out of the box. Google Gemini, OpenRouter, Groq, NVIDIA, and
              Ollama models may need your own API key.
            </p>
            {KEY_PROVIDERS.map((p) => (
              <ApiKeyRow key={p} provider={p} />
            ))}
          </TabsContent>

          <TabsContent value="defaults" className="mt-4 space-y-5">
            <DefaultsPanel />
          </TabsContent>

          <TabsContent value="appearance" className="mt-4 space-y-3">
            <Label className="text-sm">Theme</Label>
            <ThemePicker />
            <p className="text-xs text-muted-foreground">
              Choose how Bhavya AI looks. AMOLED saves battery on OLED screens.
            </p>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function ApiKeyRow({ provider }: { provider: Provider }) {
  const stored = useSettingsStore((s) => s.apiKeys[provider]);
  const setApiKey = useSettingsStore((s) => s.setApiKey);
  const clearApiKey = useSettingsStore((s) => s.clearApiKey);
  const [value, setValue] = useState(stored ?? "");
  const [show, setShow] = useState(false);
  const help = PROVIDER_KEY_HELP[provider];
  const label = PROVIDER_LABELS[provider];

  const isSet = !!stored;
  const dirty = value !== (stored ?? "");

  const save = () => {
    if (!value.trim()) {
      toast.error("Please paste a key first");
      return;
    }
    setApiKey(provider, value.trim());
    toast.success(`${label} key saved`);
  };

  const remove = () => {
    clearApiKey(provider);
    setValue("");
    toast.success(`${label} key removed`);
  };

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between">
        <Label className="text-sm font-medium">
          {label}
          {isSet && (
            <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
              <Check className="h-3 w-3" />
              Saved
            </span>
          )}
        </Label>
        {help.url && (
          <a
            href={help.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            Get key <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Input
            type={show ? "text" : "password"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={isSet ? "•••••••••••••••" : `Paste your ${label} API key`}
            className="pr-9 font-mono text-xs"
            autoComplete="off"
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            tabIndex={-1}
          >
            {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        </div>
        <Button size="sm" onClick={save} disabled={!dirty || !value.trim()}>
          Save
        </Button>
        {isSet && (
          <Button size="icon" variant="ghost" onClick={remove} title="Remove key">
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        )}
      </div>
    </div>
  );
}

function DefaultsPanel() {
  const {
    defaultSystemPrompt,
    defaultTemperature,
    defaultMaxTokens,
    setDefaultSystemPrompt,
    setDefaultTemperature,
    setDefaultMaxTokens,
  } = useSettingsStore();

  return (
    <>
      <div className="space-y-2">
        <Label className="text-sm">Default system prompt</Label>
        <Textarea
          value={defaultSystemPrompt}
          onChange={(e) => setDefaultSystemPrompt(e.target.value)}
          placeholder="e.g. You are a concise, helpful assistant…"
          rows={3}
          className="resize-none text-sm"
        />
        <p className="text-xs text-muted-foreground">
          Applied to new conversations. You can override it per chat.
        </p>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-sm">Default temperature</Label>
          <span className="text-xs text-muted-foreground tabular-nums">
            {defaultTemperature.toFixed(2)}
          </span>
        </div>
        <Slider
          value={[defaultTemperature]}
          min={0}
          max={2}
          step={0.05}
          onValueChange={(v) => setDefaultTemperature(v[0])}
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-sm">Default max output tokens</Label>
          <span className="text-xs text-muted-foreground tabular-nums">
            {defaultMaxTokens === 0 ? "Unlimited" : defaultMaxTokens}
          </span>
        </div>
        <Slider
          value={[defaultMaxTokens]}
          min={0}
          max={8000}
          step={100}
          onValueChange={(v) => setDefaultMaxTokens(v[0])}
        />
        <p className="text-xs text-muted-foreground">0 = let the model decide.</p>
      </div>
    </>
  );
}
