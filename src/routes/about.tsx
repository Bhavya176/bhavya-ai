import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowLeft,
  Brain,
  Github,
  Swords,
  KeyRound,
  Check,
  X,
  Mail,
  Linkedin,
  MessageSquare,
  Globe,
  Wrench,
  Zap,
  Wand2,
  Sparkles,
  Calculator,
  Terminal,
  ShieldCheck,
  Search,
  Mic,
  Bot,
  Layers,
  EyeOff,
  FolderTree,
  Activity,
  ArrowRight,
  Code2,
  Laptop,
  FolderOpen,
} from "lucide-react";
import { Button } from "@/components/ui/button";

const URL = "https://bhavya-ai.lovable.app/about";
const TITLE = "About Bhavya AI — One Interface, Every Frontier AI";
const DESC =
  "Discover all features of Bhavya AI: multi-model chat with 50+ models, local project workspace (PWA/Web), live web search, smart tools, model battle arena, privacy-first local storage, and the bhavya-code agentic CLI.";

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESC },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESC },
      { property: "og:type", content: "website" },
      { property: "og:url", content: URL },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: URL }],
  }),
  component: AboutPage,
});

interface FeatureCategory {
  title: string;
  badge: string;
  color: string;
  description: string;
  items: {
    icon: typeof Brain;
    name: string;
    description: string;
    highlight?: string;
  }[];
}

