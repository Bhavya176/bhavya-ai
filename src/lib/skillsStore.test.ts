import { describe, expect, it } from "vitest";
import {
  BUILTIN_SKILLS,
  extractExplicitSkillSlug,
  formatSkillsSystemBlock,
  matchRelevantSkills,
  mergeSkillsCatalog,
  parseSkillMarkdown,
  truncateRepoInstructions,
} from "./skillsStore";

describe("skillsStore", () => {
  it("parses YAML frontmatter SKILL.md including inline and list triggers", () => {
    const raw = `---
name: Database Migrator
slug: db-migrator
description: Safe Postgres & Drizzle schema migrations
role: plan
triggers:
  - migration
  - drizzle
  - schema change
---

# Database Migrator
1. Never drop columns without checking backfill state.
2. Wrap destructive steps in transactions.`;

    const parsed = parseSkillMarkdown(raw, {
      path: ".agents/skills/db-migrator/SKILL.md",
      source: "workspace",
    });

    expect(parsed).not.toBeNull();
    expect(parsed!.slug).toBe("db-migrator");
    expect(parsed!.name).toBe("Database Migrator");
    expect(parsed!.description).toBe("Safe Postgres & Drizzle schema migrations");
    expect(parsed!.preferredRole).toBe("plan");
    expect(parsed!.source).toBe("workspace");
    expect(parsed!.triggers).toContain("migration");
    expect(parsed!.triggers).toContain("drizzle");
    expect(parsed!.triggers).toContain("schema change");
    expect(parsed!.instructions).toContain("Never drop columns");
  });

  it("parses plain markdown SKILL.md without frontmatter using heading and fallbackSlug", () => {
    const parsed = parseSkillMarkdown("# API Design\nAlways return consistent JSON error shapes.", {
      fallbackSlug: "api-design",
      source: "workspace",
    });

    expect(parsed).not.toBeNull();
    expect(parsed!.slug).toBe("api-design");
    expect(parsed!.name).toBe("API Design");
    expect(parsed!.instructions).toContain("Always return consistent JSON error shapes.");
  });

  it("merges catalogs with workspace overriding builtin by slug", () => {
    const customBugHunter = parseSkillMarkdown(
      `---
name: Custom Bug Hunter
slug: bug-hunter
description: Repo-specific debugging flow
---
Run pnpm test:unit before finishing.`,
      { source: "workspace" },
    )!;

    const merged = mergeSkillsCatalog(BUILTIN_SKILLS, [customBugHunter]);
    const matches = merged.filter((s) => s.slug === "bug-hunter");
    expect(matches).toHaveLength(1);
    expect(matches[0].name).toBe("Custom Bug Hunter");
    expect(matches[0].source).toBe("workspace");
  });

  it("extracts explicit slash skill command without swallowing reserved commands", () => {
    const catalog = mergeSkillsCatalog(BUILTIN_SKILLS);

    const planCmd = extractExplicitSkillSlug("/plan redesign auth flow", catalog);
    expect(planCmd.skill).toBeNull();
    expect(planCmd.cleanedText).toBe("/plan redesign auth flow");

    const bugCmd = extractExplicitSkillSlug("/bug-hunter fix 429 retry crash", catalog);
    expect(bugCmd.skill?.slug).toBe("bug-hunter");
    expect(bugCmd.cleanedText).toBe("fix 429 retry crash");
    expect(bugCmd.isExactCommandOnly).toBe(false);

    const bareCmd = extractExplicitSkillSlug("/security-audit", catalog);
    expect(bareCmd.skill?.slug).toBe("security-audit");
    expect(bareCmd.isExactCommandOnly).toBe(true);
    expect(bareCmd.cleanedText).toContain("Security Audit");
  });

  it("matches at most 2 relevant skills via progressive disclosure and ignores casual chat", () => {
    const casual = matchRelevantSkills("hello, how are you today?", BUILTIN_SKILLS);
    expect(casual).toHaveLength(0);

    const debugging = matchRelevantSkills(
      "There is a crash and TypeError bug in login, please write vitest unit tests too",
      BUILTIN_SKILLS,
      { maxSkills: 2 },
    );
    expect(debugging.length).toBeGreaterThanOrEqual(1);
    expect(debugging.length).toBeLessThanOrEqual(2);
    expect(debugging.map((s) => s.slug)).toContain("bug-hunter");
  });

  it("formats active skills under total character budget", () => {
    const block = formatSkillsSystemBlock(BUILTIN_SKILLS.slice(0, 3), {
      maxCharsPerSkill: 400,
      totalBudgetChars: 600,
    });
    expect(block).toContain("[Active Skills");
    expect(block.length).toBeLessThanOrEqual(700);
  });

  it("truncates repo instructions cleanly under maxChars", () => {
    const longText = "Line 1\n".repeat(500);
    const out = truncateRepoInstructions(longText, 300);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out).toContain("[...repo instructions truncated]");
  });
});
