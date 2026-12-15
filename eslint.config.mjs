// SPDX-License-Identifier: MIT
/** eslint.config.mjs — lint du TypeScript (apps/*, packages/*, services/browser) et du frontend TS (apps/frontend/src, apps/frontend/test, SFC). */
import { readdirSync, readFileSync } from "node:fs";

import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import { builtinRules } from "eslint/use-at-your-own-risk";
import tseslint from "typescript-eslint";
import pluginVue from "eslint-plugin-vue";

/** Invariant 3 : seul apps/core/src/context/tokens.ts compte les tokens (requêtes /tokenize, /apply-template) ; le ratio chars/token n'est défini que dans @elpis/config. */
const COMPTEUR = "apps/core/src/context/tokens.ts";
/** La table des profils de moteur déclare les adresses de tokenisation ; seul COMPTEUR les appelle (sonde comprise). */
const PROFILS = "apps/core/src/llm/profils.ts";
const RATIO = "packages/config/src/contexte.ts";
const MOTIF_REQUETE = "/^[^\\s]*\\/((de)?tokenize|apply-template)\\/?([?#].*)?$/";
const MOTIF_NU = "/^((de)?tokenize|apply-template)\\/?([?#].*)?$/";
const MESSAGE_REQUETE = `invariant 3 : les tokens se comptent par ${COMPTEUR} (countTokensExact, countTokensForMessages…), pas par une requête directe au moteur.`;
const textes = (motif) => [`Literal[value=${motif}]`, `TemplateElement[value.raw=${motif}]`];
const URLS = [
  'NewExpression[callee.name="URL"]',
  'NewExpression[callee.property.name="URL"]',
  'CallExpression[callee.object.name="URL"][callee.property.name=/^(parse|canParse)$/]',
];
/** Chemin du moteur (sans espace avant le dernier « / ») partout ; nom nu (`new URL("tokenize", base)`, `${base}tokenize`) dans une URL construite. */
const requeteJetons = [
  ...textes(MOTIF_REQUETE),
  ...URLS.flatMap((url) => textes(MOTIF_NU).map((t) => `${url} ${t}`)),
].map((selector) => ({ selector, message: MESSAGE_REQUETE }));
const ratioJetons = [
  {
    selector: "VariableDeclarator[id.name=/chars_?per_?tokens?|tokens?_?per_?chars?/i]",
    message: `invariant 3 : le ratio chars/token se lit dans @elpis/config (${RATIO}), il ne se redéfinit pas.`,
  },
];
/** Code de production : aucun fichier de test, sessions par @elpis/auth seulement (repris par la règle des bacs du cœur, qui remplace celle-ci). */
const CHEMINS_PRODUCTION = [
  {
    group: ["**/test/**", "@elpis/*/test", "@elpis/*/test/**"],
    message: "Le code de production n'importe aucun fichier de test.",
  },
  {
    group: ["**/packages/auth/src/session*"],
    message: "Les sessions s'ouvrent par @elpis/auth, jamais par son fichier interne.",
  },
];
/** Only the toolhost drives Docker and reaches the sandbox containers and sockets: outside sandbox and browser themselves, code imports these packages through their `./shared` entry only (settings, validators, texts, disk helpers, bubblewrap probe). */
const MESSAGE_BACS =
  "Docker and sandboxes are reserved to the toolhost: import only `@elpis/<package>/shared`, or the config-free `@elpis/sandbox/probe` (add a name there only if it is safe, and pin it in architecture-bacs.test.ts), or go through the internal routes (/api/internal/...).";
const MESSAGE_TOOLHOST =
  "The core never imports the toolhost: it calls its internal routes (/api/internal/...).";
