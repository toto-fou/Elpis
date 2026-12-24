// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/rf.ts — `git_rf`: Robot Framework libraries of a repository (Python parsed with an AST, .robot/.resource by patterns), keyword search, *** Settings *** block. */
import { posix } from "node:path";

import type { Dict } from "@elpis/common";
import { warnThrottled, safeSlice } from "@elpis/common";
import { ok } from "@elpis/mcp-tools";

import type { Space } from "../space";
import { lireLots, PROFONDEUR } from "../fs/acces";
import { pythonIdentifier, lireExpression, litteral, unparse } from "../fs/code/expr-py";
import { ErreurSource } from "../fs/code/jetons-py";
import type { Jeton } from "../fs/code/jetons-py";
import { lireModule } from "../fs/code/python";
import { textLines } from "../fs/lines";
import { MAX_WALK } from "../fs/liste";
import { gitError, guard, repoFile, safeRepo } from "./common";
import type { GitAccount } from "./common";
import type { GitRfArguments } from "./git-arguments-schema";
import { splitWords } from "../../git/outputs";
import { redactedCause } from "../../redacted-cause";

const RF_LIB_EXTENSIONS = new Set([".py", ".robot", ".resource"]);
const RF_IGNORE_DIRS = new Set([
  ".git",
  "__pycache__",
  "node_modules",
  ".tox",
  "venv",
  ".venv",
  "dist",
  "build",
]);
const RF_IGNORE_FILES = new Set(["conftest.py", "setup.py", "setup.cfg", "pytest.ini"]);
const MAX_LIB_FILE_BYTES = 500_000;

/** A keyword: its name as Robot Framework shows it, its arguments, its documentation. */
interface Keyword {
  readonly name: string;
  readonly args: { name: string; required: boolean; default?: string }[];
  doc: string;
}

/** Keywords of a library file, and the import that reaches it. */
interface Library {
  readonly library: string;
  readonly file: string;
  readonly recommended_import: string;
  readonly keywords: readonly Keyword[];
}

type Instr = ReturnType<typeof lireModule>[number];

const parent = (p: string): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const stripRepo = (rp: string, p: string): string => (rp ? p.slice(rp.length + 1) : p);

/** RF extension, neither an ignored file nor an ignored folder, not a test. */
function isCandidate(repoRel: string): boolean {
  const name = posix.basename(repoRel);
  if (!RF_LIB_EXTENSIONS.has(posix.extname(name).toLowerCase()) || RF_IGNORE_FILES.has(name)) return false;
  const parts = repoRel.split("/");
  if (parts.some((d) => RF_IGNORE_DIRS.has(d))) return false;
  const nm = name.toLowerCase();
  if (nm.startsWith("test_") || nm.endsWith("_test.py")) return false;
  return !parts.slice(0, -1).some((d) => d === "tests" || d === "test" || d === "spec");
}

/** (/work path, text, folder with `__init__.py`) of the candidate files under `scan`, listed and read by the agent. */
async function* sources(space: Space, scan: string, rp: string): AsyncGenerator<[string, string, boolean]> {
  const listing = await space.list(scan, {
    depth: PROFONDEUR,
    maxEntries: MAX_WALK,
    hidden: true,
    exclude: [...RF_IGNORE_DIRS].sort(),
  });
  const files = listing.entries.filter((e) => e.kind === "file");
  const packages = new Set(
    files
      .map((e) => e.path)
      .filter((p) => posix.basename(p) === "__init__.py")
      .map(parent),
  );
  const candidates = files
    .filter((e) => Number(e.size) <= MAX_LIB_FILE_BYTES && isCandidate(stripRepo(rp, e.path)))
    .map((e) => e.path)
    .sort();
  for await (const [rel, data] of lireLots(space, candidates, MAX_LIB_FILE_BYTES))
    if (data !== null)
      yield [
        rel,
        new TextDecoder("utf-8", { ignoreBOM: true }).decode(data),
        packages.has(parent(rel) || "."),
      ];
}

