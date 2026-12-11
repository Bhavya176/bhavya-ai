export interface RescueToolSpec {
  name: string;
  required?: string[];
  properties?: string[];
}

export interface RescuedToolCall {
  id: string;
  name: string;
  argsJson: string;
}

export type ToolRescueDialect =
  | "tool_call_xml"
  | "function_eq"
  | "glm_section"
  | "dots_function_call"
  | "function_calls_xml"
  | "fenced_json";

export interface ToolRescueResult {
  toolCalls: RescuedToolCall[];
  cleanText: string;
  dialect: ToolRescueDialect | null;
}

type RawToolDefLike = {
  function?: {
    name?: string;
    parameters?: {
      required?: unknown;
      properties?: Record<string, unknown>;
    };
  };
};

export function toRescueSpecs(defs: ReadonlyArray<RawToolDefLike>): RescueToolSpec[] {
  const specs: RescueToolSpec[] = [];
  for (const def of defs) {
    const name = def.function?.name;
    if (!name) continue;
    const params = def.function?.parameters;
    const required = Array.isArray(params?.required)
      ? params.required.filter((k): k is string => typeof k === "string")
      : [];
    const properties =
      params?.properties && typeof params.properties === "object"
        ? Object.keys(params.properties)
        : [];
    specs.push({ name, required, properties });
  }
  return specs;
}

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Retry after fixing trailing commas cleanly
    try {
      const relaxed = trimmed.replace(/,\s*([}\]])/g, "$1");
      const parsed = JSON.parse(relaxed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeArgsValue(val: unknown): Record<string, unknown> | null {
  if (val === undefined || val === null) return {};
  if (typeof val === "string") {
    return tryParseJsonObject(val);
  }
  if (typeof val === "object" && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return null;
}

function coerceScalarValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return raw.trim();
    }
  }
  return trimmed;
}

function validateAgainstSpec(
  spec: RescueToolSpec,
  args: Record<string, unknown>,
): Record<string, unknown> | null {
  const required = spec.required ?? [];
  for (const reqKey of required) {
    if (!(reqKey in args) || args[reqKey] === undefined) {
      return null;
    }
  }
  return args;
}

function extractNameAndArgsFromPayload(
  payload: Record<string, unknown>,
  specMap: Map<string, RescueToolSpec>,
  requireExplicitArgsWrapper = false,
): { name: string; args: Record<string, unknown> } | null {
  const candidateName =
    typeof payload.name === "string"
      ? payload.name
      : typeof payload.function === "string"
        ? payload.function
        : typeof payload.tool === "string"
          ? payload.tool
          : null;

  if (!candidateName) return null;
  const spec = specMap.get(candidateName.trim());
  if (!spec) return null;

  const hasWrapper =
    "arguments" in payload || "parameters" in payload || "args" in payload || "input" in payload;

  if (requireExplicitArgsWrapper && !hasWrapper) {
    return null;
  }

  const rawArgs = hasWrapper
    ? (payload.arguments ?? payload.parameters ?? payload.args ?? payload.input)
    : Object.fromEntries(
        Object.entries(payload).filter(([k]) => k !== "name" && k !== "function" && k !== "tool"),
      );

  const args = normalizeArgsValue(rawArgs);
  if (!args) return null;
  const validated = validateAgainstSpec(spec, args);
  if (!validated) return null;

  return { name: spec.name, args: validated };
}

function buildSpecMap(
  allowed: ReadonlyArray<RescueToolSpec | string>,
): Map<string, RescueToolSpec> {
  const map = new Map<string, RescueToolSpec>();
  for (const item of allowed) {
    if (typeof item === "string") {
      map.set(item, { name: item });
    } else if (item?.name) {
      map.set(item.name, item);
    }
  }
  return map;
}

function stripRanges(text: string, ranges: Array<[number, number]>): string {
  if (ranges.length === 0) return text;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  let out = "";
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start > cursor) {
      out += text.slice(cursor, start);
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) {
    out += text.slice(cursor);
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function maskThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, (m) => " ".repeat(m.length));
}

function parseJsonOrArrayToolPayloads(
  rawBody: string,
  specMap: Map<string, RescueToolSpec>,
  requireExplicitArgsWrapper: boolean,
): Array<{ name: string; args: Record<string, unknown> }> {
  const trimmed = rawBody.trim();
  const results: Array<{ name: string; args: Record<string, unknown> }> = [];
  if (!trimmed) return results;

  try {
    const parsed = JSON.parse(trimmed);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const extracted = extractNameAndArgsFromPayload(
          item as Record<string, unknown>,
          specMap,
          requireExplicitArgsWrapper,
        );
        if (extracted) results.push(extracted);
      }
    }
    return results;
  } catch {
    const obj = tryParseJsonObject(trimmed);
    if (obj) {
      const extracted = extractNameAndArgsFromPayload(obj, specMap, requireExplicitArgsWrapper);
      if (extracted) results.push(extracted);
    }
  }
  return results;
}

/**
 * Rescue inline text/XML/special-token tool calls emitted by open-weight models
 * that ignore structured OpenAI `tool_calls`. Schema-gated against `allowedTools`.
 */
