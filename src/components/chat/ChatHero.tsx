import { useEffect, useState } from "react";
import {
  Code,
  Sparkles,
  PenTool,
  BrainCircuit,
  ArrowRight,
  Terminal,
  Calculator,
  Github,
  Bug,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface ChatHeroProps {
  modelLabel: string;
  onSelectPrompt: (prompt: string) => void;
}

interface PromptCard {
  icon: LucideIcon;
  title: string;
  description: string;
  prompt: string;
  category: "code" | "write" | "analyze" | "create";
}

const PROMPT_SUGGESTIONS: PromptCard[] = [
  {
    icon: Github,
    title: "Chat with a GitHub Repo",
    description: "Understand any public repo's architecture",
    prompt:
      "Analyse this GitHub repository and explain its architecture, tech stack, folder structure and how to run it locally: https://github.com/",
    category: "code",
  },
  {
    icon: Bug,
    title: "1-Click Error Post-Mortem",
    description: "Paste a stack trace, get root cause + fix",
    prompt:
      "Run a Smart Error Post-Mortem on this stack trace — give me the root cause, the exact failing line, a copy-ready fix and how to prevent it:\n\n```log\n\n```",
    category: "code",
  },
  {
    icon: Terminal,
    title: "React Component",
    description: "Modern Tailwind UI card with hover states",
    prompt:
      "Create a modern, responsive dashboard stat card component in React using Tailwind CSS with glassmorphism and hover effects.",
    category: "code",
  },
  {
    icon: Code,
    title: "Optimize TypeScript",
    description: "Performance best practices & memoization",
    prompt:
      "Can you analyze and explain best practices for optimizing React re-renders with useMemo, useCallback, and React.memo?",
    category: "code",
  },
  {
    icon: PenTool,
    title: "Executive Summary",
    description: "Professional technical business memo",
    prompt:
      "Draft a compelling executive summary for an AI-powered developer productivity tool targeting enterprise CTOs.",
    category: "write",
  },
  {
    icon: BrainCircuit,
    title: "System Architecture",
    description: "Distributed Saga pattern + Mermaid diagram",
    prompt:
      "Explain how distributed event-driven microservices handle transactional consistency with Saga pattern. Include a Mermaid sequence diagram.",
    category: "analyze",
  },
  {
    icon: Calculator,
    title: "Math & Formulas",
    description: "LaTeX step-by-step Bayes' Theorem",
    prompt:
      "Explain Bayes' Theorem with its mathematical formula in KaTeX notation and a real-world machine learning example.",
    category: "analyze",
  },
  {
    icon: Sparkles,
    title: "Creative AI Features",
    description: "High-retention UX concepts & flows",
    prompt:
      "Brainstorm 5 innovative AI features for a web application that would wow users and create high retention.",
    category: "create",
  },
];

function getGreeting(): { greeting: string; icon: string } {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return { greeting: "Good morning", icon: "🌅" };
  if (hour >= 12 && hour < 17) return { greeting: "Good afternoon", icon: "☀️" };
  if (hour >= 17 && hour < 22) return { greeting: "Good evening", icon: "🌆" };
  return { greeting: "Late night coding", icon: "🌙" };
}

export function ChatHero({ modelLabel, onSelectPrompt }: ChatHeroProps) {
  const [activeTab, setActiveTab] = useState<"all" | "code" | "write" | "analyze" | "create">(
    "all",
  );
  // Time-based greeting must be client-only to avoid SSR hydration mismatch.
  const [{ greeting, icon }, setGreetingState] = useState<{ greeting: string; icon: string }>({
    greeting: "Welcome",
    icon: "✨",
  });
  useEffect(() => {
    setGreetingState(getGreeting());
  }, []);

  const filtered =
    activeTab === "all"
      ? PROMPT_SUGGESTIONS.slice(0, 4)
      : PROMPT_SUGGESTIONS.filter((p) => p.category === activeTab).slice(0, 4);

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center px-4 py-2 select-none overflow-hidden max-h-[calc(100vh-180px)]">
      {/* Subtle ambient animated glow */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/10 blur-3xl"
        aria-hidden
      />

      <div className="relative z-10 mx-auto flex w-full max-w-xl flex-col items-center text-center">
        {/* Compact Logo Badge with glowing pulse */}
        <div className="group relative mb-2.5 animate-message-in">
          <div className="absolute -inset-1 rounded-xl bg-gradient-to-r from-primary/50 to-amber-500/40 opacity-70 blur-xs transition-all duration-500 group-hover:opacity-100" />
          <span className="relative grid h-10 w-10 place-items-center rounded-xl border border-border/80 bg-sidebar-primary font-display text-lg font-bold text-sidebar-primary-foreground shadow-md">
            B
          </span>
        </div>

        {/* Dynamic Greeting */}
        <div className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground backdrop-blur-sm mb-1.5 animate-message-in">
          <span>{icon}</span>
          <span>{greeting}, what shall we explore?</span>
        </div>

        {/* Main Headline */}
        <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl animate-message-in">
          Where curiosity meets intelligence
        </h1>

        <p className="mt-1 text-xs text-muted-foreground max-w-md line-clamp-1 animate-message-in">
          Chatting with <span className="font-medium text-foreground">{modelLabel}</span> · Live
          Search · Run JS · LaTeX
        </p>

        {/* Compact Category Tabs */}
        <div className="mt-3.5 flex flex-wrap items-center justify-center gap-1 animate-message-in">
          {(
            [
              { id: "all", label: "✨ Starters" },
              { id: "code", label: "💻 Code" },
              { id: "write", label: "✍️ Write" },
              { id: "analyze", label: "🧠 Analyze" },
              { id: "create", label: "🎨 Create" },
            ] satisfies Array<{
              id: "all" | "code" | "write" | "analyze" | "create";
              label: string;
            }>
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-all cursor-pointer",
                activeTab === tab.id
                  ? "bg-primary text-primary-foreground shadow-xs scale-102"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/60",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Compact 2x2 Prompt Grid that fits in 1 screen */}
        <div className="mt-3 grid w-full grid-cols-1 gap-2 sm:grid-cols-2 text-left animate-message-in">
          {filtered.map((card, i) => {
            const Icon = card.icon;
            return (
              <button
                key={i}
                onClick={() => onSelectPrompt(card.prompt)}
                className="group relative flex items-center justify-between rounded-xl border border-border/70 bg-card/60 p-2.5 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/50 hover:bg-card hover:shadow-md backdrop-blur-sm cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                    <Icon className="h-3 w-3" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-foreground group-hover:text-primary transition-colors truncate">
                      {card.title}
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">
                      {card.description}
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-3 w-3 text-muted-foreground/40 group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0 ml-1" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