const DIGRAPHS: Readonly<Record<string, string>> = {
  Ǆ: "ǅ",
  ǅ: "ǅ",
  ǆ: "ǅ",
  Ǉ: "ǈ",
  ǈ: "ǈ",
  ǉ: "ǈ",
  Ǌ: "ǋ",
  ǋ: "ǋ",
  ǌ: "ǋ",
  Ǳ: "ǲ",
  ǲ: "ǲ",
  ǳ: "ǲ",
};

/** Keyword name of a method name: the first letter of each cased run in title case, the others lower case (`my_kw2go` read as `my kw2go` gives `My Kw2Go`). */
function titleCase(s: string): string {
  let out = "";
  let prevCased = false;
  for (const c of s) {
    out += prevCased ? c.toLowerCase() : (DIGRAPHS[c] ?? c.toUpperCase());
    prevCased = /\p{Lowercase}|\p{Uppercase}|\p{Lt}/u.test(c);
  }
  return out;
}

/** Replaces each tab by spaces up to the next multiple of 8 columns. */
function expandTabs(s: string): string {
  let out = "";
  let col = 0;
  for (const c of s) {
    if (c === "\t") {
      out += " ".repeat(8 - (col % 8));
      col += 8 - (col % 8);
    } else {
      out += c;
      col = c === "\n" || c === "\r" ? 0 : col + 1;
    }
  }
  return out;
}

/** Docstring clean-up (leading indentation only). */
function cleandoc(doc: string): string {
  const lines = expandTabs(doc).split("\n");
  let margin = Infinity;
  for (const l of lines.slice(1)) {
    const content = [...l.replace(/^ +/u, "")].length;
    if (content) margin = Math.min(margin, [...l].length - content);
  }
  if (lines.length) lines[0] = (lines[0] as string).replace(/^ +/u, "");
  if (margin < Infinity)
    for (let i = 1; i < lines.length; i++) lines[i] = [...(lines[i] as string)].slice(margin).join("");
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  while (lines.length && !lines[0]) lines.shift();
  return lines.join("\n");
}

/** First statement of the body when it is a string (`str`, not an f-string or bytes), cleaned up; `""` otherwise. */
function docstring(body: readonly Instr[]): string {
  const first = body[0];
  if (first === undefined || first.genre !== "simple") return "";
  const j = first.jetons;
  const strings = j.filter((t) => t.type === "STRING" || t.type === "FSTRING");
  if (!strings.length || strings.some((t) => t.type === "FSTRING")) return "";
  let k = 0;
  while (j[k]?.type === "OP" && j[k]?.texte === "(") k++;
  const end = k + strings.length;
  if (j.slice(k, end).some((t) => t.type !== "STRING")) return "";
  const closers = j.slice(end);
  if (closers.length !== k || closers.some((t) => t.texte !== ")")) return "";
  const read = strings.map(litteral);
  if (read.some((l) => l.octets !== null)) return "";
  return cleandoc(read.map((l) => l.texte).join(""));
}

/** Node of the rebuilt statement tree: only statements count for the walk order (expressions contain no `def`). */
interface TreeNode {
  readonly kind: "fn" | "afn" | "classe" | "autre";
  readonly instr?: Instr;
  readonly children: readonly TreeNode[];
}

class TreeError extends Error {}

const wordOf = (i: Instr): string => {
  const t0 = i.jetons[0]?.texte ?? "";
  return t0 === "async" ? (i.jetons[1]?.texte ?? "") : t0;
};

