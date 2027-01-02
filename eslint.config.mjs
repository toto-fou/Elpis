// SPDX-License-Identifier: MIT
/** eslint.config.mjs — lint of the TypeScript (apps/*, packages/*, services/browser) and of the web app (apps/frontend/src, apps/frontend/test, SFC). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import { builtinRules } from "eslint/use-at-your-own-risk";
import tseslint from "typescript-eslint";
import pluginVue from "eslint-plugin-vue";

import { APPS, placeOf, refusedBy } from "./tools/features.mts";

/** Invariant 3: only apps/core/src/llm/tokens.ts counts tokens (/tokenize and /apply-template requests); the chars/token ratio is defined in @elpis/config alone. */
const TOKEN_COUNTER = "apps/core/src/llm/tokens.ts";
/** The table of engine profiles declares the tokenization addresses; only TOKEN_COUNTER calls them (probe included). */
const ENGINE_PROFILES = "apps/core/src/llm/profils.ts";
const RATIO = "packages/config/src/contexte.ts";
const REQUEST_PATTERN = "/^[^\\s]*\\/((de)?tokenize|apply-template)\\/?([?#].*)?$/";
const BARE_PATTERN = "/^((de)?tokenize|apply-template)\\/?([?#].*)?$/";
const MESSAGE_REQUEST = `invariant 3: tokens are counted through ${TOKEN_COUNTER} (countTokensExact, countTokensForMessages…), not by a direct request to the engine.`;
const texts = (pattern) => [`Literal[value=${pattern}]`, `TemplateElement[value.raw=${pattern}]`];
const URLS = [
  'NewExpression[callee.name="URL"]',
  'NewExpression[callee.property.name="URL"]',
  'CallExpression[callee.object.name="URL"][callee.property.name=/^(parse|canParse)$/]',
];
/** Engine path (no space before the last “/”) anywhere; bare name (`new URL("tokenize", base)`, `${base}tokenize`) inside a built URL. */
const tokenRequests = [
  ...texts(REQUEST_PATTERN),
  ...URLS.flatMap((url) => texts(BARE_PATTERN).map((t) => `${url} ${t}`)),
].map((selector) => ({ selector, message: MESSAGE_REQUEST }));
const tokenRatio = [
  {
    selector: "VariableDeclarator[id.name=/chars_?per_?tokens?|tokens?_?per_?chars?/i]",
    message: `invariant 3: the chars/token ratio is read from @elpis/config (${RATIO}), never defined again.`,
  },
];
/** Production code: no test file, sessions through @elpis/auth only (repeated by the sandbox rule of the core, which replaces this one). */
const PRODUCTION_PATHS = [
  {
    group: ["**/test/**", "@elpis/*/test", "@elpis/*/test/**"],
    message: "Production code imports no test file.",
  },
  {
    group: ["**/packages/auth/src/session*"],
    message: "Sessions are opened through @elpis/auth, never through its internal file.",
  },
];
/** Only the toolhost drives Docker and reaches the sandbox containers and sockets: outside sandbox and browser themselves, code imports these packages through their `./shared` entry only (settings, validators, texts, disk helpers). */
const MESSAGE_SANDBOX =
  "Docker and sandboxes are reserved to the toolhost: import only `@elpis/<package>/shared` (add a name there only if it is safe, and pin it in architecture-bacs.test.ts), or go through the internal routes (/api/internal/...).";
const MESSAGE_TOOLHOST =
  "The core never imports the toolhost: it calls its internal routes (/api/internal/...).";
