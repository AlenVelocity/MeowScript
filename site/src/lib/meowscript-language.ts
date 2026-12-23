// One tokenizer feeds both the CodeMirror editor and the static code blocks in the docs, so
// they always highlight the same way.

import { HighlightStyle, LanguageSupport, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

export const KEYWORDS = [
  "scratch",
  "amew",
  "pawction",
  "purrhaps",
  "meowtually",
  "sniff",
  "tail",
  "pawckage",
  "purrfect",
  "clawful",
  "mew",
  "furreal",
  "furrever",
  "fur",
  "hiss",
  "continue",
  "curious",
  "caught",
  "yowl",
  "self",
] as const;

const KEYWORD_SET = new Set<string>(KEYWORDS);
const ATOMS = new Set(["purrfect", "clawful", "mew"]);

const OPERATORS = ["<<=", ">>=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||", "=", "<", ">", "+", "-", "*", "/", "%", "!", "&", "|", "^", "~"];

export type TokenKind =
  | "keyword"
  | "atom"
  | "string"
  | "number"
  | "comment"
  | "operator"
  | "punctuation"
  | "function"
  | "property"
  | "variable"
  | "invalid"
  | "text";

export interface Token {
  kind: TokenKind;
  text: string;
}

export interface TokenizerState {
  inBlockComment: boolean;
  inString: boolean;
  /** In the text of a template, outside of any `${ }`. */
  inTemplate: boolean;
  /** How many braces are open in each `${ }` that isn't closed yet, the outermost first. */
  holes: number[];
  afterPossessive: boolean;
}

export function initialState(): TokenizerState {
  return { inBlockComment: false, inString: false, inTemplate: false, holes: [], afterPossessive: false };
}

const IDENT_START = /[\p{L}_]/u;
const IDENT = /[\p{L}\p{N}_]/u;
const NUMBER = /^\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/;

function scanString(line: string, pos: number): [number, boolean] {
  let i = pos;
  while (i < line.length) {
    const c = line[i];
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === '"') return [i + 1, true];
    i++;
  }
  return [line.length, false];
}

/** The text of a template from `pos`, or the end of that text: a backtick or a `${`. */
function scanTemplate(line: string, pos: number, state: TokenizerState): [TokenKind, number] {
  if (line.startsWith("${", pos)) {
    state.inTemplate = false;
    state.holes.push(0);
    return ["punctuation", pos + 2];
  }
  let i = pos;
  while (i < line.length && !line.startsWith("${", i)) {
    if (line[i] === "`") {
      state.inTemplate = false;
      return ["string", i + 1];
    }
    i += line[i] === "\\" ? 2 : 1;
  }
  return ["string", Math.min(i, line.length)];
}

export function nextToken(line: string, pos: number, state: TokenizerState): [TokenKind, number] {
  if (state.inBlockComment) {
    const close = line.indexOf("*/", pos);
    if (close === -1) return ["comment", line.length];
    state.inBlockComment = false;
    return ["comment", close + 2];
  }
  if (state.inString) {
    const [end, closed] = scanString(line, pos);
    state.inString = !closed;
    return ["string", end];
  }

  if (state.inTemplate) return scanTemplate(line, pos, state);

  const c = line[pos];

  if (/\s/.test(c)) {
    let i = pos + 1;
    while (i < line.length && /\s/.test(line[i])) i++;
    return ["text", i];
  }

  if (c === "/" && line[pos + 1] === "/") return ["comment", line.length];
  if (c === "/" && line[pos + 1] === "*") {
    const close = line.indexOf("*/", pos + 2);
    if (close === -1) {
      state.inBlockComment = true;
      return ["comment", line.length];
    }
    return ["comment", close + 2];
  }

  const isProperty = state.afterPossessive;
  state.afterPossessive = false;

  if (c === '"') {
    const [end, closed] = scanString(line, pos + 1);
    state.inString = !closed;
    return ["string", end];
  }

  if (c === "`") {
    state.inTemplate = true;
    return ["string", pos + 1];
  }

  if (/\d/.test(c)) {
    const m = NUMBER.exec(line.slice(pos));
    return ["number", pos + (m ? m[0].length : 1)];
  }

  if (c === "'") {
    const next = line[pos + 2];
    if (line[pos + 1] === "s" && (next === undefined || !IDENT.test(next))) {
      state.afterPossessive = true;
      return ["punctuation", pos + 2];
    }
    return ["invalid", pos + 1];
  }

  if (IDENT_START.test(c)) {
    let i = pos + 1;
    while (i < line.length && IDENT.test(line[i])) i++;
    const word = line.slice(pos, i);
    // The name after `'s` is a property, never a keyword, and so is a key in an object.
    if (isProperty || /^(?:\s|\/\*.*?\*\/)*:/.test(line.slice(i))) return ["property", i];
    if (ATOMS.has(word)) return ["atom", i];
    if (KEYWORD_SET.has(word)) return ["keyword", i];
    let j = i;
    while (j < line.length && line[j] === " ") j++;
    return [line[j] === "(" ? "function" : "variable", i];
  }

  for (const op of OPERATORS) {
    if (line.startsWith(op, pos)) return ["operator", pos + op.length];
  }

  const hole = state.holes.length - 1;
  if (hole >= 0 && c === "{") state.holes[hole]++;
  if (hole >= 0 && c === "}" && state.holes[hole]-- === 0) {
    state.holes.pop();
    state.inTemplate = true;
  }

  if ("()[]{},:;?".includes(c)) return ["punctuation", pos + 1];

  return ["invalid", pos + 1];
}

