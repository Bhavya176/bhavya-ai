// Onboarding tour v2 — animated spotlight + tooltips that point at real UI.
// Falls back to a centered card when a target element isn't present
// (e.g. on mobile where the sidebar is hidden).

import { useEffect, useLayoutEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Sparkles,
  MessageSquarePlus,
  Wrench,
  Columns2,
  Brain,
  Command as CommandIcon,
  ArrowRight,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

const KEY = "bhavya:onboarded:v2";

type Placement = "bottom" | "top" | "right" | "left";

interface Step {
  id: string;
  target?: string; // CSS selector via data-tour attribute
  placement?: Placement;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  body: string;
  cta?: { label: string; to?: string };
}

const STEPS: Step[] = [
  {
    id: "welcome",
    icon: Sparkles,
    title: "Welcome to Bhavya AI ✨",
    body: "Chat with the best models from Google, OpenAI, Meta, DeepSeek and more — all in one place.",
  },
  {
    id: "new-chat",
    target: '[data-tour="new-chat"]',
    placement: "right",
    icon: MessageSquarePlus,
    title: "Start a new chat",
    body: "Every conversation stays here in the sidebar. Pin favorites, rename, or swipe to delete on mobile.",
  },
  {
    id: "model",
    target: '[data-tour="model-selector"]',
    placement: "bottom",
    icon: Sparkles,
    title: "Switch models in one tap",
    body: "Pick any model or turn on Auto to route each query to the cheapest capable one.",
  },
  {
    id: "tools",
    target: '[data-tour="tools-toggle"]',
    placement: "top",
    icon: Wrench,
    title: "Tools make models smarter",
    body: "Enable Tools for web search, a calculator, and a sandboxed JS runner. The model picks what to use.",
  },
  {
    id: "memory",
    target: '[data-tour="memory"]',
    placement: "right",
    icon: Brain,
    title: "Persistent memory",
    body: 'Tell it "remember I\'m a React dev" — facts get injected into every future chat.',
  },
  {
    id: "compare",
    icon: Columns2,
    title: "Battle mode",
    body: "Compare two models side-by-side on the same prompt and vote to build the leaderboard.",
    cta: { label: "Try Battle", to: "/compare" },
  },
  {
    id: "palette",
    icon: CommandIcon,
    title: "Jump anywhere with ⌘K",
    body: "Open the command palette to switch chats, models, or settings without touching the mouse.",
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function useTargetRect(selector: string | undefined): Rect | null {
  const [rect, setRect] = useState<Rect | null>(null);

  useLayoutEffect(() => {
    if (!selector || typeof window === "undefined") {
      setRect(null);
      return;
    }
    let raf = 0;
    let prev: Rect | null = null;
    const eq = (a: Rect | null, b: Rect | null) =>
      a === b ||
      (!!a &&
        !!b &&
        a.top === b.top &&
        a.left === b.left &&
        a.width === b.width &&
        a.height === b.height);
    const measure = () => {
      const el = document.querySelector(selector) as HTMLElement | null;
      const next: Rect | null = el
        ? (() => {
            const r = el.getBoundingClientRect();
            return { top: r.top, left: r.left, width: r.width, height: r.height };
          })()
        : null;
      if (!eq(prev, next)) {
        prev = next;
        setRect(next);
      }
    };
    const scheduleMeasure = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        measure();
      });
    };

    measure();
    const resizeObs =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleMeasure) : null;
    const initialEl = document.querySelector(selector);
    if (initialEl && resizeObs) resizeObs.observe(initialEl);

    const mutationObs =
      typeof MutationObserver !== "undefined" ? new MutationObserver(scheduleMeasure) : null;
    if (mutationObs && document.body) {
      mutationObs.observe(document.body, { childList: true, subtree: true, attributes: false });
    }

    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("scroll", scheduleMeasure, true);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      resizeObs?.disconnect();
      mutationObs?.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure, true);
    };
  }, [selector]);

  return rect;
}

function computeTooltipPos(rect: Rect, placement: Placement) {
  const gap = 14;
  const tw = 320;
  const th = 180;
  let top = 0;
  let left = 0;
  switch (placement) {
    case "bottom":
      top = rect.top + rect.height + gap;
      left = rect.left + rect.width / 2 - tw / 2;
      break;
    case "top":
      top = rect.top - th - gap;
      left = rect.left + rect.width / 2 - tw / 2;
      break;
    case "right":
      top = rect.top + rect.height / 2 - th / 2;
      left = rect.left + rect.width + gap;
      break;
    case "left":
      top = rect.top + rect.height / 2 - th / 2;
      left = rect.left - tw - gap;
      break;
  }
  // clamp to viewport
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  left = Math.max(12, Math.min(vw - tw - 12, left));
  top = Math.max(12, Math.min(vh - th - 12, top));
  return { top, left, width: tw };
}

