// Local Elo-based leaderboard for blind model battles.
// Stored in localStorage — no backend changes required.

import { useEffect, useState } from "react";

const KEY = "bhavya:leaderboard:v1";
const K = 24;
const INITIAL = 1000;

export type Outcome = "a" | "b" | "tie" | "bothbad";

export interface ModelStats {
  modelId: string;
  rating: number;
  wins: number;
  losses: number;
  ties: number;
  battles: number;
}

export interface LeaderboardState {
  models: Record<string, ModelStats>;
  totalVotes: number;
}

function load(): LeaderboardState {
  if (typeof window === "undefined") return { models: {}, totalVotes: 0 };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { models: {}, totalVotes: 0 };
    return JSON.parse(raw) as LeaderboardState;
  } catch {
    return { models: {}, totalVotes: 0 };
  }
}

function save(s: LeaderboardState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    window.dispatchEvent(new CustomEvent("bhavya:leaderboard-updated"));
  } catch {
    /* ignore */
  }
}

function ensure(s: LeaderboardState, modelId: string): ModelStats {
  if (!s.models[modelId]) {
    s.models[modelId] = {
      modelId,
      rating: INITIAL,
      wins: 0,
      losses: 0,
      ties: 0,
      battles: 0,
    };
  }
  return s.models[modelId];
}

function expected(a: number, b: number): number {
  return 1 / (1 + Math.pow(10, (b - a) / 400));
}

export function recordBattle(modelA: string, modelB: string, outcome: Outcome) {
  if (modelA === modelB) return;
  const s = load();
  const A = ensure(s, modelA);
  const B = ensure(s, modelB);
  const ea = expected(A.rating, B.rating);
  const eb = 1 - ea;

  let sa = 0.5;
  let sb = 0.5;
  if (outcome === "a") {
    sa = 1;
    sb = 0;
    A.wins++;
    B.losses++;
  } else if (outcome === "b") {
    sa = 0;
    sb = 1;
    B.wins++;
    A.losses++;
  } else {
    A.ties++;
    B.ties++;
  }

  // "bothbad" still counts as a tie for rating but doesn't reward either
  if (outcome === "bothbad") {
    sa = 0.5;
    sb = 0.5;
  }

  A.rating = Math.round(A.rating + K * (sa - ea));
  B.rating = Math.round(B.rating + K * (sb - eb));
  A.battles++;
  B.battles++;
  s.totalVotes++;
  save(s);
}

export function getLeaderboard(): LeaderboardState {
  return load();
}

export function resetLeaderboard() {
  save({ models: {}, totalVotes: 0 });
}

export function useLeaderboard(): LeaderboardState {
  const [state, setState] = useState<LeaderboardState>(() =>
    typeof window === "undefined" ? { models: {}, totalVotes: 0 } : load(),
  );
  useEffect(() => {
    const refresh = () => setState(load());
    refresh();
    window.addEventListener("bhavya:leaderboard-updated", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("bhavya:leaderboard-updated", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return state;
}