/** Statements of a block with the nesting of an AST: `elif` = `If` in `orelse`, `except` handlers and `case` one level deeper. */
function tree(instrs: readonly Instr[]): TreeNode[] {
  const out: TreeNode[] = [];
  for (let i = 0; i < instrs.length; i++) {
    const ins = instrs[i] as Instr;
    if (ins.genre === "simple") out.push({ kind: "autre", children: [] });
    else if (ins.genre === "def")
      out.push({
        kind: ins.jetons[0]?.texte === "async" ? "afn" : "fn",
        instr: ins,
        children: tree(ins.corps),
      });
    else if (ins.genre === "class") out.push({ kind: "classe", instr: ins, children: tree(ins.corps) });
    else {
      const word = wordOf(ins);
      const followers = (allowed: readonly string[]): Instr[] => {
        const l: Instr[] = [];
        while (
          i + 1 < instrs.length &&
          instrs[i + 1]?.genre === "compose" &&
          allowed.includes(wordOf(instrs[i + 1] as Instr))
        )
          l.push(instrs[++i] as Instr);
        return l;
      };
      if (word === "if") {
        const chain = followers(["elif", "else"]);
        const orelse =
          chain[chain.length - 1] && wordOf(chain[chain.length - 1] as Instr) === "else" ? chain.pop() : null;
        if (chain.some((s) => wordOf(s) !== "elif")) throw new TreeError();
        let rest: TreeNode[] = orelse ? tree(orelse.corps) : [];
        for (let k = chain.length - 1; k >= 0; k--)
          rest = [{ kind: "autre", children: [...tree((chain[k] as Instr).corps), ...rest] }];
        out.push({ kind: "autre", children: [...tree(ins.corps), ...rest] });
      } else if (word === "for" || word === "while") {
        const orelse = followers(["else"]);
        if (orelse.length > 1) throw new TreeError();
        out.push({
          kind: "autre",
          children: [...tree(ins.corps), ...orelse.flatMap((s) => tree(s.corps))],
        });
      } else if (word === "try") {
        const chain = followers(["except", "else", "finally"]);
        const handlers = chain.filter((s) => wordOf(s) === "except");
        const others = chain.filter((s) => wordOf(s) !== "except");
        out.push({
          kind: "autre",
          children: [
            ...tree(ins.corps),
            ...handlers.map((g) => ({ kind: "autre" as const, children: tree(g.corps) })),
            ...others.flatMap((s) => tree(s.corps)),
          ],
        });
      } else if (word === "with") out.push({ kind: "autre", children: tree(ins.corps) });
      else if (word === "match")
        out.push({
          kind: "autre",
          children: ins.corps.map((c) => ({ kind: "autre" as const, children: tree(c.corps) })),
        });
      else throw new TreeError();
    }
  }
  return out;
}

/** Breadth-first walk: the node, then its children. */
function* breadthFirst(root: TreeNode): Generator<TreeNode> {
  const queue: TreeNode[] = [root];
  for (let k = 0; k < queue.length; k++) {
    const n = queue[k] as TreeNode;
    yield n;
    queue.push(...n.children);
  }
}

/** Name of a definition (`def`, `async def`, `class`), normalized like Python identifiers. */
function nameOf(ins: Instr): string {
  const k = ins.jetons.findIndex((t) => t.type === "NAME" && (t.texte === "def" || t.texte === "class"));
  return pythonIdentifier(ins.jetons[k + 1]?.texte ?? "");
}

/** Splits at the top-level `sep`. */
function split(l: readonly Jeton[], sep: string): Jeton[][] {
  const parts: Jeton[][] = [[]];
  let depth = 0;
  for (const t of l) {
    if (t.type === "OP" && "([{".includes(t.texte)) depth++;
    else if (t.type === "OP" && ")]}".includes(t.texte)) depth--;
    if (t.type === "OP" && t.texte === sep && depth === 0) parts.push([]);
    else (parts[parts.length - 1] as Jeton[]).push(t);
  }
  return parts;
}

/** Names of the positional parameters and the tokens of the defaults of a `def`. */
function parameters(header: readonly Jeton[]): { args: string[]; defaults: Jeton[][] } {
  const k = header.findIndex((t) => t.type === "OP" && t.texte === "(");
  let depth = 0;
  let end = k;
  for (; end < header.length; end++) {
    const t = header[end] as Jeton;
    if (t.type === "OP" && "([{".includes(t.texte)) depth++;
    else if (t.type === "OP" && ")]}".includes(t.texte) && --depth === 0) break;
  }
  const parts = split(header.slice(k + 1, end), ",").filter((p) => p.length);
  const slash = parts.findIndex((p) => p.length === 1 && p[0]?.texte === "/");
  const args: string[] = [];
  const defaults: Jeton[][] = [];
  let keywordOnly = false;
  parts.forEach((p, i) => {
    const t0 = p[0] as Jeton;
    if (i === slash) return;
    if (t0.texte === "*" || t0.texte === "**") {
      keywordOnly = true;
      return;
    }
    if (keywordOnly || t0.type !== "NAME") return;
    const equals = split(p, "=");
    if (equals.length > 1)
      defaults.push(
        equals.slice(1).flatMap((x, n) => (n ? [{ ...t0, type: "OP", texte: "=" } as Jeton, ...x] : x)),
      );
    if (slash < 0 || i > slash) args.push(pythonIdentifier(t0.texte));
  });
  return { args, defaults };
}

