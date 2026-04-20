import { Check, ChevronDown, Sparkles } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { MODELS, getModel } from "@/lib/models";

interface ModelSelectorProps {
  value: string;
  onChange: (id: string) => void;
}

export function ModelSelector({ value, onChange }: ModelSelectorProps) {
  const current = getModel(value);

  const grouped = {
    lovable: MODELS.filter((m) => m.provider === "lovable"),
    openrouter: MODELS.filter((m) => m.provider === "openrouter"),
    groq: MODELS.filter((m) => m.provider === "groq"),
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
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
          Lovable AI · no setup
        </DropdownMenuLabel>
        {grouped.lovable.map((m) => (
          <ModelRow key={m.id} model={m} active={m.id === value} onSelect={() => onChange(m.id)} />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
          OpenRouter · free tier
        </DropdownMenuLabel>
        {grouped.openrouter.map((m) => (
          <ModelRow key={m.id} model={m} active={m.id === value} onSelect={() => onChange(m.id)} />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs uppercase tracking-wide text-muted-foreground">
          Groq · ultra fast
        </DropdownMenuLabel>
        {grouped.groq.map((m) => (
          <ModelRow key={m.id} model={m} active={m.id === value} onSelect={() => onChange(m.id)} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModelRow({
  model,
  active,
  onSelect,
}: {
  model: (typeof MODELS)[number];
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem onClick={onSelect} className="flex items-start gap-2 py-2">
      <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
        {active && <Check className="h-3.5 w-3.5 text-primary" />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">{model.label}</span>
        {model.description && (
          <span className="text-xs text-muted-foreground">
            {model.description}
          </span>
        )}
      </div>
    </DropdownMenuItem>
  );
}
