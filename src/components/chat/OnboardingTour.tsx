// One-time welcome tour shown on first visit. Stored in localStorage.

import { useEffect, useState } from "react";
import { Sparkles, MessageSquare, Columns2, Trophy, Wrench } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

const KEY = "bhavya:onboarded:v1";

const STEPS = [
  {
    icon: Sparkles,
    title: "Welcome to Bhavya AI 🎉",
    body: "Chat with the best AI models from Google, OpenAI, Meta, DeepSeek and more — all in one place.",
  },
  {
    icon: MessageSquare,
    title: "One chat, many models",
    body: "Pick any model from the selector. Stream responses, upload images, generate pictures, and use voice input.",
  },
  {
    icon: Wrench,
    title: "Tools that make models smarter",
    body: "Toggle the wrench to give the model web search, a calculator, and a sandboxed JS runner — it picks tools automatically.",
  },
  {
    icon: Columns2,
    title: "Battle mode in Compare",
    body: "Open Compare to pit two models against the same prompt — anonymously — and vote on the winner.",
  },
  {
    icon: Trophy,
    title: "Build the leaderboard",
    body: "Every vote updates an Elo leaderboard so you find the best model for your style.",
  },
];

export function OnboardingTour() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (!localStorage.getItem(KEY)) {
        const t = setTimeout(() => setOpen(true), 600);
        return () => clearTimeout(t);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const finish = () => {
    try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ }
    setOpen(false);
    setStep(0);
  };

  const s = STEPS[step];
  const Icon = s.icon;
  const isLast = step === STEPS.length - 1;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) finish(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <Icon className="h-6 w-6 text-primary" />
          </div>
          <DialogTitle className="text-center text-xl">{s.title}</DialogTitle>
          <DialogDescription className="text-center">{s.body}</DialogDescription>
        </DialogHeader>

        <div className="my-2 flex items-center justify-center gap-1.5">
          {STEPS.map((_, i) => (
            <span
              key={i}
              className={
                "h-1.5 rounded-full transition-all " +
                (i === step ? "w-6 bg-primary" : "w-1.5 bg-muted-foreground/30")
              }
            />
          ))}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={finish}>
            Skip
          </Button>
          <div className="flex gap-2">
            {step > 0 && (
              <Button variant="outline" size="sm" onClick={() => setStep((x) => x - 1)}>
                Back
              </Button>
            )}
            {isLast ? (
              <>
                <Link to="/compare" onClick={finish}>
                  <Button size="sm" variant="outline">
                    Try Battle
                  </Button>
                </Link>
                <Button size="sm" onClick={finish}>
                  Get started
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => setStep((x) => x + 1)}>
                Next
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
