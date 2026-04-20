import { Check, ChevronDown, Sparkles, KeyRound } from "lucide-react";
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

interface ModelSelectorProps {
  value: string;
  onChange: (id: string) => void;
}

export function ModelSelector({ value, onChange }: ModelSelectorProps) {
  const current = getModel(value);
  const apiKeys = useSettingsStore((s) => s.apiKeys);

  const grouped = {
    lovable: MODELS.filter((m) => m.provider === "lovable"),
    openrouter: MODELS.filter((m) => m.provider === "openrouter"),
    groq: MODELS.filter((m) => m.provider === "groq"),
    nvidia: MODELS.filter((m) => m.provider === "nvidia"),
  };

  const needsKey = (id: string) => {
    const m = getModel(id);
    const help = PROVIDER_KEY_HELP[m.provider];
    return help.needsUserKey && !apiKeys[m.provider];
  };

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
        <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
          Lovable AI · no setup
        </DropdownMenuLabel>
        {grouped.lovable.map((m) => (
          <ModelRow
            key={m.id}
            model={m}
            active={m.id === value}
            locked={false}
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
