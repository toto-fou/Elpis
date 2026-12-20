// SPDX-License-Identifier: MIT
/** packages/config/test/instance.test.ts — objet `config` du process : calcul à l'import, rechargement, surcharge, env propagée. */
import { DOSSIER_TEST } from "./environnement";

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  bootConfigFile,
  config,
  configView,
  HOT_RELOAD_PATHS,
  HOT_RELOAD_PREFIXES,
  calculerReglages,
  propagerEnv,
  racineDepot,
  rechargerConfig,
  surchargerConfig,
} from "../src/index";
import type { Reglages } from "../src/index";

const RACINE = realpathSync(path.resolve(import.meta.dirname, "..", "..", ".."));

describe("objet config du process", () => {
  it("calculé à l'import depuis process.env et config.json (absent : défauts)", () => {
    expect(config.PROJECT_ROOT).toBe(RACINE);
    expect(config.CONFIG_JSON_PATH).toBe(path.join(DOSSIER_TEST, "config.json"));
    expect(config.DB_PATH).toBe(path.join(DOSSIER_TEST, "user_db", "app.db"));
    expect(config.LLAMA_URL).toBe("http://127.0.0.1:8080/v1/chat/completions");
    expect(config.SESSION_SECRET).toMatch(/^ELPIS_[0-9a-f]{64}$/);
    expect(statSync(path.join(DOSSIER_TEST, "user_db", ".session_secret")).mode & 0o777).toBe(0o600);
    expect(config.BUILD_ID).toMatch(/^\d+-[0-9a-f]{6}$/);
  });

  it("racine du dépôt déduite du paquet, ELPIS_RACINE prioritaire", () => {
    expect(racineDepot()).toBe(RACINE);
    expect(existsSync(path.join(racineDepot(), "packages", "config", "context_config.json"))).toBe(true);
    const ailleurs = realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "racine-")));
    process.env["ELPIS_RACINE"] = ailleurs;
    try {
      expect(racineDepot()).toBe(ailleurs);
    } finally {
      delete process.env["ELPIS_RACINE"];
    }
  });

  it("rechargerConfig rereads config.json into the same object; the typed boot view follows, frozen", () => {
    const meme = config;
    const secret = config.SESSION_SECRET;
    writeFileSync(
      config.CONFIG_JSON_PATH,
      JSON.stringify({ llama: { ip: "10.1.1.1" }, vision: { passes: 3 } }),
    );
    try {
      expect(bootConfigFile().vision.passes).toBe(2);
      rechargerConfig();
      expect(config).toBe(meme);
      expect(config.LLAMA_IP).toBe("10.1.1.1");
      expect(config.VISION_PASSES).toBe(3);
      expect(config.SESSION_SECRET).toBe(secret);
      expect(bootConfigFile().vision.passes).toBe(3);
      expect(Object.isFrozen(bootConfigFile())).toBe(true);
      expect(configView()).toEqual({ llama: { ip: "10.1.1.1" }, vision: { passes: 3 } });
    } finally {
      rmSync(config.CONFIG_JSON_PATH, { force: true });
      rechargerConfig();
    }
    expect(config.LLAMA_IP).toBe("127.0.0.1");
  });

  it("a read of the typed boot view after the import is not added to BOOT_READ_PATHS", () => {
    expect(bootConfigFile().image.enabled).toBe(false);
    expect(config.BOOT_READ_PATHS.has("image.enabled")).toBe(false);
    expect(config.BOOT_READ_PATHS.has("llama.ip")).toBe(true);
  });

  it("surchargerConfig rend une fonction qui remet les valeurs précédentes", () => {
    const avant = config.LLAMA_MODEL;
    const remettre = surchargerConfig({ LLAMA_MODEL: "autre", VISION_PASSES: 9 } satisfies Partial<Reglages>);
    expect([config.LLAMA_MODEL, config.VISION_PASSES]).toEqual(["autre", 9]);
    remettre();
    expect(config.LLAMA_MODEL).toBe(avant);
    expect(config.VISION_PASSES).toBe(2);
  });

  it("propagerEnv: an unset store gets its folder, a relative one starts from the data folder, the rest is kept", () => {
    const env: Record<string, string | undefined> = {
      APP_SANDBOX_DIR: "",
      APP_SKILLS_DIR: "library",
      CHART_CACHE_DIR: "/run/charts",
      ELPIS_AUDIT_DIR: "logs/audit",
    };
    propagerEnv(env, config);
    expect(env).toEqual({
      APP_SANDBOX_DIR: "",
      APP_SKILLS_DIR: path.join(config.DATA_DIR, "library"),
      APP_USER_SKILLS_DIR: config.USER_SKILLS_DIR,
      CHART_CACHE_DIR: "/run/charts",
      ELPIS_AUDIT_DIR: path.join(config.DATA_DIR, "logs/audit"),
    });
  });

  it("propagerEnv: a relative value that goes through a link names the folder the setting names", () => {
    mkdirSync(path.join(DOSSIER_TEST, "elsewhere", "inside"), { recursive: true });
    symlinkSync(path.join(DOSSIER_TEST, "elsewhere", "inside"), path.join(DOSSIER_TEST, "link"));
    const env = { APP_SANDBOX_DIR: "link/../boxes" };
    const { reglages } = calculerReglages(env, {}, DOSSIER_TEST, path.join(DOSSIER_TEST, "config.json"));
    propagerEnv(env, reglages);
    const boxes = path.join(DOSSIER_TEST, "elsewhere", "boxes");
    expect([reglages.SANDBOX_DIR, env.APP_SANDBOX_DIR]).toEqual([boxes, boxes]);
  });

  it("préfixes et chemins relus à chaud, comme config.py", () => {
    expect(HOT_RELOAD_PREFIXES).toEqual([
      "vision.",
      "desktop.",
      "llm.compression.",
      "llm.compaction.",
      "llm.prune.",
      "memory.",
      "mcp.tokens.",
      "mcp.oauth.",
    ]);
    expect(HOT_RELOAD_PATHS.has("app.max_recent_chats")).toBe(true);
    expect(config.HOT_RELOAD_PATHS).toBe(HOT_RELOAD_PATHS);
  });
});