export function tokenizeLine(line: string, state: TokenizerState): Token[] {
  const tokens: Token[] = [];
  let pos = 0;
  while (pos < line.length) {
    const [kind, end] = nextToken(line, pos, state);
    const safeEnd = end > pos ? end : pos + 1;
    tokens.push({ kind, text: line.slice(pos, safeEnd) });
    pos = safeEnd;
  }
  return tokens;
}

const STYLE_FOR_KIND: Record<TokenKind, string | null> = {
  keyword: "keyword",
  atom: "atom",
  string: "string",
  number: "number",
  comment: "comment",
  operator: "operator",
  punctuation: "punctuation",
  function: "variableName.function",
  property: "propertyName",
  variable: "variableName",
  invalid: "invalid",
  text: null,
};

const meowStream = StreamLanguage.define<TokenizerState>({
  name: "meowscript",
  startState: initialState,
  copyState: (s) => ({ ...s, holes: [...s.holes] }),
  token(stream, state) {
    const [kind, end] = nextToken(stream.string, stream.pos, state);
    stream.pos = end > stream.pos ? end : stream.pos + 1;
    return STYLE_FOR_KIND[kind];
  },
  languageData: {
    commentTokens: { line: "//", block: { open: "/*", close: "*/" } },
    closeBrackets: { brackets: ["(", "[", "{", '"', "`"] },
  },
});

// The colours are set in globals.css, once for the dock and once for paper.
export const meowHighlight = HighlightStyle.define([
  { tag: t.keyword, color: "var(--code-word)", fontWeight: "600" },
  { tag: t.atom, color: "var(--code-word)", fontWeight: "600" },
  { tag: t.string, color: "var(--code-text)" },
  { tag: t.number, color: "var(--code-number)" },
  { tag: t.comment, color: "var(--color-soft)", fontStyle: "italic" },
  { tag: t.operator, color: "var(--color-soft)" },
  { tag: t.punctuation, color: "var(--color-soft)" },
  { tag: t.invalid, textDecoration: "underline wavy" },
]);

export const meowTheme = EditorView.theme({
  "&": {
    backgroundColor: "transparent",
    color: "var(--color-ink)",
    fontSize: "var(--editor-size, 16px)",
    height: "100%",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.6",
    scrollbarColor: "var(--color-line) transparent",
  },
  ".cm-content": {
    // The dock shows where the focus is.
    boxShadow: "none",
    padding: "2px 0",
    caretColor: "var(--color-ink)",
  },
  ".cm-line": {
    padding: "0 12px 0 6px",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--color-ink)",
    borderLeftWidth: "2px",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "var(--code-pick) !important",
  },
  ".cm-activeLine, .cm-activeLineGutter": {
    backgroundColor: "transparent",
  },
  // Long lines slide underneath.
  ".cm-gutters": {
    backgroundColor: "var(--color-paper)",
    color: "var(--color-soft)",
    border: "none",
  },
  "&.cm-focused .cm-activeLineGutter": {
    color: "var(--color-ink)",
    fontWeight: "700",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 6px 0 0",
    minWidth: "22px",
  },
  ".cm-matchingBracket": {
    backgroundColor: "var(--code-pick) !important",
    outline: "none",
  },
  "&.cm-focused": {
    outline: "none",
  },
});

export function meowscript(): LanguageSupport {
  return new LanguageSupport(meowStream, [syntaxHighlighting(meowHighlight)]);
}
