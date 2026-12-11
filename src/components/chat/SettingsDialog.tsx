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
  Plus,
  Plug,
  Copy,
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
import { useSettingsStore, type RoutingStrategy } from "@/lib/settingsStore";
import { type CompressionMode } from "@/lib/promptCompression";
import { REASONING_EFFORT_LABELS, type ReasoningEffort } from "@/lib/reasoningControl";
import { ROUTING_STRATEGY_LABELS } from "@/lib/autoRoute";
import { useAllModels, useDynamicModels } from "@/lib/dynamicModels";
import { DEFAULT_MODEL_ID, PROVIDER_KEY_HELP, PROVIDER_LABELS, type Provider } from "@/lib/models";
import { parseBulkEnvKeys } from "@/lib/envKeyParser";
import { useResponseCacheStore } from "@/lib/responseCache";
import { useMcpStore } from "@/lib/mcpStore";
import { isLoopbackEndpointUrl } from "@/lib/ssrfGuard";
import { ThemePicker } from "./ThemePicker";
import { useAuth } from "@/lib/auth";
import { useChatStore } from "@/lib/chatStore";
import { syncAllToCloud, unlockAndSyncVaultKeys } from "@/lib/cloudSync";
import { MIN_VAULT_PASSPHRASE_LENGTH, useKeyVaultStore } from "@/lib/keyVault";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultTab?: "keys" | "defaults" | "appearance" | "storage" | "mcp";
}

const KEY_PROVIDERS: Provider[] = [
  "gemini",
  "openrouter",
  "groq",
  "nvidia",
  "orcarouter",
  "mistral",
];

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
          onValueChange={(v) =>
            setActiveTab(v as "keys" | "defaults" | "appearance" | "storage" | "mcp")
          }
          className="mt-2"
        >
          <TabsList className="grid w-full grid-cols-5">
            <TabsTrigger value="keys" className="text-xs">
              API Keys
            </TabsTrigger>
            <TabsTrigger value="defaults" className="text-xs">
              Defaults
            </TabsTrigger>
            <TabsTrigger value="mcp" className="text-xs">
              MCP Tools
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

            <BulkEnvImporter />

            <CustomEndpointSection />

            <CloudKeySyncToggle />
          </TabsContent>

          {/* TAB 2: Chat Defaults */}
          <TabsContent value="defaults" className="mt-4 space-y-5">
            <DefaultsPanel />
          </TabsContent>

          {/* TAB 2B: MCP Servers (Model Context Protocol) */}
          <TabsContent value="mcp" className="mt-4 space-y-4">
            <McpServersPanel />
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
    // Unlocking an existing vault accepts its original passphrase; creating or
    // re-keying a vault requires a strong one.
    const creatingNewPassphrase = lockedCount === 0;
    if (creatingNewPassphrase && passInput.length < MIN_VAULT_PASSPHRASE_LENGTH) {
      toast.error(`Vault passphrase must be at least ${MIN_VAULT_PASSPHRASE_LENGTH} characters.`);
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
            if (checked) {
              // Keys are only ever uploaded end-to-end encrypted.
              setE2eeVaultEnabled(true);
              toast.success(
                isUnlocked
                  ? "Cloud API key sync enabled (end-to-end encrypted)"
                  : `Create a Vault passphrase (${MIN_VAULT_PASSPHRASE_LENGTH}+ characters) to start syncing — keys are never uploaded unencrypted.`,
              );
            } else {
              toast.success("API keys kept local to this browser only");
            }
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
                  : "Passphrase needed"}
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

          {!isUnlocked && lockedCount === 0 && (
            <div className="text-[11px] text-amber-600 dark:text-amber-400">
              Key sync is paused until you create a Vault passphrase ({MIN_VAULT_PASSPHRASE_LENGTH}+
              characters). Keys are never uploaded unencrypted.
            </div>
          )}
        </div>
      )}

      <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 flex items-start gap-3 text-xs">
        <ShieldCheck className="h-5 w-5 text-primary shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-foreground">
            {syncApiKeys
              ? isUnlocked
                ? "Zero-Trust E2EE Key Sync Active"
                : "Key Sync Paused — Vault Passphrase Needed"
              : "Local-Only Key Privacy Active"}
          </p>
          <p className="text-muted-foreground text-[11px] mt-0.5 leading-relaxed">
            {syncApiKeys
              ? isUnlocked
                ? "API keys are encrypted in your browser with AES-256-GCM before syncing to Supabase. Your passphrase stays strictly in memory."
                : "Nothing is uploaded until you create a Vault passphrase. Keys are encrypted in your browser before they ever reach the database."
              : "Your API keys never touch our database. They stay in this browser's local storage and are sent only to the AI provider (directly or via the app's proxy) when you chat."}
          </p>
        </div>
      </div>
    </div>
  );
}