export function OnboardingTour() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const s = STEPS[step];
  const rect = useTargetRect(s?.target);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (!localStorage.getItem(KEY)) {
        const t = setTimeout(() => setOpen(true), 700);
        return () => clearTimeout(t);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const finish = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* ignore */
    }
    setOpen(false);
    setStep(0);
  };

  if (!s) return null;

  const Icon = s.icon;
  const isLast = step === STEPS.length - 1;
  const hasTarget = !!s.target && !!rect;
  const pos = hasTarget && rect ? computeTooltipPos(rect, s.placement ?? "bottom") : null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="tour-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[100]"
          onClick={(e) => {
            if (e.target === e.currentTarget) finish();
          }}
        >
          {/* Dim + spotlight cutout via SVG mask */}
          <svg className="pointer-events-none absolute inset-0 h-full w-full">
            <defs>
              <mask id="tour-mask">
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                {hasTarget && rect && (
                  <motion.rect
                    initial={false}
                    animate={{
                      x: rect.left - 8,
                      y: rect.top - 8,
                      width: rect.width + 16,
                      height: rect.height + 16,
                    }}
                    transition={{ type: "spring", stiffness: 260, damping: 28 }}
                    rx={12}
                    ry={12}
                    fill="black"
                  />
                )}
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100%"
              height="100%"
              fill="rgba(0,0,0,0.55)"
              mask="url(#tour-mask)"
            />
          </svg>

          {/* Pulsing ring around the target */}
          {hasTarget && rect && (
            <motion.div
              className="pointer-events-none absolute rounded-xl ring-2 ring-primary"
              initial={false}
              animate={{
                top: rect.top - 8,
                left: rect.left - 8,
                width: rect.width + 16,
                height: rect.height + 16,
              }}
              transition={{ type: "spring", stiffness: 260, damping: 28 }}
            >
              <motion.div
                className="absolute inset-0 rounded-xl ring-2 ring-primary/50"
                animate={{ scale: [1, 1.08, 1], opacity: [0.7, 0, 0.7] }}
                transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
              />
            </motion.div>
          )}

          {/* Tooltip */}
          <AnimatePresence mode="wait">
            <motion.div
              key={s.id}
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 300, damping: 26 }}
              className={
                pos
                  ? "absolute rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl"
                  : "absolute left-1/2 top-1/2 w-[min(92vw,360px)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl"
              }
              style={pos ? { top: pos.top, left: pos.left, width: pos.width } : undefined}
            >
              <div className="mb-3 flex items-center gap-2">
                <motion.span
                  initial={{ scale: 0.6, rotate: -20 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: "spring", stiffness: 300, damping: 18 }}
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 text-primary"
                >
                  <Icon className="h-5 w-5" />
                </motion.span>
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Step {step + 1} of {STEPS.length}
                </div>
              </div>
              <h3 className="text-base font-semibold leading-tight">{s.title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{s.body}</p>

              <div className="mt-3 flex items-center gap-1.5">
                {STEPS.map((_, i) => (
                  <motion.span
                    key={i}
                    animate={{
                      width: i === step ? 20 : 6,
                      backgroundColor:
                        i === step
                          ? "var(--color-primary)"
                          : "color-mix(in oklab, var(--color-muted-foreground) 30%, transparent)",
                    }}
                    transition={{ type: "spring", stiffness: 300, damping: 26 }}
                    className="h-1.5 rounded-full"
                  />
                ))}
              </div>

              <div className="mt-4 flex items-center justify-between gap-2">
                <Button variant="ghost" size="sm" onClick={finish}>
                  Skip tour
                </Button>
                <div className="flex gap-2">
                  {step > 0 && (
                    <Button size="sm" variant="outline" onClick={() => setStep((x) => x - 1)}>
                      Back
                    </Button>
                  )}
                  {s.cta?.to && (
                    <Link to={s.cta.to} onClick={finish}>
                      <Button size="sm" variant="outline">
                        {s.cta.label}
                      </Button>
                    </Link>
                  )}
                  {isLast ? (
                    <Button size="sm" onClick={finish}>
                      Get started
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setStep((x) => x + 1)} className="gap-1">
                      Next
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