/** Keyword of a public method: name in title case, positional arguments (without `self`), defaults rewritten as source, docstring (300). */
function keywordInfo(ins: Instr): Keyword {
  const { args: all, defaults } = parameters(ins.jetons);
  const names = all.filter((a) => a !== "self");
  const offset = names.length - defaults.length;
  const valueOf = (tokens: Jeton[]): string => {
    try {
      return unparse(lireExpression(tokens));
    } catch (e) {
      warnThrottled("git: reading a default value", redactedCause(e));
      return "?";
    }
  };
  const args = names.map((name, i) =>
    i < offset
      ? { name, required: true }
      : { name, required: false, default: valueOf(defaults[i - offset] as Jeton[]) },
  );
  const name = titleCase(nameOf(ins).replaceAll("_", " "));
  return { name, args, doc: safeSlice(docstring(ins.corps), 0, 300) };
}

/** Methods of the class named after the file (else of the whole module); `null` when unreadable. */
function pythonLibrary(file: string, content: string, init: boolean): Library | null {
  let root: TreeNode;
  try {
    if (content.includes("\0")) return null;
    root = { kind: "autre", children: tree(lireModule(content)) };
  } catch (e) {
    if (!(e instanceof ErreurSource || e instanceof TreeError))
      warnThrottled("git: reading a Python module", redactedCause(e));
    return null;
  }
  const library = posix.parse(file).name;
  const bare = (name: string): string => name.replaceAll("_", "");
  const nodes = [...breadthFirst(root)];
  const own = nodes.find((n) => n.kind === "classe" && n.instr && bare(nameOf(n.instr)) === bare(library));
  const keywords = [...(own ? breadthFirst(own) : nodes)].flatMap(({ kind, instr }) =>
    kind === "fn" && instr && !nameOf(instr).startsWith("_") ? [keywordInfo(instr)] : [],
  );
  const module = file.replaceAll("/", ".").replace(/\.py$/u, "");
  return { library, file, recommended_import: init ? module : file, keywords };
}

/** White space between the cells of a Robot Framework line: the Unicode White_Space property. */
const B = "\\p{White_Space}";
const KEYWORDS_SECTION = new RegExp(`^\\*+${B}*Keywords?${B}*\\*+`, "iu");

/** Keywords of a .robot/.resource file. */
function robotLibrary(file: string, content: string): Library {
  const keywords: Keyword[] = [];
  let current: Keyword | null = null;
  let inKeywords = false;
  for (const raw of textLines(content)) {
    const line = raw.trimEnd();
    const cell = line.trim();
    if (line.startsWith("*")) {
      inKeywords = KEYWORDS_SECTION.test(line);
      current = null;
    } else if (inKeywords && line && !" \t#".includes(line.charAt(0))) {
      current = { name: cell, args: [], doc: "" };
      keywords.push(current);
    } else if (current && cell.startsWith("[Documentation]"))
      current.doc = safeSlice(cell.replaceAll("[Documentation]", "").trim(), 0, 300);
    else if (current && cell.startsWith("[Arguments]"))
      for (const a of splitWords(cell.replaceAll("[Arguments]", ""))) {
        const i = a.indexOf("=");
        current.args.push(
          i < 0
            ? { name: a, required: true }
            : { name: a.slice(0, i), required: false, default: a.slice(i + 1) },
        );
      }
  }
  return { library: posix.parse(file).name, file, recommended_import: file, keywords };
}

