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
  Cloud,
  HardDrive,
  Database,
  RefreshCw,
  Ghost,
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
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { useSettingsStore } from "@/lib/settingsStore";
import { useDynamicModels } from "@/lib/dynamicModels";
import { PROVIDER_KEY_HELP, PROVIDER_LABELS, type Provider } from "@/lib/models";
import { ThemePicker } from "./ThemePicker";
import { useAuth } from "@/lib/auth";
import { useChatStore } from "@/lib/chatStore";
import { syncAllToCloud, unlockAndSyncVaultKeys } from "@/lib/cloudSync";
import { useKeyVaultStore } from "@/lib/keyVault";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultTab?: "keys" | "defaults" | "appearance" | "storage";
}

const KEY_PROVIDERS: Provider[] = ["gemini", "openrouter", "groq", "nvidia", "orcarouter"];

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
          onValueChange={(v) => setActiveTab(v as "keys" | "defaults" | "appearance" | "storage")}
          className="mt-2"
        >
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="keys" className="text-xs">
              API Keys
            </TabsTrigger>
            <TabsTrigger value="defaults" className="text-xs">
              Defaults
            </TabsTrigger>
            <TabsTrigger value="storage" className="text-xs">
              Storage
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
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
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

                <a
                  href="https://www.orcarouter.ai/console/api-keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start gap-2.5 rounded-lg border border-border/70 bg-card/60 p-3 hover:border-primary/40 hover:bg-card transition-all"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-teal-500/15 text-teal-600 dark:text-teal-400 font-bold text-xs">
                    🐋
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                        OrcaRouter
                      </span>
                      <span className="text-[9px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.2 rounded">
                        Free Models
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">
                      Free DeepSeek, Hunyuan & GLM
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

            <CloudKeySyncToggle />
          </TabsContent>

          {/* TAB 2: Chat Defaults */}
          <TabsContent value="defaults" className="mt-4 space-y-5">
            <DefaultsPanel />
          </TabsContent>

          {/* TAB 3: Storage & Sync (Cloud vs Local) */}
          <TabsContent value="storage" className="mt-4 space-y-4">
            <StoragePanel />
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

