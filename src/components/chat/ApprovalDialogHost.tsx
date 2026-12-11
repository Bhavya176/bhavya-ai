// Renders pending human-in-the-loop approvals (tool calls, memory writes).
// Must be mounted wherever streamChat runs with tools; with no host mounted,
// approval requests fail closed (denied).

import { useEffect } from "react";
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { registerApprovalHost, resolveApproval, useApprovalStore } from "@/lib/toolApproval";

export function ApprovalDialogHost() {
  const current = useApprovalStore((s) => s.queue[0]);
  const pendingCount = useApprovalStore((s) => s.queue.length);

  useEffect(() => registerApprovalHost(), []);

  if (!current) return null;

  return (
    <AlertDialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) resolveApproval(current.id, "deny");
      }}
    >
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay className="fixed inset-0 z-[300] bg-black/70" />
        <AlertDialogPrimitive.Content
          className="fixed left-1/2 top-1/2 z-[301] grid w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-background p-5 shadow-xl"
          onEscapeKeyDown={() => resolveApproval(current.id, "deny")}
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
            <div className="space-y-1">
              <AlertDialogPrimitive.Title className="text-base font-semibold">
                {current.title}
              </AlertDialogPrimitive.Title>
              <AlertDialogPrimitive.Description className="text-sm text-muted-foreground">
                {current.description}
              </AlertDialogPrimitive.Description>
            </div>
          </div>

          {current.kind === "tool" && (
            <div className="text-xs text-muted-foreground">
              Tool: <code className="rounded bg-muted px-1 py-0.5">{current.toolName}</code>
              {pendingCount > 1 ? ` · ${pendingCount - 1} more waiting` : ""}
            </div>
          )}

          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/50 p-3 text-xs">
            {current.summary}
          </pre>
          {current.detail && (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/30 p-3 font-mono text-[11px]">
              {current.detail}
            </pre>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => resolveApproval(current.id, "deny")} autoFocus>
              Deny
            </Button>
            {current.allowScopeOption && (
              <Button
                variant="secondary"
                onClick={() => resolveApproval(current.id, "allow-scope")}
              >
                Allow this tool for this chat
              </Button>
            )}
            <Button onClick={() => resolveApproval(current.id, "approve")}>
              {current.approveLabel}
            </Button>
          </div>
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
}
