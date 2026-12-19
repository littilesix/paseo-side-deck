export interface RuntimeEvalContext {
  agent: {
    id: string;
    title: string;
    status: string;
    provider: string;
    model: string;
    mode: string;
    thinking: string;
    cwd: string;
    backgroundWork: number;
    requiresAttention: boolean;
    metadata: Record<string, unknown>;
  };
  workspace: {
    id: string;
    name: string;
    title: string;
    dir: string;
    branch: string;
    status: string;
    diff: {
      additions: number;
      deletions: number;
    };
    metadata: Record<string, unknown>;
  };
  composer: {
    prompt: string;
  };
  panel: {
    name: string;
    path: string;
    dir: string;
    scope: string;
  };
  activeFile: string;
  activeFileName: string;
  cwd: string;
  dir: string;
  file: string;
  state: Record<string, unknown>;
  data: Record<string, unknown>;
  lastOutput: string;
  lastExitCode: number | null;
}

type TokenType =
  | "number"
  | "string"
  | "ident"
  | "op"
  | "lparen"
  | "rparen"
  | "question"
  | "colon"
  | "eof";

interface Token {
  type: TokenType;
  value: string;
}

function isIdentStart(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    ch === "_" ||
    ch === "$"
  ) {
    return true;
  }
  // Allow Unicode letters (e.g., Chinese control names)
  return code > 127 && !/\s/.test(ch);
}

function isIdentPart(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (
    isIdentStart(ch) ||
    (code >= 48 && code <= 57) ||
    ch === "." ||
    ch === "-"
  ) {
    return true;
  }
  return false;
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // String literals
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let str = "";
      while (i < len && input[i] !== quote) {
        if (input[i] === "\\" && i + 1 < len) {
          const next = input[i + 1];
          if (next === "n") str += "\n";
          else if (next === "t") str += "\t";
          else if (next === "r") str += "\r";
          else str += next;
          i += 2;
        } else {
          str += input[i];
          i += 1;
        }
      }
      if (i < len && input[i] === quote) i += 1;
      tokens.push({ type: "string", value: str });
      continue;
    }

    // Numbers
    if (ch >= "0" && ch <= "9") {
      let num = "";
      while (i < len && ((input[i] >= "0" && input[i] <= "9") || input[i] === ".")) {
        num += input[i];
        i += 1;
      }
      tokens.push({ type: "number", value: num });
      continue;
    }

    // Two-char operators
    const two = input.slice(i, i + 2);
    if (
      two === "==" ||
      two === "!=" ||
      two === ">=" ||
      two === "<=" ||
      two === "&&" ||
      two === "||" ||
      two === "??"
    ) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }

    if (ch === "(") {
      tokens.push({ type: "lparen", value: ch });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", value: ch });
      i += 1;
      continue;
    }
    if (ch === "?") {
      tokens.push({ type: "question", value: ch });
      i += 1;
      continue;
    }
    if (ch === ":") {
      tokens.push({ type: "colon", value: ch });
      i += 1;
      continue;
    }
    if ("!+-*/%><".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }

    // Identifiers and dotted paths (avoid consuming `-` when surrounded by spaces or as binary op)
    if (isIdentStart(ch)) {
      let ident = "";
      while (i < len) {
        const cur = input[i];
        if (cur === "-") {
          // Only include hyphen in identifier if followed by an ident char without whitespace
          const next = input[i + 1];
          if (next && (isIdentStart(next) || (next >= "0" && next <= "9"))) {
            ident += cur;
            i += 1;
            continue;
          }
          break;
        }
        if (isIdentPart(cur)) {
          ident += cur;
          i += 1;
        } else {
          break;
        }
      }
      if (ident === "contains" || ident === "in") {
        tokens.push({ type: "op", value: ident });
      } else {
        tokens.push({ type: "ident", value: ident });
      }
      continue;
    }

    // Unknown char: skip to avoid infinite loop
    i += 1;
  }

  tokens.push({ type: "eof", value: "" });
  return tokens;
}

