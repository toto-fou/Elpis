// SPDX-License-Identifier: MIT
/** packages/config/test/vivant.test.ts — cache de configView, écriture atomique, rechargements à chaud et fonctions relues à l'appel. */
import { DOSSIER_TEST } from "./environnement";

import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  config,
  configFile,
  configView,
  dbPassword,
  featureEnabled,
  getDesktopTargets,
  markCompressionCurrent,
  maxRecentChats,
  readConfigJson,
  resetCaches,
  reloadCompressionConfigFromDisk,
  reloadDesktopConfigFromDisk,
  reloadEngineConfigFromDisk,
  reloadMemoryConfigFromDisk,
  overrideConfig,
  UNREADABLE,
  writeConfigJson,
  writeTextAtomic,
} from "../src/index";

let dossier = "";
let fichier = "";
let restaurer: () => void = () => undefined;

beforeEach(() => {
  dossier = realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "vivant-")));
  fichier = path.join(dossier, "config.json");
  writeFileSync(fichier, JSON.stringify({ security: { session: { max_age_sec: 111 } } }));
  restaurer = overrideConfig({ CONFIG_JSON_PATH: fichier, DB_PATH: path.join(dossier, "app.db") });
  resetCaches();
});

afterEach(() => {
  restaurer();
  resetCaches();
  vi.restoreAllMocks();
});

/** Écrit comme un autre process : temporaire puis renommage (l'inode change, comme write_config_json, vi, sed -i). */
function ecrireAilleurs(donnees: unknown): void {
  const temporaire = `${fichier}.autre.tmp`;
  writeFileSync(temporaire, JSON.stringify(donnees));
  renameSync(temporaire, fichier);
}

describe("configView : cache invalidé par le disque", () => {
  it("relit une écriture faite par un autre process", () => {
    expect(configFile().security.session.max_age_sec).toBe(111);
    ecrireAilleurs({ security: { session: { max_age_sec: 222 } } });
    expect(configFile().security.session.max_age_sec).toBe(222);
  });

  it("relit même à taille identique : l'inode fait partie de la clé", () => {
    configView();
    const avant = statSync(fichier).size;
    ecrireAilleurs({ security: { session: { max_age_sec: 999 } } });
    expect(statSync(fichier).size).toBe(avant);
    expect(configFile().security.session.max_age_sec).toBe(999);
  });

  it("rend le même objet tant que le fichier ne bouge pas, sans reparse", () => {
    const premiere = configView();
    const analyse = vi.spyOn(JSON, "parse");
    for (let i = 0; i < 50; i++) expect(configView()).toBe(premiere);
    expect(analyse).not.toHaveBeenCalled();
    ecrireAilleurs({ security: { session: { max_age_sec: 333 } } });
    expect(configView()).not.toBe(premiere);
    expect(analyse).toHaveBeenCalledTimes(1);
  });

  it("une écriture sur place, même taille et même mtime, n'est vue qu'après 1 s", () => {
    utimesSync(fichier, 1_000_000, 1_000_000);
    const t0 = performance.now();
    const horloge = vi.spyOn(performance, "now").mockReturnValue(t0);
    expect(configFile().security.session.max_age_sec).toBe(111);
    writeFileSync(fichier, JSON.stringify({ security: { session: { max_age_sec: 999 } } }));
    utimesSync(fichier, 1_000_000, 1_000_000);
    horloge.mockReturnValue(t0 + 999);
    expect(configFile().security.session.max_age_sec).toBe(111);
    horloge.mockReturnValue(t0 + 1001);
    expect(configFile().security.session.max_age_sec).toBe(999);
  });

  it("file deleted or that no longer reads: the last view stays in force, not the defaults", () => {
    expect(configFile().security.session.max_age_sec).toBe(111);
    rmSync(fichier);
    expect(configFile().security.session.max_age_sec).toBe(111);
    writeFileSync(fichier, "{ not json");
    expect(readConfigJson()).toEqual({ security: { session: { max_age_sec: 111 } } });
    ecrireAilleurs({ security: { session: { max_age_sec: 222 } } });
    expect(configFile().security.session.max_age_sec).toBe(222);
  });

  it("no file: nothing set; one that never read: nothing set either, and the sandboxes are closed", () => {
    writeFileSync(fichier, "{ not json");
    expect(configFile().security.session.max_age_sec).toBe(86400);
    expect(configFile().executors).toMatchObject({ runtime: UNREADABLE, allow_sudo: false });
    rmSync(fichier);
    resetCaches();
    expect(configView()).toEqual({});
    expect(configFile().executors).toMatchObject({ runtime: "", allow_sudo: true });
  });

  it("la vue partagée est gelée en profondeur", () => {
    const vue = configView() as { security: { session: { max_age_sec: number } } };
    expect(Object.isFrozen(vue)).toBe(true);
    expect(Object.isFrozen(vue.security.session)).toBe(true);
    expect(() => {
      vue.security.session.max_age_sec = 0;
    }).toThrow(TypeError);
  });
});

