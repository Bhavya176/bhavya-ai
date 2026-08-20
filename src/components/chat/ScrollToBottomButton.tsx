import { ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ScrollToBottomButtonProps {
  visible: boolean;
  onClick: () => void;
  unreadCount?: number;
}

export function ScrollToBottomButton({
  visible,
  onClick,
  unreadCount,
}: ScrollToBottomButtonProps) {
  if (!visible) return null;

  return (
    <div className="absolute bottom-24 right-6 z-20 animate-message-in">
      <Button
        size="icon"
        variant="secondary"
        onClick={onClick}
        className={cn(
          "h-9 w-9 rounded-full shadow-md border border-border/80 bg-card/90 backdrop-blur-md hover:bg-card hover:scale-105 transition-all text-foreground"
        )}
        title="Scroll to bottom"
      >
        <ArrowDown className="h-4 w-4" />
        {unreadCount && unreadCount > 0 ? (
          <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground">
            {unreadCount}
          </span>
        ) : null}
      </Button>
    </div>
  );
}