const SANDBOX_PATHS = ["sandbox", "browser"].map((name) => ({
  name: `@elpis/${name}`,
  message: MESSAGE_SANDBOX,
}));
const SANDBOX_PATTERNS = [
  {
    group: [
      "@elpis/sandbox/**",
      "@elpis/browser/**",
      "!@elpis/sandbox/shared",
      "!@elpis/browser/shared",
      "**/packages/sandbox/**",
      "**/packages/browser/**",
    ],
    message: MESSAGE_SANDBOX,
  },
];
const TOOLHOST_PATHS = [{ name: "@elpis/toolhost", message: MESSAGE_TOOLHOST }];
const TOOLHOST_PATTERNS = [{ group: ["@elpis/toolhost/**", "**/toolhost/**"], message: MESSAGE_TOOLHOST }];
/** `no-restricted-imports` does not see dynamic `import()`: the same boundaries as selectors, plus no computed specifier. */
const CORE_DYNAMIC_IMPORTS = [
  {
    selector: 'ImportExpression[source.type!="Literal"]',
    message: "The core imports a literal module path only: a computed import() hides the boundary checks.",
  },
  {
    selector:
      "ImportExpression[source.value=/^@elpis\\/(?!sandbox\\/probe$)(sandbox|browser)(?!\\/shared$)/]",
    message: MESSAGE_SANDBOX,
  },
  {
    selector: "ImportExpression[source.value=/(^|\\/)packages\\/(sandbox|browser)\\//]",
    message: MESSAGE_SANDBOX,
  },
  {
    selector: "ImportExpression[source.value=/^@elpis\\/toolhost|(^|\\/)toolhost\\//]",
    message: MESSAGE_TOOLHOST,
  },
];
/** context/config-contexte.ts estimates tokens too (`estTokens`, adjustable ratio of context_config.json): a budget warning at load time, not a counter. */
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
/** Keys the hot reloads assign: the properties of the object each `…HotSettings` function of packages/config/src/settings.ts returns. */
function hotSettingKeys(file) {
  const { ast } = tseslint.parser.parseForESLint(readFileSync(file, "utf-8"), {});
  const groups = ast.body
    .map((n) => (n.type === "ExportNamedDeclaration" ? n.declaration : n))
    .filter((f) => f?.type === "FunctionDeclaration" && /HotSettings$/u.test(f.id?.name ?? ""));
  if (groups.length === 0)
    throw new Error("invariant 7: no hot settings group in packages/config/src/settings.ts");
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
const LIVE_KEYS = new Set([
  ...hotSettingKeys(new URL("packages/config/src/settings.ts", import.meta.url)),
  ...SOURCES.flatMap((f) =>
    [...readFileSync(f, "utf-8").matchAll(/\bconfig\.([A-Z][A-Z0-9_]*)\s*=(?!=)/gu)].map((m) => m[1]),
  ),
]);
const CONFIG_READERS = [
  "configFile",
  "configView",
  "corsOrigins",
  "featureEnabled",
  "getDesktopTargets",
  "httpsEnabled",
  "httpsPorts",
  "lireConfigDisque",
  "maxRecentChats",
  "readConfigJson",
  "sandboxImportMaxPct",
  "sessionCookieAttrs",
];
/** Import source → live readers it exports (relative paths: inside the package). */
const LIVE_READERS = new Map([
  ...["@elpis/config", "./instance", "./live", "./config-json"].map((src) => [src, new Set(CONFIG_READERS)]),
  ["@elpis/sandbox", new Set(["chargerConfigBac", "loadAdminConfig"])],
  ["./profils", new Set(["chargerConfigBac"])],
  ["./container", new Set(["loadAdminConfig"])],
]);
const CONFIG_SOURCES = new Set(["@elpis/config", "./instance", "./live", "./config-json"]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const TS_WRAPPERS = new Set([
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);

/** True when `node` is evaluated at module load: outside any function (except one called in place) and any instance field. */
function atModuleLoad(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (FUNCTIONS.has(n.type) && !(n.parent?.type === "CallExpression" && n.parent.callee === n))
      return false;
    if ((n.type === "PropertyDefinition" || n.type === "AccessorProperty") && !n.static) return false;
  }
  return true;
}

/** `{ source, name }` of the import an identifier refers to (aliases included, `name` = `*` for a namespace), or `null`. */
function importOf(context, identifier) {
  for (let scope = context.sourceCode.getScope(identifier); scope; scope = scope.upper) {
    const v = scope.set.get(identifier.name);
    if (!v) continue;
    const def = v.defs[0];
    if (def?.type !== "ImportBinding") return null;
    const source = def.parent.source.value;
    if (def.node.type === "ImportNamespaceSpecifier") return { source, name: "*" };
    if (def.node.type === "ImportSpecifier")
      return { source, name: def.node.imported.name ?? def.node.imported.value };
    return null;
  }
  return null;
}

const unwrapped = (n) => (n && TS_WRAPPERS.has(n.type) ? unwrapped(n.expression) : n);
const keyName = (m) =>
  !m.computed
    ? m.property.name
    : m.property.type === "Literal"
      ? m.property.value
      : m.property.type === "TemplateLiteral" && m.property.expressions.length === 0
        ? m.property.quasis[0].value.cooked
        : null;

const liveSettingsRule = {
  meta: {
    type: "problem",
    messages: {
      frozen:
        "invariant 7: {{what}} can be changed from the console (hot reload): read it on every use, never at module load.",
    },
    schema: [],
  },
  create(context) {
    const report = (node, what) => context.report({ node, messageId: "frozen", data: { what } });
    /** `config` of @elpis/config: imported identifier (alias, type assertion) or `<namespace>.config`. */
    const isConfig = (raw) => {
      const n = unwrapped(raw);
      if (n?.type === "Identifier") {
        const i = importOf(context, n);
        return i !== null && CONFIG_SOURCES.has(i.source) && i.name === "config";
      }
      if (n?.type !== "MemberExpression" || keyName(n) !== "config") return false;
      const namespace = unwrapped(n.object);
      const i = namespace?.type === "Identifier" ? importOf(context, namespace) : null;
      return i !== null && CONFIG_SOURCES.has(i.source) && i.name === "*";
    };
    /** Name of the live reader called (imported `f()`, or `<namespace>.f()`), else `null`. */
    const readerName = (callee) => {
      const c = unwrapped(callee);
      const id = c?.type === "Identifier" ? c : c?.type === "MemberExpression" ? unwrapped(c.object) : null;
      if (id?.type !== "Identifier") return null;
      const i = importOf(context, id);
      if (i === null) return null;
      const name = c.type === "Identifier" ? i.name : i.name === "*" ? keyName(c) : null;
      return name !== null && LIVE_READERS.get(i.source)?.has(name) ? name : null;
    };
    return {
      MemberExpression(m) {
        const key = keyName(m);
        if (LIVE_KEYS.has(key) && atModuleLoad(m) && isConfig(m.object)) report(m, `config.${key}`);
      },
      VariableDeclarator(d) {
        if (d.id.type !== "ObjectPattern" || !atModuleLoad(d) || !isConfig(d.init)) return;
        for (const p of d.id.properties) {
          const name = p.type === "RestElement" ? null : (p.key?.name ?? p.key?.value);
          if (p.type === "RestElement" || LIVE_KEYS.has(name))
            report(p, name === null ? "the rest of config" : `config.${name}`);
        }
      },
      CallExpression(c) {
        if (!atModuleLoad(c)) return;
        const name = readerName(c.callee);
        if (name !== null) report(c, `${name}()`);
      },
    };
  },
};

const hasDoor = (folder) => existsSync(path.join(import.meta.dirname, folder, "index.ts"));
/** Imports between the members of an app (tools/features.mts), one rule id per kind so baseline counts stay apart: `direction` also refuses a file whose member the map does not list. */
const boundaryRule = (kind) => ({
  meta: {
    type: "problem",
    messages: {
      direction:
        "{{from}} ({{fromLayer}}) must not import {{to}} ({{toLayer}}): a layer imports itself and the layers below it (tools/features.mts).",
      door: "{{from}} ({{fromLayer}}) must import {{to}} ({{toLayer}}) through its index.ts, not a file inside it.",
      undeclared: "{{member}} is not in the map of {{app}}: add it to its layer in tools/features.mts.",
    },
    schema: [],
  },
  create(context) {
    const file = path
      .relative(import.meta.dirname, context.filename)
      .split(path.sep)
      .join("/");
    const place = placeOf(file);
    if (place === null) return {};
    if (place.layer < 0)
      return kind === "direction"
        ? { Program: (node) => context.report({ node, messageId: "undeclared", data: place }) }
        : {};
    const check = ({ source }) => {
      const literal = source?.type === "TemplateLiteral" && source.expressions.length === 0;
      const spec = literal ? source.quasis[0].value.cooked : source?.value;
      if (typeof spec !== "string" || !spec.startsWith(".")) return;
      const target = path.posix.join(path.posix.dirname(file), spec.replace(/\?.*$/, "")).replace(/\/$/, "");
      const to = refusedBy(kind, place, target, hasDoor);
      if (to !== null)
        context.report({
          node: source,
          messageId: kind,
          data: { from: place.member, fromLayer: place.layerName, to: to.member, toLayer: to.layerName },
        });
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    };
  },
});

/** Silent failures (own rule id, so baseline counts stay apart from the invariant selectors). */
const MESSAGE_ERRORS =
  "Silent failure forbidden: narrow and handle, log and rethrow, or use bestEffort() from @elpis/common (AGENTS.md › Error handling: zero silent failure).";
const FUNCTION = "/^(ArrowFunctionExpression|FunctionExpression)$/";
const constantExpressions = (a) => [
  `[${a}.type="Literal"]`,
  `[${a}.type="Identifier"][${a}.name="undefined"]`,
  `[${a}.type="UnaryExpression"][${a}.operator="void"][${a}.argument.type="Literal"]`,
  `[${a}.type="ArrayExpression"][${a}.elements.length=0]`,
  `[${a}.type="ObjectExpression"][${a}.properties.length=0]`,
];
/** Handler at `arguments.<i>` of `.catch(h)` or `.then(ok, h)` that does nothing or returns a constant. */
const silentHandlers = (call, i) => {
  const h = `arguments.${i}`;
  const base = `${call}[${h}.type=${FUNCTION}]`;
  return [
    `${base}[${h}.body.type="BlockStatement"][${h}.body.body.length=0]`,
    ...constantExpressions(`${h}.body`).map((c) => `${base}${c}`),
    `${base}[${h}.body.type="BlockStatement"][${h}.body.body.length=1][${h}.body.body.0.type="ReturnStatement"][${h}.body.body.0.argument=null]`,
    ...constantExpressions(`${h}.body.body.0.argument`).map(
      (c) =>
        `${base}[${h}.body.type="BlockStatement"][${h}.body.body.length=1][${h}.body.body.0.type="ReturnStatement"]${c}`,
    ),
    `${call}[${h}.type="Identifier"][${h}.name=/^(noop|ignore|ignored)$/i]`,
  ];
};
const SILENT_ERRORS = [
  "CatchClause[body.body.length=0]",
  "CatchClause[param=null][body.body.length=1] > BlockStatement > ReturnStatement",
  ...silentHandlers('CallExpression[callee.property.name="catch"]', 0),
  ...silentHandlers('CallExpression[callee.property.name="then"][arguments.length=2]', 1),
].map((selector) => ({ selector, message: MESSAGE_ERRORS }));
SILENT_ERRORS.push({
  selector: `UnaryExpression[operator="void"] > CallExpression[callee.name="bestEffort"]`,
  message:
    "An unawaited bestEffort() rejects on cancellation (unhandled rejection): await it, or use bestEffortDetached() from @elpis/common.",
});
const silentErrorRule = builtinRules.get("no-restricted-syntax");

/** The one place that lists the files allowed to import a Python-shaped helper (`legacy/`, a sub-path of @elpis/bureau): the frozen zones, the legacy folders themselves, their tests and the tests that use one as a reference. */
const LEGACY_ZONES = [
  "packages/*/src/legacy/**",
  "packages/*/test/legacy/**",
  "apps/*/test/legacy/**",
  "packages/bureau/**",
  "apps/toolhost/src/mcp/desktop.ts",
  "apps/core/src/tools/mcp/routes-oauth.ts",
  "packages/auth/src/oauth.ts",
  "packages/mcp-tools/src/arguments.ts",
  "apps/core/test/bureau/**",
  "apps/core/test/{faux-lan,oauth}.ts",
  "apps/core/test/oauth.test.ts",
  "packages/auth/test/oauth.test.ts",
  "packages/mcp-tools/test/{aides,arguments.test,familles-test,ressources-arguments.test,serveur.test}.ts",
  "apps/toolhost/test/fs-regex.test.ts",
];
/** The MCP tool server and its entry: they reach the frozen validator, and no other Python-shaped helper. */
const VALIDATOR_USERS = ["packages/mcp-tools/src/{index,serveur}.ts"];
const MESSAGE_LEGACY =
  "Python-shaped helper (`legacy/`, `@elpis/bureau/…`): kept for the frozen zones and their tests only (AGENTS.md › TypeScript › No Python emulation). Write the native form, or a Zod schema where unknown input enters.";
/** Python-shaped paths: a `legacy` folder, a sub-path of @elpis/bureau (its entry stays open). */
const LEGACY_PATHS = ["(^|/)legacy(/.*)?$", "^@elpis/bureau/"];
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
const legacyPatterns = (paths) => paths.map((regex) => ({ regex, message: MESSAGE_LEGACY }));
/** `no-restricted-imports` does not see dynamic `import()`: the same paths as selectors, a rule of their own. */
const legacyImportExpressions = (paths) =>
  paths.map((regex) => ({
    selector: `ImportExpression[source.value=/${regex.replaceAll("/", "\\/")}/]`,
    message: MESSAGE_LEGACY,
  }));
const LEGACY_RULES = {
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
  "/^(label|libelle|title|titre|desc|description|placeholder|hint|aide|tooltip|texte|text|mots|keywords|\\w+(Label|Title|Hint))$/";
const UI_CALLS = "/^(showToast|toast|openConfirm|openTypedConfirm|openPrompt)$/";
/** A literal with a letter, except a catalogue key, a toast's kind and the product name. */
const UI_TEXT =
  "Literal[value=/\\p{L}/u]:not([value=/^[a-z]+:[\\w.-]+$/]):not([value=/^(error|success|info|warning|Elpis|Olivia)$/])";
const UI_TEMPLATE_TEXT = "TemplateLiteral > TemplateElement[value.raw=/\\p{L}/u]";
const UI_LITERAL_RULES = [
  `Property[key.name=${UI_PROPERTIES}] > ${UI_TEXT}`,
  `Property[key.name=${UI_PROPERTIES}] > ${UI_TEMPLATE_TEXT}`,
  `CallExpression[callee.name=${UI_CALLS}] ${UI_TEXT}`,
  `CallExpression[callee.property.name=${UI_CALLS}] ${UI_TEXT}`,
  `CallExpression[callee.property.name=${UI_CALLS}] ${UI_TEMPLATE_TEXT}`,
].map((selector) => ({ selector, message: MESSAGE_UI_LITERAL }));
/** What an interpolation or a bound text attribute ends on: a word there is refused, an address, an identifier or an acronym is not. */
const UI_SHOWN =
  ":matches(VElement, VAttribute[key.argument.name=/^(title|alt|placeholder|label|text|hint|aria-(label|placeholder|roledescription|description|valuetext))$/]) > VExpressionContainer";
const UI_WORD = `${UI_TEXT}:not([value=/^\\S*[\\/_:-]\\S*$|^[A-Z\\d]+$|^(null|single|alloy|v)$/]):not(:matches(CallExpression, BinaryExpression[operator=/^[!=]==$/]) *)`;
const UI_TEMPLATE_RULES = [
  `${UI_SHOWN} > ${UI_WORD}`,
  `${UI_SHOWN} :matches(ConditionalExpression, LogicalExpression, BinaryExpression[operator="+"]) > ${UI_WORD}`,
].map((selector) => ({ selector, message: MESSAGE_UI_LITERAL }));
/** Errors and logs are in English only; what the user reads in their language comes from the `server` catalogue (docs/i18n.md). */
const MESSAGE_SERVER_ENGLISH =
  'Server errors and logs are written in English; a text of the interface goes through t("server:…") (docs/i18n.md).';
const FRENCH_LETTER = "/[àâçéèêëîïôûùüÿœæ«»]/iu";
const SERVER_ENGLISH_RULES = [
  "NewExpression:not([callee.name=/^(Set|Map|RegExp)$/])",
  "CallExpression[callee.property.name=/^(fatal|error|warn|info|debug)$/]",
  "CallExpression[callee.name=/^warn/]",
  "Property[key.name=/^(error|message|detail|title|label|text|hint|description)$/]",
].flatMap((where) =>
  [`Literal[value=${FRENCH_LETTER}]`, `TemplateElement[value.raw=${FRENCH_LETTER}]`].map((text) => ({
    selector: `${where} ${text}`,
    message: MESSAGE_SERVER_ENGLISH,
  })),
);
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
  "Olivia",
];

const ELPIS_PLUGIN = {
  rules: {
    "no-ui-literal": builtinRules.get("no-restricted-syntax"),
    "english-server-message": builtinRules.get("no-restricted-syntax"),
    "live-settings": liveSettingsRule,
    "no-silent-failure": silentErrorRule,
    "legacy-path": builtinRules.get("no-restricted-imports"),
    "legacy-dynamic-import": builtinRules.get("no-restricted-syntax"),
    "layer-order": boundaryRule("direction"),
    "feature-door": boundaryRule("door"),
  },
};
const ERROR_RULES = {
  "elpis/no-silent-failure": ["error", ...SILENT_ERRORS],
  "@typescript-eslint/use-unknown-in-catch-callback-variable": "error",
  "@typescript-eslint/only-throw-error": "error",
  "@typescript-eslint/prefer-promise-reject-errors": [
    "error",
    { allowThrowingAny: true, allowThrowingUnknown: true },
  ],
};

/** Test files import their own workspace (relative) or others through @elpis/<x> and @elpis/<x>/test only. */
const WORKSPACES = ["apps", "packages"].flatMap((d) =>
  readdirSync(new URL(`${d}/`, import.meta.url), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name),
);
const TEST_PATHS = [
  {
    regex: `^(\\.\\./)+((apps|packages|frontend|services/browser)/|(${WORKSPACES.join("|")})/(src|test)/)`,
    message:
      "A test imports its own workspace or another one through @elpis/<x> or @elpis/<x>/test, never a relative path into another workspace.",
  },
];

/** Tool scripts in TypeScript, run as they are by Node. */
const SCRIPTS = ["tools/*.mts"];

export default defineConfig(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/*.gen.ts", `${WEB_APP}/vendor/**`] },
  {
    files: ["apps/**/*.ts", "packages/**/*.ts", "services/browser/**/*.ts", ...SCRIPTS],
    ignores: [WEB_FILES],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    plugins: { elpis: ELPIS_PLUGIN },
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
      ...ERROR_RULES,
      ...LEGACY_RULES,
    },
  },
  {
    files: TESTS,
    ignores: [WEB_FILES],
    rules: { "no-console": "off" },
  },
  {
    files: TESTS,
    rules: { "no-restricted-imports": ["error", { patterns: TEST_PATHS }] },
  },
  /** Browser service: the console is its log (service.log of the sandbox); tool scripts: their output. */
  { files: ["services/browser/src/**/*.ts", ...SCRIPTS], rules: { "no-console": "off" } },
  /** Its tests run under node:test, whose test() and describe() return a promise that the runner awaits. */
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
    ignores: [TOKEN_COUNTER, ENGINE_PROFILES, RATIO, ...TESTS, WEB_FILES],
    rules: { "no-restricted-syntax": ["error", ...tokenRequests, ...tokenRatio] },
  },
  {
    files: [TOKEN_COUNTER, ENGINE_PROFILES],
    rules: { "no-restricted-syntax": ["error", ...tokenRatio, ...CORE_DYNAMIC_IMPORTS] },
  },
  {
    files: ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts"],
    ignores: [WEB_FILES],
    plugins: { elpis: ELPIS_PLUGIN },
    rules: { "elpis/live-settings": "error" },
  },
  {
    files: ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts", "services/browser/src/**/*.ts"],
    ignores: [WEB_FILES],
    rules: { "elpis/english-server-message": ["error", ...SERVER_ENGLISH_RULES] },
  },
  {
    files: ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts"],
    ignores: [WEB_FILES],
    rules: { "no-restricted-imports": ["error", { patterns: PRODUCTION_PATHS }] },
  },
  {
    files: [`${WEB_APP}/src/**`],
    rules: {
      "no-restricted-imports": [
        "error",
        { name: "@elpis/common", message: "Its index needs Node: a browser takes @elpis/common/<file>." },
      ],
    },
  },
  { files: [RATIO], rules: { "no-restricted-syntax": ["error", ...tokenRequests] } },
  {
    files: ["packages/*/src/**/*.ts"],
    ignores: ["packages/sandbox/src/**", "packages/browser/src/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: SANDBOX_PATHS, patterns: [...PRODUCTION_PATHS, ...SANDBOX_PATTERNS] },
      ],
    },
  },
  {
    files: ["apps/core/src/**/*.ts"],
    ignores: [TOKEN_COUNTER, ENGINE_PROFILES],
    rules: { "no-restricted-syntax": ["error", ...tokenRequests, ...tokenRatio, ...CORE_DYNAMIC_IMPORTS] },
  },
  {
    files: ["apps/core/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...SANDBOX_PATHS, ...TOOLHOST_PATHS],
          patterns: [...PRODUCTION_PATHS, ...SANDBOX_PATTERNS, ...TOOLHOST_PATTERNS],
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
    plugins: { elpis: ELPIS_PLUGIN },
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
      ...ERROR_RULES,
      "elpis/legacy-path": ["error", { patterns: legacyPatterns(LEGACY_PATHS) }],
      "elpis/legacy-dynamic-import": ["error", ...legacyImportExpressions(LEGACY_PATHS)],
      "vue/html-self-closing": "off",
      "vue/max-attributes-per-line": "off",
      "vue/singleline-html-element-content-newline": "off",
      "vue/html-indent": "off",
      "vue/html-closing-bracket-newline": "off",
    },
  },
  {
    files: Object.values(APPS).map((app) => `${app.src}/**/*.{ts,vue}`),
    rules: { "elpis/layer-order": "error", "elpis/feature-door": "error" },
  },
  // Interface texts come from the catalogues; tests read the French text on purpose.
  {
    files: [`${WEB_APP}/src/**/*.{ts,vue}`],
    rules: {
      "elpis/no-ui-literal": ["error", ...UI_LITERAL_RULES],
      // The same rule inside templates, which the core one does not read.
      "vue/no-restricted-syntax": ["error", ...UI_LITERAL_RULES, ...UI_TEMPLATE_RULES],
      "vue/no-bare-strings-in-template": [
        "error",
        {
          allowlist: BARE_STRINGS_ALLOWED,
          attributes: {
            "/.+/": [
              ...["title", "aria-label", "aria-placeholder", "aria-roledescription", "aria-valuetext"],
              ...["label", "unit", "hint", "description", "desc", "text", "placeholder"],
            ],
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
  { files: LEGACY_ZONES, rules: { "elpis/legacy-path": "off", "elpis/legacy-dynamic-import": "off" } },
);
