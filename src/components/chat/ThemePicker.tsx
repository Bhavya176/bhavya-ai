// Theme selector — light, dark, sepia, AMOLED, system.

import { Check, Sun, Moon, BookOpen, Smartphone, Monitor } from "lucide-react";
import { useThemeStore, type Theme } from "@/lib/themeStore";
import { cn } from "@/lib/utils";

interface Opt {
  id: Theme;
  label: string;
  icon: React.ReactNode;
  desc: string;
  swatch: string[];
}

const OPTS: Opt[] = [
  {
    id: "light",
    label: "Light",
    icon: <Sun className="h-3.5 w-3.5" />,
    desc: "Warm cream paper",
    swatch: ["#faf6ef", "#e8dfcb", "#c45a2c"],
  },
  {
    id: "dark",
    label: "Dark",
    icon: <Moon className="h-3.5 w-3.5" />,
    desc: "Warm dusk",
    swatch: ["#26211b", "#3a322a", "#d4844a"],
  },
  {
    id: "sepia",
    label: "Sepia",
    icon: <BookOpen className="h-3.5 w-3.5" />,
    desc: "Easy on the eyes",
    swatch: ["#f4ecd8", "#e1d5b8", "#6b4423"],
  },
  {
    id: "amoled",
    label: "AMOLED",
    icon: <Smartphone className="h-3.5 w-3.5" />,
    desc: "Pure black for OLED",
    swatch: ["#000000", "#0a0a0a", "#d4844a"],
  },
  {
    id: "system",
    label: "System",
    icon: <Monitor className="h-3.5 w-3.5" />,
    desc: "Follow OS preference",
    swatch: ["#ffffff", "#26211b", "#888888"],
  },
];

export function ThemePicker() {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {OPTS.map((o) => {
        const active = theme === o.id;
        return (
          <button
            key={o.id}
            onClick={() => setTheme(o.id)}
            className={cn(
              "group flex items-center gap-3 rounded-lg border p-3 text-left transition-colors",
              active
                ? "border-primary bg-primary/5 ring-1 ring-primary"
                : "border-border hover:bg-accent",
            )}
          >
            <div className="flex gap-1">
              {o.swatch.map((c, i) => (
                <span
                  key={i}
                  className="h-8 w-3 rounded-sm border border-black/10"
                  style={{ background: c }}
                />
              ))}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                {o.icon}
                {o.label}
                {active && <Check className="ml-auto h-3.5 w-3.5 text-primary" />}
              </div>
              <div className="text-xs text-muted-foreground">{o.desc}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
