// Agent picker: select a custom agent persona, or create a new one.
// Shown as a dropdown from the chat header.

import { useState } from "react";
import { Sparkles, Plus, Trash2, Bot, Plug, Pencil, RotateCcw, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { useAgentsStore, type Agent } from "@/lib/agentsStore";
import { useMcpStore } from "@/lib/mcpStore";
import { useAllModels } from "@/lib/dynamicModels";
import type { ModeId } from "@/lib/modes";
import { MODES } from "@/lib/modes";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface AgentPickerProps {
  activeAgentId: string | null;
  onSelect: (agent: Agent | null) => void;
}

const EMOJIS = ["🎨", "🔍", "🏗️", "🧪", "🛡️", "🗄️", "📚", "🎓", "🤖", "🚀", "📊", "⚡"];

export function AgentPicker({ activeAgentId, onSelect }: AgentPickerProps) {
  const { agents, addAgent, updateAgent, deleteAgent, setActiveAgent, resetDefaults } =
    useAgentsStore();
  const mcpServers = useMcpStore((s) => s.servers);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("🎨");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [modelId, setModelId] = useState("");
  const [mode, setMode] = useState<ModeId>("default");
  const [temperature, setTemperature] = useState(0.5);
  const [autoOpenArtifact, setAutoOpenArtifact] = useState(false);
  const [selectedMcpIds, setSelectedMcpIds] = useState<string[]>([]);
  const allModels = useAllModels();

  const activeAgent = agents.find((a) => a.id === activeAgentId) ?? null;

  const toggleMcpBinding = (id: string) => {
    setSelectedMcpIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const openCreateDialog = () => {
    setEditingId(null);
    setName("");
    setEmoji("🎨");
    setDescription("");
    setSystemPrompt("");
    setModelId("");
    setMode("default");
    setTemperature(0.5);
    setAutoOpenArtifact(false);
    setSelectedMcpIds([]);
    setDialogOpen(true);
  };

  const openEditDialog = (agent: Agent) => {
    setEditingId(agent.id);
    setName(agent.name);
    setEmoji(agent.emoji);
    setDescription(agent.description);
    setSystemPrompt(agent.systemPrompt);
    setModelId(agent.modelId ?? "");
    setMode(agent.mode);
    setTemperature(agent.temperature);
    setAutoOpenArtifact(Boolean(agent.autoOpenArtifact));
    setSelectedMcpIds(agent.mcpServerIds ?? []);
    setDialogOpen(true);
  };

  const handleSave = () => {
    if (!name.trim()) {
      toast.error("Give your agent a name");
      return;
    }
    if (!systemPrompt.trim()) {
      toast.error("Add a system prompt for your agent");
      return;
    }
    const payload = {
      name: name.trim(),
      emoji,
      description: description.trim() || name.trim(),
      systemPrompt: systemPrompt.trim(),
      modelId: modelId.trim() || undefined,
      mode,
      temperature,
      autoOpenArtifact,
      mcpServerIds: selectedMcpIds.length > 0 ? selectedMcpIds : undefined,
    };
    if (editingId) {
      updateAgent(editingId, payload);
      toast.success(`Agent "${name.trim()}" updated`);
    } else {
      addAgent(payload);
      toast.success(`Agent "${name.trim()}" created`);
    }
    setDialogOpen(false);
    setEditingId(null);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant={activeAgent ? "default" : "ghost"}
            className="h-8 gap-1.5 text-xs"
            title="Select an AI agent persona"
          >
            {activeAgent ? (
              <>
                <span className="text-base leading-none">{activeAgent.emoji}</span>
                <span className="hidden sm:inline">{activeAgent.name}</span>
              </>
            ) : (
              <>
                <Bot className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Agents</span>
              </>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80 max-h-96 overflow-y-auto">
          <DropdownMenuLabel className="text-xs">AI Agents</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              setActiveAgent(null);
              onSelect(null);
            }}
          >
            <Sparkles className="mr-2 h-3.5 w-3.5" />
            <span>Default (no agent)</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {agents.map((a) => (
            <DropdownMenuItem
              key={a.id}
              onClick={() => {
                setActiveAgent(a.id);
                onSelect(a);
              }}
              className={cn(a.id === activeAgentId && "bg-primary/10")}
            >
              <span className="mr-2 text-base leading-none">{a.emoji}</span>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium">{a.name}</span>
                  {a.autoOpenArtifact && (
                    <span className="rounded bg-violet-500/15 px-1 py-0.2 text-[9px] font-semibold text-violet-600 dark:text-violet-400">
                      Canvas
                    </span>
                  )}
                  {a.mcpServerIds && a.mcpServerIds.length > 0 && (
                    <span className="rounded bg-primary/10 px-1 py-0.2 text-[9px] font-semibold text-primary">
                      {a.mcpServerIds.length} MCP
                    </span>
                  )}
                </div>
                <span className="truncate text-[11px] text-muted-foreground">{a.description}</span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openEditDialog(a);
                }}
                className="ml-1 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                title="Edit agent"
                aria-label={`Edit ${a.name}`}
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteAgent(a.id);
                  if (a.id === activeAgentId) onSelect(null);
                }}
                className="ml-0.5 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                title="Delete agent"
                aria-label={`Delete ${a.name}`}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={openCreateDialog}>
            <Plus className="mr-2 h-3.5 w-3.5" />
            <span>Create new agent…</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              resetDefaults();
              toast.success("Built-in agents restored (custom agents kept)");
            }}
          >
            <RotateCcw className="mr-2 h-3.5 w-3.5" />
            <span>Reset built-in agents</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit AI Agent" : "Create AI Agent"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Emoji</label>
              <div className="flex flex-wrap gap-1.5">
                {EMOJIS.map((e) => (
                  <button
                    key={e}
                    onClick={() => setEmoji(e)}
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-lg text-lg transition-colors",
                      emoji === e
                        ? "bg-primary/20 ring-2 ring-primary"
                        : "bg-muted hover:bg-muted/80",
                    )}
                  >
                    {e}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Name</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. SQL Expert"
                className="text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Description</label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short tagline"
                className="text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">System Prompt</label>
              <Textarea
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="You are an expert at…"
                rows={4}
                className="text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Mode</label>
              <div className="flex flex-wrap gap-1.5">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setMode(m.id)}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs transition-colors",
                      mode === m.id
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted hover:bg-muted/80",
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                Temperature: {temperature.toFixed(1)}
              </label>
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(parseFloat(e.target.value))}
                className="w-full"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Model (optional)</label>
              <select
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              >
                <option value="">Keep current selected model</option>
                {allModels
                  .filter((m) => !m.isImage)
                  .slice(0, 40)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
              </select>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
              <input
                type="checkbox"
                checked={autoOpenArtifact}
                onChange={(e) => setAutoOpenArtifact(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              <Layers className="h-3.5 w-3.5 text-violet-500" />
              <span>Auto-open HTML / React / SVG / Mermaid output in Live Artifacts Canvas</span>
            </label>
            {mcpServers.length > 0 && (
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium">
                  <Plug className="h-3.5 w-3.5 text-primary" />
                  <span>Attach MCP Tool Servers (optional)</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {mcpServers.map((srv) => {
                    const active = selectedMcpIds.includes(srv.id);
                    return (
                      <button
                        key={srv.id}
                        type="button"
                        onClick={() => toggleMcpBinding(srv.id)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-xs transition-colors",
                          active
                            ? "border-primary bg-primary/15 text-primary font-medium"
                            : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {srv.name} ({srv.tools.length} tools)
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave}>{editingId ? "Save changes" : "Create agent"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
