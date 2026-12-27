// SPDX-License-Identifier: MIT
/** tools/test/lint-boundaries.test.ts — lint guards that must never switch off silently: the core import boundary, the layers and doors inside an app, and the ban on new Python-emulation imports, static or dynamic. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** Names of every @elpis workspace (apps, packages), without the scope. */
function workspaceNames(): Set<string> {
  const dirs = ["apps", "packages"].flatMap((d) =>
    readdirSync(path.join(ROOT, d)).map((n) => path.join(ROOT, d, n)),
  );
  return new Set(
    dirs
      .map((d) => path.join(d, "package.json"))
      .filter((f) => existsSync(f))
      .map((f) => String((JSON.parse(readFileSync(f, "utf8")) as { name?: unknown }).name ?? ""))
      .filter((n) => n.startsWith("@elpis/"))
      .map((n) => n.slice("@elpis/".length)),
  );
}

describe("core import boundary", () => {
  it("every package the restricted-imports rule names exists, and the sandbox package is among them", async () => {
    const config = (await new ESLint({ cwd: ROOT }).calculateConfigForFile(
      path.join(ROOT, "apps/core/src/composition.ts"),
    )) as { rules?: Record<string, unknown> };
    const rule = JSON.stringify(config.rules?.["no-restricted-imports"] ?? null);
    const named = new Set([...rule.matchAll(/@elpis\/([a-z][a-z0-9-]*)/g)].map((m) => m[1] ?? ""));
    const existing = workspaceNames();
    expect(named.has("sandbox")).toBe(true);
    expect([...named].filter((n) => !existing.has(n))).toEqual([]);
  });
});

describe("layers and doors inside an app", { timeout: 120_000 }, () => {
  // The unlisted folder holds no file on disk: its probe is linted without type information.
  const eslint = new ESLint({
    cwd: ROOT,
    overrideConfig: [{ files: ["apps/*/src/unlisted/**"], ...tseslint.configs.disableTypeChecked }],
  });
  const ORDER = "elpis/layer-order";
  const DOOR = "elpis/feature-door";
  /** Each refusal of the two rules that `lines` meet in `file`, as `<rule>:<line>`. */
  const refusals = async (file: string, lines: readonly string[]): Promise<string[]> => {
    const [result] = await eslint.lintText(`${lines.join("\n")}\n`, { filePath: path.join(ROOT, file) });
    return (result?.messages ?? []).flatMap((m) =>
      m.ruleId === ORDER || m.ruleId === DOOR ? [`${m.ruleId}:${m.line}`] : [],
    );
  };

  it("a higher layer is refused in an import, a re-export and an import(); the same layer and the lower ones pass", async () => {
    const source = [
      'import { a } from "../turn/etat";',
      'import type { B } from "../loop/boucle";',
      'export { c } from "../turn/etat";',
      'export * from "../chat/store";',
      'export const d = () => import("../turn/etat");',
      'import { e } from "../accounts/routes";',
      'import { f } from "../journal";',
      "export const probe = [a, e, f];",
      "export type Probe = B;",
    ];
    const services = [1, 2, 3, 4, 5].map((line) => `${ORDER}:${line}`);
    expect(await refusals("apps/core/src/llm/profils.ts", source)).toEqual(services);
    expect(await refusals("apps/core/src/routines/scheduler.ts", source)).toEqual([]);
  });

  it("a folder that has an index.ts is entered through it only, its own files excepted", async () => {
    const source = [
      'import { a } from "../secrets/stockage";',
      'import { b } from "../secrets";',
      'import { c } from "../secrets/index";',
      'import { d } from "./ports-jobs";',
      "export const probe = [a, b, c, d];",
    ];
    expect(await refusals("apps/core/src/turn/etat.ts", source)).toEqual([`${DOOR}:1`]);
    const inside = ['import { a } from "./stockage";', "export const probe = a;"];
    expect(await refusals("apps/core/src/secrets/scope.ts", inside)).toEqual([]);
  });

  it("a source file in a folder the map does not list is refused", async () => {
    expect(await refusals("apps/core/src/unlisted/probe.ts", ["export const probe = 1;"])).toEqual([
      `${ORDER}:1`,
    ]);
  });

  it("the interface follows its own layers, in a module and in a component", async () => {
    const module = [
      'import { a } from "../features/chat/page/types";',
      'import { b } from "../utils/dom";',
      "export const probe = [a, b];",
    ];
    expect(await refusals("apps/frontend/src/platform/i18n.ts", module)).toEqual([`${ORDER}:1`]);
    const component = [
      "<!-- SPDX-License-Identifier: MIT -->",
      '<script setup lang="ts">',
      'import { a } from "../../app/root/root";',
      'import { b } from "../../features/chat/page/types";',
      'import { c } from "../../features/settings/store";',
      "void [a, b, c];",
      "</script>",
      "<template><div /></template>",
    ];
    expect(await refusals("apps/frontend/src/components/chat/LiveNarration.vue", component)).toEqual([
      `${ORDER}:3`,
    ]);
  });
});