const CHEMINS_BACS = ["sandbox", "browser"].map((name) => ({
  name: `@elpis/${name}`,
  message: MESSAGE_BACS,
}));
const PATTERNS_BACS = [
  {
    group: [
      "@elpis/sandbox/**",
      "@elpis/browser/**",
      "!@elpis/sandbox/shared",
      "!@elpis/sandbox/probe",
      "!@elpis/browser/shared",
      "**/packages/sandbox/**",
      "**/packages/browser/**",
    ],
    message: MESSAGE_BACS,
  },
];
const CHEMINS_TOOLHOST = [{ name: "@elpis/toolhost", message: MESSAGE_TOOLHOST }];
const PATTERNS_TOOLHOST = [{ group: ["@elpis/toolhost/**", "**/toolhost/**"], message: MESSAGE_TOOLHOST }];
/** `no-restricted-imports` does not see dynamic `import()`: the same boundaries as selectors, plus no computed specifier. */
const IMPORT_DYNAMIQUE_CORE = [
  {
    selector: 'ImportExpression[source.type!="Literal"]',
    message: "The core imports a literal module path only: a computed import() hides the boundary checks.",
  },
  {
    selector:
      "ImportExpression[source.value=/^@elpis\\/(?!sandbox\\/probe$)(sandbox|browser)(?!\\/shared$)/]",
    message: MESSAGE_BACS,
  },
  {
    selector: "ImportExpression[source.value=/(^|\\/)packages\\/(sandbox|browser)\\//]",
    message: MESSAGE_BACS,
  },
  {
    selector: "ImportExpression[source.value=/^@elpis\\/toolhost|(^|\\/)toolhost\\//]",
    message: MESSAGE_TOOLHOST,
  },
];
/** context/config-contexte.ts estime aussi des tokens (`estTokens`, ratio réglable de context_config.json) : avertissement des budgets au chargement, comme le Python, pas un compteur. */
const TESTS = ["apps/*/test/**/*.ts", "packages/*/test/**/*.ts", "services/browser/test/**/*.ts"];
/** The web app: browser code with its own block below, outside the Node rules. */
const WEB_APP = "apps/frontend";
const WEB_FILES = `${WEB_APP}/**`;

