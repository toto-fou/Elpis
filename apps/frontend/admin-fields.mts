// SPDX-License-Identifier: MIT
/** apps/frontend/admin-fields.mts — console field index (Ctrl+K), built from the templates `components/admin/*Page.vue` and served as the virtual module `virtual:admin-fields`. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "vite";

import { AGENT_TYPES } from "./src/features/admin/agent-types.ts";

/** A field of the console index: each text is the literal read in the template, or a catalogue key (the literal is then empty). */
export interface AdminField<K extends string = string> {
  page: string;
  store: string;
  path: string;
  label: string;
  labelKey: K | null;
  hint: string;
  hintKey: K | null;
  control: string;
  controlKey: K | null;
}

/** A text read in a template: the literal, or the catalogue key of `{{ t("ns:key") }}`, `:title="t('ns:key')"` or `:aria-label="t('ns:key')"`. */
interface ReadText {
  text: string;
  key: string | null;
}

const KEY_CALL = /^t\(\s*(['"])([a-z]+:[A-Za-z0-9_.]+)\1\s*\)$/;
const KEY_MUSTACHE = /^\{\{\s*t\(\s*(['"])([a-z]+:[A-Za-z0-9_.]+)\1\s*\)\s*\}\}$/;

/** The text of an attribute: literal `name="…"`, or bound `:name="t('ns:key')"`; any other binding is not indexable. */
function readAttr(a: Map<string, string>, name: string): ReadText {
  const literal = a.get(name);
  if (literal !== undefined) return { text: literal.trim(), key: null };
  const bound = (a.get(":" + name) ?? a.get("v-bind:" + name) ?? "").trim();
  const m = KEY_CALL.exec(bound);
  return { text: "", key: m ? m[2]! : null };
}

/** The label text of a row: the literal, or the key when the element holds a lone `{{ t("ns:key") }}`. */
function readLabel(text: string): ReadText {
  const m = KEY_MUSTACHE.exec(text);
  return m ? { text: "", key: m[2]! } : { text, key: null };
}

/** Accessible name of the control without the " : <label>" that tells it apart on screen: the palette already shows the label. */
function withoutLabelSuffix(name: string, label: string): string {
  const suffix = ` : ${label}`;
  return name.toLowerCase().endsWith(suffix.toLowerCase()) ? name.slice(0, -suffix.length) : name;
}

interface Row {
  label: string;
  labelKey: string | null;
  hint: string;
  hintKey: string | null;
}
interface Frame {
  tag: string;
  page: string | null;
  row: Row | null;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCES = join(HERE, "src", "components", "admin");
const CATALOGUE = join(HERE, "..", "..", "packages", "i18n", "locales", "en");
const PAGE_FILE = /^\w+Page\.vue$/;
const MODULE = "virtual:admin-fields";
const RESOLVED = "\0" + MODULE;

const EMPTY = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);
/** A row repeated over the subagent types. */
const RE_LOOP = /<(\w+)\s+v-for="\(text, type\) in AGENT_TYPES"[\s\S]*?<\/\1>/g;
const RE_PAGE = /(?:adm\.)?adminTab\s*===?\s*'([a-z0-9-]+)'/g;
const RE_NAME = /<([a-zA-Z][^\t\n\r\f />\0]*)(?:\s|\/(?!>))*/y;
const RE_ATTR = /((?<=['"\s/])[^\s/>][^\s/=>]*)(\s*=+\s*('[^']*'|"[^"]*"|(?!['"])[^>\s]*))?(?:\s|\/(?!>))*/y;
const RE_END = /\s*(\/?)>/y;
const RE_CLOSING = /<\/([a-zA-Z][^\t\n\r\f />\0]*)[^>]*>/y;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function unescape(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (all, n: string) => {
    if (n.startsWith("#x")) return String.fromCodePoint(parseInt(n.slice(2), 16));
    if (n.startsWith("#")) return String.fromCodePoint(parseInt(n.slice(1), 10));
    return ENTITIES[n] ?? all;
  });
}

function collapseSpaces(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

class Indexer {
  stack: Frame[] = [];
  fields: AdminField[] = [];
  /** `data-field` values that could not be indexed (no page or no label resolved). */
  dropped: string[] = [];
  private labelRow: Row | null = null;
  private labelDepth = -1;
  private chunks: string[] = [];

  private context<K extends "page" | "row">(key: K): Frame[K] {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const v = this.stack[i]![key];
      if (v !== null) return v;
    }
    return null as Frame[K];
  }

  open(tag: string, a: Map<string, string>): void {
    const frame: Frame = { tag, page: null, row: null };
    const vif = a.get("v-if") || a.get("v-else-if") || "";
    const pages = [...vif.matchAll(RE_PAGE)].map((m) => m[1]!);
    if (pages.length === 1 && !vif.includes("includes(")) frame.page = pages[0]!;
    const classes = (a.get("class") ?? "").split(/\s+/).filter(Boolean);
    if (classes.includes("adm-row")) frame.row = { label: "", labelKey: null, hint: "", hintKey: null };
    // The components drawing a whole row (`…Row`) carry its label and hint as attributes.
    if (tag.endsWith("row")) {
      const [label, hint] = [readAttr(a, "label"), readAttr(a, "hint")];
      frame.row = { label: label.text, labelKey: label.key, hint: hint.text, hintKey: hint.key };
    }
    const row = frame.row ?? this.context("row");
    if (
      classes.includes("adm-row__label") &&
      row !== null &&
      !row.label &&
      !row.labelKey &&
      this.labelRow === null &&
      !EMPTY.has(tag)
    ) {
      const hint = readAttr(a, "title");
      row.hint = hint.text;
      row.hintKey = hint.key;
      this.labelRow = row;
      this.labelDepth = this.stack.length;
      this.chunks = [];
    }
    const df = a.get("data-field");
    if (df?.includes(":")) {
      const i = df.indexOf(":");
      const own = readAttr(a, "aria-label");
      const rowLabel: ReadText = { text: (row?.label ?? "").trim(), key: row?.labelKey ?? null };
      const label = rowLabel.text || rowLabel.key ? rowLabel : own;
      // An aria-label with parameters is not indexable: the control then takes its `data-field-control`, or its visible `text`.
      const named = readAttr(a, "data-field-control");
      const control = own.text || own.key ? own : named.text || named.key ? named : readAttr(a, "text");
      const ownHint = readAttr(a, "title");
      const rowHint: ReadText = { text: row?.hint ?? "", key: row?.hintKey ?? null };
      const hint = rowHint.text || rowHint.key ? rowHint : ownHint;
      const page = this.context("page");
      if (page && (label.text || label.key)) {
        this.fields.push({
          page,
          store: df.slice(0, i),
          path: df.slice(i + 1),
          label: label.text,
          labelKey: label.key,
          hint: hint.text,
          hintKey: hint.key,
          control: control.key ? "" : withoutLabelSuffix(control.text, label.text),
          controlKey: control.key,
        });
      } else {
        this.dropped.push(`${df} (${page ? "no label" : "no page"})`);
      }
    }
    if (!EMPTY.has(tag)) this.stack.push(frame);
  }

  close(tag: string): void {
    if (EMPTY.has(tag)) return;
    for (let i = this.stack.length - 1; i >= 0; i--) {
      if (this.stack[i]!.tag === tag) {
        if (this.labelRow !== null && i <= this.labelDepth) {
          const read = readLabel(collapseSpaces(this.chunks.join("")));
          this.labelRow.label = read.text;
          this.labelRow.labelKey = read.key;
          this.labelRow = null;
          this.labelDepth = -1;
        }
        this.stack.length = i;
        break;
      }
    }
  }

  data(text: string): void {
    if (this.labelRow !== null) this.chunks.push(text);
  }

  feed(html: string): void {
    let i = 0;
    while (i < html.length) {
      const lt = html.indexOf("<", i);
      if (lt < 0) {
        this.data(unescape(html.slice(i)));
        return;
      }
      if (lt > i) this.data(unescape(html.slice(i, lt)));
      RE_NAME.lastIndex = lt;
      const name = RE_NAME.exec(html);
      if (name) {
        const tag = name[1]!.toLowerCase();
        const attrs = new Map<string, string>();
        let pos = RE_NAME.lastIndex;
        for (;;) {
          RE_ATTR.lastIndex = pos;
          const m = RE_ATTR.exec(html);
          if (!m || RE_ATTR.lastIndex === pos) break;
          pos = RE_ATTR.lastIndex;
          let v = m[3] ?? "";
          if (m[2] === undefined) v = "";
          else if (/^(['"])[\s\S]*\1$/.test(v)) v = v.slice(1, -1);
          attrs.set(m[1]!.toLowerCase(), unescape(v));
        }
        RE_END.lastIndex = pos;
        const end = RE_END.exec(html);
        const endPos = end ? RE_END.lastIndex : html.indexOf(">", pos) + 1 || html.length;
        this.open(tag, attrs);
        if (end?.[1] === "/") this.close(tag);
        i = endPos;
        continue;
      }
      RE_CLOSING.lastIndex = lt;
      const closed = RE_CLOSING.exec(html);
      if (closed) {
        this.close(closed[1]!.toLowerCase());
        i = RE_CLOSING.lastIndex;
        continue;
      }
      this.data("<");
      i = lt + 1;
    }
  }
}

/** `text` without its `<!-- … -->` comments, each closed by the first `-->` after it; an unclosed one stays. */
function withoutComments(text: string): string {
  let out = "";
  let copied = 0;
  for (let i = text.indexOf("<!--"); i !== -1; i = text.indexOf("<!--", copied)) {
    const end = text.indexOf("-->", i + 4);
    if (end === -1) break;
    out += text.slice(copied, i);
    copied = end + 3;
  }
  return out + text.slice(copied);
}

/** Each row repeated over the subagent types, written out once per type. */
function unfold(template: string): string {
  return template.replace(RE_LOOP, (row) =>
    Object.entries(AGENT_TYPES)
      .map(([type, text]) =>
        row
          .replace(/:data-field="`([^`]*)\$\{type\}`"/g, `data-field="$1${type}"`)
          .replace("t(text.label)", `t('${text.label}')`)
          .replace("t(text.hint)", `t('${text.hint}')`),
      )
      .join(""),
  );
}

/** The English catalogue's texts by namespace, read once: a key of a template must exist there. */
const catalogues = new Map<string, unknown>();
function catalogueHas(key: string): boolean {
  const [ns = "", path = ""] = key.split(":");
  if (!catalogues.has(ns)) {
    const file = join(CATALOGUE, `${ns}.json`);
    catalogues.set(ns, existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
  }
  let node = catalogues.get(ns);
  for (const part of path.split(".")) {
    if (node === null || typeof node !== "object" || !Object.hasOwn(node, part)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}

export function buildIndex(dir: string = SOURCES): AdminField[] {
  const fields: AdminField[] = [];
  const seen = new Set<string>();
  const files = readdirSync(dir)
    .filter((f) => PAGE_FILE.test(f))
    .sort();
  for (const f of files) {
    const text = unfold(withoutComments(readFileSync(join(dir, f), "utf8")));
    const ix = new Indexer();
    ix.feed(text);
    if (ix.dropped.length > 0) {
      throw new Error(`${f}: data-field not indexed in the console index: ${ix.dropped.join(", ")}`);
    }
    for (const fd of ix.fields) {
      for (const key of [fd.labelKey, fd.hintKey, fd.controlKey]) {
        if (key !== null && !catalogueHas(key))
          throw new Error(`${f}: unknown catalogue key "${key}" in the console index`);
      }
      const entryKey = JSON.stringify([fd.page, fd.store, fd.path]);
      if (seen.has(entryKey)) continue;
      seen.add(entryKey);
      fd.label = collapseSpaces(fd.label);
      fields.push(fd);
    }
  }
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const sortKey = (f: AdminField): string => (f.labelKey ?? f.label).toLowerCase();
  fields.sort((a, b) => cmp(a.page, b.page) || cmp(sortKey(a), sortKey(b)) || cmp(a.path, b.path));
  return fields;
}

/** `virtual:admin-fields`: the Ctrl+K index, rebuilt from the pages on every build, dev server and test run. */
export function adminFieldsPlugin(): Plugin {
  return {
    name: "elpis-admin-fields",
    resolveId: (id) => (id === MODULE ? RESOLVED : null),
    configureServer(server) {
      // A page added or removed while the dev server runs changes the index: invalidate the module and reload.
      const touched = (file: string): void => {
        if (dirname(file) !== SOURCES || !PAGE_FILE.test(basename(file))) return;
        const module = server.moduleGraph.getModuleById(RESOLVED);
        if (module) server.moduleGraph.invalidateModule(module);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", touched).on("unlink", touched);
    },
    load(id) {
      if (id !== RESOLVED) return null;
      for (const f of readdirSync(SOURCES).filter((n) => PAGE_FILE.test(n))) {
        this.addWatchFile(join(SOURCES, f));
      }
      return `export const ADMIN_FIELDS = Object.freeze(${JSON.stringify(buildIndex())});\n`;
    },
  };
}
