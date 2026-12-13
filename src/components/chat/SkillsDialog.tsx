import { useState } from "react";
import {
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Sparkles,
  RotateCcw,
  FileText,
  FolderGit2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  mergeSkillsCatalog,
  normalizeSkillSlug,
  useSkillsStore,
  type SkillDef,
  type SkillRole,
} from "@/lib/skillsStore";
import { useLocalWorkspaceStore } from "@/lib/localWorkspaceStore";
import { toast } from "sonner";

interface SkillsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ROLE_OPTIONS: Array<{ value: "" | SkillRole; label: string }> = [
  { value: "", label: "Auto (Default)" },
  { value: "code", label: "Coding / Implementation" },
  { value: "plan", label: "Planning / Architecture" },
  { value: "review", label: "Review / Audit" },
  { value: "research", label: "Research / Deep Dive" },
];

function parseTriggersInput(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function SkillsDialog({ open, onOpenChange }: SkillsDialogProps) {
  const { skills, addSkill, updateSkill, deleteSkill, toggleSkill, resetBuiltins } =
    useSkillsStore();
  const isWorkspaceConnected = useLocalWorkspaceStore((s) => s.isConnected);
  const workspaceSkills = useLocalWorkspaceStore((s) => s.workspaceSkills);
  const projectInstructions = useLocalWorkspaceStore((s) => s.projectInstructions);

  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    name: "",
    slug: "",
    description: "",
    triggers: "",
    preferredRole: "" as "" | SkillRole,
    instructions: "",
  });

  const mergedCatalog = mergeSkillsCatalog(skills, workspaceSkills);

  const startCreate = () => {
    setEditingId(null);
    setCreating(true);
    setDraft({
      name: "",
      slug: "",
      description: "",
      triggers: "",
      preferredRole: "code",
      instructions: "",
    });
  };

  const startEdit = (s: SkillDef) => {
    setCreating(false);
    setEditingId(s.id);
    setDraft({
      name: s.name,
      slug: s.slug,
      description: s.description,
      triggers: s.triggers.join(", "),
      preferredRole: s.preferredRole ?? "",
      instructions: s.instructions,
    });
  };

  const saveForm = () => {
    if (!draft.name.trim() || !draft.instructions.trim()) {
      toast.error("Skill name and instructions are required.");
      return;
    }
    const cleanTriggers = parseTriggersInput(draft.triggers);
    const preferredRole = draft.preferredRole || undefined;
    if (editingId) {
      updateSkill(editingId, {
        name: draft.name.trim(),
        slug: normalizeSkillSlug(draft.slug || draft.name),
        description: draft.description.trim() || draft.name.trim(),
        triggers: cleanTriggers,
        preferredRole,
        instructions: draft.instructions.trim(),
      });
      setEditingId(null);
      toast.success("Skill updated");
    } else {
      const created = addSkill({
        name: draft.name.trim(),
        slug: draft.slug ? normalizeSkillSlug(draft.slug) : undefined,
        description: draft.description.trim() || draft.name.trim(),
        triggers: cleanTriggers,
        preferredRole,
        instructions: draft.instructions.trim(),
      });
      setCreating(false);
      toast.success(`Skill /${created.slug} created`);
    }
  };

  const renderForm = () => (
    <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Input
          placeholder="Skill name (e.g. API Validator)"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <Input
          placeholder="slash-slug (optional)"
          value={draft.slug}
          onChange={(e) => setDraft({ ...draft, slug: normalizeSkillSlug(e.target.value) })}
        />
      </div>
      <Input
        placeholder="Short description (shown in / slash menu)"
        value={draft.description}
        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Input
          placeholder="Auto-triggers: comma, separated, keywords"
          value={draft.triggers}
          onChange={(e) => setDraft({ ...draft, triggers: e.target.value })}
        />
        <select
          aria-label="Preferred model role"
          value={draft.preferredRole}
          onChange={(e) => setDraft({ ...draft, preferredRole: e.target.value as "" | SkillRole })}
          className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
        >
          {ROLE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      <Textarea
        placeholder="Markdown skill instructions (injected only when matched or called via /slug)..."
        rows={4}
        value={draft.instructions}
        onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
      />
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setCreating(false);
            setEditingId(null);
          }}
        >
          <X className="mr-1 h-3.5 w-3.5" /> Cancel
        </Button>
        <Button size="sm" onClick={saveForm}>
          <Check className="mr-1 h-3.5 w-3.5" /> Save Skill
        </Button>
      </div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <span>Skills &amp; Repo Instructions</span>
          </DialogTitle>
          <DialogDescription>
            Progressive-disclosure playbooks loaded on-demand via keyword match or{" "}
            <code>/skill-slug</code>, plus automatic <code>AGENTS.md</code> / <code>CLAUDE.md</code>{" "}
            workspace rules.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {isWorkspaceConnected && (
            <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium text-violet-600 dark:text-violet-300">
                <span className="flex items-center gap-1.5">
                  <FolderGit2 className="h-3.5 w-3.5" />
                  Connected Workspace Context
                </span>
                <span>{workspaceSkills.length} workspace skill(s)</span>
              </div>
              {projectInstructions ? (
                <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-md bg-background/80 p-2 text-[11px] text-muted-foreground border border-border/50">
                  {projectInstructions}
                </pre>
              ) : (
                <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                  <FileText className="h-3 w-3" />
                  Tip: Add <code>AGENTS.md</code>, <code>CLAUDE.md</code>, or{" "}
                  <code>.agents/skills/*/SKILL.md</code> to auto-load project rules.
                </p>
              )}
            </div>
          )}

          {creating && renderForm()}

          <div className="space-y-2">
            {mergedCatalog.map((s) =>
              editingId === s.id ? (
                <div key={s.id}>{renderForm()}</div>
              ) : (
                <div key={s.id} className="rounded-lg border border-border bg-card p-3 space-y-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium text-foreground">{s.name}</span>
                        <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-primary">
                          /{s.slug}
                        </code>
                        <span className="rounded-full border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                          {s.source}
                        </span>
                        {s.preferredRole && (
                          <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                            {s.preferredRole}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{s.description}</p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {s.source === "custom" && (
                        <>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => startEdit(s)}
                            aria-label={`Edit ${s.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-destructive hover:text-destructive"
                            onClick={() => deleteSkill(s.id)}
                            aria-label={`Delete ${s.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                      {s.source !== "workspace" && (
                        <Switch
                          checked={s.enabled}
                          onCheckedChange={() => toggleSkill(s.id)}
                          aria-label={`Toggle ${s.name}`}
                        />
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedId(expandedId === s.id ? null : s.id)}
                    className="text-[11px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                  >
                    {expandedId === s.id ? "Hide playbook" : "View playbook"}
                  </button>
                  {expandedId === s.id && (
                    <pre className="whitespace-pre-wrap rounded-md bg-muted/40 p-2 text-[11px] text-muted-foreground border border-border/50">
                      {s.instructions}
                    </pre>
                  )}
                </div>
              ),
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {!creating && (
              <Button size="sm" variant="outline" onClick={startCreate}>
                <Plus className="mr-1.5 h-3.5 w-3.5" /> New Custom Skill
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                resetBuiltins();
                toast.success("Built-in skills restored");
              }}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Reset Built-ins
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
