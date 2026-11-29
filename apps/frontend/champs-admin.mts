// SPDX-License-Identifier: MIT
/** apps/frontend/champs-admin.mts — index des champs de la console (Ctrl+K), construit depuis les gabarits `components/admin/Page*.vue` et servi par le module virtuel `virtual:admin-fields`. */
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "vite";

export interface ChampAdmin {
  page: string;
  store: string;
  path: string;
  label: string;
  hint: string;
  control: string;
}

/** Nom accessible du contrôle sans le « : <libellé> » qui le distingue à l'écran : la palette affiche déjà le libellé. */
function sansSuffixeLibelle(nom: string, libelle: string): string {
  const suffixe = ` : ${libelle}`;
  return nom.toLowerCase().endsWith(suffixe.toLowerCase()) ? nom.slice(0, -suffixe.length) : nom;
}

interface Rangee {
  label: string;
  hint: string;
}
interface Cadre {
  tag: string;
  page: string | null;
  row: Rangee | null;
}

const ICI = dirname(fileURLToPath(import.meta.url));
const SOURCES = join(ICI, "src", "components", "admin");
const MODULE = "virtual:admin-fields";
const RESOLVED = "\0" + MODULE;

const VIDES = new Set([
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
const RE_PAGE = /(?:adm\.)?adminTab\s*===?\s*'([a-z0-9-]+)'/g;
const RE_NOM = /<([a-zA-Z][^\t\n\r\f />\0]*)(?:\s|\/(?!>))*/y;
const RE_ATTR = /((?<=['"\s/])[^\s/>][^\s/=>]*)(\s*=+\s*('[^']*'|"[^"]*"|(?!['"])[^>\s]*))?(?:\s|\/(?!>))*/y;
const RE_FIN = /\s*(\/?)>/y;
const RE_FERMANTE = /<\/([a-zA-Z][^\t\n\r\f />\0]*)[^>]*>/y;
const ENTITES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function desechapper(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (tout, n: string) => {
    if (n.startsWith("#x")) return String.fromCodePoint(parseInt(n.slice(2), 16));
    if (n.startsWith("#")) return String.fromCodePoint(parseInt(n.slice(1), 10));
    return ENTITES[n] ?? tout;
  });
}