describe("Python-emulation helpers", { timeout: 120_000 }, () => {
  const eslint = new ESLint({ cwd: ROOT });
  const STATIC = "elpis/legacy-path";
  const DYNAMIC = "elpis/legacy-dynamic-import";
  /** Each refusal of a legacy guard (`elpis/legacy-*`) that `lines` meet in `file`, as `<rule>:<line>`. */
  const refusals = async (file: string, lines: readonly string[]): Promise<string[]> => {
    const [result] = await eslint.lintText(`${lines.join("\n")}\n`, { filePath: path.join(ROOT, file) });
    return (result?.messages ?? []).flatMap((m) =>
      m.ruleId?.startsWith("elpis/legacy") === true ? [`${m.ruleId}:${m.line}`] : [],
    );
  };

  it("an import of a legacy folder is refused outside the frozen zones, allowed inside", async () => {
    const source = [
      'import { veritePy } from "@elpis/common/legacy";',
      'import { lire } from "@elpis/common";',
      "export const probe = [veritePy, lire];",
    ];
    expect(await refusals("apps/core/src/version.ts", source)).toEqual([`${STATIC}:1`]);
    expect(await refusals("packages/bureau/src/session.ts", source)).toEqual([]);
  });

  it("the MCP tool server and its entry may reach the frozen validator, never a legacy folder", async () => {
    const server = [
      'import { validerArguments } from "./arguments";',
      'import { veritePy } from "@elpis/common/legacy";',
      "export const probe = [validerArguments, veritePy];",
    ];
    expect(await refusals("packages/mcp-tools/src/serveur.ts", server)).toEqual([`${STATIC}:2`]);
    const entry = ['export * from "./arguments";', 'export { py } from "@elpis/http/legacy";'];
    expect(await refusals("packages/mcp-tools/src/index.ts", entry)).toEqual([`${STATIC}:2`]);
  });

  it("a sub-path of @elpis/bureau is refused outside its zone and the tests listed, its entry allowed", async () => {
    const subPath = [
      'import { compilerRe } from "@elpis/bureau/regex-py";',
      "export const probe = compilerRe;",
    ];
    expect(await refusals("apps/core/src/version.ts", subPath)).toEqual([`${STATIC}:1`]);
    expect(await refusals("apps/toolhost/test/fs-regex.test.ts", subPath)).toEqual([]);
    expect(await refusals("packages/bureau/src/session.ts", subPath)).toEqual([]);
    const entry = ['import { TOKEN_RE } from "@elpis/bureau";', "export const probe = TOKEN_RE;"];
    expect(await refusals("apps/toolhost/src/trames.ts", entry)).toEqual([]);
  });

  it("the frontend refuses a legacy folder, the legacy sub-paths of the packages and of @elpis/bureau", async () => {
    const source = [
      'import { veritePy } from "@elpis/common/legacy";',
      'import { py } from "@elpis/http/legacy";',
      'import { compilerRe } from "@elpis/bureau/regex-py";',
      'import { dict } from "./legacy/dict";',
      "export const probe = [veritePy, py, compilerRe, dict];",
    ];
    const expected = [`${STATIC}:1`, `${STATIC}:2`, `${STATIC}:3`, `${STATIC}:4`];
    expect(await refusals("apps/frontend/src/features/settings/help.ts", source)).toEqual(expected);
  });

  it("a dynamic import() of a legacy path is refused outside the list, allowed inside", async () => {
    const source = [
      'export const common = () => import("@elpis/common/legacy");',
      'export const regex = () => import("@elpis/bureau/regex-py");',
      'export const folder = () => import("./legacy/dict");',
      'export const entry = () => import("@elpis/bureau");',
    ];
    expect(await refusals("apps/toolhost/src/trames.ts", source)).toEqual([
      `${DYNAMIC}:1`,
      `${DYNAMIC}:2`,
      `${DYNAMIC}:3`,
    ]);
    expect(await refusals("packages/bureau/src/session.ts", source)).toEqual([]);
    const web = [
      'export const http = () => import("@elpis/http/legacy");',
      'export const folder = () => import("./legacy/dict");',
    ];
    expect(await refusals("apps/frontend/src/features/settings/help.ts", web)).toEqual([
      `${DYNAMIC}:1`,
      `${DYNAMIC}:2`,
    ]);
  });

  it("the frozen validator's names are refused outside the list, through @elpis/mcp-tools as through ./arguments", async () => {
    const source = [
      'import { validerArguments } from "@elpis/mcp-tools";',
      'import type { Signature } from "@elpis/mcp-tools";',
      'import { ServeurOutils } from "@elpis/mcp-tools";',
      "export const probe = [validerArguments, ServeurOutils];",
      "export type Probe = Signature;",
    ];
    expect(await refusals("apps/toolhost/src/trames.ts", source)).toEqual([`${STATIC}:1`, `${STATIC}:2`]);
    expect(await refusals("packages/mcp-tools/test/arguments.test.ts", source)).toEqual([]);
    const relative = [
      'import { validerArguments } from "./arguments";',
      "export const probe = validerArguments;",
    ];
    expect(await refusals("apps/core/src/cli/base.ts", relative)).toEqual([`${STATIC}:1`]);
  });
});