const FEATURE_CATEGORIES: FeatureCategory[] = [
  {
    title: "1. Core AI & 50+ Models",
    badge: "Intelligence",
    color: "from-blue-500/15 to-indigo-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
    description:
      "Access every top AI model in one place without switching apps or paying multiple subscriptions.",
    items: [
      {
        icon: Brain,
        name: "50+ Frontier Models",
        description:
          "Chat with Google Gemini 3.8/3.7, DeepSeek R1 & V3, Meta Llama 3.3, Qwen 2.5 Coder, and NVIDIA NIMs anytime.",
        highlight: "All in one place",
      },
      {
        icon: Zap,
        name: "⚡ Auto Model Picker",
        description:
          "Automatically analyzes your query and selects the best model (e.g. Coder for code, Vision for images, DeepSeek for reasoning).",
        highlight: "Zero effort",
      },
      {
        icon: Activity,
        name: "Automatic Health & Fallback",
        description:
          "If an AI provider experiences rate-limits or downtime, the app automatically switches to a healthy backup model seamlessly.",
        highlight: "100% uptime",
      },
      {
        icon: KeyRound,
        name: "Free Tier + Bring Your Own Key",
        description:
          "Enjoy verified free models out of the box, or add your personal API keys for unlimited, high-speed usage.",
        highlight: "No $20/mo lock-in",
      },
    ],
  },
  {
    title: "2. Local Project Workspace (Web & PWA)",
    badge: "Cursor & Claude UX",
    color: "from-cyan-500/15 to-blue-500/15 text-cyan-600 dark:text-cyan-400 border-cyan-500/30",
    description:
      "Bridge Bhavya AI directly to your laptop's filesystem. Inspect codebases, diagnose bugs, and let AI surgically apply changes on disk.",
    items: [
      {
        icon: Laptop,
        name: "Direct Local Folder Access",
        description:
          "Connect any folder on your laptop using native File System Access API. Browse files and diagnose bugs with zero cloud uploads.",
        highlight: "100% Client-Side",
      },
      {
        icon: Code2,
        name: "Surgical Code Editing",
        description:
          "AI patches only the exact lines requested, preserving your imports, code formatting, and architecture intact.",
        highlight: "Surgical Patches",
      },
      {
        icon: ShieldCheck,
        name: "Sandboxed Local File Security",
        description:
          "Strict traversal protection prevents unauthorized file access, while React error boundaries protect against rendering crashes.",
        highlight: "Sandboxed & Safe",
      },
      {
        icon: Zap,
        name: "Instant Dev Server Hot-Reload",
        description:
          "Changes write directly to your hard drive, instantly triggering Vite, Next.js, or your test suite hot-reload.",
        highlight: "Instant Live Sync",
      },
    ],
  },
  {
    title: "3. Live Web Search & Grounding",
    badge: "Real-Time Data",
    color: "from-sky-500/15 to-cyan-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30",
    description:
      "Get real-time answers backed by live internet research with verified source links.",
    items: [
      {
        icon: Globe,
        name: "🌐 Live Web Search",
        description:
          "Searches the live internet before answering so you get today's news, current weather, stock prices, and sports.",
        highlight: "Always fresh",
      },
      {
        icon: Sparkles,
        name: "Interactive Source Cards",
        description:
          "Every search result displays clickable citation cards with website icons, titles, snippets, and 1-click link copying.",
        highlight: "Verified facts",
      },
      {
        icon: Layers,
        name: "Full Webpage Reader",
        description:
          "The AI can visit any public URL, read its contents, and summarize or extract data directly for you.",
        highlight: "URL reader",
      },
      {
        icon: Search,
        name: "Triple-Layer Search Backup",
        description:
          "Powered by DuckDuckGo, Google News Live RSS, and Wikipedia APIs so search queries never fail.",
        highlight: "Ultra reliable",
      },
    ],
  },
  {
    title: "4. Built-in Smart AI Tools",
    badge: "Automation",
    color:
      "from-purple-500/15 to-pink-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30",
    description:
      "Give the AI real capabilities beyond pure text — math, code execution, and image generation.",
    items: [
      {
        icon: Calculator,
        name: "Math Calculator",
        description:
          "Computes complex arithmetic, percentages, and scientific formulas with exact precision — zero hallucinations.",
        highlight: "Exact math",
      },
      {
        icon: Terminal,
        name: "JavaScript Code Sandbox",
        description:
          "Runs and tests JavaScript code safely inside an in-browser Web Worker with console outputs.",
        highlight: "Live runner",
      },
      {
        icon: Github,
        name: "GitHub Repository Inspector",
        description:
          "Paste any GitHub repo link to inspect the folder tree, browse source code files, and analyze architectures.",
        highlight: "Developer tool",
      },
      {
        icon: Sparkles,
        name: "Google Imagen Generator",
        description:
          "Create stunning AI pictures, artwork, and logos on demand simply by describing what you want.",
        highlight: "Image creation",
      },
    ],
  },
  {
    title: "5. Productivity & Developer Superpowers",
    badge: "Workflow",
    color:
      "from-amber-500/15 to-orange-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
    description:
      "Built-in tools designed to save you time, improve prompts, and solve coding bugs faster.",
    items: [
      {
        icon: Wand2,
        name: "✨ Magic Prompt Enhancer",
        description:
          "Type 1 or 2 quick words and click Enhance — the AI automatically turns it into a detailed, high-quality prompt.",
        highlight: "Instant polish",
      },
      {
        icon: Bot,
        name: "1-Click Crash Post-Mortem",
        description:
          "Paste a terminal crash log or stack trace and get an instant root cause explanation and exact code fix.",
        highlight: "Fix bugs fast",
      },
      {
        icon: Swords,
        name: "⚔️ AI Battle Arena & Blind Test",
        description:
          "Pit two models head-to-head on the same prompt to compare answers side-by-side or vote on blind tests.",
        highlight: "Compare models",
      },
      {
        icon: Mic,
        name: "Hands-Free Voice Mode",
        description:
          "Talk to your AI naturally with live speech recognition, mic dictation, and real-time audio waveforms.",
        highlight: "Voice chatting",
      },
    ],
  },
  {
    title: "6. Privacy, Folders & Chat Search",
    badge: "Control & Security",
    color:
      "from-emerald-500/15 to-teal-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    description:
      "Full control over your data. Keep chats 100% on your device or sync securely to the cloud.",
    items: [
      {
        icon: ShieldCheck,
        name: "Local vs Cloud Storage Switch",
        description:
          "Choose to keep your conversations saved locally in your browser (IndexedDB) or sync across devices with Supabase.",
        highlight: "Your data, your choice",
      },
      {
        icon: EyeOff,
        name: "Temporary Chat Mode (Incognito)",
        description:
          "Have a quick session where usage counts but absolutely zero conversation history is stored on device or cloud.",
        highlight: "Complete privacy",
      },
      {
        icon: Search,
        name: "Semantic & Keyword Chat Search",
        description:
          "Quickly find any past conversation by searching for keywords or the general topic you discussed.",
        highlight: "Instant lookup",
      },
      {
        icon: FolderTree,
        name: "Folders & Custom Agents",
        description:
          "Organize chats into color-coded folders and create custom AI agents with their own unique system instructions.",
        highlight: "Organized workspace",
      },
    ],
  },
  {
    title: "7. Bhavya Code CLI — Terminal Coding Agent",
    badge: "Terminal Agent",
    color:
      "from-violet-500/15 to-purple-500/15 text-violet-600 dark:text-violet-400 border-violet-500/30",
    description:
      "Agentic terminal coding assistant inspired by Claude Code. Autonomous file editing, architecture scans, and cloud key sync.",
    items: [
      {
        icon: Terminal,
        name: "Interactive Command Palette (/)",
        description:
          "Type '/' in the terminal prompt to open an interactive dropdown menu with arrow key navigation and Enter selection.",
        highlight: "Claude Code UX",
      },
      {
        icon: Brain,
        name: "Interactive Model Picker (/model)",
        description:
          "Categorized terminal dropdown synced with 50+ models featuring smooth 12-item sliding window scrolling and live model mirroring.",
        highlight: "50+ Models Synced",
      },
      {
        icon: Wrench,
        name: "Autonomous Agent & /summary",
        description:
          "5-phase senior engineering protocol with paged file reading, surgical string edits, bash runner, and 1-second repo architecture scans.",
        highlight: "Autonomous",
      },
      {
        icon: KeyRound,
        name: "Cloud Auth & Key Sync (/login)",
        description:
          "Sign in via browser to sync all provider keys saved in your Bhavya AI account directly to ~/.bhavya-code.env with zero manual copy-paste.",
        highlight: "1-Click Sync",
      },
    ],
  },
];