function compacter(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

class Indexeur {
  pile: Cadre[] = [];
  champs: ChampAdmin[] = [];
  /** `data-field` values that could not be indexed (no page or no label resolved). */
  dropped: string[] = [];
  private rangeeLue: Rangee | null = null;
  private rangLu = -1;
  private morceaux: string[] = [];

  private contexte<K extends "page" | "row">(cle: K): Cadre[K] {
    for (let i = this.pile.length - 1; i >= 0; i--) {
      const v = this.pile[i]![cle];
      if (v !== null) return v;
    }
    return null as Cadre[K];
  }

  ouvrir(tag: string, a: Map<string, string>): void {
    const cadre: Cadre = { tag, page: null, row: null };
    const vif = a.get("v-if") || a.get("v-else-if") || "";
    const pages = [...vif.matchAll(RE_PAGE)].map((m) => m[1]!);
    if (pages.length === 1 && !vif.includes("includes(")) cadre.page = pages[0]!;
    const classes = (a.get("class") ?? "").split(/\s+/).filter(Boolean);
    if (classes.includes("adm-row")) cadre.row = { label: "", hint: "" };
    const row = this.contexte("row");
    if (
      classes.includes("adm-row__label") &&
      row !== null &&
      !row.label &&
      this.rangeeLue === null &&
      !VIDES.has(tag)
    ) {
      row.hint = (a.get("title") ?? "").trim();
      this.rangeeLue = row;
      this.rangLu = this.pile.length;
      this.morceaux = [];
    }
    const df = a.get("data-field");
    if (df?.includes(":")) {
      const i = df.indexOf(":");
      const label = (row?.label ?? "").trim() || (a.get("aria-label") ?? "").trim();
      const page = this.contexte("page");
      if (page && label) {
        this.champs.push({
          page,
          store: df.slice(0, i),
          path: df.slice(i + 1),
          label,
          hint: (row?.hint || (a.get("title") ?? "")).trim(),
          control: sansSuffixeLibelle((a.get("aria-label") ?? "").trim(), label),
        });
      } else {
        this.dropped.push(`${df} (${page ? "no label" : "no page"})`);
      }
    }
    if (!VIDES.has(tag)) this.pile.push(cadre);
  }

  fermer(tag: string): void {
    if (VIDES.has(tag)) return;
    for (let i = this.pile.length - 1; i >= 0; i--) {
      if (this.pile[i]!.tag === tag) {
        if (this.rangeeLue !== null && i <= this.rangLu) {
          this.rangeeLue.label = compacter(this.morceaux.join(""));
          this.rangeeLue = null;
          this.rangLu = -1;
        }
        this.pile.length = i;
        break;
      }
    }
  }

  donnees(texte: string): void {
    if (this.rangeeLue !== null) this.morceaux.push(texte);
  }

  alimenter(html: string): void {
    let i = 0;
    while (i < html.length) {
      const lt = html.indexOf("<", i);
      if (lt < 0) {
        this.donnees(desechapper(html.slice(i)));
        return;
      }
      if (lt > i) this.donnees(desechapper(html.slice(i, lt)));
      RE_NOM.lastIndex = lt;
      const nom = RE_NOM.exec(html);
      if (nom) {
        const tag = nom[1]!.toLowerCase();
        const attrs = new Map<string, string>();
        let pos = RE_NOM.lastIndex;
        for (;;) {
          RE_ATTR.lastIndex = pos;
          const m = RE_ATTR.exec(html);
          if (!m || RE_ATTR.lastIndex === pos) break;
          pos = RE_ATTR.lastIndex;
          let v = m[3] ?? "";
          if (m[2] === undefined) v = "";
          else if (/^(['"])[\s\S]*\1$/.test(v)) v = v.slice(1, -1);
          attrs.set(m[1]!.toLowerCase(), desechapper(v));
        }
        RE_FIN.lastIndex = pos;
        const fin = RE_FIN.exec(html);
        const finPos = fin ? RE_FIN.lastIndex : html.indexOf(">", pos) + 1 || html.length;
        this.ouvrir(tag, attrs);
        if (fin?.[1] === "/") this.fermer(tag);
        i = finPos;
        continue;
      }
      RE_FERMANTE.lastIndex = lt;
      const ferme = RE_FERMANTE.exec(html);
      if (ferme) {
        this.fermer(ferme[1]!.toLowerCase());
        i = RE_FERMANTE.lastIndex;
        continue;
      }
      this.donnees("<");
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

export function construire(dossier: string = SOURCES): ChampAdmin[] {
  const champs: ChampAdmin[] = [];
  const vus = new Set<string>();
  const fichiers = readdirSync(dossier)
    .filter((f) => /^Page.*\.vue$/.test(f))
    .sort();
  for (const f of fichiers) {
    const texte = withoutComments(readFileSync(join(dossier, f), "utf8"));
    const ix = new Indexeur();
    ix.alimenter(texte);
    if (ix.dropped.length > 0) {
      throw new Error(`${f}: data-field not indexed in the console index: ${ix.dropped.join(", ")}`);
    }
    for (const fd of ix.champs) {
      const cle = JSON.stringify([fd.page, fd.store, fd.path]);
      if (vus.has(cle)) continue;
      vus.add(cle);
      fd.label = compacter(fd.label);
      champs.push(fd);
    }
  }
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  champs.sort(
    (a, b) => cmp(a.page, b.page) || cmp(a.label.toLowerCase(), b.label.toLowerCase()) || cmp(a.path, b.path),
  );
  return champs;
}

/** `virtual:admin-fields`: the Ctrl+K index, rebuilt from the pages on every build, dev server and test run. */
export function adminFieldsPlugin(): Plugin {
  return {
    name: "elpis-admin-fields",
    resolveId: (id) => (id === MODULE ? RESOLVED : null),
    configureServer(server) {
      // A page added or removed while the dev server runs changes the index: invalidate the module and reload.
      const touched = (file: string): void => {
        if (dirname(file) !== SOURCES || !/^Page.*\.vue$/.test(basename(file))) return;
        const module = server.moduleGraph.getModuleById(RESOLVED);
        if (module) server.moduleGraph.invalidateModule(module);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", touched).on("unlink", touched);
    },
    load(id) {
      if (id !== RESOLVED) return null;
      for (const f of readdirSync(SOURCES).filter((n) => /^Page.*\.vue$/.test(n))) {
        this.addWatchFile(join(SOURCES, f));
      }
      return `export const CHAMPS_ADMIN = Object.freeze(${JSON.stringify(construire())});\n`;
    },
  };
}
