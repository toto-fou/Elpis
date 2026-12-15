// SPDX-License-Identifier: MIT
/** apps/core/src/web/pages.ts — pages HTML de l'application (coquilles) : entrées Vite `@entree` développées depuis le manifeste, fichiers statiques versionnés à leur empreinte, en cache tant que le disque ne bouge pas ; politique de sécurité du contenu (CSP) des pages. */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { bestEffort, isErrno, warnThrottled } from "@elpis/common";
import { buildIdDepuis, configFile } from "@elpis/config";
import { SCRIPT_HABILLAGE } from "@elpis/contracts";
import { findLanguage } from "@elpis/i18n";
import type { TextKey, Translate } from "@elpis/i18n";

import { MAIN_STYLESHEET, expandedStylesheet } from "./stylesheet";
import { empreinteFichier } from "./statiques";

/** Manifeste du build Vite (`npm run build -w @elpis/web`), relatif à `apps/frontend/`. */
export const MANIFESTE_WEB = "dist/.vite/manifest.json";

/** Fichier de `apps/frontend/` lié par la page, avec sa version éventuelle. */
const STATIQUE = /((?:src|href)=")(static\/([^"?]+))(\?v=[\p{L}\p{N}_.-]+)?(")/gu;
const ENTREE = /<!--\s*@entree\s+(\S+)\s*-->/g;
const NOM_ENTREE = /^[a-z][a-z0-9-]*$/;
const FICHIER_CONSTRUIT = /^assets\/[\w.-]+\.(?:js|css)$/;

const HABILLAGE = /<!--\s*@habillage\s*-->/g;

/** `"@lang"` and `"@dir"` attribute values, a catalogue text `<!-- @text "ns:key" -->`, the texts of the start-up diagnosis. */
const LANGUAGE_ATTRIBUTE = /"@(lang|dir)"/g;
const TEXT = /<!--\s*@text\s+"([a-z]+:[\w.-]+)"\s*-->/g;
const DIAGNOSTIC_TEXTS = /<!--\s*@diagnostic-texts\s*-->/g;

/** Mode de la CSP des pages (`security.csp` de config.json) : appliquée, signalée seulement, ou absente. */
type ModeCsp = "enforce" | "report-only" | "off";

/** Politique des pages : tout vient de l'origine, aucun script évalué, un seul script en ligne (l'habillage, par son empreinte) ; styles en ligne, images data:/blob: et audio blob: prouvés par le relevé L10. */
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

/** Chemin du document d'aperçu HTML des blocs de code (iframe du chat). */
export const CHEMIN_APERCU_CODE = "/apercu-code";

/** Politique propre de l'aperçu : bac à sable même ouvert seul, scripts et styles du contenu en ligne, aucun accès réseau. */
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

/** Amorce de l'aperçu : annonce qu'elle est prête, puis écrit le seul HTML reçu de la fenêtre parente. */
export const PAGE_APERCU_CODE = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Aperçu</title></head><body><script>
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

const ENTITES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#x27;",
};

/** Texte sûr dans un attribut HTML. */
function echapperHtml(texte: string): string {
  return texte.replace(/[&<>"']/g, (c) => ENTITES[c] ?? c);
}

/** The page of `/admin` in the main process when the console's address is not configured, in the language of the page asked. */
export function adminSeparatedPage(t: Translate): string {
  const code = (text: string): string => `<code>${echapperHtml(text)}</code>`;
  const configure = echapperHtml(
    t("pages:admin_separated.configure", { variable: "\u0001", example: "\u0002" }),
  )
    .replace("\u0001", code("ADMIN_PUBLIC_URL"))
    .replace("\u0002", code(t("pages:admin_separated.example")));
  return (
    "<!doctype html><meta charset=utf-8>" +
    `<title>${echapperHtml(t("pages:admin_separated.title"))}</title>` +
    "<style>body{font-family:system-ui;max-width:560px;margin:8em auto;padding:2em;" +
    "background:#f8fafc;color:#1e293b;border-radius:12px}</style>" +
    `<h2>${echapperHtml(t("pages:admin_separated.title"))}</h2>` +
    `<p>${echapperHtml(t("pages:admin_separated.text"))}</p>` +
    `<p>${configure}</p>`
  );
}

/** Mode lu dans la configuration vivante (relue quand config.json change). */
export function modeCspConfigure(): ModeCsp {
  return configFile().security.csp;
}

/** En-tête de la politique selon le mode : appliquée, signalée seulement (Report-Only), ou aucun. */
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
    .replace(LANGUAGE_ATTRIBUTE, (_m, which: string) => `"${echapperHtml(which === "lang" ? code : dir)}"`)
    .replace(TEXT, (_m, key: string) => echapperHtml(t(key as TextKey)))
    .replace(
      DIAGNOSTIC_TEXTS,
      () => `<script type="application/json" id="elpis-diagnostic-texts">${diagnosticTexts(t)}</script>`,
    );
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

/** Balises d'une entrée du manifeste : feuilles de style et préchargements de tout son graphe statique, puis le module. */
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
  const url = (f: string): string => `static/dist/${echapperHtml(f)}`;
  return [
    ...[...css].map((f) => `<link rel="stylesheet" href="${url(f)}">`),
    ...[...precharges].map((f) => `<link rel="modulepreload" href="${url(f)}">`),
    `<script type="module" src="${url(entree.file)}"></script>`,
  ].join("\n");
}

/** Manifeste lu tel quel ; `null` s'il est absent ou illisible (frontend non construit). */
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

  private readonly frontend: string;
  private readonly buildId: string;
  private readonly texts: (code: string) => Translate;

  /** Un BUILD_ID hors de la forme sûre est remplacé par un identifiant neuf avant toute injection ; `texts` gives the catalogue texts of a language. */
  constructor(frontend: string, buildId: string, texts: (code: string) => Translate) {
    this.frontend = frontend;
    this.buildId = buildIdDepuis(buildId);
    this.texts = texts;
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
      localized = localizePage(enCache.html, code, this.texts(code));
      enCache.languages.set(code, localized);
    }
    return localized;
  }

  /** Fichier versionné ou vendor à son empreinte (relu s'il change), script d'habillage, puis les entrées Vite ; un build absent laisse un commentaire. */
  assembler(contenu: string, lus: string[] = []): string {
    const texte = contenu
      .replace(STATIQUE, (tout, a: string, chemin: string, rel: string, v: string | undefined, b: string) => {
        if (v === undefined && !rel.startsWith("vendor/")) return tout;
        const version = this.empreinte(rel);
        lus.push(...(rel === MAIN_STYLESHEET ? this.mainSources : [rel]).map((f) => join(this.frontend, f)));
        return `${a}${chemin}?v=${echapperHtml(version)}${b}`;
      })
      .replace(HABILLAGE, () => `<script>${SCRIPT_HABILLAGE}</script>`);
    if (!/<!--\s*@entree\s/.test(texte)) return texte;
    const chemin = join(this.frontend, MANIFESTE_WEB);
    lus.push(chemin);
    const manifeste = lireManifeste(chemin);
    return texte.replace(ENTREE, (_m, nom: string) => {
      if (!NOM_ENTREE.test(nom)) return `<!-- @entree: invalid name ${JSON.stringify(nom)} -->`;
      const balises = manifeste ? balisesEntree(manifeste, nom) : null;
      return balises ?? `<!-- @entree: ${nom} absente du build -->`;
    });
  }
}