describe("readConfigJson gives a copy, configFile the frozen typed view", () => {
  it("readConfigJson : copie modifiable, le cache reste intact", () => {
    const copie = readConfigJson() as { security: { session: { max_age_sec: number } }; injecte?: boolean };
    copie.security.session.max_age_sec = 42;
    copie.injecte = true;
    expect(readConfigJson()).toEqual({ security: { session: { max_age_sec: 111 } } });
  });

  it("configFile: frozen, a section of another form reads as its defaults", () => {
    expect(Object.isFrozen(configFile().security.session)).toBe(true);
    ecrireAilleurs({ llm: "pas-un-dict", liste: [1, { a: 2 }] });
    expect(configFile().llm.max_requests_per_user).toBe(0);
  });
});

describe("writeConfigJson et writeTextAtomic", () => {
  it("writes two-space JSON with non-ASCII text as is and a final newline, read back at once", () => {
    const donnees = readConfigJson();
    donnees["features"] = { truc: false };
    donnees["app"] = { nom: "Élpis", ratio: 0.5 };
    writeConfigJson(donnees);
    expect(featureEnabled("truc")).toBe(false);
    expect((readConfigJson()["features"] as Record<string, unknown>)["truc"]).toBe(false);
    expect(readFileSync(fichier, "utf-8")).toBe(
      '{\n  "security": {\n    "session": {\n      "max_age_sec": 111\n    }\n  },\n  "features": {\n    "truc": false\n  },\n  "app": {\n    "nom": "Élpis",\n    "ratio": 0.5\n  }\n}\n',
    );
  });

  it("a rewrite puts integer-like keys first, in ascending order, then the others in insertion order", () => {
    const avant =
      '{\n  "llm": {\n    "slots": {\n      "b": 1,\n      "10": 2,\n      "2": 3\n    }\n  },\n  "0": "zero",\n  "app": {\n    "nom": "Élpis"\n  }\n}';
    writeFileSync(fichier, avant);
    resetCaches();
    writeConfigJson(readConfigJson());
    expect(readFileSync(fichier, "utf-8")).toBe(
      '{\n  "0": "zero",\n  "llm": {\n    "slots": {\n      "2": 3,\n      "10": 2,\n      "b": 1\n    }\n  },\n  "app": {\n    "nom": "Élpis"\n  }\n}\n',
    );
    const donnees = readConfigJson();
    (donnees["llm"] as { slots: Record<string, number> }).slots["7"] = 4;
    donnees["features"] = { "5": true, a: false };
    writeConfigJson(donnees);
    expect(readFileSync(fichier, "utf-8")).toBe(
      '{\n  "0": "zero",\n  "llm": {\n    "slots": {\n      "2": 3,\n      "7": 4,\n      "10": 2,\n      "b": 1\n    }\n  },\n  "app": {\n    "nom": "Élpis"\n  },\n  "features": {\n    "5": true,\n    "a": false\n  }\n}\n',
    );
  });

  it("reprend le mode du fichier existant, 0644 pour un fichier neuf, sans laisser de temporaire", () => {
    chmodSync(fichier, 0o640);
    writeConfigJson({ a: 1 });
    expect(statSync(fichier).mode & 0o777).toBe(0o640);
    const neuf = path.join(dossier, "sous", "neuf.json");
    writeTextAtomic(neuf, "{}");
    expect(statSync(neuf).mode & 0o777).toBe(0o644);
    expect(readdirSync(dossier).sort()).toEqual(["config.json", "sous"]);
    expect(readdirSync(path.join(dossier, "sous"))).toEqual(["neuf.json"]);
  });

  it("refuse une demi-paire UTF-16 (UnicodeEncodeError) sans toucher au fichier", () => {
    const avant = readFileSync(fichier, "utf-8");
    expect(() => writeTextAtomic(fichier, `x${String.fromCharCode(0xd800)}`)).toThrow();
    expect(readFileSync(fichier, "utf-8")).toBe(avant);
    expect(readdirSync(dossier)).toEqual(["config.json"]);
  });
});