function CloudKeySyncToggle() {
  const { user } = useAuth();
  const syncApiKeys = useSettingsStore((s) => s.syncApiKeys);
  const setSyncApiKeys = useSettingsStore((s) => s.setSyncApiKeys);
  const e2eeVaultEnabled = useSettingsStore((s) => s.e2eeVaultEnabled);
  const setE2eeVaultEnabled = useSettingsStore((s) => s.setE2eeVaultEnabled);
  const vaultPassphrase = useKeyVaultStore((s) => s.passphrase);
  const lockedCloudKeys = useKeyVaultStore((s) => s.lockedCloudKeys);

  const [passInput, setPassInput] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);

  const lockedCount = Object.keys(lockedCloudKeys).length;
  const isUnlocked = Boolean(vaultPassphrase);

  const handleUnlockOrEncrypt = async () => {
    if (!user) {
      toast.error("Sign in first to unlock or encrypt cloud API keys.");
      return;
    }
    if (passInput.length < 4) {
      toast.error("Vault passphrase should be at least 4 characters.");
      return;
    }
    setBusy(true);
    try {
      const res = await unlockAndSyncVaultKeys(user.id, passInput);
      setPassInput("");
      toast.success(
        lockedCount > 0
          ? `Vault unlocked (${res.unlockedCount} key${res.unlockedCount === 1 ? "" : "s"} decrypted)`
          : `Zero-Trust E2EE active (${res.syncedCount} key${res.syncedCount === 1 ? "" : "s"} encrypted & synced)`,
      );
    } catch (err) {
      toast.error((err as Error).message || "Failed to unlock E2EE Vault");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 p-3">
        <div className="space-y-0.5">
          <Label htmlFor="sync-api-keys" className="text-xs font-semibold">
            Sync API keys across devices &amp; CLI
          </Label>
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            Optional: sync keys to your signed-in Supabase account for cross-device and{" "}
            <code className="font-mono">bhavya-code</code> CLI access.
          </p>
        </div>
        <Switch
          id="sync-api-keys"
          checked={syncApiKeys}
          onCheckedChange={(checked) => {
            setSyncApiKeys(checked);
            toast.success(
              checked ? "Cloud API key sync enabled" : "API keys kept local to this browser only",
            );
          }}
        />
      </div>

      {(syncApiKeys || lockedCount > 0) && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-emerald-500 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-foreground">Zero-Trust E2EE Key Vault</p>
                <p className="text-[10.5px] text-muted-foreground">
                  PBKDF2-SHA256 (210k) + AES-256-GCM before upload
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                lockedCount > 0
                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : isUnlocked && e2eeVaultEnabled
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {lockedCount > 0
                ? `${lockedCount} locked in cloud`
                : isUnlocked && e2eeVaultEnabled
                  ? "Unlocked · Encrypted"
                  : e2eeVaultEnabled
                    ? "Passphrase needed"
                    : "Plaintext sync"}
            </span>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Input
                type={showPass ? "text" : "password"}
                value={passInput}
                onChange={(e) => setPassInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleUnlockOrEncrypt();
                }}
                placeholder={
                  lockedCount > 0
                    ? "Enter Vault passphrase to decrypt keys…"
                    : isUnlocked
                      ? "Set new passphrase to re-encrypt keys…"
                      : "Create a Vault passphrase to encrypt keys…"
                }
                className="pr-9 text-xs"
                autoComplete="off"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                tabIndex={-1}
              >
                {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <Button
              size="sm"
              onClick={() => void handleUnlockOrEncrypt()}
              disabled={busy || !passInput.trim() || !user}
            >
              {busy
                ? "Working…"
                : lockedCount > 0
                  ? "Unlock Vault"
                  : isUnlocked
                    ? "Re-encrypt"
                    : "Encrypt & Sync"}
            </Button>
          </div>

          {e2eeVaultEnabled && !isUnlocked && lockedCount === 0 && (
            <div className="flex items-center justify-between text-[11px] text-amber-600 dark:text-amber-400">
              <span>Enter passphrase above before uploading new keys.</span>
              <button
                type="button"
                onClick={() => setE2eeVaultEnabled(false)}
                className="underline hover:opacity-80"
              >
                Use plaintext instead
              </button>
            </div>
          )}
        </div>
      )}

      <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 flex items-start gap-3 text-xs">
        <ShieldCheck className="h-5 w-5 text-primary shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-foreground">
            {syncApiKeys
              ? e2eeVaultEnabled
                ? "Zero-Trust E2EE Key Sync Active"
                : "Account-Scoped Key Sync Active"
              : "Local-Only Key Privacy Active"}
          </p>
          <p className="text-muted-foreground text-[11px] mt-0.5 leading-relaxed">
            {syncApiKeys
              ? e2eeVaultEnabled
                ? "API keys are encrypted in your browser with AES-256-GCM before syncing to Supabase. Your passphrase stays strictly in memory."
                : "Your API keys are synced to your private Supabase row protected by Row-Level Security (RLS) and wiped from local storage when you sign out."
              : "Your API keys never touch our database. They stay strictly in your browser storage and are forwarded only as short-lived headers directly to the AI provider."}
          </p>
        </div>
      </div>
    </div>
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
    autoModelFallback,
    setDefaultSystemPrompt,
    setDefaultTemperature,
    setDefaultMaxTokens,
    setAutoModelFallback,
  } = useSettingsStore();

  const { openrouter, groq, refreshing, refresh, loadedAt } = useDynamicModels();

  const handleRefreshModels = async () => {
    const res = await refresh();
    if (res.ok) {
      toast.success(
        res.count
          ? `Discovered and loaded ${res.count} active free models!`
          : "Models refreshed successfully!",
      );
    } else {
      toast.error(res.error || "Failed to refresh live models");
    }
  };

  const totalLive = (openrouter?.length || 0) + (groq?.length || 0);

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

      {/* Live Free Models Auto-Discovery & Refresh */}
      <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 space-y-3 mt-2">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-primary" />
              <Label className="text-sm font-semibold text-foreground">
                Live Free Models Registry
              </Label>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary border border-primary/20">
                Official API Sync
              </span>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Dynamically discovers 100% free models from OpenRouter & Groq official APIs. Dead or
              expired models are automatically pruned.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={handleRefreshModels}
            disabled={refreshing}
            className="shrink-0 gap-1.5 text-xs h-8"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Syncing…" : "Refresh Models"}
          </Button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-muted-foreground border-t border-border/40 pt-2">
          <span>
            {totalLive > 0
              ? `${totalLive} live free models registered (${openrouter?.length || 0} OpenRouter, ${groq?.length || 0} Groq)`
              : "Standard curated model list active"}
          </span>
          {loadedAt && (
            <span>
              Last checked:{" "}
              {new Date(loadedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
        </div>
      </div>

      {/* Automatic Model Health Check & Fallback */}
      <div className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/20 p-3.5 mt-2">
        <div className="space-y-0.5 pr-3">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <Label className="text-sm font-semibold text-foreground">
              Automatic Model Health & Fallback
            </Label>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            If a model encounters rate-limits (429), timeouts, or server downtime, automatically
            retry with an equivalent operational fallback model without interrupting your chat.
          </p>
        </div>
        <Switch checked={autoModelFallback} onCheckedChange={setAutoModelFallback} />
      </div>
    </>
  );
}

function StoragePanel() {
  const { chatStorageLocation, setChatStorageLocation } = useSettingsStore();
  const { user } = useAuth();
  const conversations = useChatStore((s) => s.conversations);
  const [syncing, setSyncing] = useState(false);

  const totalMessages = conversations.reduce((acc, c) => acc + (c.messages?.length || 0), 0);

  const handleSyncNow = async () => {
    if (!user) {
      toast.error("Please sign in first to sync chats with cloud");
      return;
    }
    setSyncing(true);
    const ok = await syncAllToCloud(user.id);
    setSyncing(false);
    if (ok) {
      toast.success("All local chats successfully synced to Supabase cloud!");
    } else {
      toast.error("Failed to sync some chats to cloud. Check console for details.");
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h4 className="text-sm font-semibold flex items-center gap-2">
          <Database className="h-4 w-4 text-primary" />
          Chat History Storage Location
        </h4>
        <p className="text-xs text-muted-foreground">
          Choose whether your chat conversations and messages should be backed up to the cloud or
          stored exclusively on this device.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3">
        {/* Option 1: Cloud Storage (Supabase) */}
        <div
          onClick={() => {
            setChatStorageLocation("cloud");
            toast.success("Chat storage set to Cloud Sync (Supabase)");
          }}
          className={`cursor-pointer rounded-xl border p-4 transition-all ${
            chatStorageLocation === "cloud"
              ? "border-primary bg-primary/5 shadow-sm ring-1 ring-primary/30"
              : "border-border hover:border-primary/40 bg-card"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  chatStorageLocation === "cloud"
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                <Cloud className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-foreground">
                    Cloud Sync (Supabase)
                  </span>
                  {chatStorageLocation === "cloud" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                      <Check className="h-3 w-3" /> Active
                    </span>
                  )}
                  {user ? (
                    <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                      Signed In ({user.email})
                    </span>
                  ) : (
                    <span className="text-[10px] font-medium text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                      Guest (Local fallback until signed in)
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Automatically syncs chats, messages, and titles with your secure Supabase account.
                  Access your chat history on any computer, mobile device, or browser seamlessly.
                </p>
              </div>
            </div>
            <div className="shrink-0 pt-1">
              <div
                className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                  chatStorageLocation === "cloud"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/40"
                }`}
              >
                {chatStorageLocation === "cloud" && (
                  <div className="h-1.5 w-1.5 rounded-full bg-white" />
                )}
              </div>
            </div>
          </div>

          {/* Sync Now button when Cloud is selected */}
          {chatStorageLocation === "cloud" && user && (
            <div className="mt-3 pt-3 border-t border-border/50 flex items-center justify-between gap-3">
              <p className="text-[11px] text-muted-foreground">
                Want to force-upload all local offline chats to cloud right now?
              </p>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1.5 shrink-0"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSyncNow();
                }}
                disabled={syncing}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                {syncing ? "Syncing..." : "Sync All to Cloud"}
              </Button>
            </div>
          )}
        </div>

        {/* Option 2: Local Storage Only (IndexedDB) */}
        <div
          onClick={() => {
            setChatStorageLocation("local");
            toast.success("Chat storage set to Local Only (IndexedDB)");
          }}
          className={`cursor-pointer rounded-xl border p-4 transition-all ${
            chatStorageLocation === "local"
              ? "border-emerald-500 bg-emerald-500/5 shadow-sm ring-1 ring-emerald-500/30"
              : "border-border hover:border-emerald-500/40 bg-card"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  chatStorageLocation === "local"
                    ? "bg-emerald-500 text-white"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                <HardDrive className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-foreground">
                    Local Device Storage Only (IndexedDB)
                  </span>
                  {chatStorageLocation === "local" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      <Check className="h-3 w-3" /> Active
                    </span>
                  )}
                  <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                    100% Offline & Private
                  </span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Chats and uploaded attachments are saved strictly inside your browser&apos;s
                  IndexedDB offline storage. Zero conversation data or messages are sent to Supabase
                  or any remote database.
                </p>
              </div>
            </div>
            <div className="shrink-0 pt-1">
              <div
                className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                  chatStorageLocation === "local"
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : "border-muted-foreground/40"
                }`}
              >
                {chatStorageLocation === "local" && (
                  <div className="h-1.5 w-1.5 rounded-full bg-white" />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Temporary Chat Info Card */}
      <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5 space-y-1.5">
        <div className="flex items-center gap-2">
          <Ghost className="h-4 w-4 text-amber-500" />
          <h5 className="text-xs font-semibold text-foreground">
            Looking for one-off private chats? Try Temporary Chat
          </h5>
        </div>
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          Click the ghost icon in the sidebar or top bar to launch a <strong>Temporary Chat</strong>
          . Temporary conversations are never saved to IndexedDB or Supabase, leaving zero trace
          once closed. Token usage is still accurately logged for your usage metrics and quota.
        </p>
      </div>

      {/* Storage Diagnostics Info Box */}
      <div className="rounded-lg border border-border/70 bg-muted/40 p-3 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">Storage Engine</span>
          <span className="font-mono font-medium text-foreground">
            IndexedDB (bhavya_ai_storage)
          </span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">Saved Conversations</span>
          <span className="font-semibold text-foreground">{conversations.length}</span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">Total Messages Stored</span>
          <span className="font-semibold text-foreground">{totalMessages}</span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">Storage Quota</span>
          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
            Local browser cache (&gt;500 MB)
          </span>
        </div>
      </div>
    </div>
  );
}