export interface RescueOptions {
  /**
   * Maximum characters of ordinary prose allowed outside the tool-call block(s).
   * A model that genuinely emits an inline tool call says little or nothing else;
   * a long reply that merely *contains* tool-call-shaped text (e.g. quoting a README
   * or web page carrying an injected `<tool_call>`) must not be turned into a call.
   */
  maxProseChars?: number;
}

export const DEFAULT_MAX_RESCUE_PROSE_CHARS = 280;

export function rescueInlineToolCalls(
  text: string,
  allowedTools: ReadonlyArray<RescueToolSpec | string>,
  options: RescueOptions = {},
): ToolRescueResult {
  if (!text || text.trim().length === 0) {
    return { toolCalls: [], cleanText: text, dialect: null };
  }

  const specMap = buildSpecMap(allowedTools);
  if (specMap.size === 0) {
    return { toolCalls: [], cleanText: text, dialect: null };
  }

  // Mask `<think>...</think>` offsets so we never trigger tools from chain-of-thought examples
  const scanText = maskThinkBlocks(text);
  const rescued: RescuedToolCall[] = [];
  const removeRanges: Array<[number, number]> = [];
  let detectedDialect: ToolRescueDialect | null = null;
  let seq = 0;

  const pushCall = (
    name: string,
    args: Record<string, unknown>,
    dialect: ToolRescueDialect,
    range?: [number, number],
  ) => {
    seq += 1;
    rescued.push({
      id: `rescued_call_${seq}_${name}`,
      name,
      argsJson: JSON.stringify(args),
    });
    if (!detectedDialect) detectedDialect = dialect;
    if (range) removeRanges.push(range);
  };

  // Dialect 1: `<tool_call>...</tool_call>` (Hermes / Qwen / OpenRouter variants)
  const toolCallRe = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi;
  for (const match of scanText.matchAll(toolCallRe)) {
    const body = match[1] ?? "";
    const parsed = parseJsonOrArrayToolPayloads(body, specMap, false);
    if (parsed.length > 0 && match.index !== undefined) {
      for (const item of parsed) {
        pushCall(item.name, item.args, "tool_call_xml", [
          match.index,
          match.index + match[0].length,
        ]);
      }
    }
  }

  // Dialect 2: `<function=name>...</function>` (Llama / Qwen3-Coder XML variant)
  const funcEqRe = /<function=([A-Za-z0-9_.-]+)>\s*([\s\S]*?)\s*<\/function>/gi;
  for (const match of scanText.matchAll(funcEqRe)) {
    const fnName = (match[1] ?? "").trim();
    const spec = specMap.get(fnName);
    if (!spec || match.index === undefined) continue;
    const body = (match[2] ?? "").trim();
    let args: Record<string, unknown> | null = null;
    if (body === "") {
      args = {};
    } else if (body.startsWith("{")) {
      args = tryParseJsonObject(body);
    } else {
      const paramObj: Record<string, unknown> = {};
      const paramRe = /<parameter=([A-Za-z0-9_.-]+)>([\s\S]*?)<\/parameter>/gi;
      let matchedParam = false;
      for (const pm of body.matchAll(paramRe)) {
        matchedParam = true;
        paramObj[pm[1].trim()] = coerceScalarValue(pm[2] ?? "");
      }
      if (matchedParam) args = paramObj;
    }
    if (args) {
      const validated = validateAgainstSpec(spec, args);
      if (validated) {
        pushCall(spec.name, validated, "function_eq", [match.index, match.index + match[0].length]);
      }
    }
  }

  // Dialect 3: GLM-4 `<|tool_calls_section_begin|>...<|tool_calls_section_end|>`
  const glmSectionRe = /<\|tool_calls_section_begin\|>([\s\S]*?)<\|tool_calls_section_end\|>/gi;
  for (const sec of scanText.matchAll(glmSectionRe)) {
    if (sec.index === undefined) continue;
    const secBody = sec[1] ?? "";
    const callBlockRe = /<\|tool_call_begin\|>([\s\S]*?)<\|tool_call_end\|>/gi;
    let foundAnyInSec = false;
    for (const cb of secBody.matchAll(callBlockRe)) {
      const inner = (cb[1] ?? "").trim();
      // Form A: `functions.name:0<|tool_call_argument_begin|>{...}<|tool_call_argument_end|>` or `call:name{...}`
      const glmCallMatch = inner.match(
        /^(?:functions\.|call:)?([A-Za-z0-9_.-]+)(?::\d+)?\s*(?:<\|tool_call_argument_begin\|>)?([\s\S]*?)(?:<\|tool_call_argument_end\|>)?$/i,
      );
      if (glmCallMatch) {
        const spec = specMap.get(glmCallMatch[1].trim());
        const argRaw = (glmCallMatch[2] ?? "").trim();
        if (spec) {
          let parsedArgs: Record<string, unknown> | null = null;
          if (!argRaw) {
            parsedArgs = {};
          } else if (argRaw.startsWith("{")) {
            parsedArgs = tryParseJsonObject(argRaw);
          } else if (argRaw.includes("<|arg_key|>")) {
            const kvObj: Record<string, unknown> = {};
            const kvRe = /<\|arg_key\|>([\s\S]*?)<\|arg_value\|>([\s\S]*?)(?=<\|arg_key\|>|$)/gi;
            for (const kv of argRaw.matchAll(kvRe)) {
              kvObj[kv[1].trim()] = coerceScalarValue(kv[2] ?? "");
            }
            parsedArgs = kvObj;
          }
          if (parsedArgs) {
            const validated = validateAgainstSpec(spec, parsedArgs);
            if (validated) {
              pushCall(spec.name, validated, "glm_section");
              foundAnyInSec = true;
            }
          }
        }
      } else {
        const jsonParsed = parseJsonOrArrayToolPayloads(inner, specMap, false);
        for (const item of jsonParsed) {
          pushCall(item.name, item.args, "glm_section");
          foundAnyInSec = true;
        }
      }
    }
    if (foundAnyInSec) {
      removeRanges.push([sec.index, sec.index + sec[0].length]);
    }
  }

  // Dialect 4: `<dots_function_call>...</dots_function_call>`
  const dotsRe = /<dots_function_call>\s*([\s\S]*?)\s*<\/dots_function_call>/gi;
  for (const match of scanText.matchAll(dotsRe)) {
    const parsed = parseJsonOrArrayToolPayloads(match[1] ?? "", specMap, false);
    if (parsed.length > 0 && match.index !== undefined) {
      for (const item of parsed) {
        pushCall(item.name, item.args, "dots_function_call", [
          match.index,
          match.index + match[0].length,
        ]);
      }
    }
  }

  // Dialect 5: `<function_calls><invoke name="...">...</invoke></function_calls>`
  const fnCallsSectionRe = /<function_calls>([\s\S]*?)<\/function_calls>/gi;
  for (const sec of scanText.matchAll(fnCallsSectionRe)) {
    if (sec.index === undefined) continue;
    const secBody = sec[1] ?? "";
    const invokeRe = /<invoke\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/invoke>/gi;
    let foundAnyInSec = false;
    for (const inv of secBody.matchAll(invokeRe)) {
      const spec = specMap.get(inv[1].trim());
      if (!spec) continue;
      const invBody = (inv[2] ?? "").trim();
      let args: Record<string, unknown> | null = null;
      if (!invBody) {
        args = {};
      } else if (invBody.startsWith("{")) {
        args = tryParseJsonObject(invBody);
      } else {
        const paramObj: Record<string, unknown> = {};
        const paramRe = /<parameter\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/parameter>/gi;
        let matchedParam = false;
        for (const pm of invBody.matchAll(paramRe)) {
          matchedParam = true;
          paramObj[pm[1].trim()] = coerceScalarValue(pm[2] ?? "");
        }
        if (matchedParam) args = paramObj;
      }
      if (args) {
        const validated = validateAgainstSpec(spec, args);
        if (validated) {
          pushCall(spec.name, validated, "function_calls_xml");
          foundAnyInSec = true;
        }
      }
    }
    if (foundAnyInSec) {
      removeRanges.push([sec.index, sec.index + sec[0].length]);
    }
  }

  // Dialect 6: Schema-gated fenced JSON or standalone JSON tool payload (only if no XML dialect matched)
  if (rescued.length === 0) {
    const fencedRe = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
    for (const match of scanText.matchAll(fencedRe)) {
      if (match.index === undefined) continue;
      const parsed = parseJsonOrArrayToolPayloads(match[1] ?? "", specMap, true);
      if (parsed.length > 0) {
        for (const item of parsed) {
          pushCall(item.name, item.args, "fenced_json", [
            match.index,
            match.index + match[0].length,
          ]);
        }
      }
    }

    if (rescued.length === 0) {
      const trimmedScan = scanText.trim();
      if (
        (trimmedScan.startsWith("{") && trimmedScan.endsWith("}")) ||
        (trimmedScan.startsWith("[") && trimmedScan.endsWith("]"))
      ) {
        const parsed = parseJsonOrArrayToolPayloads(trimmedScan, specMap, true);
        if (parsed.length > 0) {
          const startIdx = text.indexOf(trimmedScan[0]);
          const endIdx = text.lastIndexOf(trimmedScan[trimmedScan.length - 1]) + 1;
          for (const item of parsed) {
            pushCall(item.name, item.args, "fenced_json", [startIdx, endIdx]);
          }
        }
      }
    }
  }

  const cleanText = stripRanges(text, removeRanges);
  if (rescued.length > 0) {
    // Security: only rescue when the tool call IS the message. Prose outside the
    // blocks (think blocks excluded) means the model is talking about / quoting
    // tool-call text rather than invoking a tool.
    const maxProse = options.maxProseChars ?? DEFAULT_MAX_RESCUE_PROSE_CHARS;
    const prose = maskThinkBlocks(cleanText).replace(/\s+/g, " ").trim();
    if (prose.length > maxProse) {
      return { toolCalls: [], cleanText: text, dialect: null };
    }
  }

  return {
    toolCalls: rescued,
    cleanText,
    dialect: detectedDialect,
  };
}
