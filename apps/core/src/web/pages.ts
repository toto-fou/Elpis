// SPDX-License-Identifier: MIT
/** apps/core/src/web/pages.ts — HTML pages of the application (shells): Vite `@entree` entries expanded from the manifest, static files versioned by their fingerprint, cached while the disk does not change; content security policy (CSP) of the pages. */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { bestEffort, isErrno, warnThrottled } from "@elpis/common";
import { buildIdFrom, configFile } from "@elpis/config";
import { SCRIPT_HABILLAGE } from "@elpis/contracts";
import { findLanguage } from "@elpis/i18n";
import type { TextKey, Translate } from "@elpis/i18n";

import { pageSkin } from "../appearance/skins";
import { serverTexts, t } from "../language";
import { escapeHtml, htmlSentence } from "./html";
import { MAIN_STYLESHEET, expandedStylesheet } from "./stylesheet";
import { empreinteFichier } from "./statiques";

/** Manifest of the Vite build (`npm run build -w @elpis/web`), relative to `apps/frontend/`. */
export const MANIFESTE_WEB = "dist/.vite/manifest.json";

/** File of `apps/frontend/` linked by the page, with its version if any. */
const STATIQUE = /((?:src|href)=")(\/static\/([^"?]+))(\?v=[\p{L}\p{N}_.-]+)?(")/gu;
const ENTREE = /<!--\s*@entree\s+(\S+)\s*-->/g;
const NOM_ENTREE = /^[a-z][a-z0-9-]*$/;
const FICHIER_CONSTRUIT = /^assets\/[\w.-]+\.(?:js|css)$/;

const HABILLAGE = /<!--\s*@habillage\s*-->/g;

/** `"@lang"` and `"@dir"` attribute values, a catalogue text `<!-- @text "ns:key" -->`, the texts of the start-up diagnosis. */
const LANGUAGE_ATTRIBUTE = /"@(lang|dir)"/g;
const TEXT = /<!--\s*@text\s+"([a-z]+:[\w.-]+)"\s*-->/g;
const DIAGNOSTIC_TEXTS = /<!--\s*@diagnostic-texts\s*-->/g;

/** CSP mode of the pages (`security.csp` of config.json): enforced, report only, or absent. */
type ModeCsp = "enforce" | "report-only" | "off";

/** Page policy: everything comes from the origin, no evaluated script, a single inline script (the appearance one, by its fingerprint); inline styles, data:/blob: images and blob: audio shown necessary by the L10 survey. */
export const POLITIQUE_CSP = [
  "default-src 'self'",
  `script-src 'self' 'sha256-${createHash("sha256").update(SCRIPT_HABILLAGE).digest("base64")}'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join("; ");

/** Path of the HTML preview document of code blocks (chat iframe). */
export const CHEMIN_APERCU_CODE = "/apercu-code";

/** The preview's own policy: sandboxed even when opened alone, inline scripts and styles of the content, no network access. */
export const POLITIQUE_APERCU_CODE = [
  "sandbox allow-scripts allow-modals allow-popups",
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

/** Preview bootstrap: announces it is ready, then writes only the HTML received from the parent window. */
export const PAGE_APERCU_CODE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Elpis</title></head><body><script>
addEventListener("message", function recevoir(e) {
  if (e.source !== parent || typeof e.data !== "string") return;
  removeEventListener("message", recevoir);
  document.open();
  document.write(e.data);
  document.close();
});
parent.postMessage("elpis-apercu-pret", "*");
</script></body></html>
`;

interface Morceau {
  file: string;
  css?: string[];
  imports?: string[];
}

/** The page of `/admin` in the main process when the console's address is not configured, in the language of the page asked. */
export function adminSeparatedPage(): string {
  const code = (text: string): string => `<code>${escapeHtml(text)}</code>`;
  const configure = htmlSentence(
    { variable: code("ADMIN_PUBLIC_URL"), example: code(t("pages:admin_separated.example")) },
    (marks) => t("pages:admin_separated.configure", marks),
  );
  return (
    "<!doctype html><meta charset=utf-8>" +
    `<title>${escapeHtml(t("pages:admin_separated.title"))}</title>` +
    "<style>body{font-family:system-ui;max-width:560px;margin:8em auto;padding:2em;" +
    "background:#f8fafc;color:#1e293b;border-radius:12px}</style>" +
    `<h2>${escapeHtml(t("pages:admin_separated.title"))}</h2>` +
    `<p>${escapeHtml(t("pages:admin_separated.text"))}</p>` +
    `<p>${configure}</p>`
  );
}

/** Mode read from the live configuration (read again when config.json changes). */
export function modeCspConfigure(): ModeCsp {
  return configFile().security.csp;
}

/** Policy header according to the mode: enforced, report only (Report-Only), or none. */
export function enteteCsp(mode: ModeCsp): Record<string, string> {
  if (mode === "off") return {};
  const nom = mode === "enforce" ? "content-security-policy" : "content-security-policy-report-only";
  return { [nom]: POLITIQUE_CSP };
}

interface PageEnCache {
  sources: string[];
  cle: string;
  html: string;
  /** The page in each language asked for, rebuilt with the page. */
  languages: Map<string, string>;
}

/** Texts of the diagnosis shown when the application does not mount (read by `entries/diagnostic.ts`), safe inside a script element. */
function diagnosticTexts(t: Translate): string {
  return JSON.stringify({
    not_mounted: t("boot:diagnostic.not_mounted"),
    errors_caught: t("boot:diagnostic.errors_caught"),
    no_error: t("boot:diagnostic.no_error"),
    unknown_reason: t("boot:diagnostic.unknown_reason"),
    actions: t("boot:diagnostic.actions"),
    action_reload: t("boot:diagnostic.action_reload"),
    action_console: t("boot:diagnostic.action_console"),
    action_network: t("boot:diagnostic.action_network"),
  }).replace(/</g, "\\u003c");
}

/** The assembled page in one language: `lang` and `dir` of the registry, catalogue texts escaped, the diagnosis texts. */
export function localizePage(html: string, code: string, t: Translate): string {
  const dir = findLanguage(code)?.dir ?? "ltr";
  return html
    .replace(LANGUAGE_ATTRIBUTE, (_m, which: string) => `"${escapeHtml(which === "lang" ? code : dir)}"`)
    .replace(TEXT, (_m, key: string) => escapeHtml(t(key as TextKey)))
    .replace(
      DIAGNOSTIC_TEXTS,
      () => `<script type="application/json" id="elpis-diagnostic-texts">${diagnosticTexts(t)}</script>`,
    );
}

/** The page with the instance's default skin for the pre-render script; written at each request, the console changes it at any time. */
export function withDefaultSkin(html: string): string {
  return html.replace('"@skin"', () => `"${escapeHtml(JSON.stringify(pageSkin()))}"`);
}

const MISSING_FILE = (e: unknown): boolean => isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");

function cleSources(chemins: readonly string[]): string {
  return chemins
    .map((p) => {
      try {
        const st = statSync(p, { bigint: true });
        return `${p}:${st.mtimeNs}:${st.ctimeNs}:${st.size}`;
      } catch (e) {
        if (!isErrno(e, "ENOENT") && !isErrno(e, "ENOTDIR")) warnThrottled("[web] source stat", e);
        return `${p}:0:-1`;
      }
    })
    .join("|");
}

/** Tags of a manifest entry: stylesheets and preloads of its whole static graph, then the module. */
export function balisesEntree(manifeste: Readonly<Record<string, Morceau>>, nom: string): string | null {
  const entree = manifeste[`src/entries/${nom}.ts`];
  if (!entree) return null;
  const css = new Set<string>();
  const precharges = new Set<string>();
  const vus = new Set<string>();
  const visiter = (m: Morceau): void => {
    for (const f of m.css ?? []) css.add(f);
    for (const cle of m.imports ?? []) {
      const dep = manifeste[cle];
      if (!dep || vus.has(cle)) continue;
      vus.add(cle);
      precharges.add(dep.file);
      visiter(dep);
    }
  };
  visiter(entree);
  const fichiers = [entree.file, ...css, ...precharges];
  if (!fichiers.every((f) => FICHIER_CONSTRUIT.test(f))) return null;
  const url = (f: string): string => `/static/dist/${escapeHtml(f)}`;
  return [
    ...[...css].map((f) => `<link rel="stylesheet" href="${url(f)}">`),
    ...[...precharges].map((f) => `<link rel="modulepreload" href="${url(f)}">`),
    `<script type="module" src="${url(entree.file)}"></script>`,
  ].join("\n");
}

/** Manifest read as is; `null` if absent or unreadable (frontend not built). */
function lireManifeste(chemin: string): Record<string, Morceau> | null {
  const brut = bestEffort(
    "[web] manifest read",
    () => JSON.parse(readFileSync(chemin, "utf-8")) as unknown,
    MISSING_FILE,
  );
  return brut !== null && typeof brut === "object" && !Array.isArray(brut)
    ? (brut as Record<string, Morceau>)
    : null;
}

/** Text-mode read: `\r\n` and `\r` become `\n`. */
function lireTexte(chemin: string): string {
  return readFileSync(chemin, "utf-8").replace(/\r\n?/g, "\n");
}

export class Pages {
  private readonly cache = new Map<string, PageEnCache>();
  private readonly codes = new Map<string, { key: string; text: string }>();

  private readonly frontend: string;
  private readonly buildId: string;

  /** A BUILD_ID outside the safe form gives way to a new id before anything is written in a page. */
  constructor(frontend: string, buildId: string) {
    this.frontend = frontend;
    this.buildId = buildIdFrom(buildId);
  }

  /** Files the last version of the main stylesheet was built from (the stylesheet alone when it could not be read). */
  private mainSources: string[] = [MAIN_STYLESHEET];

  /** Version of a `apps/frontend/` file (the one `/static/` serves as immutable); the BUILD_ID, logged, when it cannot be read. */
  empreinte(rel: string): string {
    try {
      if (rel === MAIN_STYLESHEET) {
        const sheet = expandedStylesheet(this.frontend).current();
        this.mainSources = sheet.sources;
        return sheet.version;
      }
      return empreinteFichier(statSync(join(this.frontend, rel)));
    } catch (e) {
      if (rel === MAIN_STYLESHEET) this.mainSources = [MAIN_STYLESHEET];
      process.stderr.write(`[web] no version for ${rel}, using the build id: ${String(e)}\n`);
      return this.buildId;
    }
  }

  /** Code of a Vite entry that stands alone in one file, read again when the build changes. */
  code(name: string): string {
    const manifest = join(this.frontend, MANIFESTE_WEB);
    const key = cleSources([manifest]);
    let known = this.codes.get(name);
    if (known?.key !== key) {
      const file = lireManifeste(manifest)?.[`src/entries/${name}.ts`]?.file ?? "";
      if (!FICHIER_CONSTRUIT.test(file)) throw new Error(`[web] entry ${name} missing from the build`);
      known = { key, text: lireTexte(join(this.frontend, "dist", file)) };
      this.codes.set(name, known);
    }
    return known.text;
  }

  /** The page in the language `code`, assembled again when one of its files changes. */
  rendre(page: string, code: string): string {
    const chemin = join(this.frontend, page);
    let enCache = this.cache.get(page);
    if (!enCache || cleSources(enCache.sources) !== enCache.cle) {
      const lus = [chemin];
      const html = this.assembler(lireTexte(chemin), lus);
      enCache = { sources: lus, cle: cleSources(lus), html, languages: new Map() };
      this.cache.set(page, enCache);
    }
    let localized = enCache.languages.get(code);
    if (localized === undefined) {
      localized = localizePage(enCache.html, code, serverTexts(code));
      enCache.languages.set(code, localized);
    }
    return localized;
  }

  /** Versioned or vendor file at its fingerprint (read again if it changes), appearance script, then the Vite entries; a missing build leaves a comment. */
  assembler(contenu: string, lus: string[] = []): string {
    const texte = contenu
      .replace(STATIQUE, (tout, a: string, chemin: string, rel: string, v: string | undefined, b: string) => {
        // Fonts keep the address their stylesheet asks for: a version would load them twice.
        if (v === undefined && (!rel.startsWith("vendor/") || rel.endsWith(".woff2"))) return tout;
        const version = this.empreinte(rel);
        lus.push(...(rel === MAIN_STYLESHEET ? this.mainSources : [rel]).map((f) => join(this.frontend, f)));
        return `${a}${chemin}?v=${escapeHtml(version)}${b}`;
      })
      .replace(HABILLAGE, () => `<script>${SCRIPT_HABILLAGE}</script>`);
    if (!/<!--\s*@entree\s/.test(texte)) return texte;
    const chemin = join(this.frontend, MANIFESTE_WEB);
    lus.push(chemin);
    const manifeste = lireManifeste(chemin);
    return texte.replace(ENTREE, (_m, nom: string) => {
      if (!NOM_ENTREE.test(nom)) return `<!-- @entree: invalid name ${JSON.stringify(nom)} -->`;
      const balises = manifeste ? balisesEntree(manifeste, nom) : null;
      return balises ?? `<!-- @entree: ${nom} missing from the build -->`;
    });
  }
}