describe("rechargements à chaud", () => {
  it("desktop : relit quand le mtime avance (repère par mtime, comme Python), pas sinon ; force relit toujours", () => {
    ecrireAilleurs({ vision: { passes: 3 } });
    expect(reloadDesktopConfigFromDisk()).toBe(true);
    expect(config.VISION_PASSES).toBe(3);
    expect(reloadDesktopConfigFromDisk()).toBe(false);
    expect(reloadDesktopConfigFromDisk(true)).toBe(true);
  });

  it("a reload recomputes the hot settings as at boot: env first, then config.json, then the default", () => {
    const remettre = overrideConfig({ VISION_MODEL: "courant", VISION_PROMPT: "courant" });
    const avant = process.env["APP_VISION_PROMPT"];
    process.env["APP_VISION_PROMPT"] = "prompt-env";
    try {
      ecrireAilleurs({ vision: { model: " modele-fichier ", prompt: "prompt-fichier" } });
      reloadDesktopConfigFromDisk(true);
      expect([config.VISION_MODEL, config.VISION_PROMPT]).toEqual(["modele-fichier", "prompt-env"]);
      delete process.env["APP_VISION_PROMPT"];
      ecrireAilleurs({ vision: {} });
      reloadDesktopConfigFromDisk(true);
      expect([config.VISION_MODEL, config.VISION_PROMPT]).toEqual(["", ""]);
    } finally {
      if (avant === undefined) delete process.env["APP_VISION_PROMPT"];
      else process.env["APP_VISION_PROMPT"] = avant;
      remettre();
    }
  });

  it("fichier absent : rien n'est relu", () => {
    rmSync(fichier);
    expect(reloadDesktopConfigFromDisk(true)).toBe(false);
    expect(reloadCompressionConfigFromDisk(true)).toBe(false);
    expect(reloadMemoryConfigFromDisk(true)).toBe(false);
    expect(reloadEngineConfigFromDisk(true)).toBe(false);
  });

  it("built-in engine: a new host and port are taken, llama.url before them, the environment before the file", () => {
    const cles = [
      "LLAMA_IP",
      "LLAMA_PORT",
      "LLAMA_URL",
      "LLAMA_API_KEY",
      "LLAMA_MODEL",
      "LLAMA_PROVIDER_TYPE",
      "LLAMA_ENGINE",
    ] as const;
    const remettre = overrideConfig(Object.fromEntries(cles.map((k) => [k, config[k]])));
    const avant = process.env["LLAMA_API_KEY"];
    process.env["LLAMA_API_KEY"] = "cle-env";
    try {
      ecrireAilleurs({
        llama: { ip: "192.0.2.60", port: 8000, engine: "vllm", api_key: "cle-fichier", model: "m" },
      });
      expect(reloadEngineConfigFromDisk()).toBe(true);
      expect([
        config.LLAMA_URL,
        config.LLAMA_PROVIDER_TYPE,
        config.LLAMA_API_KEY,
        config.LLAMA_MODEL,
      ]).toEqual(["http://192.0.2.60:8000/v1/chat/completions", "vllm", "cle-env", "m"]);
      expect(reloadEngineConfigFromDisk()).toBe(false);
      ecrireAilleurs({ llama: { url: "http://192.0.2.61:9000/v1", ip: "192.0.2.60" } });
      expect(reloadEngineConfigFromDisk(true)).toBe(true);
      expect([config.LLAMA_URL, config.LLAMA_PROVIDER_TYPE]).toEqual([
        "http://192.0.2.61:9000/v1/chat/completions",
        "llamacpp",
      ]);
    } finally {
      if (avant === undefined) delete process.env["LLAMA_API_KEY"];
      else process.env["LLAMA_API_KEY"] = avant;
      remettre();
    }
  });

  it("compression : seulement le sous-ensemble de Python", () => {
    const remettre = overrideConfig({ COMPACTIONS_PER_RUN_MAX: 8, PRUNE_EVERY_ITERS: 10 });
    try {
      ecrireAilleurs({
        llm: { compaction: { per_run_max: 2, threshold_pct: 10 }, prune: { every_iters: 1 } },
      });
      expect(reloadCompressionConfigFromDisk()).toBe(true);
      expect(config.COMPACTION_THRESHOLD_PCT).toBe(30);
      expect(config.COMPACTIONS_PER_RUN_MAX).toBe(8);
      expect(config.PRUNE_EVERY_ITERS).toBe(10);
    } finally {
      remettre();
    }
  });

  it("marquerCompressionAJour : pas de relecture de sa propre écriture", () => {
    ecrireAilleurs({ llm: { compression: { keep_recent_turns: 9 } } });
    markCompressionCurrent();
    expect(reloadCompressionConfigFromDisk()).toBe(false);
  });

  it("mémoire : bornes appliquées", () => {
    ecrireAilleurs({ memory: { enabled: 0, memory_char_limit: 10, user_char_limit: "99999" } });
    expect(reloadMemoryConfigFromDisk()).toBe(true);
    expect([config.MEMORY_ENABLED, config.MEMORY_MD_CHAR_LIMIT, config.USER_MD_CHAR_LIMIT]).toEqual([
      false,
      200,
      20000,
    ]);
  });

  it("cibles desktop relues du disque, copie de la liste rendue", () => {
    ecrireAilleurs({
      desktop: {
        targets: [
          { name: "a", agent_url: "http://a/" },
          { name: "b", agent_url: "http://b", default: true },
        ],
      },
    });
    expect(getDesktopTargets().map((t) => [t.name, t.agent_url, t.default])).toEqual([
      ["a", "http://a", false],
      ["b", "http://b", true],
    ]);
    const cibles = getDesktopTargets(false);
    cibles.pop();
    expect(config.DESKTOP_TARGETS).toHaveLength(2);
    ecrireAilleurs({ desktop: { targets: [] } });
    const plusTard = new Date(Date.now() + 10_000);
    utimesSync(fichier, plusTard, plusTard);
    expect(getDesktopTargets()).toEqual([]);
  });
});

