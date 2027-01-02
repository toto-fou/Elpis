// SPDX-License-Identifier: MIT
/** packages/contracts/src/approvals/command-types.ts — what the approval rules read of a call: the types of a shell command, the paths it names, and their globs; one pure definition for the server and the interface's tester. */
import type { ApprovalCustomRule, CommandType } from "../rest/reglages";

/** Folder the sandbox works in (its HOME too): relative paths and `~` resolve against it. */
const SANDBOX_WORKDIR = "/work";

/** What the rules read of one command: its types, the texts `command` rules match (whole command, each segment as written and without its wrappers), the tokens that look like paths, the mere words that stand where a path can (`names`: `id_rsa`, `build`), and whether part of it is out of reach (`unread`: a text a shell builds as it runs). */
export interface CommandAnalysis {
  readonly types: ReadonlySet<CommandType>;
  readonly commands: readonly string[];
  readonly paths: readonly string[];
  readonly names: readonly string[];
  readonly unread?: boolean;
}

/** One simple command: its words (quotes removed), its text as written, its redirection targets, its here-documents, the folder the `cd` before it went to, as written ("": where the call starts). */
interface Segment {
  readonly words: string[];
  readonly text: string;
  readonly targets: string[];
  readonly docs: string[];
  readonly depth: number;
  readonly folder: string;
}

const MAX_DEPTH = 8;
/** Stands for commands that cannot be read: a name only the shell knows. */
const unreadable = (depth: number): Segment => ({
  words: ["$"],
  text: "",
  targets: [],
  docs: [],
  depth,
  folder: "",
});

const endOf = (src: string, ch: string, from: number): number => {
  const at = src.indexOf(ch, from);
  return at < 0 ? src.length : at;
};

/** Start of the line that ends the here-document `delim` read from `from` (`tabs`: its leading tabs left out), -1 without one. */
function docEnd(src: string, from: number, delim: string, tabs: boolean): number {
  for (let at = from; at < src.length; at = endOf(src, "\n", at) + 1) {
    const line = src.slice(at, endOf(src, "\n", at));
    if ((tabs ? line.replace(/^\t+/, "") : line) === delim) return at;
  }
  return -1;
}

