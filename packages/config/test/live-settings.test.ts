// SPDX-License-Identifier: MIT
/** packages/config/test/live-settings.test.ts — invariant 7: the lint refuses a setting that the console reloads (key of `config` or reader of config.json) when it is read at module load; read on use, it passes. */
import { readFileSync } from "node:fs";
import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { parseConfigFile } from "../src/config-file-schema";
import {
  compressionHotSettings,
  desktopHotSettings,
  engineHotSettings,
  memoryHotSettings,
} from "../src/settings";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const eslint = new ESLint({ cwd: ROOT });
const TARGET = "apps/core/src/context/elagage.ts";

/** What the rule reports in `file` once `added` is appended (`config.X`, `configFile()`…). */
async function refused(added: string, file = TARGET): Promise<string[]> {
  const full = path.join(ROOT, file);
  const [r] = await eslint.lintText(`${readFileSync(full, "utf8")}\n${added}\n`, { filePath: full });
  return (r?.messages ?? [])
    .filter((m) => m.ruleId === "elpis/live-settings")
    .map((m) => /^invariant 7: (.+?) can be changed/u.exec(m.message)?.[1] ?? m.message);
}

describe(
  "invariant 7: a setting that the console can change is read on every use",
  { timeout: 120_000 },
  () => {
    it("hot-reloaded key read at module load: refused", async () => {
      expect(await refused("export const _a = config.COMPRESSION_ENABLED;")).toEqual([
        "config.COMPRESSION_ENABLED",
      ]);
      expect(await refused('export const _b = String(config["DESKTOP_SCREENSHOT_FORMAT"]);')).toEqual([
        "config.DESKTOP_SCREENSHOT_FORMAT",
      ]);
      expect(
        await refused("export class _C { static s = config.MEMORY_ENABLED; i = config.MEMORY_ENABLED; }"),
      ).toEqual(["config.MEMORY_ENABLED"]);
      expect(
        await refused("const { PRUNE_ENABLED: _p, ...others } = config;\nexport { _p, others };"),
      ).toEqual(["config.PRUNE_ENABLED", "the rest of config"]);
      expect(
        await refused(
          'import { config as settings } from "@elpis/config";\nexport const _d = settings.VISION_MODEL;',
        ),
      ).toEqual(["config.VISION_MODEL"]);
    });

    it("every key a hot reload assigns, read at load: refused", async () => {
      const file = parseConfigFile({}).file;
      const keys = [desktopHotSettings, compressionHotSettings, memoryHotSettings, engineHotSettings].flatMap(
        (group) => Object.keys(group({}, file)),
      );
      expect(keys.length).toBe(39);
      expect(await refused(`export const _all = [${keys.map((k) => `config.${k}`).join(", ")}];`)).toEqual(
        keys.map((k) => `config.${k}`),
      );
    });

    it("live reader of config.json called at module load: refused, aliases included", async () => {
      expect(
        await refused(
          'import { configFile as liveFile, maxRecentChats } from "@elpis/config";\nexport const _e = [liveFile().memory.enabled, maxRecentChats()];',
        ),
      ).toEqual(["configFile()", "maxRecentChats()"]);
      expect(
        await refused(
          'import { httpsEnabled } from "@elpis/config";\nexport const _r = httpsEnabled();\nexport function _s(): boolean { return httpsEnabled(); }',
        ),
      ).toEqual(["httpsEnabled()"]);
    });

    it("key the console assigns elsewhere, function called in place, type assertion, namespace, template key: refused", async () => {
      expect(
        await refused(
          [
            "export const _i = (() => config.DESKTOP_AGENT_TIMEOUT_SEC)();",
            "export const _j = (config as { PRUNE_ENABLED: boolean }).PRUNE_ENABLED;",
            "export const _k = config!.MEMORY_ENABLED;",
            "export const _l = config[`VISION_PASSES`];",
          ].join("\n"),
        ),
      ).toEqual([
        "config.DESKTOP_AGENT_TIMEOUT_SEC",
        "config.PRUNE_ENABLED",
        "config.MEMORY_ENABLED",
        "config.VISION_PASSES",
      ]);
      expect(
        await refused(
          'import * as settings from "@elpis/config";\nexport const _m = [settings.config.COMPRESSION_ENABLED, settings.httpsPorts()];',
        ),
      ).toEqual(["config.COMPRESSION_ENABLED", "httpsPorts()"]);
    });

    it("live readers of @elpis/sandbox (sandbox configuration read again on every call): refused at module load", async () => {
      expect(
        await refused(
          'import { chargerConfigBac as profiles, loadAdminConfig } from "@elpis/sandbox";\nexport const _n = [profiles(), loadAdminConfig()];\nexport const _o = () => loadAdminConfig();',
        ),
      ).toEqual(["chargerConfigBac()", "loadAdminConfig()"]);
    });

    it("read on use, setting read at start only, local variable of the same name: accepted", async () => {
      expect(
        await refused(
          [
            "export const _f = () => config.COMPRESSION_ENABLED;",
            "export function _g(): unknown { return config.MEMORY_ENABLED; }",
            "export const _h = config.LLAMA_MAX_TOOL_ITERATIONS;",
            "{ const config = { COMPRESSION_ENABLED: 1 }; void config.COMPRESSION_ENABLED; }",
          ].join("\n"),
        ),
      ).toEqual([]);
    });
  },
);