function maskKeyPreview(key: string): string {
  const k = key.trim();
  if (k.length <= 10) return "••••••••";
  return `${k.slice(0, 5)}…${k.slice(-4)}`;
}

function ApiKeyRow({ provider }: { provider: Provider }) {
  const stored = useSettingsStore((s) => s.apiKeys[provider]);
  const pool = useSettingsStore((s) => s.apiKeyPools[provider]);
  const setApiKey = useSettingsStore((s) => s.setApiKey);
  const clearApiKey = useSettingsStore((s) => s.clearApiKey);
  const addPooledKey = useSettingsStore((s) => s.addPooledKey);
  const removePooledKey = useSettingsStore((s) => s.removePooledKey);

  const [value, setValue] = useState(stored ?? "");
  const [show, setShow] = useState(false);
  const [poolOpen, setPoolOpen] = useState(false);
  const [backupKey, setBackupKey] = useState("");
  const [backupLabel, setBackupLabel] = useState("");
  const help = PROVIDER_KEY_HELP[provider];
  const label = PROVIDER_LABELS[provider];

  const effectivePool =
    pool && pool.length > 0
      ? pool
      : stored
        ? [{ id: `primary-${provider}`, label: "Primary", key: stored }]
        : [];
  const isSet = effectivePool.length > 0 || !!stored;
  const dirty = value !== (stored ?? "");

  const save = () => {
    if (!value.trim()) {
      toast.error("Please paste a key first");
      return;
    }
    setApiKey(provider, value.trim());
    toast.success(`${label} primary key saved`);
  };

  const remove = () => {
    clearApiKey(provider);
    setValue("");
    toast.success(`${label} keys removed`);
  };

  const addBackup = () => {
    const clean = backupKey.trim();
    if (!clean) {
      toast.error("Paste a backup API key first");
      return;
    }
    if (effectivePool.some((item) => item.key === clean)) {
      toast.info("This key is already in your pool");
      return;
    }
    addPooledKey(provider, clean, backupLabel.trim() || undefined);
    setBackupKey("");
    setBackupLabel("");
    toast.success(`Added backup key to ${label} pool (${effectivePool.length + 1}x quota)`);
  };

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-sm font-medium flex items-center flex-wrap gap-1.5">
          <span>{label}</span>
          {isSet && (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
              <Check className="h-3 w-3" />
              {effectivePool.length > 1 ? `${effectivePool.length} keys · Auto-rotate` : "Saved"}
            </span>
          )}
        </Label>
        <div className="flex items-center gap-2.5">
          {isSet && (
            <button
              type="button"
              onClick={() => setPoolOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
            >
              <Plus className="h-3 w-3" />
              {poolOpen ? "Hide pool" : "Add backup key"}
            </button>
          )}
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
          <Button size="icon" variant="ghost" onClick={remove} title="Remove all keys">
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        )}
      </div>

      {(poolOpen || effectivePool.length > 1) && (
        <div className="mt-2 rounded-md border border-border/70 bg-muted/20 p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
            <span>
              Key Rotation Pool ({effectivePool.length} key{effectivePool.length === 1 ? "" : "s"})
            </span>
            <span>Auto-rotates on 429 rate limits</span>
          </div>

          {effectivePool.length > 0 && (
            <div className="space-y-1">
              {effectivePool.map((item) => {
                const isActive = stored === item.key;
                const isCooling = Boolean(item.cooldownUntil && item.cooldownUntil > Date.now());
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded bg-background/70 px-2 py-1 text-[11px] border border-border/50"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-medium truncate">{item.label}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {maskKeyPreview(item.key)}
                      </span>
                      {isCooling ? (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.2 text-[9px] font-medium text-amber-500">
                          Cooldown
                        </span>
                      ) : isActive ? (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 text-[9px] font-medium text-emerald-500">
                          Active
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        removePooledKey(provider, item.id);
                        if (isActive) {
                          const nextActive = effectivePool.find((k) => k.id !== item.id)?.key ?? "";
                          setValue(nextActive);
                        }
                        toast.success("Removed key from pool");
                      }}
                      className="text-muted-foreground hover:text-destructive"
                      title="Remove this pooled key"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {poolOpen && (
            <div className="flex flex-col sm:flex-row gap-1.5 pt-1">
              <Input
                value={backupLabel}
                onChange={(e) => setBackupLabel(e.target.value)}
                placeholder="Label (e.g. Project B)"
                className="h-7 sm:w-32 text-[11px]"
              />
              <Input
                type="password"
                value={backupKey}
                onChange={(e) => setBackupKey(e.target.value)}
                placeholder={`Backup ${label} API key`}
                className="h-7 flex-1 font-mono text-[11px]"
                autoComplete="off"
              />
              <Button
                size="sm"
                className="h-7 px-2.5 text-[11px]"
                onClick={addBackup}
                disabled={!backupKey.trim()}
              >
                Add
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BulkEnvImporter() {
  const { addPooledKey, setCustomEndpoint } = useSettingsStore();
  const [open, setOpen] = useState(false);
  const [rawEnv, setRawEnv] = useState("");

  const preview = parseBulkEnvKeys(rawEnv);
  const providerSummary = Array.from(new Set(preview.keys.map((k) => PROVIDER_LABELS[k.provider])));

  const handleImport = () => {
    if (preview.keys.length === 0 && !preview.customBaseUrl && !preview.customModelId) {
      toast.error("No valid API keys detected in the pasted text");
      return;
    }
    for (const entry of preview.keys) {
      addPooledKey(entry.provider, entry.key, entry.label);
    }
    if (preview.customBaseUrl || preview.customModelId) {
      setCustomEndpoint({
        ...(preview.customBaseUrl ? { baseUrl: preview.customBaseUrl } : {}),
        ...(preview.customModelId ? { modelId: preview.customModelId } : {}),
      });
    }
    toast.success(
      `Imported ${preview.keys.length} key${preview.keys.length === 1 ? "" : "s"}${
        providerSummary.length > 0 ? ` (${providerSummary.join(", ")})` : ""
      }`,
    );
    setRawEnv("");
    setOpen(false);
  };

  return (
    <div className="rounded-lg border border-border/70 bg-card/40 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <Label className="text-sm font-medium">Bulk .env Key Importer</Label>
          <p className="text-[11px] text-muted-foreground">
            Paste <code>.env</code> lines or comma-separated keys to populate key rotation pools in
            one step.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setOpen((v) => !v)}
          className="h-7 text-xs"
        >
          {open ? "Close" : "Paste .env"}
        </Button>
      </div>

      {open && (
        <div className="space-y-2 pt-1">
          <Textarea
            value={rawEnv}
            onChange={(e) => setRawEnv(e.target.value)}
            placeholder={
              "GEMINI_API_KEY=AIza...\nGEMINI_API_KEY_2=AIza...\nGROQ_API_KEY=gsk_...\nMISTRAL_API_KEY=..."
            }
            rows={4}
            className="font-mono text-[11px] resize-y"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              {preview.keys.length > 0
                ? `Detected ${preview.keys.length} key${preview.keys.length === 1 ? "" : "s"} across ${providerSummary.join(", ")}`
                : "Paste .env variables or bare provider keys above"}
            </span>
            <Button
              size="sm"
              onClick={handleImport}
              disabled={
                preview.keys.length === 0 && !preview.customBaseUrl && !preview.customModelId
              }
              className="h-7 text-xs"
            >
              Import to Key Pools
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function CustomEndpointSection() {
  const { apiKeys, customEndpoint, setApiKey, clearApiKey, setCustomEndpoint } = useSettingsStore();
  const [baseUrl, setBaseUrl] = useState(customEndpoint.baseUrl);
  const [modelId, setModelId] = useState(customEndpoint.modelId);
  const [key, setKey] = useState(apiKeys.custom ?? "");

  const save = () => {
    setCustomEndpoint({ baseUrl: baseUrl.trim(), modelId: modelId.trim() });
    if (key.trim()) {
      setApiKey("custom", key.trim());
    } else {
      clearApiKey("custom");
    }
    toast.success("Custom OpenAI endpoint settings saved");
  };

  return (
    <div className="rounded-lg border border-border/70 bg-card/40 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <Label className="text-sm font-medium">Custom OpenAI-Compatible Endpoint</Label>
          <p className="text-[11px] text-muted-foreground">
            Supports OpenAI, Together, Fireworks, or local Ollama/LM Studio (
            <code>http://localhost:11434/v1</code>).
          </p>
        </div>
        {customEndpoint.baseUrl && (
          <span className="rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium">
            Configured
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Input
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="https://api.openai.com/v1"
          className="font-mono text-xs h-8"
          autoComplete="off"
        />
        <Input
          value={modelId}
          onChange={(e) => setModelId(e.target.value)}
          placeholder="Model ID (e.g. gpt-4o-mini or llama3.2)"
          className="font-mono text-xs h-8"
          autoComplete="off"
        />
      </div>
      <div className="flex gap-2">
        <Input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="Bearer API key (optional for local Ollama)"
          className="font-mono text-xs h-8 flex-1"
          autoComplete="off"
        />
        <Button size="sm" onClick={save} className="h-8 px-3 text-xs">
          Save Endpoint
        </Button>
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
    routingStrategy,
    customFallbackChains,
    compressionMode,
    defaultReasoningEffort,
    directByokMode,
    turboRaceMode,
    semanticCacheEnabled,
    quotaShieldEnabled,
    autoVerifyEnabled,
    setDefaultSystemPrompt,
    setDefaultTemperature,
    setDefaultMaxTokens,
    setAutoModelFallback,
    setRoutingStrategy,
    setCustomFallbackChain,
    clearCustomFallbackChain,
    setCompressionMode,
    setDefaultReasoningEffort,
    setDirectByokMode,
    setTurboRaceMode,
    setSemanticCacheEnabled,
    setQuotaShieldEnabled,
    setAutoVerifyEnabled,
  } = useSettingsStore();
  const cachedEntriesCount = useResponseCacheStore((s) => s.entries.length);
  const clearResponseCache = useResponseCacheStore((s) => s.clearAll);

  const allModels = useAllModels();
  const [chainSourceId, setChainSourceId] = useState<string>(DEFAULT_MODEL_ID);
  const [nextFallbackId, setNextFallbackId] = useState<string>("");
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

      {/* Auto-Routing Strategy & Custom Fallback Chain */}
      <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 space-y-3 mt-2">
        <div className="space-y-1">
          <Label className="text-sm font-semibold text-foreground">Auto-Routing Strategy</Label>
          <p className="text-xs text-muted-foreground">
            Controls how Auto mode picks the optimal model per prompt.
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {(Object.keys(ROUTING_STRATEGY_LABELS) as RoutingStrategy[]).map((strat) => (
              <Button
                key={strat}
                size="sm"
                variant={routingStrategy === strat ? "default" : "outline"}
                onClick={() => setRoutingStrategy(strat)}
                className="h-7 px-2.5 text-xs"
              >
                {ROUTING_STRATEGY_LABELS[strat]}
              </Button>
            ))}
          </div>
        </div>

        <div className="border-t border-border/50 pt-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label className="text-sm font-semibold text-foreground">
              Custom Fallback Chain Order
            </Label>
            {(customFallbackChains[chainSourceId]?.length ?? 0) > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => clearCustomFallbackChain(chainSourceId)}
                className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive"
              >
                Reset to default
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Override backup model order for a specific model before global defaults apply.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={chainSourceId}
              onChange={(e) => setChainSourceId(e.target.value)}
              className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
            >
              {allModels.map((mm) => (
                <option key={mm.id} value={mm.id}>
                  {mm.label} ({mm.provider})
                </option>
              ))}
            </select>
            <div className="flex gap-1.5 flex-1">
              <select
                value={nextFallbackId}
                onChange={(e) => setNextFallbackId(e.target.value)}
                className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">Add backup model…</option>
                {allModels
                  .filter(
                    (mm) =>
                      mm.id !== chainSourceId &&
                      !(customFallbackChains[chainSourceId] ?? []).includes(mm.id),
                  )
                  .map((mm) => (
                    <option key={mm.id} value={mm.id}>
                      {mm.label} ({mm.provider})
                    </option>
                  ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={!nextFallbackId}
                onClick={() => {
                  if (!nextFallbackId) return;
                  const existing = customFallbackChains[chainSourceId] ?? [];
                  setCustomFallbackChain(chainSourceId, [...existing, nextFallbackId]);
                  setNextFallbackId("");
                }}
                className="h-8 px-2.5 text-xs gap-1"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </Button>
            </div>
          </div>

          {(customFallbackChains[chainSourceId] ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {(customFallbackChains[chainSourceId] ?? []).map((fid, idx) => {
                const fModel = allModels.find((mm) => mm.id === fid);
                return (
                  <span
                    key={fid}
                    className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-0.5 text-[11px]"
                  >
                    <span className="text-muted-foreground font-mono">{idx + 1}.</span>
                    <span>{fModel?.label ?? fid}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setCustomFallbackChain(
                          chainSourceId,
                          (customFallbackChains[chainSourceId] ?? []).filter((x) => x !== fid),
                        )
                      }
                      className="text-muted-foreground hover:text-destructive ml-0.5"
                      title="Remove from chain"
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Deterministic Prompt Compression Pipeline */}
      <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 space-y-2 mt-2">
        <Label className="text-sm font-semibold text-foreground">
          Deterministic Prompt Compression
        </Label>
        <p className="text-xs text-muted-foreground">
          Deduplicates repeated prompt instructions, ANSI log codes, and large homogeneous JSON
          arrays before sending, with automatic code-block and URL fidelity verification.
        </p>
        <div className="flex flex-wrap gap-1.5 pt-1">
          {(
            [
              ["off", "Off"],
              ["lossless", "Lossless (Recommended)"],
              ["standard", "Standard (Compact Tables & Logs)"],
            ] as Array<[CompressionMode, string]>
          ).map(([modeKey, label]) => (
            <Button
              key={modeKey}
              size="sm"
              variant={compressionMode === modeKey ? "default" : "outline"}
              onClick={() => setCompressionMode(modeKey)}
              className="h-7 px-2.5 text-xs"
            >
              {label}
            </Button>
          ))}
        </div>
      </div>

      {/* Default Reasoning Effort & Gemini Thinking */}
      <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 space-y-2 mt-2">
        <Label className="text-sm font-semibold text-foreground">
          Default Reasoning Effort / Gemini Thinking
        </Label>
        <p className="text-xs text-muted-foreground">
          Controls thinking token budget for Gemini 2.5 and reasoning effort on Gemini 3/4,
          OpenRouter, and Groq models.
        </p>
        <div className="flex flex-wrap gap-1.5 pt-1">
          {(Object.keys(REASONING_EFFORT_LABELS) as ReasoningEffort[]).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={defaultReasoningEffort === key ? "default" : "outline"}
              onClick={() => setDefaultReasoningEffort(key)}
              className="h-7 px-2.5 text-xs"
            >
              {REASONING_EFFORT_LABELS[key]}
            </Button>
          ))}
        </div>
      </div>

      {/* Speed, Racing & Smart Protection */}
      <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 space-y-3 mt-2">
        <Label className="text-sm font-semibold text-foreground">
          Speed, Turbo Racing & Smart Shielding
        </Label>

        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">Direct BYOK Fast Path</p>
            <p className="text-[11px] text-muted-foreground">
              Connects directly from browser when using your own OpenRouter, Groq, Gemini, or
              Mistral keys (skips server hop, falls back cleanly on CORS blocks).
            </p>
          </div>
          <Switch checked={directByokMode} onCheckedChange={setDirectByokMode} />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-2.5">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">
              Turbo Race Mode (Parallel First-Token Hedging)
            </p>
            <p className="text-[11px] text-muted-foreground">
              If your primary model does not start streaming within 2.4s, races a backup model in
              parallel and cancels the slower stream.
            </p>
          </div>
          <Switch checked={turboRaceMode} onCheckedChange={setTurboRaceMode} />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-2.5">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">Pre-Flight Quota & TPM Shield</p>
            <p className="text-[11px] text-muted-foreground">
              Redirects exhausted RPD models or oversized prompts away from low-TPM models before
              hitting 429/413 errors.
            </p>
          </div>
          <Switch checked={quotaShieldEnabled} onCheckedChange={setQuotaShieldEnabled} />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-2.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <p className="text-xs font-medium text-foreground">Instant 0ms Semantic Cache</p>
              {cachedEntriesCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearResponseCache();
                    toast.success("Cleared local semantic answer cache");
                  }}
                  className="text-[10px] underline text-muted-foreground hover:text-destructive"
                >
                  Clear ({cachedEntriesCount})
                </button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Replies in 0ms for repeated standalone technical questions using local Indexed/storage
              cache (excludes time-sensitive/tool prompts).
            </p>
          </div>
          <Switch checked={semanticCacheEnabled} onCheckedChange={setSemanticCacheEnabled} />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-2.5">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">
              Silent Fast + Dual-Model Fact Check
            </p>
            <p className="text-[11px] text-muted-foreground">
              Streams fast replies immediately, then runs a lightweight background cross-check on a
              secondary model to flag potential caveats.
            </p>
          </div>
          <Switch checked={autoVerifyEnabled} onCheckedChange={setAutoVerifyEnabled} />
        </div>
      </div>

      {/* Speed, Racing & Smart Protection */}
      <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 space-y-3 mt-2">
        <Label className="text-sm font-semibold text-foreground">
          Speed, Turbo Racing & Smart Shielding
        </Label>

        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">Direct BYOK Fast Path</p>
            <p className="text-[11px] text-muted-foreground">
              Connects directly from browser when using your own OpenRouter, Groq, Gemini, or
              Mistral keys (skips server hop, falls back cleanly on CORS blocks).
            </p>
          </div>
          <Switch checked={directByokMode} onCheckedChange={setDirectByokMode} />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-2.5">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">
              Turbo Race Mode (Parallel First-Token Hedging)
            </p>
            <p className="text-[11px] text-muted-foreground">
              If your primary model does not start streaming within 2.4s, races a backup model in
              parallel and cancels the slower stream.
            </p>
          </div>
          <Switch checked={turboRaceMode} onCheckedChange={setTurboRaceMode} />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-2.5">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">Pre-Flight Quota & TPM Shield</p>
            <p className="text-[11px] text-muted-foreground">
              Redirects exhausted RPD models or oversized prompts away from low-TPM models before
              hitting 429/413 errors.
            </p>
          </div>
          <Switch checked={quotaShieldEnabled} onCheckedChange={setQuotaShieldEnabled} />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-2.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <p className="text-xs font-medium text-foreground">Instant 0ms Semantic Cache</p>
              {cachedEntriesCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearResponseCache();
                    toast.success("Cleared local semantic answer cache");
                  }}
                  className="text-[10px] underline text-muted-foreground hover:text-destructive"
                >
                  Clear ({cachedEntriesCount})
                </button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Replies in 0ms for repeated standalone technical questions using local Indexed/storage
              cache (excludes time-sensitive/tool prompts).
            </p>
          </div>
          <Switch checked={semanticCacheEnabled} onCheckedChange={setSemanticCacheEnabled} />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-2.5">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">
              Silent Fast + Dual-Model Fact Check
            </p>
            <p className="text-[11px] text-muted-foreground">
              Streams fast replies immediately, then runs a lightweight background cross-check on a
              secondary model to flag potential caveats.
            </p>
          </div>
          <Switch checked={autoVerifyEnabled} onCheckedChange={setAutoVerifyEnabled} />
        </div>
      </div>
    </>
  );
}

const CLI_MCP_JSON_SNIPPET = `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "."]
    }
  }
}`;

const IDE_MCP_SERVER_SNIPPET = `{
  "mcpServers": {
    "bhavya-code": {
      "command": "bhavya-code",
      "args": ["--mcp", "--cwd", "/path/to/your/project"]
    }
  }
}`;

function parseOptionalAuthHeaders(raw: string): Record<string, string> | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0 && !trimmed.toLowerCase().startsWith("bearer ")) {
    const headerName = trimmed.slice(0, colonIdx).trim();
    const headerVal = trimmed.slice(colonIdx + 1).trim();
    if (headerName && headerVal) {
      return { [headerName]: headerVal };
    }
  }
  const authValue = /^bearer\s+/i.test(trimmed) ? trimmed : `Bearer ${trimmed}`;
  return { Authorization: authValue };
}

function McpServersPanel() {
  const { servers, addServer, removeServer, toggleServer, syncServerTools } = useMcpStore();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [authInput, setAuthInput] = useState("");
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const handleAddServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    if (!trimmedName || !trimmedUrl) {
      toast.error("Please enter both a server name and URL.");
      return;
    }
    const isHttps = trimmedUrl.toLowerCase().startsWith("https://");
    if (!isHttps && !isLoopbackEndpointUrl(trimmedUrl)) {
      toast.error("MCP URL must use HTTPS (or http://localhost / http://127.0.0.1).");
      return;
    }

    setAdding(true);
    try {
      const headers = parseOptionalAuthHeaders(authInput);
      const id = addServer({
        name: trimmedName,
        transport: "http",
        url: trimmedUrl,
        headers,
        enabled: true,
      });
      setName("");
      setUrl("");
      setAuthInput("");
      setSyncingId(id);
      const res = await syncServerTools(id);
      if (res.ok) {
        toast.success(`Connected "${trimmedName}" (${res.count} tools discovered).`);
      } else {
        toast.warning(`Added "${trimmedName}", but sync failed: ${res.error || "Unknown error"}`);
      }
    } finally {
      setSyncingId(null);
      setAdding(false);
    }
  };

  const handleSync = async (id: string, srvName: string) => {
    setSyncingId(id);
    try {
      const res = await syncServerTools(id);
      if (res.ok) {
        toast.success(`Synced "${srvName}": ${res.count} tool(s) ready.`);
      } else {
        toast.error(res.error || `Failed to sync "${srvName}".`);
      }
    } finally {
      setSyncingId(null);
    }
  };

  const handleCopySnippet = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied.`);
    } catch {
      toast.error("Could not access clipboard.");
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-secondary/20 p-3 space-y-1">
        <div className="flex items-center gap-2">
          <Plug className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold text-foreground">
            MCP Tool Servers (Streamable HTTP / SSE)
          </span>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Connect remote HTTPS or local{" "}
          <code className="rounded bg-secondary px-1 py-0.5 text-[11px]">http://localhost</code> MCP
          servers so chat models and custom Agents can invoke external tools directly. Loopback
          servers run directly from your browser; remote HTTPS endpoints go through the SSRF-guarded
          proxy.
        </p>
      </div>

      {/* Add new HTTP MCP server */}
      <form
        onSubmit={handleAddServer}
        className="rounded-lg border border-border bg-card p-3.5 space-y-3"
      >
        <div className="text-xs font-medium text-foreground">Add MCP Server</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">Server Name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. GitHub / Local Docs"
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">MCP Endpoint URL</Label>
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://... or http://localhost:3333/mcp"
              className="h-8 font-mono text-xs"
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label className="text-[11px] text-muted-foreground">
            Bearer Token or Header (optional)
          </Label>
          <Input
            type="password"
            value={authInput}
            onChange={(e) => setAuthInput(e.target.value)}
            placeholder="ghp_... or X-Api-Key: secret"
            className="h-8 font-mono text-xs"
          />
        </div>
        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={adding} className="h-8 gap-1.5 text-xs">
            <Plus className="h-3.5 w-3.5" />
            {adding ? "Connecting…" : "Add & Discover Tools"}
          </Button>
        </div>
      </form>

      {/* Configured servers list */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            Configured Servers ({servers.length})
          </span>
        </div>

        {servers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/70 p-4 text-center text-xs text-muted-foreground">
            No MCP servers configured yet. Add one above, or attach servers per Agent from the Agent
            Picker.
          </div>
        ) : (
          <div className="space-y-2">
            {servers.map((srv) => {
              const isSyncing = syncingId === srv.id;
              return (
                <div key={srv.id} className="rounded-lg border border-border bg-card p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-foreground truncate">
                          {srv.name}
                        </span>
                        <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                          {srv.tools.length} {srv.tools.length === 1 ? "tool" : "tools"}
                        </span>
                        {srv.headers && Object.keys(srv.headers).length > 0 && (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">
                            Auth
                          </span>
                        )}
                      </div>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">
                        {srv.url || srv.command}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        title="Sync / Discover tools"
                        disabled={isSyncing}
                        onClick={() => void handleSync(srv.id, srv.name)}
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin text-primary" : ""}`}
                        />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        title="Remove server"
                        onClick={() => {
                          removeServer(srv.id);
                          toast.info(`Removed "${srv.name}".`);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                      <Switch
                        checked={srv.enabled}
                        onCheckedChange={(v) => toggleServer(srv.id, v)}
                        aria-label={`Enable ${srv.name}`}
                      />
                    </div>
                  </div>

                  {srv.lastError && (
                    <p className="text-[11px] text-destructive break-all">{srv.lastError}</p>
                  )}

                  {srv.tools.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {srv.tools.map((tool) => (
                        <span
                          key={tool.name}
                          title={tool.description || tool.name}
                          className="rounded border border-border/70 bg-secondary/40 px-1.5 py-0.5 font-mono text-[10px] text-foreground/90"
                        >
                          {tool.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* CLI & External IDE Integration Reference */}
      <div className="rounded-lg border border-border/80 bg-secondary/15 p-3 space-y-2.5">
        <div className="text-xs font-semibold text-foreground">
          Bhavya Code CLI & IDE Integration
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">
              1. Give CLI access to stdio MCP tools (
              <code className="font-mono">.bhavya-code/mcp.json</code>):
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] gap-1"
              onClick={() => void handleCopySnippet(CLI_MCP_JSON_SNIPPET, "mcp.json snippet")}
            >
              <Copy className="h-3 w-3" />
              Copy
            </Button>
          </div>
          <pre className="overflow-x-auto rounded bg-background/80 p-2 font-mono text-[10px] text-muted-foreground border border-border/50">
            {CLI_MCP_JSON_SNIPPET}
          </pre>
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">
              2. Turn Claude Desktop / Cursor / ChatGPT into a coding agent on any folder (or run{" "}
              <code className="font-mono">bhavya-code --mcp-http --cwd .</code> for URL mode):
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] gap-1"
              onClick={() =>
                void handleCopySnippet(IDE_MCP_SERVER_SNIPPET, "bhavya-code --mcp config")
              }
            >
              <Copy className="h-3 w-3" />
              Copy
            </Button>
          </div>
          <pre className="overflow-x-auto rounded bg-background/80 p-2 font-mono text-[10px] text-muted-foreground border border-border/50">
            {IDE_MCP_SERVER_SNIPPET}
          </pre>
        </div>
      </div>
    </div>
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
