// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/security-readers.test.ts — how the core reads `app.encryption_key` of config.json into the master key (read-only lookup, with each other key source), and what an undecodable logo data-URI gives. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resetWarnThrottle } from "@elpis/common";
import { invalidateConfigCache, rechargerConfig, surchargerConfig } from "@elpis/config";
import { brancherJournal, cleFernetPresente, decryptStrict, Fernet } from "@elpis/security";

import { creerApp } from "../../src/app";
import { configurerSecuriteDuCore } from "../../src/securite";
import { journalMuet } from "../aides";

const root = mkdtempSync(join(tmpdir(), "elpis-security-readers-"));
const ENV_NAMES = ["APP_CONFIG_PATH", "APP_DB_PATH"] as const;
const savedEnv = new Map(ENV_NAMES.map((n) => [n, process.env[n]]));

beforeAll(() => {
  process.env["APP_CONFIG_PATH"] = join(root, "config.json");
});

afterAll(() => {
  for (const [n, v] of savedEnv) {
    if (v === undefined) delete process.env[n];
    else process.env[n] = v;
  }
  rechargerConfig();
  brancherJournal(null);
  rmSync(root, { recursive: true, force: true });
});

const FILE_KEY = "QemOyhBcsGPsucX_sK_60RBpEHIYoR2LZ2eiXzH5fow=";
const EXPLICIT_KEY = "ann50I13RXrt3PXQY71za0NqsTPkLW_2fQNc9yRBev0=";
const ENV_KEY = "sgijBXX2LQ1zLEgBtzwvyLa5kiHP2fDeZ53I8ODZgJ0=";

/** `app.encryption_key` as written in config.json (`undefined`: the whole file given), its kind, and for a text the key it derives. */
type Kind = "unset" | "text" | "lone surrogate" | "not text";
const FORMS: [string, string, Kind, string?][] = [
  ["no app section", "{}", "unset"],
  ["app without the key", '{"app":{}}', "unset"],
  ["null", "null", "unset"],
  ["empty text", '""', "unset"],
  ["blank text", '"   "', "unset"],
  ["ideographic space", '"\\u3000"', "unset"],
  ["U+001C alone", '"\\u001c"', "unset"],
  ["U+FEFF alone", '"\\ufeff"', "text", "8ZRc1sGeVrPBx4lD717BgRaQekyh78QKV9SKsdt638U="],
  ["passphrase", '"cfg-pass"', "text", "_p5g4sYE7DiJtpKbCtOjO10D-knQRMwgp2ipgq_akME="],
  [
    "passphrase with surrounding white space",
    '" cfg-pass \\n"',
    "text",
    "_p5g4sYE7DiJtpKbCtOjO10D-knQRMwgp2ipgq_akME=",
  ],
  ["passphrase after U+FEFF", '"\\ufeffcfg-pass"', "text", "1Y0qOblIA2c-z19BtyXpztMbUZDBzvmZeqoLhy2Mq5I="],
  ["numeric text", '"8080"', "text", "bCN2gecJIWA6MGvpoaXZgz_OXB4mj1KxZQlw6q0NziE="],
  [
    "Fernet key text",
    '"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="',
    "text",
    "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
  ],
  ["lone surrogate", '"\\ud800"', "lone surrogate"],
  ["integer", "12345", "not text"],
  ["fraction", "2.5", "not text"],
  ["0", "0", "not text"],
  ["1", "1", "not text"],
  ["true", "true", "not text"],
  ["false", "false", "not text"],
  ["NaN", "NaN", "not text"],
  ["Infinity", "Infinity", "not text"],
  ["empty list", "[]", "not text"],
  ["list", '["a"]', "not text"],
  ["empty object", "{}", "not text"],
  ["object", '{"k":null}', "not text"],
];

