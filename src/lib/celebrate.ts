// Confetti + haptics for milestone moments.
// Client-only; no-ops during SSR.

let seen: Set<string> | null = null;
const STORAGE_KEY = "bhavya-milestones-v1";

function loadSeen(): Set<string> {
  if (seen) return seen;
  if (typeof window === "undefined") return (seen = new Set());
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    seen = new Set<string>(raw ? JSON.parse(raw) : []);
  } catch {
    seen = new Set();
  }
  return seen;
}

function saveSeen() {
  if (typeof window === "undefined" || !seen) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...seen]));
  } catch {
    /* ignore */
  }
}

export function hasSeen(key: string): boolean {
  return loadSeen().has(key);
}

export function markSeen(key: string) {
  loadSeen().add(key);
  saveSeen();
}

function haptic(pattern: number | number[] = 30) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      /* ignore */
    }
  }
}

export async function fireConfetti(opts?: { intense?: boolean }) {
  if (typeof window === "undefined") return;
  try {
    const mod = await import("canvas-confetti");
    const confetti = mod.default;
    const colors = ["#e07a5f", "#f2cc8f", "#81b29a", "#3d5a80", "#ee6c4d"];
    if (opts?.intense) {
      const end = Date.now() + 900;
      (function frame() {
        confetti({ particleCount: 4, angle: 60, spread: 55, origin: { x: 0, y: 0.8 }, colors });
        confetti({ particleCount: 4, angle: 120, spread: 55, origin: { x: 1, y: 0.8 }, colors });
        if (Date.now() < end) requestAnimationFrame(frame);
      })();
    } else {
      confetti({ particleCount: 60, spread: 70, origin: { y: 0.75 }, colors });
    }
    haptic([20, 40, 20]);
  } catch {
    /* ignore */
  }
}

/** Fires confetti+haptic exactly once per milestone key. */
export function celebrateOnce(key: string, opts?: { intense?: boolean }) {
  if (hasSeen(key)) return;
  markSeen(key);
  void fireConfetti(opts);
}
