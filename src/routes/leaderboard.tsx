// Local Elo leaderboard built from blind battle votes in /compare.

import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Trophy, RotateCcw, Swords, Gauge } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLeaderboard, resetLeaderboard } from "@/lib/leaderboardStore";
import { getModel, MODELS } from "@/lib/models";

export const Route = createFileRoute("/leaderboard")({
  component: LeaderboardPage,
  head: () => ({
    meta: [
      { title: "Leaderboard · Bhavya AI" },
      {
        name: "description",
        content:
          "Community-voted Elo leaderboard of AI models from blind side-by-side battles in Bhavya AI.",
      },
    ],
  }),
});

function LeaderboardPage() {
  const lb = useLeaderboard();
  const rows = Object.values(lb.models)
    .filter((m) => m.battles > 0 || (lb.telemetry?.[m.modelId]?.runs ?? 0) > 0)
    .sort((a, b) => b.rating - a.rating);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="flex h-12 items-center justify-between border-b border-border px-3">
        <Link to="/">
          <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to chat
          </Button>
        </Link>
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Trophy className="h-4 w-4 text-amber-500" />
          Arena leaderboard
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1 text-xs text-muted-foreground"
          onClick={() => {
            if (confirm("Reset all leaderboard data?")) resetLeaderboard();
          }}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </Button>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-3xl font-bold tracking-tight">Model leaderboard</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Elo ratings computed from your blind votes in{" "}
            <Link to="/compare" className="underline underline-offset-2">
              Battle mode
            </Link>
            . {lb.totalVotes} vote{lb.totalVotes === 1 ? "" : "s"} so far. Data is stored locally on
            this device.
          </p>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
            <Swords className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="mt-3 text-sm font-medium">No battles yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Head to Compare → Battle mode, vote on a few responses, and ratings will appear here.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Link to="/compare" className="inline-block">
                <Button size="sm" className="gap-1.5">
                  <Swords className="h-3.5 w-3.5" />
                  Start a battle
                </Button>
              </Link>
              <Link to="/compare" className="inline-block">
                <Button size="sm" variant="outline" className="gap-1.5">
                  <Gauge className="h-3.5 w-3.5" />
                  Run 4-Model Benchmark
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 text-left font-medium">#</th>
                  <th className="px-3 py-2.5 text-left font-medium">Model</th>
                  <th className="px-3 py-2.5 text-right font-medium">Elo</th>
                  <th className="px-3 py-2.5 text-right font-medium">Battles</th>
                  <th className="px-3 py-2.5 text-right font-medium">W / L / T</th>
                  <th className="px-3 py-2.5 text-right font-medium">Win %</th>
                  <th className="px-3 py-2.5 text-right font-medium">Avg TTFT</th>
                  <th className="px-3 py-2.5 text-right font-medium">Tok/s</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const m = MODELS.find((x) => x.id === r.modelId) ?? getModel(r.modelId);
                  const winPct = r.battles > 0 ? (r.wins / r.battles) * 100 : 0;
                  const tel = lb.telemetry?.[r.modelId];
                  return (
                    <tr key={r.modelId} className="border-t border-border hover:bg-muted/30">
                      <td className="px-3 py-3 text-muted-foreground">
                        {i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : i + 1}
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium">{m.label}</div>
                        <div className="text-xs text-muted-foreground">
                          {m.provider} · {m.modelId}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold">{r.rating}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{r.battles}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-xs text-muted-foreground">
                        {r.wins} / {r.losses} / {r.ties}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{winPct.toFixed(0)}%</td>
                      <td className="px-3 py-3 text-right font-mono text-xs text-muted-foreground">
                        {tel ? `${tel.avgTtftMs}ms` : "—"}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs text-emerald-500">
                        {tel ? `${tel.avgTokensPerSec}` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