export function resolvePath(ctx: RuntimeEvalContext, rawPath: string): unknown {
  const path = rawPath.startsWith("$") ? rawPath.slice(1) : rawPath;
  if (!path) return undefined;

  const parts = path.split(".");
  const rootKey = parts[0];
  const rootRecord = ctx as unknown as Record<string, unknown>;

  let current: unknown;
  let startIdx = 1;

  if (Object.prototype.hasOwnProperty.call(rootRecord, rootKey)) {
    current = rootRecord[rootKey];
  } else if (Object.prototype.hasOwnProperty.call(ctx.state, rootKey)) {
    current = ctx.state[rootKey];
  } else if (Object.prototype.hasOwnProperty.call(ctx.data, rootKey)) {
    current = ctx.data[rootKey];
  } else if (parts.length === 1 && Object.prototype.hasOwnProperty.call(ctx.state, path)) {
    return ctx.state[path];
  } else {
    return undefined;
  }

  for (let i = startIdx; i < parts.length; i += 1) {
    if (current === null || current === undefined) return undefined;
    if (typeof current === "object") {
      current = (current as Record<string, unknown>)[parts[i]];
    } else {
      return undefined;
    }
  }
  return current;
}

class ExprParser {
  private pos = 0;
  private readonly tokens: Token[];
  private readonly ctx: RuntimeEvalContext;

  constructor(tokens: Token[], ctx: RuntimeEvalContext) {
    this.tokens = tokens;
    this.ctx = ctx;
  }

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: "eof", value: "" };
  }

  private consume(): Token {
    const tok = this.peek();
    this.pos += 1;
    return tok;
  }

  parse(): unknown {
    return this.parseTernary();
  }

  private parseTernary(): unknown {
    const cond = this.parseNullish();
    if (this.peek().type === "question") {
      this.consume();
      const truthyVal = this.parseTernary();
      if (this.peek().type === "colon") {
        this.consume();
        const falsyVal = this.parseTernary();
        return Boolean(cond) ? truthyVal : falsyVal;
      }
      return Boolean(cond) ? truthyVal : "";
    }
    return cond;
  }

  private parseNullish(): unknown {
    let left = this.parseOr();
    while (this.peek().type === "op" && this.peek().value === "??") {
      this.consume();
      const right = this.parseOr();
      left = left !== undefined && left !== null && left !== "" ? left : right;
    }
    return left;
  }

  private parseOr(): unknown {
    let left = this.parseAnd();
    while (this.peek().type === "op" && this.peek().value === "||") {
      this.consume();
      const right = this.parseAnd();
      left = Boolean(left) ? left : right;
    }
    return left;
  }

  private parseAnd(): unknown {
    let left = this.parseEquality();
    while (this.peek().type === "op" && this.peek().value === "&&") {
      this.consume();
      const right = this.parseEquality();
      left = Boolean(left) ? right : left;
    }
    return left;
  }

  private parseEquality(): unknown {
    let left = this.parseRelational();
    while (
      this.peek().type === "op" &&
      (this.peek().value === "==" || this.peek().value === "!=")
    ) {
      const op = this.consume().value;
      const right = this.parseRelational();
      const eq =
        left === right ||
        (left !== null &&
          left !== undefined &&
          right !== null &&
          right !== undefined &&
          String(left) === String(right));
      left = op === "==" ? eq : !eq;
    }
    return left;
  }

  private parseRelational(): unknown {
    let left = this.parseAdditive();
    while (
      this.peek().type === "op" &&
      (this.peek().value === ">" ||
        this.peek().value === ">=" ||
        this.peek().value === "<" ||
        this.peek().value === "<=" ||
        this.peek().value === "contains" ||
        this.peek().value === "in")
    ) {
      const op = this.consume().value;
      const right = this.parseAdditive();
      if (op === "contains") {
        left = String(left ?? "").includes(String(right ?? ""));
      } else if (op === "in") {
        left = String(right ?? "").includes(String(left ?? ""));
      } else {
        const lNum = Number(left);
        const rNum = Number(right);
        if (op === ">") left = lNum > rNum;
        else if (op === ">=") left = lNum >= rNum;
        else if (op === "<") left = lNum < rNum;
        else if (op === "<=") left = lNum <= rNum;
      }
    }
    return left;
  }

  private parseAdditive(): unknown {
    let left = this.parseMultiplicative();
    while (
      this.peek().type === "op" &&
      (this.peek().value === "+" || this.peek().value === "-")
    ) {
      const op = this.consume().value;
      const right = this.parseMultiplicative();
      if (op === "+") {
        if (typeof left === "number" && typeof right === "number") {
          left = left + right;
        } else {
          left = `${left ?? ""}${right ?? ""}`;
        }
      } else {
        left = Number(left) - Number(right);
      }
    }
    return left;
  }

  private parseMultiplicative(): unknown {
    let left = this.parseUnary();
    while (
      this.peek().type === "op" &&
      (this.peek().value === "*" || this.peek().value === "/" || this.peek().value === "%")
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      const lNum = Number(left);
      const rNum = Number(right);
      if (op === "*") left = lNum * rNum;
      else if (op === "/") left = rNum === 0 ? 0 : lNum / rNum;
      else left = rNum === 0 ? 0 : lNum % rNum;
    }
    return left;
  }

  private parseUnary(): unknown {
    if (this.peek().type === "op" && this.peek().value === "!") {
      this.consume();
      return !Boolean(this.parseUnary());
    }
    if (this.peek().type === "op" && this.peek().value === "-") {
      this.consume();
      return -Number(this.parseUnary());
    }
    return this.parsePrimary();
  }

  private parsePrimary(): unknown {
    const tok = this.peek();
    if (tok.type === "number") {
      this.consume();
      return Number(tok.value);
    }
    if (tok.type === "string") {
      this.consume();
      return tok.value;
    }
    if (tok.type === "ident") {
      this.consume();
      if (tok.value === "true") return true;
      if (tok.value === "false") return false;
      if (tok.value === "null") return null;
      return resolvePath(this.ctx, tok.value);
    }
    if (tok.type === "lparen") {
      this.consume();
      const val = this.parseTernary();
      if (this.peek().type === "rparen") {
        this.consume();
      }
      return val;
    }
    return undefined;
  }
}

