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
} from "lucide-react";
import { Button } from "@/components/ui/button";

const URL = "https://bhavya-ai.lovable.app/about";
const TITLE = "About Bhavya AI — One Interface, Every Frontier AI";
const DESC =
  "Why Bhavya AI beats single-provider chat apps: multi-model freedom, developer tools, AI battle arena and free BYOK access.";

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

const PILLARS = [
  {
    icon: Brain,
    title: "Multi-Model Freedom",
    text: "Switch instantly between DeepSeek V3, Google Gemini 2.5, Meta Llama 3.3 and NVIDIA NIMs in the same conversation. No lock-in.",
  },
  {
    icon: Github,
    title: "Built for Developers",
    text: "Inspect full GitHub repos, paste crash traces for 1-click post-mortems, and run code in an in-browser sandbox.",
  },
  {
    icon: Swords,
    title: "Unbiased AI Arena",
    text: "Pit two models head-to-head in blind battles and check community rankings on the live Elo Leaderboard.",
  },
  {
    icon: KeyRound,
    title: "Truly Accessible & BYOK",
    text: "Enjoy free frontier models or bring your own API keys for unlimited, ultra-fast inference — no $20/month fee.",
  },
];

type Cell = string | boolean;
const ROWS: [string, Cell, Cell, Cell][] = [
  ["Model choice", "OpenAI only", "Anthropic only", "DeepSeek, Gemini, Meta, NVIDIA & more"],
  ["Price", "$20 / month", "$20 / month", "Free tier + Bring Your Own Key"],
  ["GitHub Repo Inspector", false, false, "Built-in (tree, code & docs)"],
  ["Smart Stack Trace Post-Mortem", false, false, "1-click root cause & fix"],
  ["Model Battle Mode & Elo", false, false, "Live side-by-side arena"],
  ["In-browser code sandbox", "Server-side only", "Server-side only", "Web Worker sandbox"],
  ["PWA & browser extension", "Web / mobile app", "Web / mobile app", "PWA + extension download"],
];

function CellView({ v, highlight }: { v: Cell; highlight?: boolean }) {
  if (v === false) return <X className="mx-auto h-4 w-4 text-muted-foreground" />;
  return (
    <span
      className={
        highlight
          ? "inline-flex items-center gap-1 font-medium text-foreground"
          : "text-muted-foreground"
      }
    >
      {highlight && <Check className="h-4 w-4 shrink-0 text-primary" />}
      {v}
    </span>
  );
}

function AboutPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Back to chat
        </Link>

        <section className="py-12 text-center sm:py-16">
          <span className="inline-block rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            The Open Multi-Model AI Workspace
          </span>
          <h1 className="mx-auto mt-5 max-w-3xl font-display text-4xl font-semibold tracking-tight sm:text-5xl">
            One Interface. Every Frontier AI. Zero Lock-in.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-muted-foreground sm:text-lg">
            Stop paying $20/month for single-provider walls. Bhavya AI brings the world's best
            models — DeepSeek, Gemini, Llama and NVIDIA NIM — into one fast, developer-first
            platform.
          </p>
        </section>

        <section>
          <h2 className="mb-6 text-center font-display text-2xl font-semibold">
            Why Bhavya AI over ChatGPT & Claude?
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {PILLARS.map(({ icon: Icon, title, text }) => (
              <div key={title} className="rounded-2xl border border-border bg-card p-5 shadow-sm">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="font-semibold">{title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-16">
          <h2 className="mb-6 text-center font-display text-2xl font-semibold">
            Feature comparison
          </h2>
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="p-4 font-medium">Feature</th>
                  <th className="p-4 text-center font-medium">ChatGPT Plus</th>
                  <th className="p-4 text-center font-medium">Claude Pro</th>
                  <th className="bg-primary/10 p-4 text-center font-semibold text-primary">
                    Bhavya AI
                  </th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map(([f, a, b, c]) => (
                  <tr key={f} className="border-b border-border last:border-0">
                    <td className="p-4 font-medium">{f}</td>
                    <td className="p-4 text-center">
                      <CellView v={a} />
                    </td>
                    <td className="p-4 text-center">
                      <CellView v={b} />
                    </td>
                    <td className="bg-primary/5 p-4 text-center">
                      <CellView v={c} highlight />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-16 rounded-2xl border border-border bg-card p-6 sm:p-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-primary font-display text-2xl font-semibold text-primary-foreground">
              B
            </div>
            <div className="flex-1">
              <h2 className="font-display text-xl font-semibold">Built by Bhavya Savaliya</h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                A personal AI project crafted for builders, engineers and power users who want full
                control over their AI workflow. Have feedback, a feature request, or want to
                collaborate? Reach out directly!
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button asChild variant="outline" size="sm" className="rounded-full">
                  <a
                    href="https://www.linkedin.com/in/bhavya-savaliya-a16071201/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Linkedin className="h-4 w-4" /> LinkedIn
                  </a>
                </Button>
                <Button asChild variant="outline" size="sm" className="rounded-full">
                  <a href="mailto:bhavyasavaliya.bs@gmail.com">
                    <Mail className="h-4 w-4" /> bhavyasavaliya.bs@gmail.com
                  </a>
                </Button>
              </div>
            </div>
          </div>
        </section>

        <section className="py-16 text-center">
          <h2 className="font-display text-2xl font-semibold">
            Ready to experience real AI freedom?
          </h2>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="rounded-full">
              <Link to="/">
                <MessageSquare className="h-4 w-4" /> Start Chatting
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="rounded-full">
              <Link to="/compare">
                <Swords className="h-4 w-4" /> Try Battle Arena
              </Link>
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
