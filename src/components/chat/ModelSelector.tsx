import { useState, useMemo, useCallback } from "react";
import {
  Check,
  ChevronDown,
  Sparkles,
  KeyRound,
  EyeOff,
  Search,
  X,
  SlidersHorizontal,
  ExternalLink,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Drawer, DrawerContent, DrawerTrigger } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { getModel, PROVIDER_KEY_HELP, type ModelDef, type Provider } from "@/lib/models";
import { useAllModels } from "@/lib/dynamicModels";
import { useSettingsStore } from "@/lib/settingsStore";
import { useModelHealth } from "@/lib/useModelHealth";
import { getModelStatus } from "@/lib/modelHealthAndFallback";
import { computeQuotaSnapshot, useProviderQuotaStore } from "@/lib/providerQuota";
import { cn } from "@/lib/utils";

interface ModelSelectorProps {
  value: string;
  onChange: (id: string) => void;
}

interface CategoryConfig {
  id: Provider;
  label: string;
  icon: string;
  badgeStyle: string;
  description: string;
  tag: string;
}

const CATEGORIES: CategoryConfig[] = [
  {
    id: "orcarouter",
    label: "OrcaRouter",
    icon: "🐋",
    badgeStyle: "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/30",
    description: "Intelligent LLM router with zero markup & free tiers",
    tag: "Smart Router",
  },
  {
    id: "gemini",
    label: "Gemini",
    icon: "✦",
    badgeStyle: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30",
    description: "Google frontier models with massive 1M+ token multimodal context",
    tag: "Google AI Studio",
  },
  {
    id: "groq",
    label: "Groq",
    icon: "⚡",
    badgeStyle: "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/30",
    description: "Ultra-fast LPU inference (up to 800+ tokens/sec on Llama 3.3)",
    tag: "Ultra Fast",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    icon: "🌐",
    badgeStyle: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/30",
    description: "Unified gateway with verified free models & top frontier LLMs",
    tag: "Multi-Model Gateway",
  },
  {
    id: "nvidia",
    label: "NVIDIA",
    icon: "🟢",
    badgeStyle: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    description: "High-performance enterprise accelerated models via NVIDIA NIM",
    tag: "Enterprise NIM",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    icon: "🧠",
    badgeStyle: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30",
    description: "Wafer-scale ultra-fast inference (2,000+ tok/s & 14.4K RPD free)",
    tag: "Wafer-Scale",
  },
  {
    id: "mistral",
    label: "Mistral",
    icon: "🌪️",
    badgeStyle: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30",
    description: "Mistral Large, Small & Codestral on La Plateforme free tier",
    tag: "European AI",
  },
  {
    id: "custom",
    label: "Custom",
    icon: "🔌",
    badgeStyle: "bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/30",
    description: "Any OpenAI-compatible API, Together, Fireworks, Ollama, or LM Studio",
    tag: "BYO Endpoint",
  },
];

