import { ChevronDown, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MODES, getMode, type ModeId } from "@/lib/modes";
import { cn } from "@/lib/utils";

interface Props {
  value: ModeId;
  onChange: (id: ModeId) => void;
}

export function ModePicker({ value, onChange }: Props) {
  const cur = getMode(value);
  const Icon = cur.icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant={value !== "default" ? "default" : "ghost"}
          className="h-8 gap-1.5 rounded-full px-2.5 text-xs"
          title={`Mode: ${cur.label} — ${cur.description}`}
        >
          <Icon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{cur.label}</span>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {MODES.map((m) => {
          const I = m.icon;
          const active = m.id === value;
          return (
            <DropdownMenuItem
              key={m.id}
              onClick={() => onChange(m.id)}
              className="flex items-start gap-2 py-2"
            >
              <I className={cn("mt-0.5 h-4 w-4 shrink-0", active && "text-primary")} />
              <div className="flex-1">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  {m.label}
                  <span className="text-[10px] text-muted-foreground">
                    temp {m.temperature}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground">{m.description}</div>
              </div>
              {active && <Check className="mt-1 h-3.5 w-3.5 text-primary" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