type Context = "nothing else" | "key file" | "explicit file" | "environment";
/** Key used by the read-only lookup (`cleFernetPresente`, `decryptStrict`); `config` is the key derived from the config text. */
type Used = "config" | "file" | "explicit" | "env" | "none" | "throws ValueError";
const EXPECTED: Record<Kind, Record<Context, Used>> = {
  unset: { "nothing else": "none", "key file": "file", "explicit file": "explicit", environment: "env" },
  text: { "nothing else": "config", "key file": "config", "explicit file": "config", environment: "env" },
  "lone surrogate": {
    "nothing else": "none",
    "key file": "none",
    "explicit file": "none",
    environment: "env",
  },
  "not text": { "nothing else": "none", "key file": "none", "explicit file": "none", environment: "env" },
};

/** Rows whose outcome this step changes: form, context, base outcome, outcome now, reason. */
const FORMS_CHANGED: [string, Context, Used, Used, string][] = [
  [
    "lone surrogate",
    "nothing else",
    "throws ValueError",
    "none",
    "a key text with no UTF-8 form is refused, never thrown",
  ],
  [
    "lone surrogate",
    "key file",
    "throws ValueError",
    "none",
    "a key text with no UTF-8 form is refused, never thrown",
  ],
  [
    "lone surrogate",
    "explicit file",
    "throws ValueError",
    "none",
    "a key text with no UTF-8 form is refused, never thrown",
  ],
];

/** Changed: config.json is read by its schema at boot, which traces a key that is not text by its path (never its value); base: no line. Rows: the 12 forms of kind "not text", in each of the 4 contexts. */
const CONFIG_FALLBACK =
  "WARNING [config] config.json › app.encryption_key: expected text; restrictive value used";
const CONFIG_LOG_CHANGED_ROWS = 12 * 4;
const configLogsOf = (kind: Kind): string[] => (kind === "not text" ? [CONFIG_FALLBACK] : []);
/** Changed: the read-only lookup traces a refused config.json key by its reason class; base: no line. Rows: kinds "not text" and "lone surrogate", outside the environment context. */
const CONFIG_REFUSED =
  "WARNING [encryption] legacy master key: app.encryption_key (config.json) refused (malformed): Error: no master key";
const refusalLogsOf = (kind: Kind, context: Context): string[] =>
  (kind === "not text" || kind === "lone surrogate") && context !== "environment" ? [CONFIG_REFUSED] : [];

/** Log lines of the given domains as `LEVEL [domain] message`, with the row folder written `<row>`. */
function captureLines(row: string): string[] {
  const lines: string[] = [];
  const LEVELS = {
    debug: "DEBUG",
    info: "INFO",
    warn: "WARNING",
    error: "ERROR",
    fatal: "CRITICAL",
  } as const;
  brancherJournal((domain) => {
    const note =
      (level: keyof typeof LEVELS) =>
      (...args: unknown[]): void => {
        lines.push(`${LEVELS[level]} [${domain}] ${args.map(String).join(" ").replaceAll(row, "<row>")}`);
      };
    return {
      debug: note("debug"),
      info: note("info"),
      warn: note("warn"),
      error: note("error"),
      fatal: note("fatal"),
    };
  });
  return lines;
}

/** One row: config.json holding the form, the context's other key source, then the read-only lookup and its log lines. */
function run(
  file: string,
  context: Context,
  derived: string | undefined,
): { used: string; logs: string[]; configLogs: string[] } {
  const row = mkdtempSync(join(root, "row-"));
  writeFileSync(join(root, "config.json"), file);
  process.env["APP_DB_PATH"] = join(row, "db", "app.db");
  const env: Record<string, string> = {};
  if (context === "key file") {
    mkdirSync(join(row, "db"), { recursive: true });
    writeFileSync(join(row, "db", ".encryption_key"), "file-pass\n");
  }
  if (context === "explicit file") {
    writeFileSync(join(row, "explicit.key"), "explicit-pass");
    env["APP_ENCRYPTION_KEY_PATH"] = join(row, "explicit.key");
  }
  if (context === "environment") env["APP_ENCRYPTION_KEY"] = "env-pass";
  const configLines = captureLines(row);
  rechargerConfig();
  const configLogs = configLines.filter((l) => l.includes("encryption_key"));
  resetWarnThrottle();
  configurerSecuriteDuCore(env);
  const logs = captureLines(row);
  const candidates: Record<string, string> = {
    ...(derived === undefined ? {} : { config: derived }),
    file: FILE_KEY,
    explicit: EXPLICIT_KEY,
    env: ENV_KEY,
  };
  let existing: string;
  try {
    existing = "none";
    if (cleFernetPresente()) {
      existing = "other";
      for (const [name, key] of Object.entries(candidates)) {
        const probe = new Fernet(key).encrypt(Buffer.from("probe"));
        try {
          decryptStrict(probe);
          existing = name;
          break;
        } catch (e) {
          if (!(e instanceof Error) || e.name !== "InvalidToken") throw e;
        }
      }
    }
  } catch (e) {
    existing = `throws ${e instanceof Error ? e.name : String(e)}`;
  }
  return { used: existing, logs: [...logs], configLogs };
}