/** Libraries under `scan` that have keywords. */
async function readLibraries(space: Space, scan: string, rp: string): Promise<Library[]> {
  const libraries: Library[] = [];
  for await (const [path, content, init] of sources(space, scan, rp)) {
    const file = stripRepo(rp, path);
    const python = posix.extname(file).toLowerCase() === ".py";
    const l = python ? pythonLibrary(file, content, init) : robotLibrary(file, content);
    if (l?.keywords.length) libraries.push(l);
  }
  return libraries;
}

const norm = (s: string): string => s.toLowerCase().replaceAll("_", " ").replaceAll("-", " ").trim();

const SELENIUM = new Set(
  [
    "Open Browser",
    "Close All Browsers",
    "Go To",
    "Click Element",
    "Input Text",
    "Wait Until Element Is Visible",
    "Element Should Be Visible",
    "Page Should Contain",
  ].map(norm),
);

async function rfRepo(c: GitAccount, a: GitRfArguments): Promise<Dict> {
  const rp = await safeRepo(c.space, a.repo);
  if (a.action === "scan") {
    const folder = a.subfolder ? repoFile(rp, a.subfolder) : rp;
    if (a.subfolder && (await c.space.stat(folder))["kind"] !== "dir")
      return gitError(`subfolder not found: ${a.subfolder}`);
    const libraries = await readLibraries(c.space, folder, rp);
    const catalog = libraries.flatMap((l) => [
      `── ${l.library} (${l.keywords.length} kw) import: ${l.recommended_import}`,
      ...l.keywords.map((kw) => `   • ${kw.name}  ${kw.args.map((x) => x.name).join(" ")}`),
    ]);
    return ok({
      libraries_found: libraries.length,
      import_summary: libraries.map((l) => ({
        library: l.library,
        import: l.recommended_import,
        keywords: l.keywords.length,
      })),
      catalog_text: catalog.join("\n"),
    });
  }
  if (a.action === "find") {
    if (!a.keyword_name) return gitError("keyword_name required");
    const needle = norm(a.keyword_name);
    const matches = (await readLibraries(c.space, rp, rp)).flatMap((l) =>
      l.keywords
        .filter((kw) => norm(kw.name) === needle || (a.fuzzy && norm(kw.name).includes(needle)))
        .map(({ name: keyword, args, doc }) => ({
          ...{ keyword, library: l.library, file: l.file, import: l.recommended_import, args, doc },
          exact: norm(keyword) === needle,
        })),
    );
    matches.sort(
      (x, y) =>
        Number(y.exact) - Number(x.exact) || (x.keyword < y.keyword ? -1 : x.keyword > y.keyword ? 1 : 0),
    );
    return ok({ found: matches.length > 0, query: a.keyword_name, count: matches.length, matches });
  }
  if (!a.keywords_used.length) return gitError("keywords_used list required");
  const owners = new Map<string, Library>();
  for (const l of await readLibraries(c.space, rp, rp))
    for (const kw of l.keywords) if (!owners.has(norm(kw.name))) owners.set(norm(kw.name), l);
  const resolved: Dict[] = [];
  const unresolved: string[] = [];
  const imports = new Map<string, string>();
  for (const keyword of a.keywords_used) {
    const owner = owners.get(norm(keyword));
    if (owner === undefined && !SELENIUM.has(norm(keyword))) unresolved.push(keyword);
    else {
      const library = owner?.library ?? "SeleniumLibrary";
      resolved.push({ keyword, library });
      imports.set(library, owner?.recommended_import ?? library);
    }
  }
  const lines = ["*** Settings ***", ...(a.suite_doc ? [`Documentation    ${a.suite_doc}`] : []), ""];
  for (const [library, from] of imports)
    if (library === "SeleniumLibrary") lines.push("Library    SeleniumLibrary    timeout=10s");
    else lines.push(`${/\.(?:robot|resource)$/iu.test(from) ? "Resource" : "Library"}    ${from}`);
  return ok({ settings_block: lines.join("\n"), resolved, unresolved });
}

/** Tool `git_rf`: Robot Framework libraries and keywords of a repo. */
export function gitRf(c: GitAccount, a: GitRfArguments): Promise<Dict> {
  return guard(() => rfRepo(c, a));
}