export function evaluateExpr(expr: string, ctx: RuntimeEvalContext): unknown {
  const trimmed = expr.trim();
  if (!trimmed) return "";
  try {
    const tokens = tokenize(trimmed);
    const parser = new ExprParser(tokens, ctx);
    return parser.parse();
  } catch {
    return "";
  }
}

export function evaluateTruthy(expr: string, ctx: RuntimeEvalContext): boolean {
  const value = evaluateExpr(expr, ctx);
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    return lower !== "" && lower !== "false" && lower !== "0";
  }
  return Boolean(value);
}

export function formatEvalValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function unescapeInlineText(raw: string): string {
  return raw.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
}

export function interpolateTemplate(
  template: string,
  ctx: RuntimeEvalContext,
  options?: { unescapeNewlines?: boolean },
): string {
  const source = options?.unescapeNewlines ? unescapeInlineText(template) : template;
  return source.replace(/(\\?)\{\{([^{}]+)\}\}/g, (match, esc: string, inner: string) => {
    if (esc === "\\") {
      return `{{${inner}}}`;
    }
    const trimmed = inner.trim();
    if (
      trimmed.startsWith("badge:") ||
      trimmed.startsWith("progress:") ||
      trimmed.startsWith("kv:")
    ) {
      return match;
    }
    const val = evaluateExpr(trimmed, ctx);
    return formatEvalValue(val);
  });
}

function interpolateMarkdownLine(line: string, ctx: RuntimeEvalContext): string {
  // Split around inline code spans so doc examples like `` `{{badge: status}}` `` stay literal,
  // while normal vars like `` `{{data.step_done}}` `` still interpolate and table cells evaluate widgets.
  const parts = line.split(/(`+[^`]*`+)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) {
        return interpolateTemplate(part, ctx);
      }
      return part.replace(/(\\?)\{\{([^{}]+)\}\}/g, (_match, esc: string, inner: string) => {
        if (esc === "\\") {
          return `{{${inner}}}`;
        }
        const trimmed = inner.trim();
        if (trimmed.startsWith("badge:")) {
          const payload = trimmed.slice("badge:".length).trim();
          const [exprPart] = payload.split("|").map((s) => s.trim());
          const evaluated = formatEvalValue(evaluateExpr(exprPart, ctx)) || exprPart;
          return evaluated ? `\`${evaluated}\`` : "-";
        }
        if (trimmed.startsWith("progress:")) {
          const payload = trimmed.slice("progress:".length).trim();
          const [valPart, maxPart] = payload.split("/").map((s) => s.trim());
          const value = Number(evaluateExpr(valPart, ctx)) || 0;
          const max = maxPart ? Number(evaluateExpr(maxPart, ctx)) || 100 : 100;
          const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
          return `${pct}%`;
        }
        if (trimmed.startsWith("kv:")) {
          const payload = trimmed.slice("kv:".length).trim();
          const [labelPart, valPart] = payload.split("|").map((s) => s.trim());
          const val = valPart ? formatEvalValue(evaluateExpr(valPart, ctx)) : "";
          return `**${labelPart}**: ${val || "-"}`;
        }
        const val = evaluateExpr(trimmed, ctx);
        return formatEvalValue(val);
      });
    })
    .join("");
}