/** Invariant 7: keys of `config` a hot reload or the console assigns, and live readers of config.json, are never read at module load (limits: a local function called at load, a local alias of `config`). */
const SOURCES = ["apps", "packages"].flatMap((d) =>
  readdirSync(new URL(`${d}/`, import.meta.url), { withFileTypes: true })
    .filter((e) => e.isDirectory() && `${d}/${e.name}` !== WEB_APP)
    .flatMap((e) =>
      readdirSync(new URL(`${d}/${e.name}/src/`, import.meta.url), { recursive: true })
        .filter((f) => String(f).endsWith(".ts"))
        .map((f) => new URL(`${d}/${e.name}/src/${f}`, import.meta.url)),
    ),
);
/** Keys the hot reloads assign: the properties of the object each `…HotSettings` function of packages/config/src/reglages.ts returns. */
function hotSettingKeys(file) {
  const { ast } = tseslint.parser.parseForESLint(readFileSync(file, "utf-8"), {});
  const groups = ast.body
    .map((n) => (n.type === "ExportNamedDeclaration" ? n.declaration : n))
    .filter((f) => f?.type === "FunctionDeclaration" && /HotSettings$/u.test(f.id?.name ?? ""));
  if (groups.length === 0)
    throw new Error("invariant 7: no hot settings group in packages/config/src/reglages.ts");
  return groups.flatMap((f) => {
    const returned = f.body.body.find((s) => s.type === "ReturnStatement")?.argument;
    if (returned?.type !== "ObjectExpression")
      throw new Error(`invariant 7: ${f.id.name} returns no object literal`);
    return returned.properties.map((p) => {
      if (p.type !== "Property" || p.key.type !== "Identifier")
        throw new Error(`invariant 7: ${f.id.name} returns a key that is not a plain name`);
      return p.key.name;
    });
  });
}
const CLES_VIVES = new Set([
  ...hotSettingKeys(new URL("packages/config/src/reglages.ts", import.meta.url)),
  ...SOURCES.flatMap((f) =>
    [...readFileSync(f, "utf-8").matchAll(/\bconfig\.([A-Z][A-Z0-9_]*)\s*=(?!=)/gu)].map((m) => m[1]),
  ),
]);
const LECTEURS_CONFIG = [
  "configFile",
  "configView",
  "corsOrigins",
  "featureEnabled",
  "getDesktopTarget",
  "getDesktopTargets",
  "httpsEnabled",
  "httpsPorts",
  "lireConfigDisque",
  "maxRecentChats",
  "readConfigJson",
  "sandboxImportMaxPct",
  "sessionCookieAttrs",
];
/** Source d'import → lecteurs vivants qu'elle exporte (chemins relatifs : à l'intérieur du paquet). */
const LECTEURS_VIFS = new Map([
  ...["@elpis/config", "./instance", "./vivant", "./config-json"].map((src) => [
    src,
    new Set(LECTEURS_CONFIG),
  ]),
  ["@elpis/sandbox", new Set(["chargerConfigBac", "loadAdminConfig"])],
  ["./profils", new Set(["chargerConfigBac"])],
  ["./conteneur", new Set(["loadAdminConfig"])],
]);
const SOURCES_CONFIG = new Set(["@elpis/config", "./instance", "./vivant", "./config-json"]);
const FONCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const ENVELOPPES_TS = new Set([
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);

/** Vrai si `noeud` s'évalue au chargement du module : hors de toute fonction (sauf appelée sur place) et de tout champ d'instance. */
function auChargement(noeud) {
  for (let n = noeud.parent; n; n = n.parent) {
    if (FONCTIONS.has(n.type) && !(n.parent?.type === "CallExpression" && n.parent.callee === n))
      return false;
    if ((n.type === "PropertyDefinition" || n.type === "AccessorProperty") && !n.static) return false;
  }
  return true;
}

/** `{ source, nom }` de l'import que désigne l'identifiant (alias compris, `nom` = « * » pour un espace de noms), ou `null`. */
function importDe(contexte, identifiant) {
  for (let scope = contexte.sourceCode.getScope(identifiant); scope; scope = scope.upper) {
    const v = scope.set.get(identifiant.name);
    if (!v) continue;
    const def = v.defs[0];
    if (def?.type !== "ImportBinding") return null;
    const source = def.parent.source.value;
    if (def.node.type === "ImportNamespaceSpecifier") return { source, nom: "*" };
    if (def.node.type === "ImportSpecifier")
      return { source, nom: def.node.imported.name ?? def.node.imported.value };
    return null;
  }
  return null;
}

const sansEnveloppe = (n) => (n && ENVELOPPES_TS.has(n.type) ? sansEnveloppe(n.expression) : n);
const nomDeCle = (m) =>
  !m.computed
    ? m.property.name
    : m.property.type === "Literal"
      ? m.property.value
      : m.property.type === "TemplateLiteral" && m.property.expressions.length === 0
        ? m.property.quasis[0].value.cooked
        : null;

const regleReglagesVifs = {
  meta: {
    type: "problem",
    messages: {
      fige: "invariant 7 : {{quoi}} est modifiable depuis la console (rechargé à chaud) : le lire à chaque usage, pas dans une constante du chargement du module.",
    },
    schema: [],
  },
  create(contexte) {
    const signaler = (noeud, quoi) => contexte.report({ node: noeud, messageId: "fige", data: { quoi } });
    /** `config` de @elpis/config : identifiant importé (alias, assertion de type) ou `<espace>.config`. */
    const estConfig = (brut) => {
      const n = sansEnveloppe(brut);
      if (n?.type === "Identifier") {
        const i = importDe(contexte, n);
        return i !== null && SOURCES_CONFIG.has(i.source) && i.nom === "config";
      }
      if (n?.type !== "MemberExpression" || nomDeCle(n) !== "config") return false;
      const espace = sansEnveloppe(n.object);
      const i = espace?.type === "Identifier" ? importDe(contexte, espace) : null;
      return i !== null && SOURCES_CONFIG.has(i.source) && i.nom === "*";
    };
    /** Nom du lecteur vivant appelé (`f()` importé, ou `<espace>.f()`), sinon `null`. */
    const lecteur = (callee) => {
      const c = sansEnveloppe(callee);
      const id =
        c?.type === "Identifier" ? c : c?.type === "MemberExpression" ? sansEnveloppe(c.object) : null;
      if (id?.type !== "Identifier") return null;
      const i = importDe(contexte, id);
      if (i === null) return null;
      const nom = c.type === "Identifier" ? i.nom : i.nom === "*" ? nomDeCle(c) : null;
      return nom !== null && LECTEURS_VIFS.get(i.source)?.has(nom) ? nom : null;
    };
    return {
      MemberExpression(m) {
        const cle = nomDeCle(m);
        if (CLES_VIVES.has(cle) && auChargement(m) && estConfig(m.object)) signaler(m, `config.${cle}`);
      },
      VariableDeclarator(d) {
        if (d.id.type !== "ObjectPattern" || !auChargement(d) || !estConfig(d.init)) return;
        for (const p of d.id.properties) {
          const nom = p.type === "RestElement" ? null : (p.key?.name ?? p.key?.value);
          if (p.type === "RestElement" || CLES_VIVES.has(nom))
            signaler(p, nom === null ? "le reste de config" : `config.${nom}`);
        }
      },
      CallExpression(c) {
        if (!auChargement(c)) return;
        const nom = lecteur(c.callee);
        if (nom !== null) signaler(c, `${nom}()`);
      },
    };
  },
};

/** Silent failures (own rule id, so baseline counts stay apart from the invariant selectors). */
const MESSAGE_ERREURS =
  "Silent failure forbidden: narrow and handle, log and rethrow, or use bestEffort() from @elpis/common (AGENTS.md › Error handling: zero silent failure).";
const FONCTION = "/^(ArrowFunctionExpression|FunctionExpression)$/";
const CONSTANTES_EXPRESSION = (a) => [
  `[${a}.type="Literal"]`,
  `[${a}.type="Identifier"][${a}.name="undefined"]`,
  `[${a}.type="UnaryExpression"][${a}.operator="void"][${a}.argument.type="Literal"]`,
  `[${a}.type="ArrayExpression"][${a}.elements.length=0]`,
  `[${a}.type="ObjectExpression"][${a}.properties.length=0]`,
];
/** Handler at `arguments.<i>` of `.catch(h)` or `.then(ok, h)` that does nothing or returns a constant. */
const gestionnairesMuets = (appel, i) => {
  const h = `arguments.${i}`;
  const base = `${appel}[${h}.type=${FONCTION}]`;
  return [
    `${base}[${h}.body.type="BlockStatement"][${h}.body.body.length=0]`,
    ...CONSTANTES_EXPRESSION(`${h}.body`).map((c) => `${base}${c}`),
    `${base}[${h}.body.type="BlockStatement"][${h}.body.body.length=1][${h}.body.body.0.type="ReturnStatement"][${h}.body.body.0.argument=null]`,
    ...CONSTANTES_EXPRESSION(`${h}.body.body.0.argument`).map(
      (c) =>
        `${base}[${h}.body.type="BlockStatement"][${h}.body.body.length=1][${h}.body.body.0.type="ReturnStatement"]${c}`,
    ),
    `${appel}[${h}.type="Identifier"][${h}.name=/^(noop|ignore|ignored)$/i]`,
  ];
};
const ERREURS = [
  "CatchClause[body.body.length=0]",
  "CatchClause[param=null][body.body.length=1] > BlockStatement > ReturnStatement",
  ...gestionnairesMuets('CallExpression[callee.property.name="catch"]', 0),
  ...gestionnairesMuets('CallExpression[callee.property.name="then"][arguments.length=2]', 1),
].map((selector) => ({ selector, message: MESSAGE_ERREURS }));
ERREURS.push({
  selector: `UnaryExpression[operator="void"] > CallExpression[callee.name="bestEffort"]`,
  message:
    "An unawaited bestEffort() rejects on cancellation (unhandled rejection): await it, or use bestEffortDetached() from @elpis/common.",
});
const regleErreurs = builtinRules.get("no-restricted-syntax");

/** The one place that lists the files allowed to import a Python-shaped helper (`legacy/`, a sub-path of @elpis/bureau): the frozen zones, the legacy folders themselves, their tests and the tests that use one as a reference. */
const ZONES_LEGACY = [
  "packages/*/src/legacy/**",
  "packages/*/test/legacy/**",
  "apps/*/test/legacy/**",
  "packages/bureau/**",
  "apps/core/src/familles/bureau.ts",
  "apps/toolhost/src/mcp/desktop.ts",
  "apps/core/src/tools/mcp/routes-oauth.ts",
  "packages/auth/src/oauth.ts",
  "packages/mcp-tools/src/arguments.ts",
  "apps/core/test/bureau/**",
  "apps/core/test/{faux-lan,oauth}.ts",
  "apps/core/test/oauth.test.ts",
  "packages/auth/test/oauth.test.ts",
  "packages/mcp-tools/test/{aides,arguments.test,familles-test,hote-goldens,ressources-arguments.test,serveur.test}.ts",
  "apps/toolhost/test/fs-regex.test.ts",
];
/** The MCP tool server and its entry: they reach the frozen validator, and no other Python-shaped helper. */
const VALIDATOR_USERS = ["packages/mcp-tools/src/{index,serveur}.ts"];
const MESSAGE_LEGACY =
  "Python-shaped helper (`legacy/`, `@elpis/bureau/…`): kept for the frozen zones and their tests only (AGENTS.md › TypeScript › No Python emulation). Write the native form, or a Zod schema where unknown input enters.";
/** Python-shaped paths of the Node workspaces: a `legacy` folder, a sub-path of @elpis/bureau (its entry stays open). */
const LEGACY_PATHS = ["(^|/)legacy(/.*)?$", "^@elpis/bureau/"];
/** The same in the frontend, by package only: its own `platform/http/legacy` is not one. */
const LEGACY_PACKAGES = ["^@elpis/(common|http)/legacy(/.*)?$", "^@elpis/bureau/"];
/** The frontend's own `fetchAuth` client (`Response | null`, own toasts): Studio (frozen) keeps it, no other screen reads it. */
const HTTP_LEGACY_PATHS = ["(^|/)platform/http/legacy$"];
/** The one place that lists the frontend files allowed to import `platform/http/legacy`: Studio, the context wiring that hands it over, and the client's own test. */
const ZONES_HTTP_LEGACY = [
  `${WEB_APP}/src/features/studio/**`,
  `${WEB_APP}/src/components/studio/**`,
  `${WEB_APP}/src/app/root/root.ts`,
  `${WEB_APP}/test/studio/**`,
  `${WEB_APP}/test/auth/legacy-http.test.ts`,
];
const MESSAGE_HTTP_LEGACY =
  "`platform/http/legacy` (`fetchAuth`) is kept for Studio (frozen): use the typed client (`ctx.http`, `HttpClient`).";
/** The exports of the frozen validator (packages/mcp-tools/src/arguments.ts), which @elpis/mcp-tools re-exports. */
const VALIDATOR_NAMES = [
  "VERSION_PYDANTIC",
  "Signature",
  "ResultatArguments",
  "validerArguments",
  "tronquerEntree",
  "texteValidationError",
];
const MESSAGE_VALIDATOR = "Pydantic-shaped tool-argument validation, kept for the MCP tool server only.";
const legacyPatterns = (paths, message = MESSAGE_LEGACY) => paths.map((regex) => ({ regex, message }));
/** `no-restricted-imports` does not see dynamic `import()`: the same paths as selectors, a rule of their own. */
const legacyImportExpressions = (paths, message = MESSAGE_LEGACY) =>
  paths.map((regex) => ({
    selector: `ImportExpression[source.value=/${regex.replaceAll("/", "\\/")}/]`,
    message,
  }));
const REGLE_LEGACY = {
  "elpis/legacy-path": [
    "error",
    {
      paths: [{ name: "@elpis/mcp-tools", importNames: VALIDATOR_NAMES, message: MESSAGE_VALIDATOR }],
      patterns: [
        ...legacyPatterns(LEGACY_PATHS),
        { regex: "(^|/)arguments$", importNames: VALIDATOR_NAMES, message: MESSAGE_VALIDATOR },
      ],
    },
  ],
  "elpis/legacy-dynamic-import": ["error", ...legacyImportExpressions(LEGACY_PATHS)],
};
/** Interface texts come from the catalogues (docs/i18n.md): a literal with a letter, outside a catalogue key, is refused where the interface shows it. */
const MESSAGE_UI_LITERAL =
  "Interface text in code: put it in packages/i18n/locales and call t() (docs/i18n.md).";
const UI_PROPERTIES =
  "/^(label|libelle|title|titre|desc|description|placeholder|hint|aide|tooltip|texte|text|mots|keywords)$/";
const UI_CALLS = "/^(showToast|toast|openConfirm|openTypedConfirm|openPrompt)$/";
/** A literal with a letter, except a catalogue key and a toast's kind. */
const UI_TEXT =
  "Literal[value=/\\p{L}/u]:not([value=/^[a-z]+:[\\w.-]+$/]):not([value=/^(error|success|info|warning)$/])";
const UI_TEMPLATE_TEXT = "TemplateLiteral > TemplateElement[value.raw=/\\p{L}/u]";
const REGLES_UI_LITERAL = [
  `Property[key.name=${UI_PROPERTIES}] > ${UI_TEXT}`,
  `Property[key.name=${UI_PROPERTIES}] > ${UI_TEMPLATE_TEXT}`,
  `CallExpression[callee.name=${UI_CALLS}] ${UI_TEXT}`,
  `CallExpression[callee.property.name=${UI_CALLS}] ${UI_TEXT}`,
  `CallExpression[callee.property.name=${UI_CALLS}] ${UI_TEMPLATE_TEXT}`,
].map((selector) => ({ selector, message: MESSAGE_UI_LITERAL }));
/** Characters and the product name a template may show as they are. */
const BARE_STRINGS_ALLOWED = [
  "(",
  ")",
  ",",
  ".",
  "&",
  "+",
  "-",
  "=",
  "*",
  "/",
  "#",
  "%",
  "!",
  "?",
  ":",
  "[",
  "]",
  "{",
  "}",
  "<",
  ">",
  "·",
  "•",
  "‐",
  "–",
  "—",
  "−",
  "|",
  "…",
  "→",
  "×",
  "✓",
  "✗",
  "⚠",
  "Elpis",
];

const PLUGIN_ELPIS = {
  rules: {
    "no-ui-literal": builtinRules.get("no-restricted-syntax"),
    "reglages-vifs": regleReglagesVifs,
    "no-silent-failure": regleErreurs,
    "legacy-path": builtinRules.get("no-restricted-imports"),
    "legacy-dynamic-import": builtinRules.get("no-restricted-syntax"),
  },
};
const REGLES_ERREURS = {
  "elpis/no-silent-failure": ["error", ...ERREURS],
  "@typescript-eslint/use-unknown-in-catch-callback-variable": "error",
  "@typescript-eslint/only-throw-error": "error",
  "@typescript-eslint/prefer-promise-reject-errors": [
    "error",
    { allowThrowingAny: true, allowThrowingUnknown: true },
  ],
};

/** Test files import their own workspace (relative) or others through @elpis/<x> and @elpis/<x>/test only. */
const ESPACES = ["apps", "packages"].flatMap((d) =>
  readdirSync(new URL(`${d}/`, import.meta.url), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name),
);
const CHEMINS_TESTS = [
  {
    regex: `^(\\.\\./)+((apps|packages|frontend|services/browser)/|(${ESPACES.join("|")})/(src|test)/)`,
    message:
      "A test imports its own workspace or another one through @elpis/<x> or @elpis/<x>/test, never a relative path into another workspace.",
  },
];

/** Scripts d'outillage en TypeScript, lancés tels quels par Node. */
const SCRIPTS = ["tools/*.mts", "services/office/elpis_office/*.mts"];

export default defineConfig(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/*.gen.ts", `${WEB_APP}/vendor/**`] },
  {
    files: ["apps/**/*.ts", "packages/**/*.ts", "services/browser/**/*.ts", ...SCRIPTS],
    ignores: [WEB_FILES],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    plugins: { elpis: PLUGIN_ELPIS },
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-console": "error",
      ...REGLES_ERREURS,
      ...REGLE_LEGACY,
    },
  },
  {
    files: TESTS,
    ignores: [WEB_FILES],
    rules: { "no-console": "off" },
  },
  {
    files: TESTS,
    rules: { "no-restricted-imports": ["error", { patterns: CHEMINS_TESTS }] },
  },
  /** Service navigateur : la console est son journal (service.log du bac) ; scripts d'outillage : leur sortie. */
  { files: ["services/browser/src/**/*.ts", ...SCRIPTS], rules: { "no-console": "off" } },
  /** Ses tests tournent sous node:test, dont test() et describe() rendent une promesse que le lanceur attend. */
  {
    files: ["services/browser/test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-floating-promises": [
        "error",
        {
          allowForKnownSafeCalls: [
            { from: "package", package: "node:test", name: ["test", "it", "describe", "suite"] },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/**/*.ts", "packages/**/*.ts"],
    ignores: [COMPTEUR, PROFILS, RATIO, ...TESTS, WEB_FILES],
    rules: { "no-restricted-syntax": ["error", ...requeteJetons, ...ratioJetons] },
  },
  {
    files: [COMPTEUR, PROFILS],
    rules: { "no-restricted-syntax": ["error", ...ratioJetons, ...IMPORT_DYNAMIQUE_CORE] },
  },
  {
    files: ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts"],
    ignores: [WEB_FILES],
    plugins: { elpis: PLUGIN_ELPIS },
    rules: { "elpis/reglages-vifs": "error" },
  },
  {
    files: ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts"],
    ignores: [WEB_FILES],
    rules: { "no-restricted-imports": ["error", { patterns: CHEMINS_PRODUCTION }] },
  },
  { files: [RATIO], rules: { "no-restricted-syntax": ["error", ...requeteJetons] } },
  {
    files: ["packages/*/src/**/*.ts"],
    ignores: ["packages/sandbox/src/**", "packages/browser/src/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: CHEMINS_BACS, patterns: [...CHEMINS_PRODUCTION, ...PATTERNS_BACS] },
      ],
    },
  },
  {
    files: ["apps/core/src/**/*.ts"],
    ignores: [COMPTEUR, PROFILS],
    rules: { "no-restricted-syntax": ["error", ...requeteJetons, ...ratioJetons, ...IMPORT_DYNAMIQUE_CORE] },
  },
  {
    files: ["apps/core/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...CHEMINS_BACS, ...CHEMINS_TOOLHOST],
          patterns: [...CHEMINS_PRODUCTION, ...PATTERNS_BACS, ...PATTERNS_TOOLHOST],
        },
      ],
    },
  },
  {
    files: [`${WEB_APP}/src/**/*.{ts,vue}`, `${WEB_APP}/test/**/*.ts`, `${WEB_APP}/*.mts`],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      ...pluginVue.configs["flat/recommended"],
    ],
    plugins: { elpis: PLUGIN_ELPIS },
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: [".vue"],
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-console": "error",
      ...REGLES_ERREURS,
      "elpis/legacy-path": [
        "error",
        {
          patterns: [
            ...legacyPatterns(LEGACY_PACKAGES),
            ...legacyPatterns(HTTP_LEGACY_PATHS, MESSAGE_HTTP_LEGACY),
          ],
        },
      ],
      "elpis/legacy-dynamic-import": [
        "error",
        ...legacyImportExpressions(LEGACY_PACKAGES),
        ...legacyImportExpressions(HTTP_LEGACY_PATHS, MESSAGE_HTTP_LEGACY),
      ],
      "vue/html-self-closing": "off",
      "vue/max-attributes-per-line": "off",
      "vue/singleline-html-element-content-newline": "off",
      "vue/html-indent": "off",
      "vue/html-closing-bracket-newline": "off",
    },
  },
  // Interface texts come from the catalogues; tests read the French text on purpose.
  {
    files: [`${WEB_APP}/src/**/*.{ts,vue}`],
    rules: {
      "elpis/no-ui-literal": ["error", ...REGLES_UI_LITERAL],
      "vue/no-bare-strings-in-template": [
        "error",
        {
          allowlist: BARE_STRINGS_ALLOWED,
          attributes: {
            "/.+/": ["title", "aria-label", "aria-placeholder", "aria-roledescription", "aria-valuetext"],
            input: ["placeholder"],
            textarea: ["placeholder"],
            img: ["alt"],
          },
        },
      ],
    },
  },
  {
    files: VALIDATOR_USERS,
    rules: { "elpis/legacy-path": ["error", { patterns: legacyPatterns(LEGACY_PATHS) }] },
  },
  {
    files: ZONES_HTTP_LEGACY,
    rules: {
      "elpis/legacy-path": ["error", { patterns: legacyPatterns(LEGACY_PACKAGES) }],
      "elpis/legacy-dynamic-import": ["error", ...legacyImportExpressions(LEGACY_PACKAGES)],
    },
  },
  { files: ZONES_LEGACY, rules: { "elpis/legacy-path": "off", "elpis/legacy-dynamic-import": "off" } },
);
