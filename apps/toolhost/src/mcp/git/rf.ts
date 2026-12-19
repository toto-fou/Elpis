// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/rf.ts — `git_rf`: Robot Framework libraries of a repository (Python parsed with an AST, .robot/.resource by patterns), keyword search, *** Settings *** block. */
import type { Dict } from "@elpis/common";
import { warnThrottled, safeSlice } from "@elpis/common";
import { ok } from "@elpis/mcp-tools";

import type { Espace } from "../espace";
import { lireLots, PROFONDEUR } from "../fs/acces";
import { pythonIdentifier, lireExpression, litteral, unparse } from "../fs/code/expr-py";
import { ErreurSource } from "../fs/code/jetons-py";
import type { Jeton } from "../fs/code/jetons-py";
import { lireModule } from "../fs/code/python";
import { textLines } from "../fs/lines";
import { MAX_WALK } from "../fs/liste";
import { gitError, repoFile, safeRepo, strExc } from "./common";
import type { GitAccount } from "./common";
import { ToolRefusal } from "../../tool-refusal";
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

interface ArgsRf {
  repo: string;
  action: string;
  subfolder: string;
  keyword_name: string;
  keywords_used: string[];
  test_file_path: string;
  suite_doc: string;
  fuzzy: boolean;
}

type Instr = ReturnType<typeof lireModule>[number];

/** Extension of a name: from its last dot, none for a leading or trailing dot. */
function suffix(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 && i < name.length - 1 ? name.slice(i) : "";
}

const base = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
const parent = (p: string): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const stripRepo = (rp: string, p: string): string => (rp ? p.slice(rp.length + 1) : p);

/** RF extension, neither an ignored file nor an ignored folder, not a test. */
function isCandidate(repoRel: string): boolean {
  const name = base(repoRel);
  if (!RF_LIB_EXTENSIONS.has(suffix(name).toLowerCase()) || RF_IGNORE_FILES.has(name)) return false;
  const parts = repoRel.split("/");
  if (parts.some((d) => RF_IGNORE_DIRS.has(d))) return false;
  const nm = name.toLowerCase();
  if (nm.startsWith("test_") || nm.endsWith("_test.py")) return false;
  return !parts.slice(0, -1).some((d) => d === "tests" || d === "test" || d === "spec");
}

