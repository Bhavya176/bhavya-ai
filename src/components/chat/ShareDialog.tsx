import { useEffect, useState } from "react";
import { Copy, Link2, Loader2 } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import {
  getConversationShareState,
  setConversationShare,
  type ShareMessageInput,
} from "@/lib/share.functions";
import type { ChatMessage } from "@/lib/types";

interface Props {
  conversationId: string | null;
  title?: string;
  modelId?: string;
  messages?: ChatMessage[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function ShareDialog({
  conversationId,
  title,
  modelId,
  messages,
  open,
  onOpenChange,
}: Props) {
  const { user } = useAuth();
  const getState = useServerFn(getConversationShareState);
  const setShare = useServerFn(setConversationShare);
  const [shareId, setShareId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!open || !conversationId || !user) {
      setShareId(null);
      return;
    }
    setLoading(true);
    getState({ data: { conversationId } })
      .then((r) => setShareId(r.shareId))
      .catch(() => setShareId(null))
      .finally(() => setLoading(false));
  }, [open, conversationId, user, getState]);

  const shareUrl = shareId
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/share/${shareId}`
    : "";

  const toggle = async (enabled: boolean) => {
    if (!conversationId) return;
    setWorking(true);
    try {
      const payloadMessages: ShareMessageInput[] | undefined = enabled
        ? messages
            ?.filter(
              (m): m is ChatMessage & { role: "system" | "user" | "assistant" } =>
                m.role === "system" || m.role === "user" || m.role === "assistant",
            )
            .map((m) => ({
              id: m.id,
              role: m.role,
              content: m.content,
              modelId: m.modelId,
              modelLabel: m.modelLabel,
              createdAt: m.createdAt,
            }))
        : undefined;
      const r = await setShare({
        data: { conversationId, enabled, title, modelId, messages: payloadMessages },
      });
      setShareId(r.shareId);
      toast.success(enabled ? "Share link created" : "Share link revoked");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setWorking(false);
    }
  };

  const copy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="h-4 w-4" />
            Share this chat
          </DialogTitle>
          <DialogDescription>
            Generate a public, read-only link. Anyone with the link can view — but not edit — this
            conversation.
          </DialogDescription>
        </DialogHeader>

        {!user ? (
          <p className="rounded-md border border-dashed border-border bg-muted/30 px-3 py-4 text-sm text-muted-foreground">
            Sign in to enable sharing — share links are tied to your cloud account.
          </p>
        ) : loading ? (
          <div className="flex items-center justify-center py-6 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : (
          <div className="space-y-4">
            {!shareId && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[12px] leading-relaxed text-foreground">
                <p className="font-medium">Before you share:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                  <li>Anyone with the link can read the whole conversation.</li>
                  <li>
                    This is a <strong>live</strong> link — messages you add later also become
                    public.
                  </li>
                  <li>Don&apos;t share chats containing API keys, passwords or private data.</li>
                  <li>You can revoke the link at any time by turning the toggle off.</li>
                </ul>
              </div>
            )}
            <div className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2.5">
              <Label htmlFor="share-toggle" className="text-sm font-medium">
                Public share link
              </Label>
              <Switch
                id="share-toggle"
                checked={!!shareId}
                disabled={working}
                onCheckedChange={toggle}
              />
            </div>

            {shareId && (
              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground">
                  Anyone with this link can view the chat
                </Label>
                <div className="flex gap-2">
                  <Input readOnly value={shareUrl} className="font-mono text-xs" />
                  <Button size="icon" variant="outline" onClick={copy} title="Copy">
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  The link updates live — new messages you send appear for viewers. Disable the
                  toggle to revoke access.
                </p>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
