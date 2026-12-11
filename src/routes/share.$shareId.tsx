import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ArrowLeft, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/components/chat/Markdown";
import { getSharedConversation, type SharedMessage } from "@/lib/share.functions";

export const Route = createFileRoute("/share/$shareId")({
  loader: async ({ params }) => {
    const conv = await getSharedConversation({ data: { shareId: params.shareId } });
    if (!conv) throw notFound();
    return conv;
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.title ?? "Shared chat"} · Bhavya AI` },
      // Shared chats are unlisted: keep them out of search engines.
      { name: "robots", content: "noindex, nofollow" },
      {
        name: "description",
        content:
          "A read-only shared conversation from Bhavya AI — explore the prompts and responses.",
      },
      { property: "og:title", content: loaderData?.title ?? "Shared chat" },
      {
        property: "og:description",
        content: "Read-only AI conversation shared via Bhavya AI.",
      },
    ],
  }),
  notFoundComponent: () => (
    <div className="flex min-h-dvh items-center justify-center bg-background p-6 text-center">
      <div>
        <p className="text-lg font-semibold">Share link not found</p>
        <p className="mt-1 text-sm text-muted-foreground">
          This conversation may have been unshared or never existed.
        </p>
        <Link to="/" className="mt-4 inline-block">
          <Button size="sm">Go to Bhavya AI</Button>
        </Link>
      </div>
    </div>
  ),
  errorComponent: ({ error, reset }) => (
    <div className="flex min-h-dvh items-center justify-center bg-background p-6 text-center">
      <div>
        <p className="text-lg font-semibold">Couldn't load shared chat</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {error instanceof Error ? error.message : "Unknown error"}
        </p>
        <Button size="sm" className="mt-4" onClick={() => reset()}>
          Retry
        </Button>
      </div>
    </div>
  ),
  component: SharePage,
});

function SharePage() {
  const conv = Route.useLoaderData();
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-10 flex h-12 items-center justify-between border-b border-border bg-background/80 px-3 backdrop-blur">
        <Link to="/">
          <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs">
            <ArrowLeft className="h-3.5 w-3.5" />
            Bhavya AI
          </Button>
        </Link>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          Shared chat · read-only
        </span>
        <Link to="/">
          <Button size="sm" className="h-8 text-xs">
            Start your own
          </Button>
        </Link>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 py-8">
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">{conv.title}</h1>
        <p className="mb-6 text-xs text-muted-foreground">
          {conv.messages.length} message{conv.messages.length === 1 ? "" : "s"} · shared from Bhavya
          AI
        </p>

        {conv.messages.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-card/50 px-4 py-10 text-center text-sm text-muted-foreground">
            This conversation has no messages yet.
          </p>
        ) : (
          <div className="space-y-6">
            {conv.messages.map((m: SharedMessage) => (
              <div key={m.id} className="space-y-1.5">
                <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <span className="font-semibold">
                    {m.role === "user" ? "You" : (m.modelLabel ?? "Assistant")}
                  </span>
                </div>
                <div
                  className={
                    m.role === "user"
                      ? "rounded-2xl bg-muted/60 px-4 py-3 text-sm"
                      : "rounded-2xl bg-card px-4 py-3 text-sm"
                  }
                >
                  <Markdown content={m.content} />
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
