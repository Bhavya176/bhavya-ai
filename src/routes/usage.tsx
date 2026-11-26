// Usage dashboard — token & request charts from cloud-synced usage_events.

import { useEffect, useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, BarChart3, Activity, Coins, MessageSquare } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  CartesianGrid,
  Legend,
} from "recharts";
import { Button } from "@/components/ui/button";
import { fetchUsage, type UsageRow } from "@/lib/usageStore";
import { getModel } from "@/lib/models";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/usage")({
  component: UsagePage,
  head: () => ({
    meta: [
      { title: "Usage · Bhavya AI" },
      {
        name: "description",
        content: "Token usage and request analytics for your Bhavya AI account.",
      },
    ],
  }),
});

const RANGES = [
  { id: 7, label: "7 days" },
  { id: 30, label: "30 days" },
  { id: 90, label: "90 days" },
] as const;

function UsagePage() {
  const { user, loading: authLoading } = useAuth();
  const [days, setDays] = useState<number>(30);
  const [rows, setRows] = useState<UsageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErr(null);
    fetchUsage(days)
      .then(setRows)
      .catch((e) => setErr(e?.message ?? "Failed to load usage"))
      .finally(() => setLoading(false));
  }, [days, user, authLoading]);

  const totals = useMemo(() => {
    let input = 0,
      output = 0;
    const requests = rows.length;
    for (const r of rows) {
      input += r.input_tokens;
      output += r.output_tokens;
    }
    return { input, output, total: input + output, requests };
  }, [rows]);

  const byDay = useMemo(() => {
    const buckets = new Map<string, { day: string; tokens: number; requests: number }>();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      buckets.set(key, { day: key.slice(5), tokens: 0, requests: 0 });
    }
    for (const r of rows) {
      const key = r.created_at.slice(0, 10);
      const b = buckets.get(key);
      if (b) {
        b.tokens += r.total_tokens;
        b.requests += 1;
      }
    }
    return Array.from(buckets.values());
  }, [rows, days]);

  const byModel = useMemo(() => {
    const map = new Map<string, { model: string; tokens: number; requests: number }>();
    for (const r of rows) {
      const label = getModel(r.model_id).label;
      const cur = map.get(label) ?? { model: label, tokens: 0, requests: 0 };
      cur.tokens += r.total_tokens;
      cur.requests += 1;
      map.set(label, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 10);
  }, [rows]);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="flex h-12 items-center justify-between border-b border-border px-3">
        <Link to="/">
          <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to chat
          </Button>
        </Link>
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <BarChart3 className="h-4 w-4 text-primary" /> Usage dashboard
        </span>
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <Button
              key={r.id}
              size="sm"
              variant={days === r.id ? "default" : "ghost"}
              className="h-8 text-xs"
              onClick={() => setDays(r.id)}
            >
              {r.label}
            </Button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8">
        {authLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !user ? (
          <div className="rounded-xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
            <p className="text-sm font-medium">Sign in to see your usage</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Usage is synced to your account so it follows you across devices.
            </p>
            <Link to="/auth" className="mt-4 inline-block">
              <Button size="sm">Sign in</Button>
            </Link>
          </div>
        ) : err ? (
          <p className="text-sm text-destructive">{err}</p>
        ) : loading ? (
          <p className="text-sm text-muted-foreground">Loading usage…</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard
                icon={<MessageSquare className="h-4 w-4" />}
                label="Requests"
                value={totals.requests.toLocaleString()}
              />
              <StatCard
                icon={<Coins className="h-4 w-4" />}
                label="Input tokens"
                value={totals.input.toLocaleString()}
              />
              <StatCard
                icon={<Coins className="h-4 w-4" />}
                label="Output tokens"
                value={totals.output.toLocaleString()}
              />
              <StatCard
                icon={<Activity className="h-4 w-4" />}
                label="Total tokens"
                value={totals.total.toLocaleString()}
                accent
              />
            </div>

            <section className="mt-8 rounded-xl border border-border bg-card p-4">
              <h2 className="mb-3 text-sm font-semibold">Tokens per day</h2>
              <div className="h-64 w-full">
                <ResponsiveContainer>
                  <LineChart data={byDay}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                    <XAxis dataKey="day" stroke="var(--color-muted-foreground)" fontSize={11} />
                    <YAxis yAxisId="tokens" stroke="var(--color-muted-foreground)" fontSize={11} />
                    <YAxis
                      yAxisId="requests"
                      orientation="right"
                      allowDecimals={false}
                      stroke="var(--color-chart-2)"
                      fontSize={11}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "var(--color-popover)",
                        border: "1px solid var(--color-border)",
                        fontSize: 12,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line
                      yAxisId="tokens"
                      type="monotone"
                      dataKey="tokens"
                      name="Tokens"
                      stroke="var(--color-primary)"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      yAxisId="requests"
                      type="monotone"
                      dataKey="requests"
                      name="Requests"
                      stroke="var(--color-chart-2)"
                      strokeWidth={2}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="mt-6 rounded-xl border border-border bg-card p-4">
              <h2 className="mb-3 text-sm font-semibold">Top models by tokens</h2>
              {byModel.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No usage yet — chat with a model to see stats.
                </p>
              ) : (
                <div className="h-72 w-full">
                  <ResponsiveContainer>
                    <BarChart data={byModel} layout="vertical" margin={{ left: 80 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                      <XAxis type="number" stroke="var(--color-muted-foreground)" fontSize={11} />
                      <YAxis
                        type="category"
                        dataKey="model"
                        stroke="var(--color-muted-foreground)"
                        fontSize={11}
                        width={130}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "var(--color-popover)",
                          border: "1px solid var(--color-border)",
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="tokens" fill="var(--color-primary)" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            <p className="mt-4 text-[11px] text-muted-foreground">
              Token counts are estimated (≈ 4 chars/token) since most providers don't return exact
              counts via streaming.
            </p>
          </>
        )}
      </main>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className={`rounded-xl border border-border p-4 ${accent ? "bg-primary/10" : "bg-card"}`}>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}
