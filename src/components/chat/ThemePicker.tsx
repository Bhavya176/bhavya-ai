// Theme selector — AMOLED Dark and Pro Light.

import { Check, Sun, Moon, Monitor } from "lucide-react";
import { useThemeStore } from "@/lib/themeStore";
import { cn } from "@/lib/utils";

interface Opt {
  id: "amoled" | "light";
  label: string;
  badge?: string;
  icon: React.ReactNode;
  desc: string;
  swatch: string[];
}

const OPTS: Opt[] = [
  {
    id: "amoled",
    label: "AMOLED Dark",
    badge: "Recommended",
    icon: <Moon className="h-4 w-4 text-primary" />,
    desc: "Pure true black for OLED displays & night",
    swatch: ["#000000", "#0c0c0e", "#fb923c"],
  },
  {
    id: "light",
    label: "Pro Light",
    badge: "Studio",
    icon: <Sun className="h-4 w-4 text-amber-500" />,
    desc: "Crisp studio white & slate high-contrast",
    swatch: ["#ffffff", "#f4f4f5", "#fb923c"],
  },
];

export function ThemePicker() {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {OPTS.map((o) => {
          const active = theme === o.id;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => setTheme(o.id)}
              className={cn(
                "group relative flex items-center gap-3 rounded-xl border p-3.5 text-left transition-all",
                active
                  ? "border-primary bg-primary/10 ring-1 ring-primary shadow-sm"
                  : "border-border/80 bg-card/60 hover:border-primary/40 hover:bg-card",
              )}
            >
              <div className="flex gap-1 shrink-0">
                {o.swatch.map((c, i) => (
                  <span
                    key={i}
                    className="h-9 w-3.5 rounded-sm border border-black/15 shadow-2xs"
                    style={{ background: c }}
                  />
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  {o.icon}
                  <span>{o.label}</span>
                  {active && <Check className="ml-auto h-4 w-4 text-primary shrink-0" />}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{o.desc}</div>
              </div>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => setTheme("system")}
        className={cn(
          "w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors",
          theme === "system"
            ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary"
            : "border-border/70 text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
      >
        <div className="flex items-center gap-2">
          <Monitor className="h-3.5 w-3.5" />
          <span className="font-medium">Auto (Follow Device System Theme)</span>
        </div>
        {theme === "system" && <Check className="h-3.5 w-3.5 text-primary" />}
      </button>
    </div>
  );
}
