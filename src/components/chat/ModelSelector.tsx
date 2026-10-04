import { useState } from "react";
import { Check, ChevronDown, Sparkles, KeyRound, RefreshCw, EyeOff, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Drawer, DrawerContent, DrawerTrigger } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { getModel, PROVIDER_KEY_HELP, type ModelDef } from "@/lib/models";
import { useAllModels } from "@/lib/dynamicModels";
import { useSettingsStore } from "@/lib/settingsStore";
import { useModelHealth, isModelOk, type ModelHealth } from "@/lib/useModelHealth";

interface ModelSelectorProps {
  value: string;
  onChange: (id: string) => void;
}

type Status = "online" | "offline" | "unknown";

function statusFor(_health: ModelHealth | null, _modelId: string, _isLovable: boolean): Status {
  return "unknown";
}

function StatusDot({ status }: { status: Status }) {
  const cls =
    status === "online"
      ? "bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.6)]"
      : status === "offline"
        ? "bg-red-500"
        : "bg-muted-foreground/40";
  const label =
    status === "online" ? "Online" : status === "offline" ? "Offline" : "Status unknown";
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${cls}`}
      title={label}
      aria-label={label}
    />
  );
}

export function ModelSelector({ value, onChange }: ModelSelectorProps) {
  const isMobile = useIsMobile();
  const all = useAllModels();
  const current = all.find((m) => m.id === value) ?? getModel(value);
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const hiddenModels = useSettingsStore((s) => s.hiddenModels);
  const toggleHidden = useSettingsStore((s) => s.toggleHiddenModel);
  const { health, refresh, refreshing } = useModelHealth();
  const visible = all.filter((m) => !hiddenModels.includes(m.id));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const matches = (m: ModelDef) =>
    !q ||
    m.label.toLowerCase().includes(q) ||
    m.modelId.toLowerCase().includes(q) ||
    (m.description || "").toLowerCase().includes(q) ||
    (m.badge || "").toLowerCase().includes(q);
  const filtered = visible.filter(matches);

  const grouped = {
    lovable: [] as ModelDef[],
    gemini: filtered.filter((m) => m.provider === "gemini"),
    openrouter: filtered.filter((m) => m.provider === "openrouter"),
    groq: filtered.filter((m) => m.provider === "groq"),
    nvidia: filtered.filter((m) => m.provider === "nvidia"),
    ollama: filtered.filter((m) => m.provider === "ollama"),
  };

  const needsKey = (id: string) => {
    const m = all.find((model) => model.id === id) ?? getModel(id);
    const help = PROVIDER_KEY_HELP[m.provider];
    return help.needsUserKey && !apiKeys[m.provider];
  };

  const onlineCount = 0;
  const lastChecked = health?.checkedAt
    ? new Date(health.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : null;

  const currentStatus = statusFor(health, current.id, false);

  const Trigger = (
    <Button
      variant="ghost"
      data-tour="model-selector"
      className="h-9 gap-1.5 px-2 text-sm font-medium hover:bg-accent"
    >
      <Sparkles className="h-3.5 w-3.5 text-primary" />
      <span className="truncate max-w-[180px]">{current.label}</span>
      <ChevronDown className="h-3.5 w-3.5 opacity-60" />
    </Button>
  );

  const handlePick = (id: string) => {
    onChange(id);
    setDrawerOpen(false);
  };

  const sections = [
    {
      label: "Lovable AI · no setup",
      models: grouped.lovable,
      isLovable: true,
      extra: (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            refresh();
          }}
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] normal-case hover:bg-accent"
          title={lastChecked ? `Last checked ${lastChecked}` : "Check model status"}
        >
          <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "checking" : "recheck"}
        </button>
      ),
      meta: (
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] normal-case text-foreground/70">
          {onlineCount}/{grouped.lovable.length} online
        </span>
      ),
    },
    { label: "Google Gemini · your key", models: grouped.gemini, isLovable: false },
    { label: "OpenRouter · your key", models: grouped.openrouter, isLovable: false },
    { label: "Groq · your key", models: grouped.groq, isLovable: false },
    { label: "NVIDIA NIM · your key", models: grouped.nvidia, isLovable: false },
    { label: "Ollama · optional key", models: grouped.ollama, isLovable: false },
  ];

  if (isMobile) {
    return (
      <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DrawerTrigger asChild>{Trigger}</DrawerTrigger>
        <DrawerContent className="max-h-[85vh]">
          <div className="px-3 pt-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models…"
                className="h-9 pl-7 pr-7"
              />
              {query && (
                <button
                  onClick={() => setQuery("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
          <div className="overflow-y-auto px-2 pb-6 pt-2">
            {filtered.length === 0 && (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                No matching models.
              </p>
            )}
            {sections.map((s, i) =>
              s.models.length === 0 ? null : (
                <div key={s.label} className={i === 0 ? "" : "mt-2 border-t border-border pt-2"}>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      {s.label}
                      {s.meta}
                    </span>
                    {s.extra}
                  </div>
                  {s.models.map((m) => {
                    const status = statusFor(health, m.id, s.isLovable);
                    return (
                      <button
                        key={m.id}
                        disabled={status === "offline"}
                        onClick={() => handlePick(m.id)}
                        className={`flex w-full items-start gap-2 rounded-lg px-3 py-3 text-left hover:bg-accent ${status === "offline" ? "opacity-50" : ""}`}
                      >
                        <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                          {m.id === value ? (
                            <Check className="h-4 w-4 text-primary" />
                          ) : (
                            status !== "unknown" && <StatusDot status={status} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-sm font-medium">
                            {m.label}
                            {status === "offline" && (
                              <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] font-normal text-red-600 dark:text-red-400">
                                offline
                              </span>
                            )}
                            {!s.isLovable && needsKey(m.id) && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                                <KeyRound className="h-2.5 w-2.5" />
                                key
                              </span>
                            )}
                          </div>
                          {m.description && (
                            <div className="line-clamp-2 break-words text-xs text-muted-foreground">
                              {m.description}
                            </div>
                          )}
                        </div>
                        {!s.isLovable && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              toggleHidden(m.id);
                            }}
                            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
                            title="Hide from selector"
                          >
                            <EyeOff className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </button>
                    );
                  })}
                </div>
              ),
            )}
            {hiddenModels.length > 0 && (
              <button
                onClick={() => hiddenModels.forEach((id) => toggleHidden(id))}
                className="mt-2 w-full rounded-lg px-3 py-2 text-center text-xs text-muted-foreground hover:bg-accent"
              >
                Show {hiddenModels.length} hidden model{hiddenModels.length === 1 ? "" : "s"}
              </button>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{Trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        collisionPadding={12}
        className="w-[min(22rem,calc(100vw-1.5rem))] max-h-[min(70vh,32rem)] overflow-y-auto overscroll-contain"
      >
        <div className="px-2 pb-1 pt-1" onKeyDown={(e) => e.stopPropagation()}>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models…"
              className="h-8 pl-7 pr-7 text-sm"
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
        {filtered.length === 0 && (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">No matching models.</p>
        )}
        {grouped.lovable.length > 0 && (
          <DropdownMenuLabel className="flex items-center justify-between gap-2 text-xs uppercase tracking-wide text-muted-foreground">
            <span className="flex items-center gap-1.5">
              Lovable AI · no setup
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] normal-case text-foreground/70">
                {onlineCount}/{grouped.lovable.length} online
              </span>
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                refresh();
              }}
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] normal-case hover:bg-accent"
              title={lastChecked ? `Last checked ${lastChecked}` : "Check model status"}
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "checking" : "recheck"}
            </button>
          </DropdownMenuLabel>
        )}
        {grouped.lovable.map((m) => {
          const status = statusFor(health, m.id, true);
          return (
            <ModelRow
              key={m.id}
              model={m}
              active={m.id === value}
              locked={false}
              status={status}
              disabled={status === "offline"}
              onSelect={() => status !== "offline" && onChange(m.id)}
            />
          );
        })}
        {(["gemini", "openrouter", "groq", "nvidia", "ollama"] as const).map((prov) => {
          const list = grouped[prov];
          if (list.length === 0) return null;
          const labelMap = {
            gemini: "Google Gemini · your key",
            openrouter: "OpenRouter · your key",
            groq: "Groq · your key",
            nvidia: "NVIDIA NIM · your key",
            ollama: "Ollama · optional key",
          };
          return (
            <div key={prov}>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
                {labelMap[prov]}
              </DropdownMenuLabel>
              {list.map((m) => (
                <ModelRow
                  key={m.id}
                  model={m}
                  active={m.id === value}
                  locked={needsKey(m.id)}
                  status="unknown"
                  onSelect={() => onChange(m.id)}
                  onHide={() => toggleHidden(m.id)}
                />
              ))}
            </div>
          );
        })}
        {hiddenModels.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={(e) => {
                e.preventDefault();
                hiddenModels.forEach((id) => toggleHidden(id));
              }}
              className="text-xs text-muted-foreground"
            >
              Show {hiddenModels.length} hidden model{hiddenModels.length === 1 ? "" : "s"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModelRow({
  model,
  active,
  locked,
  status,
  disabled,
  onSelect,
  onHide,
}: {
  model: ModelDef;
  active: boolean;
  locked: boolean;
  status: Status;
  disabled?: boolean;
  onSelect: () => void;
  onHide?: () => void;
}) {
  return (
    <DropdownMenuItem
      onClick={onSelect}
      disabled={disabled}
      className={`group flex items-start gap-2 py-2 ${disabled ? "opacity-60" : ""}`}
    >
      <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
        {active ? (
          <Check className="h-3.5 w-3.5 text-primary" />
        ) : (
          status !== "unknown" && <StatusDot status={status} />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          {model.label}
          {status === "offline" && (
            <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] font-normal text-red-600 dark:text-red-400">
              offline
            </span>
          )}
          {locked && (
            <span
              className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground"
              title="Add your API key in Settings"
            >
              <KeyRound className="h-2.5 w-2.5" />
              key
            </span>
          )}
        </span>
        {model.description && (
          <span className="line-clamp-2 break-words text-xs text-muted-foreground">
            {model.description}
          </span>
        )}
      </div>
      {onHide && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onHide();
          }}
          className="mt-0.5 hidden h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground group-hover:flex"
          title="Hide from selector (e.g. quota exhausted)"
        >
          <EyeOff className="h-3 w-3" />
        </button>
      )}
    </DropdownMenuItem>
  );
}