/** Last index of the here-document whose `<<` is at `at`; of the `<<` itself when it opens none (`unended`: those sought in vain before). */
function pastDoc(src: string, at: number, unended: Set<string>): number {
  const [opener = "<<", tabs, , delim = ""] =
    /^<<(-?)[ \t]*(['"]?)([^\s'"<>|;&()]+)\2/.exec(src.slice(at, at + 200)) ?? [];
  const body = src.indexOf("\n", at);
  const end =
    delim === "" || body < 0 || unended.has(opener) ? -1 : docEnd(src, body + 1, delim, tabs === "-");
  if (end >= 0) return endOf(src, "\n", end) - 1;
  unended.add(opener);
  return at + opener.length - 1;
}

/** Index of the `quote` closing the one opened just before `from`, where a `\\` takes the character after it; the end of `src` when unclosed. */
function pastQuote(src: string, from: number, quote: string): number {
  let i = from;
  while (i < src.length && src[i] !== quote) i += src[i] === "\\" ? 2 : 1;
  return Math.min(i, src.length);
}

/** Commands between two backticks: those of another level come escaped. */
const ticked = (inner: string): string => inner.replace(/\\([`\\$])/g, "$1");

/** `case … in` where a command starts. */
const CASE =
  /(?<=(?:^|[;&|(){}!\n]|\b(?:do|then|else|elif|if|while|until))[ \t]{0,20})case\s[^;]{1,200}?\sin\b/y;
const ESAC = /\besac\b/y;
const startsAt = (word: RegExp, src: string, at: number): boolean => {
  word.lastIndex = at;
  return word.test(src);
};

/** Index of the `)` closing the group opened just before `from` (quotes, here-documents, nesting and the patterns of a `case` skipped); the end of `src` when unclosed. */
function closing(src: string, from: number, comments = true): number {
  let depth = 1;
  /** Depths of the `case` still open. */
  const cases: number[] = [];
  const unended = new Set<string>();
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\\") i++;
    else if (ch === "c" && startsAt(CASE, src, i)) cases.push(depth);
    else if (ch === "e" && cases.at(-1) === depth && startsAt(ESAC, src, i)) cases.pop();
    else if (src.startsWith("$'", i)) i = pastQuote(src, i + 2, "'");
    else if (ch === "'") i = Math.max(src.indexOf("'", i + 1), i);
    else if (ch === '"') i = pastQuote(src, i + 1, '"');
    else if (src.startsWith("<<<", i)) i += 2;
    else if (src.startsWith("<<", i)) i = pastDoc(src, i, unended);
    else if (comments && ch === "#" && /\s/.test(src[i - 1] ?? "")) i = endOf(src, "\n", i) - 1;
    else if (ch === "(") depth++;
    else if (ch === ")" && cases.at(-1) !== depth && --depth === 0) return i;
  }
  return comments ? closing(src, from, false) : src.length;
}

/** Simple commands of `src`, run from `folder`, those of its substitutions (`$(…)`, backticks, `<(…)`) included. */
function split(src: string, depth: number, out: Segment[], folder = "", list = false): void {
  /** Folder of each shell open between parentheses: its `cd` ends with it. */
  const folders = [folder];
  let words: string[] = [];
  let targets: string[] = [];
  let docs: string[] = [];
  let word: string | null = null;
  let start = 0;
  let quoted = false;
  /** Between `[[` and `]]`, where `&&`, `(` and `<` are those of the test. */
  let test = false;
  /** A `((` may still close: one that does not reads to the end of the text. */
  let arithmetic = 32;
  /** Redirection the next word is for, as its operator. */
  let redirect: string | null = null;
  const pending: { delim: string; tabs: boolean; expands: boolean; into: string[] }[] = [];
  const nested = (inner: string, words = false): void => {
    if (depth < MAX_DEPTH) split(inner, depth + 1, out, folders.at(-1), words);
    else out.push(unreadable(depth));
  };
  /** Commands the shell runs to write the here-document `doc`. */
  const expanded = (doc: string): void => {
    for (let i = 0; i < doc.length; i++) {
      const open = doc[i] === "`" ? 1 : doc.startsWith("$(", i) && doc[i + 2] !== "(" ? 2 : 0;
      if (doc[i] === "\\") i++;
      if (open === 0) continue;
      const end = open === 1 ? pastQuote(doc, i + 1, "`") : closing(doc, i + open);
      nested(open === 1 ? ticked(doc.slice(i + 1, end)) : doc.slice(i + open, end));
      i = end;
    }
  };
  const endWord = (): void => {
    if (word === null) return;
    if (!quoted && word === "[[" && words.every((w) => KEYWORDS.has(w))) test = true;
    if (!quoted && word === "]]") test = false;
    if (redirect === null) words.push(word);
    else if (redirect === "<<" || redirect === "<<-")
      pending.push({ delim: word, tabs: redirect === "<<-", expands: !quoted, into: docs });
    else if (redirect === "<<<") docs.push(word);
    else if (!redirect.endsWith("&") || !/^[\d-]+$/.test(word)) targets.push(word);
    word = null;
    quoted = false;
    redirect = null;
  };
  const endSegment = (end: number, next: number): void => {
    endWord();
    redirect = null;
    const here = folders.pop() ?? "";
    if (words.length > 0 || targets.length > 0)
      out.push({ words, text: src.slice(start, end).trim(), targets, docs, depth, folder: here });
    folders.push(folderAfter(words, here));
    words = [];
    targets = [];
    docs = [];
    start = next;
  };
  /** The substitution opening at `i` (opener `open` chars long) joins the word; its commands are read, those inside an arithmetic too; returns its last index. */
  const substitution = (i: number, open: number): number => {
    const end = open === 1 ? pastQuote(src, i + 1, "`") : closing(src, i + open);
    const inner = open === 1 ? ticked(src.slice(i + 1, end)) : src.slice(i + open, end);
    if (open === 2 && inner.startsWith("(") && closing(inner, 1) === inner.length - 1) expanded(inner);
    else nested(inner);
    if (end >= src.length) out.push(unreadable(depth));
    word = (word ?? "") + src.slice(i, end + 1);
    return end;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    const next = src[i + 1];
    // What follows may be a command: `if [[ -d a ]] then rm a`.
    if (test && word === "]]" && /[\s;&|)]/.test(ch)) endSegment(i, i);
    if (ch === "\\") {
      if (next !== "\n" && next !== undefined) word = (word ?? "") + next;
      i++;
    } else if (ch === "'") {
      const stop = endOf(src, "'", i + 1);
      word = (word ?? "") + src.slice(i + 1, stop);
      quoted = true;
      if (stop >= src.length) out.push(unreadable(depth));
      i = stop;
    } else if (ch === '"') {
      word ??= "";
      quoted = true;
      for (i++; i < src.length && src[i] !== '"'; i++) {
        const c = src[i] as string;
        if (c === "\\" && i + 1 < src.length) word += src[++i];
        else if (c === "$" && src[i + 1] === "(") i = substitution(i, 2);
        else if (c === "`") i = substitution(i, 1);
        else word += c;
      }
      if (i >= src.length) out.push(unreadable(depth));
    } else if (ch === "$" && next === "'") {
      const stop = pastQuote(src, i + 2, "'");
      word = `${word ?? ""}$${src.slice(i + 2, stop)}`;
      quoted = true;
      if (stop >= src.length) out.push(unreadable(depth));
      i = stop;
    } else if (ch === "$" && next === "(") i = substitution(i, 2);
    else if ((ch === "<" || ch === ">") && next === "(") i = substitution(i, 2);
    else if (ch === "`") i = substitution(i, 1);
    else if (test && /[&|<>();\n]/.test(ch)) endWord();
    else if (ch === "(" && word !== null && !quoted && /^[A-Za-z_][\w[\]]*\+?=$/.test(word)) {
      // A list given to a variable: words, and substitutions.
      const end = closing(src, i + 1);
      nested(`: ${src.slice(i + 1, end)}`, true);
      if (end >= src.length) out.push(unreadable(depth));
      i = end;
    } else if (ch === "(" && next === "(" && word === null && arithmetic > 0) {
      const end = closing(src, i + 2);
      if (src[end + 1] !== ")") arithmetic = end < src.length ? arithmetic - 1 : 0;
      if (src[end + 1] === ")") {
        expanded(src.slice(i + 2, end));
        i = end + 1;
      } else endSegment(i, i + 1);
    } else if (ch === " " || ch === "\t" || ch === "\r" || (list && ch === "\n")) endWord();
    else if (ch === "\n") {
      endSegment(i, i + 1);
      for (const { delim, tabs, expands, into } of pending.splice(0)) {
        const end = docEnd(src, start, delim, tabs);
        // Not a here-document (`let a=1<<2`), or one that swallowed what follows.
        if (end < 0) out.push(unreadable(depth));
        const text =
          end < 0 ? src.slice(start).replace(/\n$/, "") : src.slice(start, Math.max(end - 1, start));
        into.push(text);
        if (expands) expanded(text);
        start = end < 0 ? src.length : endOf(src, "\n", end) + 1;
        i = start - 1;
      }
    } else if (ch === ";" || ch === "(" || ch === ")") {
      endSegment(i, i + 1);
      if (ch === "(") folders.push(folders.at(-1) ?? "");
      else if (ch === ")" && folders.length > 1) folders.pop();
    } else if (ch === "&" && next === ">") {
      endWord();
      i += src[i + 2] === ">" ? 2 : 1;
      redirect = ">";
    } else if (ch === "&" || ch === "|") {
      const two = next === ch || (ch === "|" && next === "&");
      endSegment(i, i + (two ? 2 : 1));
      if (two) i++;
    } else if (ch === "<" || ch === ">") {
      if (word !== null && /^(?:\d+|\{\w+\})$/.test(word)) word = null;
      endWord();
      redirect = /^(<<<|<<-|<<|<&|<>|>>|>&|>\||<|>)/.exec(src.slice(i, i + 3))?.[0] ?? ch;
      i += redirect.length - 1;
    } else if (ch === "#" && word === null) i = endOf(src, "\n", i) - 1;
    else word = (word ?? "") + ch;
  }
  endSegment(src.length, src.length);
  if (test) out.push(unreadable(depth));
}

/** Wrappers that run the command after them: their options that take a value, and the operands they take first. */
const WRAPPERS: Readonly<Record<string, { readonly valued: readonly string[]; readonly operands?: number }>> =
  {
    sudo: {
      valued: "-u -g -h -p -C -D -r -t -U -T --user --group --host --prompt --chdir".split(" "),
    },
    env: { valued: ["-u", "-C", "--unset", "--chdir"] },
    nohup: { valued: [] },
    setsid: { valued: [] },
    eval: { valued: [] },
    function: { valued: [], operands: 1 },
    time: { valued: ["-f", "-o"] },
    command: { valued: [] },
    builtin: { valued: [] },
    busybox: { valued: [] },
    coproc: { valued: [] },
    exec: { valued: ["-a"] },
    xargs: {
      valued: "-I -n -P -L -d -E -s -a --max-args --max-procs --max-lines --delimiter --arg-file".split(" "),
    },
    nice: { valued: ["-n"] },
    ionice: { valued: ["-c", "-n"] },
    stdbuf: { valued: ["-i", "-o", "-e"] },
    doas: { valued: ["-u", "-C"] },
    timeout: { valued: ["-s", "-k", "--signal", "--kill-after"], operands: 1 },
  };
const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}"]);
const ASSIGNMENT = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/;
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);

/** Entry of a table for a name that comes from the command (`constructor` is no entry). */
const own = <T>(table: Readonly<Record<string, T>>, name: string): T | undefined =>
  Object.hasOwn(table, name) ? table[name] : undefined;
const baseName = (w: string): string => w.replace(/^\\/, "").replace(/^.*\//, "");
/** Name only the shell knows: a variable, a substitution, or a whole command in one word (`env -S`). */
const builtAtRun = (name: string): boolean => /[$`\s]/.test(name);

/** Whether the option `w` of a wrapper takes the next word: by itself (`-n`), or as the last of several letters (`-0n`). */
const takesNext = (w: string, valued: readonly string[]): boolean =>
  valued.includes(w) ||
  (/^-[^-]./.test(w) && [...w].findIndex((c, i) => i > 0 && valued.includes(`-${c}`)) === w.length - 1);

/** The command a segment runs, `[name, ...args]`: leading assignments, keywords and wrappers dropped; empty when it runs none (`command -v rm`). */
function commandWords(words: readonly string[]): string[] {
  let i = 0;
  for (;;) {
    const w = words[i];
    if (w === undefined) return [];
    // `for f do rm "$f"`, `for ((…)) { rm a`: nothing between the loop and its first command.
    const body =
      w === "for" || w === "select" ? [1, 2].find((k) => /^(?:do|\{)$/.test(words[i + k] ?? "")) : 0;
    if (KEYWORDS.has(w) || ASSIGNMENT.test(w) || body) {
      i += 1 + (body ?? 0);
      continue;
    }
    // A folder built as it runs still leaves the program named: `$(npm bin)/eslint`.
    const tail = w.slice(Math.max(w.lastIndexOf(")"), w.lastIndexOf("`")) + 1);
    const name = tail === w || tail.includes("/") ? baseName(tail) : w;
    const wrapper = own(WRAPPERS, name);
    if (wrapper === undefined) return [name, ...words.slice(i + 1)];
    for (i++; words[i]?.startsWith("-") === true; i++) {
      if (name === "command" && /^-[vV]/.test(words[i] as string)) return [];
      if (name === "env" && /^-(?:[^-uC]*S|-split-string=)./.test(words[i] as string)) return ["$"];
      if (takesNext(words[i] as string, wrapper.valued)) i++;
    }
    i += name === "coproc" && words[i + 1] === "{" ? 1 : (wrapper.operands ?? 0);
  }
}

/** Options of the package managers followed by a value. */
const PACKAGE_VALUED = new Set(["--prefix", "-C", "--dir", "--cwd", "-w", "--workspace", "-F", "--filter"]);
const operand = (args: readonly string[]): string | undefined =>
  args.find((a, i) => !a.startsWith("-") && !PACKAGE_VALUED.has(args[i - 1] ?? ""));
const sub =
  (...names: string[]) =>
  (args: readonly string[]): boolean =>
    names.includes(operand(args) ?? "");
const always = (): boolean => true;
const GIT_VALUED = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);

/** `git` subcommand and the words after it, past its global options. */
function gitCommand(args: readonly string[]): { name: string; rest: readonly string[] } {
  let i = 0;
  while (args[i]?.startsWith("-") === true) i += GIT_VALUED.has(args[i] as string) ? 2 : 1;
  return { name: args[i] ?? "", rest: args.slice(i + 1) };
}

function rewritesHistory(args: readonly string[]): boolean {
  const { name, rest } = gitCommand(args);
  const has = (...flags: string[]): boolean => rest.some((a) => flags.includes(a));
  if (["reset", "rebase", "filter-branch"].includes(name)) return true;
  if (name === "commit") return has("--amend");
  if (name === "branch") return has("-D", "-f", "--force");
  if (name === "tag") return has("-d", "--delete", "-f", "--force");
  return name === "push" && rest.some((a) => /^(?:-[^-]*[fd]|--(?:force|delete|mirror|prune)|[+:].)/.test(a));
}

/** Per command name, the test of each type it can have. */
const TYPES: Readonly<Record<string, Partial<Record<CommandType, (args: readonly string[]) => boolean>>>> = {
  rm: { delete: always },
  rmdir: { delete: always },
  unlink: { delete: always },
  shred: { delete: always },
  find: { delete: (a) => a.includes("-delete") },
  git: {
    delete: (a) => {
      const { name, rest } = gitCommand(a);
      return name === "clean" || (name === "rm" && !rest.includes("--cached"));
    },
    git_history: rewritesHistory,
    network: (a) => ["push", "pull", "fetch", "clone"].includes(gitCommand(a).name),
  },
  curl: { network: always },
  wget: { network: always },
  ssh: { network: always },
  scp: { network: always },
  sftp: { network: always },
  nc: { network: always },
  ncat: { network: always },
  netcat: { network: always },
  rsync: {
    delete: (a) => a.some((w) => w.startsWith("--del")),
    network: (a) => a.some((w) => !w.startsWith("-") && /^(rsync:\/\/|[^/]*:)/.test(w)),
  },
  apt: { packages: always },
  "apt-get": { packages: always },
  dpkg: {
    packages: (a) => a.some((w) => ["-i", "--install", "-r", "--remove", "-P", "--purge"].includes(w)),
  },
  pip: { packages: sub("install", "uninstall") },
  pipx: { packages: sub("install", "uninstall", "inject") },
  uv: {
    packages: (a) =>
      sub("add", "remove", "sync")(a) ||
      (sub("pip", "tool")(a) && a.some((w) => w === "install" || w === "uninstall")),
  },
  poetry: { packages: sub("add", "install", "remove", "update") },
  gem: { packages: sub("install", "uninstall") },
  npm: {
    packages: sub("install", "i", "ci", "add", "remove", "rm", "uninstall", "un"),
    tests: sub("test", "t", "run", "run-script"),
  },
  pnpm: {
    packages: sub("install", "i", "add", "remove", "rm", "uninstall", "un"),
    tests: sub("test", "t", "run"),
  },
  yarn: {
    packages: (a) => operand(a) === undefined || sub("install", "add", "remove")(a),
    tests: sub("test", "run"),
  },
  bun: { packages: sub("install", "i", "add", "remove", "rm"), tests: sub("test", "run") },
  cargo: { packages: sub("add", "install", "remove", "uninstall"), tests: sub("build", "test") },
  pytest: { tests: always },
  make: { tests: always },
  go: { packages: sub("get", "install"), tests: sub("test", "build") },
};

/** Commands `find` runs on what it finds, each read once: up to its `;` or `+`. */
function executed(args: readonly string[]): string[][] {
  const commands: string[][] = [];
  for (let k = 0; k < args.length; k++) {
    if (!/^-(?:exec|ok)(?:dir)?$/.test(args[k] as string)) continue;
    const end = args.findIndex((w, j) => j > k && (w === ";" || w === "+"));
    commands.push(args.slice(k + 1, end < 0 ? undefined : end));
    k = end < 0 ? args.length : end;
  }
  return commands;
}

/** Types of the command `[name, ...args]`, those of the command it hands over included (`python -m pip`, `find -exec rm`). */
function addTypes(cmd: readonly string[], into: Set<CommandType>, depth: number): void {
  const [written, ...args] = cmd;
  if (written === undefined || depth > MAX_DEPTH) return;
  // `python3.12`, `pip3`: the same program as without its version.
  const name = written.replace(/^(python|pip)[\d.]+$/, "$1");
  if (name === "python" && args[0] === "-m") addTypes(args.slice(1), into, depth + 1);
  if (name === "find") for (const words of executed(args)) addTypes(commandWords(words), into, depth + 1);
  for (const [type, test] of Object.entries(own(TYPES, name) ?? {}))
    if (test(args)) into.add(type as CommandType);
}

/** A variable of a word, which can hold anything but the folder of the account. */
const VARIABLE = /\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\})/g;

/** What a word names, a variable in it read as `*`: the value of `--opt=` or `VAR=`, without curl's `@`, and each side of a `:` (`HEAD:.env`, `host:file`); a sentence, a program or a URL names nothing. */
function namedBy(word: string): string[] {
  const value = word.startsWith("-") || ASSIGNMENT.test(word) ? word.slice(word.indexOf("=") + 1) : word;
  const t = value.replace(/^\$(?:HOME|\{HOME\})(?=\/|$)/, "~").replace(VARIABLE, "*");
  if (t !== value && !/[\w~]/.test(t)) return [];
  if (t.startsWith("-") || t.includes("://") || /[\n|(){}"'`$<>]/.test(t)) return [];
  const bare = t.slice(Number(t.startsWith("@"))).split(";", 1)[0] ?? "";
  return [bare, ...(bare.includes(":") ? bare.split(":") : [])].filter((p) => p.trim() !== "");
}
const isPath = (t: string): boolean => t.includes("/") || t.includes(".") || t.startsWith("~");

/** Commands whose operands are words of their own, never paths: packages, targets, texts. */
const WORDS_ONLY = new Set(
  "apt apt-get bun cargo echo export gem go kill make npm npx pip pip3 pipx pnpm poetry printf uv yarn".split(
    " ",
  ),
);
/** Commands whose first operand is one: a verb, a searched text, a script (the first two of `for`). */
const WORD_FIRST = new Set("awk egrep fgrep git grep jq rg sed ssh".split(" "));
const FOLDER_OPTIONS = new Set("-C --cwd --dir --directory --git-dir --prefix --work-tree".split(" "));

/** Arguments of the command `[name, ...args]` that can name a path (`npm run build` does not name `build`). */
function places([name = "", ...args]: readonly string[]): string[] {
  let skip = WORDS_ONLY.has(name) ? Infinity : name === "for" ? 2 : Number(WORD_FIRST.has(name));
  return args.filter((a, i) => FOLDER_OPTIONS.has(args[i - 1] ?? "") || a.startsWith("-") || skip-- <= 0);
}

/** More than a path of the system can hold. */
const MAX_PATH = 4096;
/** What `p` can name for a command run from `folder`: itself from where the call starts, and from there. */
const from = (p: string, folder: string): string[] =>
  folder === "" || /^[/~]/.test(p) ? [p] : [p, `${folder}/${p}`];

/** Folder a shell is in once `words` ran from `folder`. */
function folderAfter(words: readonly string[], folder: string): string {
  const cmd = words.includes("cd") || words.includes("pushd") ? commandWords(words) : [];
  const [to] = cmd[0] === "cd" || cmd[0] === "pushd" ? places(cmd).flatMap(namedBy) : [];
  if (to === undefined) return folder;
  const there = from(to, folder).at(-1) ?? to;
  return there.length > MAX_PATH ? to : there;
}

/** Indexes of the words of `cmd` that are texts, never files: what `grep` or `rg` looks for, the message of a commit, what `echo` writes to a file (`writes`). */
function textsOf(cmd: readonly string[], writes: boolean): ReadonlySet<number> {
  const [program = "", ...args] = cmd;
  const { name, rest } = program === "git" ? gitCommand(args) : { name: program, rest: args };
  const after = (i: number, option: RegExp): boolean => option.test(rest[i - 1] ?? "");
  let texts: number[] = [];
  if (name === "echo" || name === "printf") texts = writes ? [...rest.keys()] : [];
  else if (name === "commit") texts = [...rest.keys()].filter((i) => after(i, /^(?:-[a-zA-Z]*m|--message)$/));
  else if (
    /^(?:[ef]?grep|rg)$/.test(name) &&
    !rest.some((a) => /^(?:-\w*[ef]|--(?:regexp|files?)\b)/.test(a))
  ) {
    const i = rest.findIndex((a, k) => !a.startsWith("-") && !after(k, /^-\w*[ABCDMdgjmt]$/));
    // After a long option it may be its value.
    if (!after(i, /^--./)) texts = [i];
  }
  return new Set(texts.map((i) => i + cmd.length - rest.length));
}

/** Simple commands of `command`, then those of the shells it starts: `eval`, `trap`, `find -exec`, `bash -c`, and for a shell without a script its here-documents, those piped into it, its input; one that reads something else is not readable. */
function everySegment(command: string, stdin: string): Segment[] {
  const segments: Segment[] = [];
  split(command, 0, segments);
  const fed = [...segments.flatMap((s) => s.docs), stdin].filter((text) => text !== "");
  let fedRead = false;
  // The list grows while it is read.
  for (const s of segments) {
    if (s.depth >= MAX_DEPTH) continue;
    const reads = (text: string): void => split(text, s.depth + 1, segments, s.folder);
    if (s.words.includes("eval")) reads(s.words.slice(s.words.indexOf("eval") + 1).join(" "));
    const [name, ...args] = commandWords(s.words);
    if (name === undefined) continue;
    const onSignal = name === "trap" ? args.find((a) => a !== "--") : undefined;
    if (onSignal !== undefined) reads(onSignal);
    if (name === "find")
      for (const words of executed(args))
        segments.push({ ...unreadable(s.depth + 1), words, folder: s.folder });
    // A text another program writes: `source <(curl …)`, `bash <(curl …)`.
    if ((name === "source" || name === ".") && args[0]?.startsWith("<(") === true)
      segments.push(unreadable(s.depth));
    if (!SHELLS.has(name)) continue;
    const flag = args.findIndex((a) => /^-[a-z]+$/.test(a) && a.includes("c"));
    const inline = flag < 0 ? undefined : args.slice(flag + 1).find((a) => !a.startsWith("-"));
    const first = args.findIndex((a, i) => !a.startsWith("-") && !/^-[a-z]*[oO]$/.test(args[i - 1] ?? ""));
    const script = flag < 0 && first >= 0 && !args.slice(0, first).some((a) => /^-[a-z]*s$/.test(a));
    const whole = s.depth === 0 && inline === undefined && !script;
    const read = whole ? fed : s.docs;
    if (inline !== undefined) reads(inline);
    // Several shells may take it: its commands are read once.
    if (!(whole && fedRead)) read.forEach(reads);
    fedRead ||= whole;
    const unknown = script ? args[first]?.startsWith("<(") === true : read.length === 0;
    if (inline === undefined && unknown && !args.some((a) => /^--./.test(a)))
      segments.push(unreadable(s.depth));
  }
  return segments;
}

/** Analysis of a shell command (`bash -c` text; `stdin`: what it reads), split on `;`, `&&`, `||`, `|`, `&`, newlines and substitutions; a guard against mistakes, not a security boundary: a detoured command (a script, an interpreter, an encoding) escapes it. */
export function analyzeCommand(command: string, stdin = ""): CommandAnalysis {
  const types = new Set<CommandType>();
  const commands = new Set([command.trim()]);
  const named = new Set<string>();
  const names = new Set<string>();
  let unread = false;
  for (const s of everySegment(command, stdin)) {
    const cmd = commandWords(s.words);
    unread ||= builtAtRun(cmd[0] ?? "");
    addTypes(cmd, types, s.depth);
    commands.add(s.text);
    commands.add(cmd.join(" "));
    // `xargs` adds words to its command; `git -C app push` is a `git push`.
    if (s.words.some((w) => baseName(w) === "xargs")) commands.add(`${cmd.join(" ")} `);
    const { name: verb, rest } = gitCommand(cmd.slice(1));
    if (cmd[0] === "git") commands.add(["git", verb, ...rest].join(" ").trim());
    const keep = (into: Set<string>, p: string): void => from(p, s.folder).forEach((x) => into.add(x));
    // Any word but a text: its program named by its path and an assignment before it included.
    const texts = textsOf(cmd, s.targets.length > 0);
    const words = s.words.filter((_, i) => !texts.has(i - s.words.length + cmd.length));
    for (const p of words.flatMap(namedBy)) if (isPath(p)) keep(named, p);
    for (const p of s.targets) keep(named, p);
    for (const p of places(cmd).flatMap(namedBy)) if (!isPath(p)) keep(names, p);
  }
  commands.delete("");
  return { types, commands: [...commands], paths: [...named], names: [...names], unread };
}

/** Analysis of a program run without a shell (`argv[0]` then its arguments, e.g. a skill script): only its arguments are paths. */
export function analyzeArgv(argv: readonly string[]): CommandAnalysis {
  const types = new Set<CommandType>();
  addTypes(commandWords(argv), types, 0);
  const text = argv.join(" ").trim();
  const named = argv.slice(1).flatMap(namedBy);
  return {
    types,
    commands: text === "" ? [] : [text],
    paths: named.filter(isPath),
    names: named.filter((p) => !isPath(p)),
  };
}

/** A host a command names; `port` null: the one the program takes by itself. */
export interface NamedHost {
  readonly host: string;
  readonly port: number | null;
}
const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4 = `${OCTET}(?:\\.${OCTET}){3}`;
/** A whole word that leads to an address (`http://…`, `user@…`, `…:22`), never a range (`192.168.1.0/24`) nor the text of a message. */
const TO_ADDRESS = new RegExp(
  `^(?:([a-z][a-z0-9+.-]*)://)?(?:[^\\s/@]*@)?(${IPV4})(?!/\\d{1,2}$)(?::(\\d{1,5}))?(?:[/?#:].*)?$`,
  "iu",
);
/** A whole word that is a web address, its host given by name. */
const TO_NAME =
  /^(https?):\/\/(?:[^\s/@]*@)?((?:[a-z0-9_-]+\.)*[a-z][a-z0-9_-]*)\.?(?::(\d{1,5}))?(?:[/?#].*)?$/iu;
const DEV_TCP = new RegExp(`^/dev/(?:tcp|udp)/(${IPV4})/(\\d{1,5})$`, "u");
const SCHEME_PORTS: Readonly<Record<string, number>> = { http: 80, https: 443 };

/** Hosts a shell command joins that it names outright: the IPv4 addresses among the words of its network commands, its loops, its assignments and in `/dev/tcp/…`, and the hosts of its web addresses. */
export function addressesNamed(command: string, stdin = ""): NamedHost[] {
  const hosts = new Map<string, NamedHost>();
  const maybe: NamedHost[] = [];
  let joins = false;
  const keep = (h: NamedHost): unknown => hosts.set(`${h.host}:${h.port}`, h);
  for (const s of everySegment(command, stdin)) {
    const cmd = commandWords(s.words);
    const types = new Set<CommandType>();
    addTypes(cmd, types, s.depth);
    const network = types.has("network");
    joins ||= network;
    for (const target of s.targets) {
      const [, host, port] = DEV_TCP.exec(target) ?? [];
      if (host !== undefined) keep({ host, port: Number(port) });
    }
    // After a network command, `name=value` is what it sends.
    const before = network ? s.words.length - cmd.length : s.words.length;
    for (const [i, word] of s.words.entries()) {
      const given = word.startsWith("-") || (i < before && ASSIGNMENT.test(word));
      const place = given ? word.slice(word.indexOf("=") + 1) : word;
      const [, scheme, host, port] = TO_ADDRESS.exec(place) ?? TO_NAME.exec(place) ?? [];
      if (host === undefined || !(network || given || scheme !== undefined || s.words[0] === "for")) continue;
      maybe.push({
        host: host.toLowerCase(),
        port: port ? Number(port) : (own(SCHEME_PORTS, scheme?.toLowerCase() ?? "") ?? null),
      });
    }
  }
  if (joins) maybe.forEach(keep);
  return [...hosts.values()];
}

/** The same analysis, its paths and names made absolute against `cwd`. */
export function resolvedAgainst(a: CommandAnalysis, cwd?: string): CommandAnalysis {
  const absolute = (p: string): string => normalizePath(p, cwd);
  return { ...a, paths: a.paths.map(absolute), names: a.names.map(absolute) };
}

/** Anchored glob where `*` is any run of characters, `/` included, and `one` any single one; no other wildcard, and no backtracking blow-up. */
export function matchesPattern(pattern: string, text: string, one?: "?"): boolean {
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (pattern[p] === "*") {
      star = p++;
      mark = t;
    } else if (p < pattern.length && (pattern[p] === text[t] || pattern[p] === one)) {
      p++;
      t++;
    } else if (star >= 0) {
      p = star + 1;
      t = ++mark;
    } else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/** Segments of `path` made absolute against `cwd` (`~` against the sandbox's HOME), `.` and `..` resolved. */
function segmentsOf(path: string, cwd = SANDBOX_WORKDIR): string[] {
  const home = path === "~" || path.startsWith("~/") ? SANDBOX_WORKDIR + path.slice(1) : path;
  const out: string[] = [];
  for (const seg of (home.startsWith("/") ? home : `${cwd}/${home}`).split("/"))
    if (seg === "..") out.pop();
    else if (seg !== "" && seg !== ".") out.push(seg);
  return out;
}

/** `path` made absolute against `cwd`, without a trailing `/`. */
export const normalizePath = (path: string, cwd?: string): string => `/${segmentsOf(path, cwd).join("/")}`;

/** More than a path of the system can hold. */
const MAX_SEGMENTS = 2048;

/** Whether the segments of a glob match those of a path, all of them; `**` spans any number. */
function matchSegments(glob: readonly string[], segs: readonly string[]): boolean {
  if (segs.length > MAX_SEGMENTS) return false;
  let at = 0;
  let star = -1;
  let mark = 0;
  for (let i = 0; i < segs.length;) {
    if (glob[at] === "**") {
      star = at++;
      mark = i;
    } else if (at < glob.length && matchesPattern(glob[at]!, segs[i]!)) {
      at++;
      i++;
    } else if (star >= 0) {
      at = star + 1;
      i = ++mark;
    } else return false;
  }
  return glob.slice(at).every((g) => g === "**");
}

/** Path glob of the rules and sensitive files: `*` stays within a segment, `**` crosses `/`; a trailing `/` means the folder and everything under it; a pattern starting with `/` or `~/` is anchored at the root, any other matches anywhere (a name without `/`: the base name). */
function pathGlob(pattern: string): (path: string) => boolean {
  const anchored = pattern === "" || pattern === "~" || /^~?\//.test(pattern);
  const glob = anchored
    ? segmentsOf(pattern || "/")
    : ["**", ...pattern.split("/").filter((s) => s !== "" && s !== ".")];
  if (pattern.endsWith("/")) glob.push("**");
  return (path) => matchSegments(glob, segmentsOf(path));
}
export const matchesPath = (pattern: string, path: string): boolean => pathGlob(pattern)(path);

/** `glob` with each of its sets (`[a-z]`) replaced by `by`. */
function replaceSets(glob: string, by: string): string {
  const parts = glob.split("]");
  const rest = parts.pop() ?? "";
  return parts.map((p) => (p.includes("[") ? p.slice(0, p.indexOf("[")) + by : `${p}]`)).join("") + rest;
}

/** Whether the shell can expand `glob` to `path` or to something under it (a wildcard leaves out the hidden names). */
function expandsTo(glob: string, path: string): boolean {
  const parts = replaceSets(glob, "?").split("/");
  return path.split("/").every((seg, i) => {
    const part = parts[i];
    if (part === undefined || (seg.startsWith(".") && /^[*?]/.test(part))) return false;
    return matchesPattern(part, seg, "?");
  });
}

/** What the account forbids by a path of the sandbox without `*`: closed to the agent itself, whatever it runs. */
export const closedPaths = (rules: readonly ApprovalCustomRule[]): string[] => [
  ...new Set(
    rules
      .flatMap((r) => (r.kind === "path" && r.action === "deny" && !r.pattern.includes("*") ? r.pattern : []))
      .map((pattern) => normalizePath(pattern))
      .filter((path) => path.startsWith(`${SANDBOX_WORKDIR}/`)),
  ),
];

/** Whether an own rule on a path is about a path the command names: what it names and everything under it, wildcards of the command included; of what is closed, only those that delete it by its own name: the system denies the rest, not the whole command. */
function underRule(
  r: Extract<ApprovalCustomRule, { readonly pattern: string }>,
  deletes: boolean,
): (path: string) => boolean {
  const under = pathGlob(`${r.pattern}/`);
  if (r.pattern.includes("*")) return under;
  const target = normalizePath(r.pattern);
  const closed = closedPaths([r]).length > 0;
  const itself = (path: string): boolean => path.split("/").length === target.split("/").length;
  const reaches = (path: string): boolean =>
    expandsTo(path, target) || (path.includes("**") && matchesPath(path, target));
  return (path) => under(path) || ((!closed || (deletes && itself(path))) && reaches(path));
}

/** Whether the command of a call cannot be checked against an own rule on commands. */
export const uncheckable = (r: ApprovalCustomRule, a: CommandAnalysis | null): boolean =>
  a?.unread === true && (r.kind === "type" || r.kind === "command");

/** Whether an own rule is about this call, a command that cannot be checked against it included; `a` null: a tool whose commands and files are not read. */
export function matchesRule(r: ApprovalCustomRule, tool: string, a: CommandAnalysis | null): boolean {
  if (r.kind === "tool") return matchesPattern(r.pattern, tool);
  if (a === null) return false;
  if (uncheckable(r, a)) return true;
  if (r.kind === "type") return a.types.has(r.type);
  if (r.kind === "command") return a.commands.some((c) => matchesPattern(r.pattern, c));
  return [...a.paths, ...a.names].some(underRule(r, a.types.has("delete")));
}

const MODEL_FILE = /\.(?:example|sample|template|dist)$/i;
/** Whether the call names a file of a sensitive pattern, by a wildcard that keeps some of its name included (`.env*`, not `*`); neither a model without secrets (`.env.example`) nor, for a pattern starting with `*`, a name that is only its end (`jq .key`). */
export function matchesSensitive(pattern: string, a: CommandAnalysis): boolean {
  const named = pathGlob(pattern);
  return [...a.paths, ...a.names].some((path) => {
    const base = baseName(path);
    if (MODEL_FILE.test(base) || (pattern.startsWith("*") && base.startsWith("."))) return false;
    const kept = replaceSets(base, "").replace(/[*?]/g, "");
    const wild = kept !== base && kept.length > 2 && !/[*/]/.test(pattern);
    return named(path) || (wild && expandsTo(base, pattern));
  });
}