export function ModelSelector({ value, onChange }: ModelSelectorProps) {
  const isMobile = useIsMobile();
  const all = useAllModels();
  const current = all.find((m) => m.id === value) ?? getModel(value);
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const hiddenModels = useSettingsStore((s) => s.hiddenModels);
  const toggleHidden = useSettingsStore((s) => s.toggleHiddenModel);
  const { health } = useModelHealth();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState("");

  // Default active category to the current model's provider, or OrcaRouter if none
  const [activeCategory, setActiveCategory] = useState<Provider>(() => {
    return current?.provider ?? "orcarouter";
  });

  const visible = useMemo(
    () => all.filter((m) => !hiddenModels.includes(m.id)),
    [all, hiddenModels],
  );

  const activeCategoryConfig = CATEGORIES.find((c) => c.id === activeCategory) ?? CATEGORIES[0];

  const q = query.trim().toLowerCase();
  const matches = useCallback(
    (m: ModelDef) => {
      if (!q) return true;
      return (
        m.label.toLowerCase().includes(q) ||
        m.modelId.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q) ||
        (m.description || "").toLowerCase().includes(q) ||
        (m.badge || "").toLowerCase().includes(q)
      );
    },
    [q],
  );

  // Models for currently selected category
  const categoryModels = useMemo(() => {
    return visible.filter((m) => m.provider === activeCategory && matches(m));
  }, [visible, activeCategory, matches]);

  // Model counts per category for the tabs
  const categoryCounts = useMemo(() => {
    const counts: Record<Provider, number> = {
      orcarouter: 0,
      gemini: 0,
      groq: 0,
      openrouter: 0,
      nvidia: 0,
      cerebras: 0,
      mistral: 0,
      custom: 0,
    };
    for (const m of visible) {
      if (counts[m.provider] !== undefined) {
        counts[m.provider]++;
      }
    }
    return counts;
  }, [visible]);

  // If user searched for something, find matches in other categories to provide quick jump chips
  const otherCategoryMatches = useMemo(() => {
    if (!q) return [];
    return CATEGORIES.filter((c) => c.id !== activeCategory)
      .map((c) => ({
        category: c,
        count: visible.filter((m) => m.provider === c.id && matches(m)).length,
      }))
      .filter((x) => x.count > 0);
  }, [q, activeCategory, visible, matches]);

  const needsKey = (id: string) => {
    const m = all.find((model) => model.id === id) ?? getModel(id);
    const help = PROVIDER_KEY_HELP[m.provider];
    return help.needsUserKey && !apiKeys[m.provider];
  };

  const handlePick = (id: string) => {
    onChange(id);
    setDropdownOpen(false);
    setDrawerOpen(false);
  };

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

  const renderContent = () => (
    <>
      {/* 1. TOP CATEGORY TABS (OrcaRouter, Gemini, Groq, OpenRouter, NVIDIA) */}
      <div
        className="grid grid-cols-5 p-1.5 gap-1 bg-muted/40 border-b border-border/70 select-none"
        onKeyDown={(e) => e.stopPropagation()}
      >
        {CATEGORIES.map((cat) => {
          const isSelected = activeCategory === cat.id;
          const count = categoryCounts[cat.id] || 0;
          const hasKey = !!apiKeys[cat.id];

          return (
            <button
              key={cat.id}
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setActiveCategory(cat.id);
              }}
              className={cn(
                "relative flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all select-none text-center cursor-pointer",
                isSelected
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border/80 font-semibold"
                  : "hover:bg-background/60 text-muted-foreground hover:text-foreground",
              )}
            >
              <div className="flex items-center gap-1">
                <span className="text-base">{cat.icon}</span>
                {hasKey && (
                  <span
                    className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-emerald-500 shadow-[0_0_5px_rgba(16,185,129,0.8)]"
                    title="API key configured"
                  />
                )}
              </div>
              <span className="text-[11px] font-medium mt-0.5 truncate max-w-full">
                {cat.label}
              </span>
              <span
                className={cn(
                  "text-[9px] px-1.5 py-0.2 rounded-full mt-0.5 tabular-nums",
                  isSelected
                    ? "bg-primary/10 text-primary font-bold"
                    : "text-muted-foreground/70 bg-muted/60",
                )}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 2. SEARCH BAR */}
      <div className="p-2.5 pb-2 border-b border-border/50" onKeyDown={(e) => e.stopPropagation()}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${activeCategoryConfig.label} models (e.g. llama, deepseek, 70b)…`}
            className="h-8 pl-8 pr-7 text-xs bg-muted/40 border-border/70 rounded-lg focus-visible:ring-1"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent"
              title="Clear search"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* 3. CATEGORY HEADER BANNER */}
      <div className="px-3 pt-2 pb-1.5 flex items-center justify-between border-b border-border/40 bg-muted/20">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-lg shrink-0">{activeCategoryConfig.icon}</span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-foreground">
                {activeCategoryConfig.label} Models
              </span>
              <span
                className={cn(
                  "rounded px-1.5 py-0.2 text-[9px] font-medium border uppercase tracking-wider",
                  activeCategoryConfig.badgeStyle,
                )}
              >
                {activeCategoryConfig.tag}
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground truncate">
              {activeCategoryConfig.description}
            </p>
          </div>
        </div>

        <div className="shrink-0 text-right">
          {apiKeys[activeCategory] ? (
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Connected
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
              {activeCategory === "orcarouter" ? "Free / BYOK" : "BYOK"}
            </span>
          )}
        </div>
      </div>

      {/* Cross-Category Search Jump Banner (if query found matches in other categories) */}
      {otherCategoryMatches.length > 0 && (
        <div className="px-3 py-1.5 bg-primary/5 border-b border-primary/20 flex items-center gap-2 text-xs flex-wrap">
          <span className="text-[11px] text-muted-foreground">Also found in:</span>
          {otherCategoryMatches.map(({ category, count }) => (
            <button
              key={category.id}
              onClick={() => setActiveCategory(category.id)}
              className="inline-flex items-center gap-1 rounded bg-background px-2 py-0.5 text-[10px] font-medium border border-border/70 hover:border-primary text-foreground hover:text-primary transition-colors"
            >
              <span>{category.icon}</span>
              <span>{category.label}</span>
              <span className="text-muted-foreground font-bold">({count})</span>
            </button>
          ))}
        </div>
      )}

      {/* 4. CATEGORY MODELS LIST */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1 overscroll-contain">
        {categoryModels.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground space-y-2">
            <SlidersHorizontal className="h-6 w-6 mx-auto opacity-40" />
            <p>
              No {activeCategoryConfig.label} models found matching &quot;{query}&quot;.
            </p>
            {query && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setQuery("")}
              >
                Clear filter
              </Button>
            )}
          </div>
        ) : (
          categoryModels.map((m) => (
            <ModelCard
              key={m.id}
              model={m}
              active={m.id === value}
              locked={needsKey(m.id)}
              health={health}
              onSelect={() => handlePick(m.id)}
              onHide={() => toggleHidden(m.id)}
            />
          ))
        )}

        {/* Hidden Models toggle */}
        {hiddenModels.length > 0 && (
          <div className="pt-2 border-t border-border/40">
            <button
              type="button"
              onClick={() => hiddenModels.forEach((id) => toggleHidden(id))}
              className="w-full rounded-lg px-3 py-1.5 text-center text-xs text-muted-foreground hover:bg-accent"
            >
              Show {hiddenModels.length} hidden model{hiddenModels.length === 1 ? "" : "s"}
            </button>
          </div>
        )}
      </div>

      {/* 5. BOTTOM STATUS FOOTER */}
      <div className="px-3 py-2 border-t border-border/60 bg-muted/30 flex items-center justify-between text-xs text-muted-foreground">
        <div className="flex items-center gap-1.5 truncate">
          <span className="text-[11px] text-muted-foreground">Current:</span>
          <span className="font-semibold text-foreground truncate max-w-[220px]">
            {current.label}
          </span>
          <span className="text-[10px] text-muted-foreground">({current.provider})</span>
        </div>
        <div className="text-[11px] shrink-0 font-medium text-foreground">
          {categoryModels.length} of {categoryCounts[activeCategory]} models
        </div>
      </div>
    </>
  );

  if (isMobile) {
    return (
      <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DrawerTrigger asChild>{Trigger}</DrawerTrigger>
        <DrawerContent className="max-h-[85vh] h-[540px] flex flex-col p-0 overflow-hidden">
          {renderContent()}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
      <DropdownMenuTrigger asChild>{Trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        collisionPadding={12}
        className="w-[min(34rem,calc(100vw-1.5rem))] h-[520px] max-h-[85vh] overflow-hidden flex flex-col p-0 shadow-2xl border border-border/80 bg-popover/95 backdrop-blur-md rounded-2xl"
      >
        {renderContent()}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModelCard({
  model,
  active,
  locked,
  health,
  onSelect,
  onHide,
}: {
  model: ModelDef;
  active: boolean;
  locked: boolean;
  health?: ReturnType<typeof useModelHealth>["health"];
  onSelect: () => void;
  onHide?: () => void;
}) {
  const healthInfo = getModelStatus(model.id, health);
  const usageEvents = useProviderQuotaStore((s) => s.usageEvents[model.id]);
  const keyPoolCount = useSettingsStore((s) =>
    Math.max(1, s.apiKeyPools[model.provider]?.length || (s.apiKeys[model.provider] ? 1 : 0)),
  );
  const quota = computeQuotaSnapshot(model, usageEvents, keyPoolCount);

  return (
    <div
      onClick={onSelect}
      className={cn(
        "group relative flex items-start gap-3 rounded-xl px-3 py-2.5 cursor-pointer transition-all border select-none",
        active
          ? "bg-primary/10 border-primary/40 shadow-xs ring-1 ring-primary/20"
          : "hover:bg-accent/80 border-transparent hover:border-border/60 bg-card/40",
      )}
    >
      {/* Radio / Checkmark Icon */}
      <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
        {active ? (
          <div className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground font-bold shadow-xs">
            <Check className="h-2.5 w-2.5 stroke-[3]" />
          </div>
        ) : (
          <div className="h-3.5 w-3.5 rounded-full border border-border/80 group-hover:border-primary/50 transition-colors" />
        )}
      </div>

      {/* Model Info */}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs font-semibold text-foreground tracking-tight">
            {model.label}
          </span>
          {/* Health status dot */}
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full shrink-0",
              healthInfo.status === "healthy" && "bg-emerald-500",
              healthInfo.status === "degraded" && "bg-amber-500 animate-pulse",
              healthInfo.status === "down" && "bg-rose-500",
              healthInfo.status === "unknown" && "bg-muted-foreground/30",
            )}
            title={`Status: ${healthInfo.label} — ${healthInfo.tooltip}`}
          />
          {model.badge && (
            <span className="rounded bg-primary/10 text-primary border border-primary/20 px-1.5 py-0.2 text-[9px] font-semibold">
              {model.badge}
            </span>
          )}
          {(quota.rpdLimit ?? model.rpd) !== undefined && (
            <span
              className={cn(
                "rounded px-1.5 py-0.2 text-[9px] font-mono border",
                quota.exhausted
                  ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20"
                  : quota.remainingRatio <= 0.25
                    ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20"
                    : (quota.rpdLimit ?? model.rpd ?? 0) >= 500
                      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                      : "bg-muted text-muted-foreground border-border/60",
              )}
              title={`Daily quota: ${quota.rpdUsed.toLocaleString()}/${(quota.rpdLimit ?? model.rpd ?? 0).toLocaleString()} RPD${keyPoolCount > 1 ? ` (${keyPoolCount} pooled keys)` : ""} · ${model.rpm ? `${model.rpm * Math.max(1, keyPoolCount)} RPM` : "? RPM"} · ${model.tpm ?? "?"} TPM`}
            >
              {model.rpm ? `${model.rpm * Math.max(1, keyPoolCount)} RPM · ` : ""}
              {quota.rpdUsed > 0 ? `${quota.rpdUsed}/` : ""}
              {(quota.rpdLimit ?? model.rpd ?? 0) >= 1000
                ? `${((quota.rpdLimit ?? model.rpd ?? 0) / 1000).toFixed(1).replace(/\.0$/, "")}K`
                : (quota.rpdLimit ?? model.rpd)}{" "}
              RPD
            </span>
          )}
          {locked && (
            <span
              className="inline-flex items-center gap-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 px-1.5 py-0.2 text-[9px] font-medium"
              title="Add your API key in Settings"
            >
              <KeyRound className="h-2.5 w-2.5" /> Key required
            </span>
          )}
        </div>

        {model.description && (
          <p className="line-clamp-2 text-[11px] text-muted-foreground leading-relaxed">
            {model.description}
          </p>
        )}

        <div className="pt-0.5 flex items-center justify-between text-[10px] text-muted-foreground/60 font-mono">
          <span className="truncate max-w-[200px]">{model.modelId}</span>
          <span
            className={cn(
              "text-[9px] font-sans font-medium px-1.5 py-0.2 rounded shrink-0",
              healthInfo.status === "healthy" &&
                "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
              healthInfo.status === "degraded" &&
                "text-amber-600 dark:text-amber-400 bg-amber-500/10",
              healthInfo.status === "down" && "text-rose-600 dark:text-rose-400 bg-rose-500/10",
              healthInfo.status === "unknown" && "text-muted-foreground/70 bg-muted/40",
            )}
          >
            {healthInfo.label}
          </span>
        </div>
      </div>

      {/* Hide button on hover */}
      {onHide && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onHide();
          }}
          className="mt-0.5 hidden h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground group-hover:flex"
          title="Hide model from selector"
        >
          <EyeOff className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
