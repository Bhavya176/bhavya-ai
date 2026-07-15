// Mobile pull-to-refresh wrapper. Only activates on touch devices when the
// scroll container is at the top. Shows an animated spinner as the user pulls.

import { useRef, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

interface PullToRefreshProps {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onRefresh: () => Promise<void> | void;
  children: ReactNode;
  className?: string;
  /** Pull distance in px required to trigger refresh. */
  threshold?: number;
}

export function PullToRefresh({
  scrollRef,
  onRefresh,
  children,
  className,
  threshold = 70,
}: PullToRefreshProps) {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const startY = useRef<number | null>(null);
  const active = useRef(false);

  const onTouchStart = (e: React.TouchEvent) => {
    const el = scrollRef.current;
    if (!el || el.scrollTop > 0 || refreshing) return;
    startY.current = e.touches[0].clientY;
    active.current = true;
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (!active.current || startY.current == null) return;
    const dy = e.touches[0].clientY - startY.current;
    if (dy <= 0) {
      setPull(0);
      return;
    }
    // Rubber-band resistance
    const damped = Math.min(120, Math.pow(dy, 0.85));
    setPull(damped);
  };

  const onTouchEnd = async () => {
    if (!active.current) return;
    active.current = false;
    startY.current = null;
    if (pull >= threshold && !refreshing) {
      setRefreshing(true);
      setPull(48);
      try {
        await onRefresh();
      } finally {
        setRefreshing(false);
        setPull(0);
      }
    } else {
      setPull(0);
    }
  };

  const progress = Math.min(1, pull / threshold);
  const showIndicator = pull > 4 || refreshing;

  return (
    <div
      className={cn("relative h-full", className)}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <div
        className={cn(
          "pointer-events-none absolute left-0 right-0 top-0 z-20 flex items-center justify-center",
          "transition-opacity",
          showIndicator ? "opacity-100" : "opacity-0",
        )}
        style={{ height: Math.max(0, pull) }}
      >
        <div
          className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-background/90 shadow-sm backdrop-blur"
          style={{
            transform: `scale(${0.6 + progress * 0.4})`,
            transition: active.current ? "none" : "transform 200ms ease",
          }}
        >
          <RefreshCw
            className={cn(
              "h-4 w-4 text-primary",
              refreshing && "animate-spin",
            )}
            style={{
              transform: refreshing ? undefined : `rotate(${progress * 270}deg)`,
              transition: active.current ? "none" : "transform 200ms ease",
            }}
          />
        </div>
      </div>
      <div
        className="h-full"
        style={{
          transform: pull ? `translateY(${pull}px)` : undefined,
          transition: active.current ? "none" : "transform 250ms cubic-bezier(0.2, 0.8, 0.2, 1)",
        }}
      >
        {children}
      </div>
    </div>
  );
}
