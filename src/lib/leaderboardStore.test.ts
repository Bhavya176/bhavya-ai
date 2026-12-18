import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getLeaderboard,
  recordBattle,
  recordBenchmarkRanking,
  resetLeaderboard,
} from "./leaderboardStore";

describe("leaderboardStore", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
    resetLeaderboard();
  });

  it("records bothbad as losses for both models rather than ties", () => {
    recordBattle("model-a", "model-b", "bothbad");
    const board = getLeaderboard();
    expect(board.models["model-a"].losses).toBe(1);
    expect(board.models["model-a"].ties).toBe(0);
    expect(board.models["model-b"].losses).toBe(1);
    expect(board.models["model-b"].ties).toBe(0);
    expect(board.totalVotes).toBe(1);
  });

  it("does not inflate human totalVotes on synthetic benchmark rankings", () => {
    recordBenchmarkRanking(["m1", "m2", "m3"]);
    const board = getLeaderboard();
    expect(board.totalVotes).toBe(0);
    expect(board.models["m1"].wins).toBe(2);
    expect(board.models["m3"].losses).toBe(2);
  });
});
