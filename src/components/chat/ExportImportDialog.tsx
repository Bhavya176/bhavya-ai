import { useState, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FileDown, FileUp, FileText, Code, Printer, FileJson, Upload } from "lucide-react";
import {
  exportToMarkdown,
  exportToHtml,
  exportToPdf,
  exportToJson,
  parseImportedJson,
} from "@/lib/exportImport";
import { useChatStore } from "@/lib/chatStore";
import type { Conversation } from "@/lib/types";
import { toast } from "sonner";

interface ExportImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversation?: Conversation | null;
}

export function ExportImportDialog({ open, onOpenChange, conversation }: ExportImportDialogProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);

  const handleExport = (type: "md" | "html" | "pdf" | "json") => {
    if (!conversation) {
      toast.error("No active conversation to export.");
      return;
    }
    if (conversation.messages.length === 0) {
      toast.error("Conversation is empty.");
      return;
    }

    try {
      if (type === "md") exportToMarkdown(conversation);
      else if (type === "html") exportToHtml(conversation);
      else if (type === "pdf") exportToPdf(conversation);
      else if (type === "json") exportToJson(conversation);
      toast.success(`Exported chat as ${type.toUpperCase()}!`);
      onOpenChange(false);
    } catch (e) {
      toast.error(`Export failed: ${(e as Error).message}`);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const imported = parseImportedJson(text);
      if (!imported || imported.length === 0) {
        throw new Error("No valid conversations found in file.");
      }

      useChatStore.setState((s) => ({
        conversations: [...imported, ...s.conversations],
        activeId: imported[0].id,
      }));

      toast.success(
        `Successfully imported ${imported.length} conversation${imported.length === 1 ? "" : "s"}!`,
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(`Import error: ${(err as Error).message}`);
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileDown className="h-5 w-5 text-primary" />
            <span>Export / Import Chat</span>
          </DialogTitle>
          <DialogDescription>
            Download your conversations in multiple formats or import existing chats from ChatGPT /
            Claude.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="export" className="mt-2 w-full">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="export" className="flex items-center gap-1.5">
              <FileDown className="h-4 w-4" /> Export
            </TabsTrigger>
            <TabsTrigger value="import" className="flex items-center gap-1.5">
              <FileUp className="h-4 w-4" /> Import
            </TabsTrigger>
          </TabsList>

          <TabsContent value="export" className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                variant="outline"
                onClick={() => handleExport("md")}
                className="h-20 flex-col gap-2 border-border/80 hover:border-primary hover:bg-primary/5"
              >
                <FileText className="h-5 w-5 text-primary" />
                <div className="text-center">
                  <div className="font-medium text-xs">Markdown (.md)</div>
                  <div className="text-[10px] text-muted-foreground">Notes & docs</div>
                </div>
              </Button>

              <Button
                variant="outline"
                onClick={() => handleExport("html")}
                className="h-20 flex-col gap-2 border-border/80 hover:border-primary hover:bg-primary/5"
              >
                <Code className="h-5 w-5 text-amber-500" />
                <div className="text-center">
                  <div className="font-medium text-xs">HTML Webpage</div>
                  <div className="text-[10px] text-muted-foreground">Self-contained styled</div>
                </div>
              </Button>

              <Button
                variant="outline"
                onClick={() => handleExport("pdf")}
                className="h-20 flex-col gap-2 border-border/80 hover:border-primary hover:bg-primary/5"
              >
                <Printer className="h-5 w-5 text-emerald-500" />
                <div className="text-center">
                  <div className="font-medium text-xs">PDF / Print</div>
                  <div className="text-[10px] text-muted-foreground">Printable document</div>
                </div>
              </Button>

              <Button
                variant="outline"
                onClick={() => handleExport("json")}
                className="h-20 flex-col gap-2 border-border/80 hover:border-primary hover:bg-primary/5"
              >
                <FileJson className="h-5 w-5 text-sky-500" />
                <div className="text-center">
                  <div className="font-medium text-xs">JSON Backup</div>
                  <div className="text-[10px] text-muted-foreground">Full data backup</div>
                </div>
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="import" className="space-y-4 pt-4">
            <div
              role="button"
              tabIndex={0}
              aria-disabled={importing}
              onClick={() => {
                if (!importing) fileInputRef.current?.click();
              }}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !importing) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className="flex flex-col items-center justify-center border-2 border-dashed border-border/80 hover:border-primary/80 rounded-xl p-6 cursor-pointer bg-muted/20 hover:bg-primary/5 transition-all text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Upload className="h-8 w-8 text-primary mb-2" />
              <p className="text-sm font-medium text-foreground">
                {importing ? "Importing…" : "Upload Export File"}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Select a JSON export from Bhavya AI, ChatGPT (
                <code className="text-[11px]">conversations.json</code>), or Claude
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                disabled={importing}
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