/** (/work path, text, folder with `__init__.py`) of the candidate files under `scan`, listed and read by the agent. */
async function* sources(esp: Espace, scan: string, rp: string): AsyncGenerator<[string, string, boolean]> {
  const listing = await esp.lister(scan, {
    depth: PROFONDEUR,
    maxEntries: MAX_WALK,
    hidden: true,
    exclude: [...RF_IGNORE_DIRS].sort(),
  });
  const files = listing.entries.filter((e) => e.kind === "file");
  const packages = new Set(
    files
      .map((e) => e.path)
      .filter((p) => base(p) === "__init__.py")
      .map(parent),
  );
  const candidates = files
    .filter((e) => Number(e.size) <= MAX_LIB_FILE_BYTES && isCandidate(stripRepo(rp, e.path)))
    .map((e) => e.path)
    .sort();
  for await (const [rel, data] of lireLots(esp, candidates, MAX_LIB_FILE_BYTES))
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
function keywordInfo(ins: Instr): Dict {
  const name = nameOf(ins);
  const { args: all, defaults } = parameters(ins.jetons);
  const args = all.filter((a) => a !== "self");
  const offset = args.length - defaults.length;
  const infos = args.map((a, i) => {
    const info: Dict = { name: a, required: i < offset };
    if (i >= offset)
      try {
        info["default"] = unparse(lireExpression(defaults[i - offset] as Jeton[]));
      } catch (e) {
        warnThrottled("git: reading a default value", redactedCause(e));
        info["default"] = "?";
      }
    return info;
  });
  return {
    name: titleCase(name.replaceAll("_", " ")),
    method: name,
    args: infos,
    doc: safeSlice(docstring(ins.corps), 0, 300),
  };
}

/** Methods of the class named after the file (else the whole module); `null` when unreadable or without keyword. */
function pythonKeywords(repoRel: string, content: string, init: boolean): Dict | null {
  let root: TreeNode;
  try {
    if (content.includes("\0")) return null;
    root = { kind: "autre", children: tree(lireModule(content)) };
  } catch (e) {
    if (!(e instanceof ErreurSource || e instanceof TreeError))
      warnThrottled("git: reading a Python module", redactedCause(e));
    return null;
  }
  const fileName = base(repoRel);
  const name = fileName.slice(0, fileName.length - suffix(fileName).length);
  let libClass: TreeNode | null = null;
  for (const n of breadthFirst(root))
    if (n.kind === "classe" && n.instr && nameOf(n.instr).replaceAll("_", "") === name.replaceAll("_", "")) {
      libClass = n;
      break;
    }
  const kws: Dict[] = [];
  for (const n of breadthFirst(libClass ?? root))
    if (n.kind === "fn" && n.instr && !nameOf(n.instr).startsWith("_")) kws.push(keywordInfo(n.instr));
  if (!kws.length) return null;
  const mod = repoRel.replaceAll("/", ".").replace(/\.py$/u, "");
  return {
    library: name,
    file: repoRel,
    type: "python",
    recommended_import: init ? mod : repoRel,
    keywords: kws,
    keyword_count: kws.length,
  };
}

/** White space between the cells of a Robot Framework line: the Unicode White_Space property. */
const B = "\\p{White_Space}";
const KEYWORDS_SECTION = new RegExp(`^\\*+${B}*Keywords?${B}*\\*+`, "iu");
const SETTINGS_SECTION = new RegExp(`^\\*+${B}*Settings?${B}*\\*+`, "iu");
const IMPORT = new RegExp(`^(Library|Resource)${B}{2,}((?:(?!${B}).)+)`, "u");

/** The words of `s`: its pieces between runs of white space. */
function splitWords(s: string): string[] {
  const t = s.trim();
  return t ? t.split(new RegExp(`${B}+`, "u")) : [];
}

/** Keywords and imports of a .robot/.resource file. */
function robotKeywords(repoRel: string, content: string): Dict | null {
  const kws: Dict[] = [];
  const imports: Dict[] = [];
  let cur: Dict | null = null;
  let section: string | null = null;
  const close = (): void => {
    if (cur) kws.push(cur);
    cur = null;
  };
  for (const raw of textLines(content)) {
    const line = raw.trimEnd();
    if (KEYWORDS_SECTION.test(line)) {
      section = "kw";
      close();
      continue;
    }
    if (SETTINGS_SECTION.test(line)) {
      section = "set";
      close();
      continue;
    }
    if (line.startsWith("*")) {
      section = null;
      close();
      continue;
    }
    if (section === "set") {
      const m = IMPORT.exec(line);
      if (m) imports.push({ type: (m[1] ?? "").toLowerCase(), path: m[2] });
    } else if (section === "kw") {
      if (line && !" \t#".includes(line.charAt(0))) {
        close();
        cur = { name: line.trim(), args: [], doc: "" };
      } else if (cur) {
        const c: Dict = cur;
        const s = line.trim();
        if (s.startsWith("[Documentation]"))
          c["doc"] = safeSlice(s.replaceAll("[Documentation]", "").trim(), 0, 300);
        else if (s.startsWith("[Arguments]"))
          for (const rawArg of splitWords(s.replaceAll("[Arguments]", ""))) {
            const a = rawArg.trim();
            const i = a.indexOf("=");
            if (i >= 0)
              (c["args"] as Dict[]).push({ name: a.slice(0, i), required: false, default: a.slice(i + 1) });
            else if (a) (c["args"] as Dict[]).push({ name: a, required: true });
          }
      }
    }
  }
  close();
  if (!kws.length) return null;
  const name = base(repoRel);
  const ext = suffix(name);
  return {
    library: name.slice(0, name.length - ext.length),
    file: repoRel,
    type: ext.toLowerCase() === ".robot" ? "robot" : "resource",
    recommended_import: repoRel,
    imports,
    keywords: kws,
    keyword_count: kws.length,
  };
}

/** Keywords of one library file, Python or Robot. */
function readLibrary(repoRel: string, content: string, init: boolean): Dict | null {
  return suffix(base(repoRel)).toLowerCase() === ".py"
    ? pythonKeywords(repoRel, content, init)
    : robotKeywords(repoRel, content);
}

async function readLibraries(esp: Espace, scan: string, rp: string): Promise<Dict[]> {
  const libs: Dict[] = [];
  for await (const [rel, content, init] of sources(esp, scan, rp)) {
    const lib = readLibrary(stripRepo(rp, rel), content, init);
    if (lib) libs.push(lib);
  }
  return libs;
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

async function rfRepo(c: GitAccount, act: string, a: ArgsRf): Promise<Dict> {
  const rp = await safeRepo(c.space, a.repo);
  if (act === "scan") {
    let sr = rp;
    if (a.subfolder) {
      sr = repoFile(rp, a.subfolder);
      if ((await c.space.stat(sr))["kind"] !== "dir") return gitError(`subfolder not found: ${a.subfolder}`);
    }
    const libs = await readLibraries(c.space, sr, rp);
    const catalog: string[] = [];
    for (const l of libs) {
      catalog.push(
        `── ${String(l["library"])} (${String(l["keyword_count"])} kw) import: ${String(l["recommended_import"])}`,
      );
      for (const kw of l["keywords"] as Dict[])
        catalog.push(
          `   • ${String(kw["name"])}  ${(kw["args"] as Dict[]).map((x) => String(x["name"])).join(" ")}`,
        );
    }
    return ok({
      libraries_found: libs.length,
      import_summary: libs.map((l) => ({
        library: l["library"],
        import: l["recommended_import"],
        keywords: l["keyword_count"],
      })),
      catalog_text: catalog.join("\n"),
    });
  }
  if (act === "find") {
    if (!a.keyword_name) return gitError("keyword_name required");
    const needle = norm(a.keyword_name);
    const hits: Dict[] = [];
    for (const lib of await readLibraries(c.space, rp, rp))
      for (const kw of lib["keywords"] as Dict[]) {
        const kn = norm(String(kw["name"]));
        if (kn === needle || (a.fuzzy && kn.includes(needle)))
          hits.push({
            keyword: kw["name"],
            library: lib["library"],
            file: lib["file"],
            import: lib["recommended_import"],
            args: kw["args"] ?? [],
            doc: kw["doc"] ?? "",
            exact: kn === needle,
          });
      }
    hits.sort((x, y) => {
      const [p, q] = [String(x["keyword"]), String(y["keyword"])];
      return (x["exact"] ? 0 : 1) - (y["exact"] ? 0 : 1) || (p < q ? -1 : p > q ? 1 : 0);
    });
    return ok({ found: hits.length > 0, query: a.keyword_name, count: hits.length, matches: hits });
  }
  if (act === "settings") {
    if (!a.keywords_used.length) return gitError("keywords_used list required");
    const index = new Map<string, Dict[]>();
    for (const l of await readLibraries(c.space, rp, rp))
      for (const kw of l["keywords"] as Dict[]) {
        const n = norm(String(kw["name"]));
        if (!index.has(n)) index.set(n, []);
        index.get(n)?.push({ library: l["library"], import: l["recommended_import"] });
      }
    const resolvedKws: Dict[] = [];
    const unresolvedKws: string[] = [];
    const needed = new Map<string, string>();
    for (const kw of a.keywords_used) {
      const n = norm(kw);
      const h = index.get(n)?.[0];
      if (h) {
        resolvedKws.push({ keyword: kw, library: h["library"] });
        needed.set(String(h["library"]), String(h["import"]));
      } else if (SELENIUM.has(n)) {
        resolvedKws.push({ keyword: kw, library: "SeleniumLibrary" });
        needed.set("SeleniumLibrary", "SeleniumLibrary");
      } else unresolvedKws.push(kw);
    }
    const lines = ["*** Settings ***"];
    if (a.suite_doc) lines.push(`Documentation    ${a.suite_doc}`);
    lines.push("");
    for (const [lib, imp] of needed) {
      if (lib === "SeleniumLibrary") lines.push("Library    SeleniumLibrary    timeout=10s");
      else {
        const ext = suffix(base(imp)).toLowerCase();
        lines.push(`${ext === ".robot" || ext === ".resource" ? "Resource" : "Library"}    ${imp}`);
      }
    }
    return ok({ settings_block: lines.join("\n"), resolved: resolvedKws, unresolved: unresolvedKws });
  }
  return gitError("unknown action", "scan|find|settings");
}

/** Tool `git_rf`: Robot Framework libraries and keywords of a repo. */
export async function gitRf(c: GitAccount, a: ArgsRf): Promise<Dict> {
  try {
    return await rfRepo(c, (a.action || "").trim().toLowerCase(), a);
  } catch (e) {
    if (e instanceof ToolRefusal) return gitError(e.message);
    return gitError(`unexpected: ${strExc(e)}`);
  }
}
