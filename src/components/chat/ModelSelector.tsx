import { Check, ChevronDown, Sparkles, KeyRound, AlertCircle, RefreshCw } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { MODELS, getModel, PROVIDER_KEY_HELP } from "@/lib/models";
import { useSettingsStore } from "@/lib/settingsStore";
import { useModelHealth, isModelOk } from "@/lib/useModelHealth";

interface ModelSelectorProps {
  value: string;
  onChange: (id: string) => void;
}

export function ModelSelector({ value, onChange }: ModelSelectorProps) {
  const current = getModel(value);
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const { health, refresh, refreshing } = useModelHealth();

  const lovableAll = MODELS.filter((m) => m.provider === "lovable");
  const lovableLive = lovableAll.filter((m) => isModelOk(health, m.id));
  const lovableDown = lovableAll.filter((m) => !isModelOk(health, m.id));

  const grouped = {
    lovable: lovableLive,
    gemini: MODELS.filter((m) => m.provider === "gemini"),
    openrouter: MODELS.filter((m) => m.provider === "openrouter"),
    groq: MODELS.filter((m) => m.provider === "groq"),
    nvidia: MODELS.filter((m) => m.provider === "nvidia"),
  };

  const needsKey = (id: string) => {
    const m = getModel(id);
    const help = PROVIDER_KEY_HELP[m.provider];
    return help.needsUserKey && !apiKeys[m.provider];
  };

  const lastChecked = health?.checkedAt
    ? new Date(health.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-9 gap-1.5 px-2 text-sm font-medium hover:bg-accent"
        >
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          <span className="truncate max-w-[180px]">{current.label}</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel className="flex items-center justify-between gap-2 text-xs uppercase tracking-wide text-muted-foreground">
          <span>Lovable AI · no setup</span>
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
        {grouped.lovable.length === 0 ? (
          <div className="px-2 py-3 text-xs text-muted-foreground">
            No Lovable models are responding right now.
          </div>
        ) : (
          grouped.lovable.map((m) => (
            <ModelRow
              key={m.id}
              model={m}
              active={m.id === value}
              locked={false}
              onSelect={() => onChange(m.id)}
            />
          ))
        )}
        {lovableDown.length > 0 && (
          <div className="border-t border-border/50 px-2 py-1.5">
            <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <AlertCircle className="h-3 w-3" />
              {lovableDown.length} model{lovableDown.length > 1 ? "s" : ""} hidden — unavailable today
            </p>
          </div>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
          Google Gemini · your key
        </DropdownMenuLabel>
        {grouped.gemini.map((m) => (
          <ModelRow
            key={m.id}
            model={m}
            active={m.id === value}
            locked={needsKey(m.id)}
            onSelect={() => onChange(m.id)}
          />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
          OpenRouter · your key
        </DropdownMenuLabel>
        {grouped.openrouter.map((m) => (
          <ModelRow
            key={m.id}
            model={m}
            active={m.id === value}
            locked={needsKey(m.id)}
            onSelect={() => onChange(m.id)}
          />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
          Groq · your key
        </DropdownMenuLabel>
        {grouped.groq.map((m) => (
          <ModelRow
            key={m.id}
            model={m}
            active={m.id === value}
            locked={needsKey(m.id)}
            onSelect={() => onChange(m.id)}
          />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
          NVIDIA NIM · your key
        </DropdownMenuLabel>
        {grouped.nvidia.map((m) => (
          <ModelRow
            key={m.id}
            model={m}
            active={m.id === value}
            locked={needsKey(m.id)}
            onSelect={() => onChange(m.id)}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModelRow({
  model,
  active,
  locked,
  onSelect,
}: {
  model: (typeof MODELS)[number];
  active: boolean;
  locked: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem onClick={onSelect} className="flex items-start gap-2 py-2">
      <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
        {active && <Check className="h-3.5 w-3.5 text-primary" />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          {model.label}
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
          <span className="text-xs text-muted-foreground">
            {model.description}
          </span>
        )}
      </div>
    </DropdownMenuItem>
  );
}
