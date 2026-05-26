// Theme: applies a class to <html>. "system" follows prefers-color-scheme.
// Variants: light, dark, sepia, amoled.

import { useEffect } from "react";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

export type Theme = "light" | "dark" | "sepia" | "amoled" | "system";

interface ThemeState {
  theme: Theme;
  setTheme: (t: Theme) => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: "light",
      setTheme: (theme) => set({ theme }),
    }),
    {
      name: "bhavya-ai-theme-v1",
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

function applyClass(theme: Theme) {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  html.classList.remove("dark", "sepia", "amoled");
  let resolved: Theme = theme;
  if (theme === "system") {
    resolved = window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  if (resolved === "dark") html.classList.add("dark");
  else if (resolved === "sepia") html.classList.add("sepia");
  else if (resolved === "amoled") html.classList.add("dark", "amoled");
}

export function ThemeBridge() {
  const theme = useThemeStore((s) => s.theme);
  useEffect(() => {
    applyClass(theme);
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => applyClass("system");
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [theme]);
  return null;
}