function fileWith(label: string, json: string): string {
  if (label === "no app section") return "{}";
  if (label === "app without the key") return '{"app":{}}';
  return `{"app":{"encryption_key":${json}}}`;
}

describe("app.encryption_key: form → key used by the read-only lookup, log lines", () => {
  it("changed rows: 3 outcomes, and the config log line of 48 rows", () => {
    expect(FORMS_CHANGED).toHaveLength(3);
    expect(FORMS.filter(([, , kind]) => kind === "not text").length * 4).toBe(CONFIG_LOG_CHANGED_ROWS);
    for (const [label, context, , now] of FORMS_CHANGED) {
      const kind = FORMS.find(([l]) => l === label)?.[2];
      expect(kind === undefined ? undefined : EXPECTED[kind][context]).toEqual(now);
    }
  });

  for (const context of ["nothing else", "key file", "explicit file", "environment"] as const) {
    describe(context, () => {
      for (const [label, json, kind, derived] of FORMS) {
        it(label, () => {
          const r = run(fileWith(label, json), context, derived);
          expect(r.used).toEqual(EXPECTED[kind][context]);
          expect(r.logs).toEqual(refusalLogsOf(kind, context));
          expect(r.configLogs).toEqual(configLogsOf(kind));
        });
      }
    });
  }
});

describe("logo stored as a data-URI whose base64 does not decode: no stored logo", () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
  const CASES: [string, string, number][] = [
    ["decodable", PNG, 200],
    ["empty", "", 200],
    ["4n+1 characters", "QUJDR", 404],
    ["incorrect padding", "QUJDRA", 404],
    ["non-ASCII character", "QUJDé", 404],
  ];
  for (const [label, base64, status] of CASES) {
    it(label, async () => {
      const uri = `data:image/png;base64,${base64}`;
      const path = join(root, `logo-${label.replaceAll(/\W/gu, "-")}.json`);
      writeFileSync(
        path,
        JSON.stringify({ welcome: { image_b64: uri }, app_info: { name: "Elpis", logo_b64: uri } }),
      );
      const restore = surchargerConfig({ CONFIG_JSON_PATH: path });
      invalidateConfigCache();
      const app = await creerApp({ mode: "main", journal: journalMuet });
      try {
        const welcome = await app.inject({ method: "GET", url: "/api/welcome-image" });
        const appLogo = await app.inject({ method: "GET", url: "/api/app-logo" });
        const publicConfig: unknown = (await app.inject({ method: "GET", url: "/api/public-config" })).json();
        expect(welcome.statusCode).toBe(status);
        if (status === 404) {
          expect(welcome.json()).toEqual({ detail: "Aucun logo d'accueil stocké" });
          expect(appLogo.statusCode).toBe(404);
          expect(appLogo.json()).toEqual({ detail: "Aucun logo d'application stocké" });
          expect(publicConfig).toMatchObject({
            welcome: { image_b64: uri },
            app_logo_url: "static/elpis-256.png",
          });
        } else {
          expect(publicConfig).toMatchObject({
            welcome: { image_b64: expect.stringMatching(/^\/api\/welcome-image\?v=[0-9a-f]{16}$/u) },
          });
        }
      } finally {
        await app.close();
        restore();
        invalidateConfigCache();
      }
    });
  }
});