describe("interface text guard", { timeout: 120_000 }, () => {
  const eslint = new ESLint({ cwd: ROOT });
  const RULES = ["elpis/no-ui-literal", "vue/no-bare-strings-in-template", "vue/no-restricted-syntax"];
  /** Lines of an interface file where these rules refuse a text written in the code. */
  const refused = async (lines: readonly string[], file = "features/settings/help.ts"): Promise<number[]> => {
    const [result] = await eslint.lintText(`${lines.join("\n")}\n`, {
      filePath: path.join(ROOT, "apps/frontend/src", file),
    });
    return (result?.messages ?? []).flatMap((m) => (RULES.includes(String(m.ruleId)) ? [m.line] : []));
  };

  it("a text in a property that shows one, a toast or a confirmation is refused; a catalogue key is not", async () => {
    const source = [
      "declare function openConfirm(title: string, message?: string): void;",
      "declare function openTypedConfirm(title: string, message: string, word: string): void;",
      "declare function showToast(message: string, kind?: string): void;",
      "declare const typed: string;",
      'export const row = { label: "Bonjour", icon: "ph-robot" };',
      'openConfirm("Supprimer ?");',
      'openTypedConfirm("chat:confirm.title", "Irréversible", typed);',
      'showToast("chat:toast.done", "error");',
      'showToast("Terminé");',
    ];
    expect(await refused(source)).toEqual([5, 6, 7, 9]);
  });

  it("in a template: a text, an attribute that shows one and a label in an expression are refused", async () => {
    const source = [
      "<!-- SPDX-License-Identifier: MIT -->",
      "<template>",
      "  <p>Bonjour</p>",
      '  <ConsoleNumberField unit="jours" />',
      '  <ConsoleNumberField unit="%" />',
      '  <button v-for="m in [{ value: 1, label: \'Clair\' }]" :key="m.value">{{ m.label }}</button>',
      '  <button v-for="m in [{ value: 1, label: \'common:actions.close\' }]" :key="m.value"></button>',
      "</template>",
    ];
    expect(await refused(source, "components/admin/SandboxPage.vue")).toEqual([3, 4, 6]);
  });
});
