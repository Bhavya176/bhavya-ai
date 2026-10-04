// Global settings dialog: Plan & BYOK tier comparison, API keys, and global defaults.
// Keys are stored client-side in IndexedDB and forwarded per-request via secure headers.

import { useState } from "react";
import {
  Eye,
  EyeOff,
  ExternalLink,
  Trash2,
  Check,
  Sparkles,
  ShieldCheck,
  KeyRound,
  Lock,
} from "lucide-react";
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
  defaultTab?: "keys" | "defaults" | "appearance";
}

const KEY_PROVIDERS: Provider[] = ["gemini", "openrouter", "groq", "nvidia", "ollama"];

export function SettingsDialog({ open, onOpenChange, defaultTab = "keys" }: SettingsDialogProps) {
  const [activeTab, setActiveTab] = useState(defaultTab);
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const configuredProviders = KEY_PROVIDERS.filter((p) => !!apiKeys[p]?.trim());
  const hasBYOK = configuredProviders.length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between pr-6">
            <div>
              <DialogTitle className="text-xl font-bold flex items-center gap-2">
                <span>Settings & API Keys</span>
                {hasBYOK ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                    <Sparkles className="h-3 w-3" /> BYOK Active ({configuredProviders.length}{" "}
                    connected)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary border border-primary/20">
                    <KeyRound className="h-3 w-3" /> Pure BYOK Workspace
                  </span>
                )}
              </DialogTitle>
              <DialogDescription className="text-xs mt-1">
                Bhavya AI is a 100% client-side BYOK workspace. Connect your own API keys for
                private, unlimited inference.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as "keys" | "defaults" | "appearance")}
          className="mt-2"
        >
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="keys" className="text-xs">
              API Keys (BYOK)
            </TabsTrigger>
            <TabsTrigger value="defaults" className="text-xs">
              Defaults
            </TabsTrigger>
            <TabsTrigger value="appearance" className="text-xs">
              Appearance
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: API Keys & BYOK Workspace */}
          <TabsContent value="keys" className="mt-4 space-y-4">
            {/* Hero BYOK Explanation Card */}
            <div className="rounded-xl border border-primary/20 bg-gradient-to-br from-primary/10 via-primary/5 to-transparent p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/20 text-primary font-bold">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <h4 className="font-semibold text-sm">
                    Pure BYOK (Bring Your Own Key) Architecture
                  </h4>
                </div>
                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-500/20">
                  $0 Platform Fee
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Bhavya AI is completely free to use with zero subscriptions or markups. Simply
                connect your own API keys.
                <strong> Google Gemini</strong> and <strong>Groq</strong> offer generous 100% free
                API keys you can generate in seconds!
              </p>
            </div>

            {/* Free Keys Fast Links */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Get Free API Keys in 1 Minute
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start gap-2.5 rounded-lg border border-border/70 bg-card/60 p-3 hover:border-primary/40 hover:bg-card transition-all"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-blue-500/15 text-blue-500 font-bold text-xs">
                    G
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                        Google Gemini
                      </span>
                      <span className="text-[9px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.2 rounded">
                        Free Tier
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">
                      15 req/min free on Google AI Studio
                    </p>
                  </div>
                </a>

                <a
                  href="https://console.groq.com/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start gap-2.5 rounded-lg border border-border/70 bg-card/60 p-3 hover:border-primary/40 hover:bg-card transition-all"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-orange-500/15 text-orange-500 font-bold text-xs">
                    ⚡
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                        Groq Cloud
                      </span>
                      <span className="text-[9px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.2 rounded">
                        Free & Fast
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">
                      Llama 3.3 70B at 800+ tokens/sec
                    </p>
                  </div>
                </a>
              </div>
            </div>

            {/* Provider API Keys List */}
            <div className="space-y-3 pt-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Connect Provider Keys
              </h4>
              {KEY_PROVIDERS.map((p) => (
                <ApiKeyRow key={p} provider={p} />
              ))}
            </div>

            {/* Zero-Knowledge Privacy Guarantee Card */}
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 flex items-start gap-3 text-xs">
              <ShieldCheck className="h-5 w-5 text-primary shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-foreground">Zero-Knowledge & Privacy Guaranteed</p>
                <p className="text-muted-foreground text-[11px] mt-0.5 leading-relaxed">
                  Your API keys never touch our database. They are persisted strictly in your
                  browser&apos;s IndexedDB offline storage and forwarded as short-lived encrypted
                  headers directly to the AI provider.
                </p>
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: Chat Defaults */}
          <TabsContent value="defaults" className="mt-4 space-y-5">
            <DefaultsPanel />
          </TabsContent>

          {/* TAB 4: Appearance */}
          <TabsContent value="appearance" className="mt-4 space-y-3">
            <Label className="text-sm">Theme</Label>
            <ThemePicker />
            <p className="text-xs text-muted-foreground">
              Choose between AMOLED Dark (pure black for OLED displays) and Pro Light (crisp studio
              white).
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