type Cell = string | boolean;
const COMPARISON_ROWS: [string, Cell, Cell, Cell][] = [
  [
    "Available Models",
    "OpenAI GPT only",
    "Claude only",
    "50+ (Gemini, DeepSeek, Llama, Qwen, OrcaRouter)",
  ],
  ["Price", "$20 / month", "$20 / month", "Free Tier + Bring Your Own Key (BYOK)"],
  [
    "Direct Local Folder Access (Web & PWA)",
    false,
    false,
    "Native File System Access API with live explorer",
  ],
  ["Surgical File Editing on Laptop Disk", false, false, "Direct in Web/PWA & bhavya-code CLI"],
  [
    "Terminal Coding Agent (like Claude Code)",
    false,
    "$20 / month (Claude Code only)",
    "bhavya-code CLI (50+ models & zero sub)",
  ],
  [
    "Interactive Terminal '/' Command Palette",
    false,
    "Claude Code only",
    "Full terminal interactive dropdown (↑/↓)",
  ],
  ["Cloud API Key Sync to Terminal", false, false, "1-Click browser login & instant key sync"],
  [
    "Live Web Search & Sources",
    "Bing Search",
    "Not included",
    "DuckDuckGo + Google RSS + Wikipedia",
  ],
  [
    "Built-in Tools (Calculator & Code Runner)",
    "Basic",
    "Not included",
    "Full Math, JS Sandbox, Web & GitHub Reader",
  ],
  ["GitHub Repository Inspector", false, false, "Inspect any public repo tree & code files"],
  ["1-Click Error / Crash Debugger", false, false, "Instant root cause diagnosis & code fix"],
  ["Side-by-Side Model Arena", false, false, "Live 2-model split screen & Blind Elo Voting"],
  ["Local Storage & Incognito Mode", false, false, "Save 100% locally or use zero-history mode"],
  ["Prompt Enhancer", false, false, "1-click expansion into structured prompts"],
  ["Installable App (PWA & Offline)", "Web only", "Web only", "PWA Install + Chrome Extension"],
];