/**
 * Markdown-aware template interpolation:
 * - Preserves fenced code blocks (``` / ~~~) verbatim so code examples with `{{...}}` are never corrupted.
 * - Supports `\{{...}}` escaping for literal double braces.
 * - Evaluates inline `{{badge:...}}` / `{{progress:...}}` / `{{kv:...}}` cleanly when they appear inside
 *   Markdown tables so tables stay intact instead of leaking raw template tokens.
 */
export function interpolateMarkdown(markdown: string, ctx: RuntimeEvalContext): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let activeFence: { ch: "`" | "~"; len: number } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (activeFence) {
      out.push(line);
      if (
        trimmed.length >= activeFence.len &&
        [...trimmed].every((c) => c === activeFence!.ch)
      ) {
        activeFence = null;
      }
      continue;
    }

    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fenceMatch) {
      const ch = fenceMatch[1][0] as "`" | "~";
      const info = fenceMatch[2].trim();
      if (!(ch === "`" && info.includes("`"))) {
        activeFence = { ch, len: fenceMatch[1].length };
        out.push(line);
        continue;
      }
    }

    out.push(interpolateMarkdownLine(line, ctx));
  }

  return out.join("\n");
}

export function buildRuntimeEnv(ctx: RuntimeEvalContext): Record<string, string> {
  const env: Record<string, string> = {
    PASEO_AGENT_ID: ctx.agent.id,
    PASEO_AGENT_TITLE: ctx.agent.title,
    PASEO_AGENT_STATUS: ctx.agent.status,
    PASEO_AGENT_PROVIDER: ctx.agent.provider,
    PASEO_AGENT_MODEL: ctx.agent.model,
    PASEO_AGENT_MODE: ctx.agent.mode,
    PASEO_AGENT_THINKING: ctx.agent.thinking,
    PASEO_AGENT_CWD: ctx.agent.cwd,
    PASEO_CWD: ctx.cwd,
    PASEO_WORKSPACE_ID: ctx.workspace.id,
    PASEO_WORKSPACE_NAME: ctx.workspace.name,
    PASEO_WORKSPACE_TITLE: ctx.workspace.title,
    PASEO_WORKSPACE_DIR: ctx.workspace.dir,
    PASEO_WORKSPACE_BRANCH: ctx.workspace.branch,
    PASEO_WORKSPACE_STATUS: ctx.workspace.status,
    PASEO_ACTIVE_FILE: ctx.activeFile,
    PASEO_ACTIVE_FILE_NAME: ctx.activeFileName,
    PASEO_COMPOSER_PROMPT: ctx.composer.prompt,
    PASEO_PANEL_NAME: ctx.panel.name,
    PASEO_PANEL_PATH: ctx.panel.path,
    PASEO_PANEL_DIR: ctx.panel.dir,
    PASEO_PANEL_SCOPE: ctx.panel.scope,
    SIDEDECK_LAST_OUTPUT: ctx.lastOutput,
    SIDEDECK_LAST_EXIT_CODE: ctx.lastExitCode === null ? "" : String(ctx.lastExitCode),
  };

  for (const [key, val] of Object.entries(ctx.state)) {
    const safeKey = key
      .replace(/[^a-zA-Z0-9_]/g, "_")
      .replace(/^(\d)/, "_$1")
      .toUpperCase();
    if (safeKey) {
      env[`SIDEDECK_${safeKey}`] = formatEvalValue(val);
    }
  }

  for (const [key, val] of Object.entries(ctx.data)) {
    const safeKey = key
      .replace(/[^a-zA-Z0-9_]/g, "_")
      .replace(/^(\d)/, "_$1")
      .toUpperCase();
    if (safeKey) {
      env[`SIDEDECK_DATA_${safeKey}`] = formatEvalValue(val);
    }
  }

  return env;
}