describe("fonctions relues à l'appel", () => {
  const avecEnv = <T>(nom: string, valeur: string | undefined, f: () => T): T => {
    const avant = process.env[nom];
    if (valeur === undefined) delete process.env[nom];
    else process.env[nom] = valeur;
    try {
      return f();
    } finally {
      if (avant === undefined) delete process.env[nom];
      else process.env[nom] = avant;
    }
  };

  it("maxRecentChats: an integer APP_MAX_RECENT_CHATS wins, else config.json (default 100), floor 1", () => {
    const remettre = overrideConfig({ MAX_RECENT_CHATS: 40 });
    try {
      ecrireAilleurs({ app: { max_recent_chats: 0 } });
      expect(avecEnv("APP_MAX_RECENT_CHATS", undefined, maxRecentChats)).toBe(1);
      expect(avecEnv("APP_MAX_RECENT_CHATS", "", maxRecentChats)).toBe(1);
      expect(avecEnv("APP_MAX_RECENT_CHATS", "25", maxRecentChats)).toBe(25);
      ecrireAilleurs({ app: { max_recent_chats: "x" } });
      expect(avecEnv("APP_MAX_RECENT_CHATS", undefined, maxRecentChats)).toBe(100);
    } finally {
      remettre();
    }
  });

  it("dbPassword : env, sinon .db_password près de la base (blancs retirés), sinon vide", () => {
    expect(avecEnv("APP_DB_PASSWORD", undefined, dbPassword)).toBe("");
    writeFileSync(path.join(dossier, ".db_password"), "  secret-fichier \n");
    expect(avecEnv("APP_DB_PASSWORD", undefined, dbPassword)).toBe("secret-fichier");
    expect(avecEnv("APP_DB_PASSWORD", "env", dbPassword)).toBe("env");
    writeFileSync(path.join(dossier, ".db_password"), Buffer.from("mdp\xff", "latin1"));
    expect(() => avecEnv("APP_DB_PASSWORD", undefined, dbPassword)).toThrow(
      expect.objectContaining({ code: "ERR_ENCODING_INVALID_ENCODED_DATA" }),
    );
  });
});