function CellView({ v, highlight }: { v: Cell; highlight?: boolean }) {
  if (v === false) return <X className="mx-auto h-4 w-4 text-muted-foreground/60" />;
  return (
    <span
      className={
        highlight
          ? "inline-flex items-center gap-1.5 font-semibold text-foreground"
          : "text-muted-foreground"
      }
    >
      {highlight && <Check className="h-4 w-4 shrink-0 text-emerald-500" />}
      {v}
    </span>
  );
}

function AboutPage() {
  return (
    <div className="min-h-screen bg-background text-foreground antialiased selection:bg-primary/20">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        {/* Back Link */}
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Chat
        </Link>

        {/* Hero Section */}
        <section className="py-12 text-center sm:py-16">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3.5 py-1 text-xs font-semibold text-primary backdrop-blur-sm">
            <Sparkles className="h-3.5 w-3.5" />
            The Complete AI Workspace
          </div>

          <h1 className="mx-auto mt-6 max-w-3xl font-display text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">
            One Clean Interface. <br />
            <span className="bg-gradient-to-r from-primary via-indigo-500 to-sky-500 bg-clip-text text-transparent">
              Every Frontier AI Model.
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            Say goodbye to paying $20/month per provider. Bhavya AI brings the world's best models —
            Gemini, DeepSeek, Llama, and Qwen — together with local codebase editing, live web
            search, built-in developer tools, and complete privacy control.
          </p>

          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="rounded-full shadow-md gap-2 font-medium">
              <Link to="/">
                <MessageSquare className="h-4 w-4" /> Start Chatting Now
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="rounded-full gap-2 font-medium">
              <Link to="/compare">
                <Swords className="h-4 w-4" /> Try Battle Arena
              </Link>
            </Button>
          </div>
        </section>

        {/* Categorized Features Section */}
        <section className="space-y-12 py-6">
          <div className="text-center">
            <h2 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
              Everything You Need in One Modern AI App
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Simple, powerful, and designed for normal users and developers alike.
            </p>
          </div>

          <div className="space-y-10">
            {FEATURE_CATEGORIES.map((cat) => (
              <div
                key={cat.title}
                className="rounded-3xl border border-border/80 bg-card/40 p-5 sm:p-7 shadow-xs backdrop-blur-xs"
              >
                {/* Category Header */}
                <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-border/60 pb-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h3 className="font-display text-lg font-bold sm:text-xl text-foreground">
                        {cat.title}
                      </h3>
                      <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                        {cat.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-xs sm:text-sm text-muted-foreground">
                      {cat.description}
                    </p>
                  </div>
                </div>

                {/* Feature Cards Grid */}
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                  {cat.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <div
                        key={item.name}
                        className="group relative flex flex-col justify-between rounded-2xl border border-border/70 bg-card/80 p-4 transition-all duration-200 hover:border-primary/50 hover:bg-card hover:shadow-sm"
                      >
                        <div>
                          <div className="mb-3 flex items-center justify-between">
                            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary transition-transform group-hover:scale-105">
                              <Icon className="h-4 w-4" />
                            </div>
                            {item.highlight && (
                              <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                {item.highlight}
                              </span>
                            )}
                          </div>
                          <h4 className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors">
                            {item.name}
                          </h4>
                          <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
                            {item.description}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Local Project Workspace Spotlight Section */}
        <section className="mt-16 rounded-3xl border border-sky-500/30 bg-gradient-to-br from-sky-950/20 via-card to-background p-6 sm:p-9 shadow-lg backdrop-blur-md">
          <div className="flex flex-col lg:flex-row items-center gap-8">
            <div className="flex-1 space-y-4">
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-600 dark:text-sky-400">
                <Laptop className="h-3.5 w-3.5" />
                Browser &amp; PWA Filesystem Bridge
              </div>
              <h2 className="font-display text-2xl font-bold tracking-tight sm:text-3xl lg:text-4xl text-foreground">
                Local Project Workspace
              </h2>
              <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
                Bring Claude Code and Cursor capabilities directly into your browser. Grant Bhavya
                AI access to any folder on your laptop to inspect files, review codebases, and make
                surgical line-by-line code edits saved directly to disk — with 100% privacy and zero
                cloud uploads.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-xs font-mono font-bold">
                    🛡️
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-foreground">
                      100% Local &amp; Private
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Native browser File System API. Files never leave your laptop.
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400 text-xs font-mono font-bold">
                    🎯
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-foreground">Surgical AI Patches</div>
                    <div className="text-[11px] text-muted-foreground">
                      Replaces only target lines, preserving your imports and comments.
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-400 text-xs font-mono font-bold">
                    ⚡
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-foreground">Instant Live Sync</div>
                    <div className="text-[11px] text-muted-foreground">
                      Writes directly to disk; triggers Vite or Next.js hot-reload instantly.
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 text-xs font-mono font-bold">
                    🔍
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-foreground">Dual-Pane Explorer</div>
                    <div className="text-[11px] text-muted-foreground">
                      File tree, real-time search filter, and line-numbered code viewer.
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Supported on:</span>
                <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                  Google Chrome
                </span>
                <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                  Microsoft Edge
                </span>
                <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                  Brave
                </span>
                <span className="rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30 px-2 py-0.5 text-xs font-semibold">
                  Bhavya AI PWA
                </span>
              </div>
            </div>

            {/* UI Mockup for Workspace */}
            <div className="w-full lg:w-[470px] shrink-0 rounded-2xl border border-border/80 bg-[#0d1117] p-4 text-left font-mono text-xs shadow-2xl text-slate-200">
              {/* Window Controls */}
              <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
                <div className="flex items-center gap-1.5">
                  <div className="h-3 w-3 rounded-full bg-red-500/80" />
                  <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                  <div className="h-3 w-3 rounded-full bg-green-500/80" />
                </div>
                <div className="text-[11px] text-slate-400 font-sans font-medium flex items-center gap-1.5">
                  <Laptop className="h-3.5 w-3.5 text-sky-400" />
                  bhavya-ai Workspace Explorer
                </div>
                <span className="text-[10px] text-emerald-400 font-sans flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  196 files
                </span>
              </div>

              {/* Mock Explorer Body */}
              <div className="space-y-2 text-[11px]">
                <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2 flex items-center justify-between font-sans">
                  <div className="flex items-center gap-2 text-slate-300">
                    <span className="text-sky-400 font-bold">TSX</span>
                    <span>src/lib/chatStore.ts</span>
                  </div>
                  <span className="text-emerald-400 text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded">
                    Surgically Patched
                  </span>
                </div>

                <div className="rounded-lg bg-[#080c14] border border-slate-800 p-2.5 font-mono text-[10px] space-y-1 text-slate-300">
                  <div className="text-slate-500">
                    // Line 248: Bounds checking for variant safety
                  </div>
                  <div className="text-red-400/80 bg-red-950/30 px-1 py-0.5 rounded">
                    - const v = variants[next];
                  </div>
                  <div className="text-emerald-400 bg-emerald-950/40 px-1 py-0.5 rounded font-semibold">
                    + const v = variants[next] ?? variants[0];
                  </div>
                  <div className="text-slate-400 pt-1">
                    Saved directly to{" "}
                    <span className="text-white">~/bhavya-ai/src/lib/chatStore.ts</span>
                  </div>
                </div>

                <div className="pt-1 flex items-center justify-between text-[10px] font-sans text-slate-400">
                  <span className="text-emerald-400 flex items-center gap-1">
                    ✓ Vite hot-reload: 18ms
                  </span>
                  <span className="text-slate-500">Zero cloud upload</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Terminal Agent Spotlight Section */}
        <section className="mt-16 rounded-3xl border border-violet-500/30 bg-gradient-to-br from-violet-950/20 via-card to-background p-6 sm:p-9 shadow-lg backdrop-blur-md">
          <div className="flex flex-col lg:flex-row items-center gap-8">
            <div className="flex-1 space-y-4">
              <div className="inline-flex items-center gap-2 rounded-full border border-violet-500/30 bg-violet-500/10 px-3 py-1 text-xs font-semibold text-violet-600 dark:text-violet-400">
                <Terminal className="h-3.5 w-3.5" />
                Terminal Agentic Coding
              </div>
              <h2 className="font-display text-2xl font-bold tracking-tight sm:text-3xl lg:text-4xl text-foreground">
                Meet{" "}
                <span className="bg-gradient-to-r from-violet-500 via-purple-500 to-fuchsia-500 bg-clip-text text-transparent">
                  bhavya-code
                </span>{" "}
                CLI
              </h2>
              <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
                Bring the full power of Bhavya AI directly into your command line. Just like Claude
                Code, but open, subscription-free, and powered by 50+ frontier models dynamically
                synchronized with the web app, featuring smooth sliding window navigation and
                sandboxed file security.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-400 text-xs font-mono font-bold">
                    /
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-foreground">
                      Interactive Dropdown
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Type &apos;/&apos; for arrow-key command palette
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-400 text-xs font-mono font-bold">
                    🤖
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-foreground">50+ Synced Models</div>
                    <div className="text-[11px] text-muted-foreground">
                      12-item sliding window navigation across all models
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-400 text-xs font-mono font-bold">
                    📊
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-foreground">Project Summary</div>
                    <div className="text-[11px] text-muted-foreground">
                      Instant architecture &amp; git scan with /summary
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-400 text-xs font-mono font-bold">
                    🔑
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-foreground">Cloud Key Sync</div>
                    <div className="text-[11px] text-muted-foreground">
                      1-click web login via /login to sync keys
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-2">
                <code className="rounded-lg bg-muted/80 px-3 py-1.5 font-mono text-xs text-foreground border border-border/80">
                  npm link
                </code>
                <span className="text-xs text-muted-foreground">then run</span>
                <code className="rounded-lg bg-violet-500/10 px-3 py-1.5 font-mono text-xs font-semibold text-violet-600 dark:text-violet-400 border border-violet-500/30">
                  bhavya-code
                </code>
              </div>
            </div>

            {/* Terminal Window Mockup */}
            <div className="w-full lg:w-[470px] shrink-0 rounded-2xl border border-border/80 bg-[#0d1117] p-4 text-left font-mono text-xs shadow-2xl text-slate-200">
              {/* Window Controls */}
              <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
                <div className="flex items-center gap-1.5">
                  <div className="h-3 w-3 rounded-full bg-red-500/80" />
                  <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                  <div className="h-3 w-3 rounded-full bg-green-500/80" />
                </div>
                <div className="text-[11px] text-slate-400 font-sans font-medium">
                  bhavya-code — Terminal
                </div>
                <div className="w-8" />
              </div>

              {/* Terminal Body */}
              <div className="space-y-2 text-[11px] leading-relaxed">
                <div className="text-slate-400">
                  <span className="text-emerald-400">✓</span> Logged in as{" "}
                  <span className="text-slate-200">bhavyasavaliya.bs@gmail.com</span> (5 keys
                  synced)
                </div>
                <div className="text-slate-400">
                  Workspace: <span className="text-slate-300">~/bhavya-ai</span>
                </div>
                <div className="pt-1">
                  <span className="text-violet-400 font-semibold">
                    bhavya-code [Qwen 3.8 27B]&gt;
                  </span>{" "}
                  <span className="text-white font-bold">/</span>
                </div>

                <div className="mt-2 rounded-lg bg-slate-900/90 border border-slate-800 p-2.5 space-y-1">
                  <div className="text-cyan-400 font-semibold text-[10px]">
                    Command Palette (Use ↑/↓ arrows, Enter to select):
                  </div>
                  <div className="text-cyan-300 bg-cyan-950/40 rounded px-1.5 py-0.5">
                    ❯ 🤖 <span className="font-bold">/model</span> Switch AI Model{" "}
                    <span className="text-slate-400">— 50+ models synced</span>
                  </div>
                  <div className="text-slate-400 px-1.5 py-0.5">
                    &nbsp; 📊 <span className="text-slate-300 font-bold">/summary</span> Project
                    Architecture Summary
                  </div>
                  <div className="text-slate-400 px-1.5 py-0.5">
                    &nbsp; ℹ️ <span className="text-slate-300 font-bold">/status</span> Check
                    Session Status
                  </div>
                  <div className="text-slate-400 px-1.5 py-0.5">
                    &nbsp; 🔑 <span className="text-slate-300 font-bold">/login</span> Sync Cloud
                    API Keys
                  </div>
                  <div className="text-slate-500 px-1.5 py-0.5">
                    &nbsp; 🧹 <span className="text-slate-400">/clear</span> Reset Conversation
                    Tokens
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Feature Comparison Table */}
        <section className="mt-16 rounded-3xl border border-border/80 bg-card/60 p-6 sm:p-8 shadow-xs">
          <div className="text-center mb-8">
            <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              Clear Comparison
            </span>
            <h2 className="mt-3 font-display text-2xl font-bold tracking-tight sm:text-3xl">
              Why Choose Bhavya AI?
            </h2>
            <p className="mt-1.5 text-sm text-muted-foreground">
              See how Bhavya AI compares with single-provider subscription plans.
            </p>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border/70 bg-background/80">
            <table className="w-full min-w-[680px] text-sm">
              <thead>
                <tr className="border-b border-border/80 text-left bg-muted/30">
                  <th className="p-4 font-semibold text-foreground">Capability</th>
                  <th className="p-4 text-center font-medium text-muted-foreground">
                    ChatGPT Plus
                  </th>
                  <th className="p-4 text-center font-medium text-muted-foreground">Claude Pro</th>
                  <th className="bg-primary/10 p-4 text-center font-bold text-primary">
                    Bhavya AI
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {COMPARISON_ROWS.map(([feature, gpt, claude, bhavya]) => (
                  <tr key={feature} className="hover:bg-muted/20 transition-colors">
                    <td className="p-4 font-medium text-foreground">{feature}</td>
                    <td className="p-4 text-center">
                      <CellView v={gpt} />
                    </td>
                    <td className="p-4 text-center">
                      <CellView v={claude} />
                    </td>
                    <td className="bg-primary/5 p-4 text-center">
                      <CellView v={bhavya} highlight />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Creator Info Section */}
        <section className="mt-14 rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-primary/5 p-6 sm:p-8 shadow-xs">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-primary to-indigo-600 font-display text-2xl font-bold text-primary-foreground shadow-md">
              B
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-xl font-bold">Created by Bhavya Savaliya</h2>
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  Full Stack Developer
                </span>
              </div>
              <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                Bhavya AI is an open, modern AI platform built to give users and developers full
                freedom over their models, tools, and conversations. Have a suggestion, feedback, or
                want to collaborate? Feel free to connect!
              </p>
              <div className="mt-4 flex flex-wrap gap-2.5">
                <Button asChild variant="outline" size="sm" className="rounded-full gap-1.5">
                  <a
                    href="https://www.linkedin.com/in/bhavya-savaliya-a16071201/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Linkedin className="h-4 w-4 text-[#0A66C2]" /> LinkedIn Profile
                  </a>
                </Button>
                <Button asChild variant="outline" size="sm" className="rounded-full gap-1.5">
                  <a href="mailto:bhavyasavaliya.bs@gmail.com">
                    <Mail className="h-4 w-4 text-primary" /> bhavyasavaliya.bs@gmail.com
                  </a>
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Bottom CTA Banner */}
        <section className="py-16 text-center">
          <h2 className="font-display text-2xl font-bold sm:text-3xl">
            Ready to explore smarter AI chatting?
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            No credit card or setup required. Choose your model and start chatting immediately.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="rounded-full gap-2 shadow-md font-medium">
              <Link to="/">
                <MessageSquare className="h-4 w-4" /> Open Chat Window{" "}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="rounded-full gap-2 font-medium">
              <Link to="/compare">
                <Swords className="h-4 w-4" /> Compare Models in Arena
              </Link>
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
