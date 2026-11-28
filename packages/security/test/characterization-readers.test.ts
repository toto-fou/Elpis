// SPDX-License-Identifier: MIT
/** packages/security/test/characterization-readers.test.ts — what the security package reads and refuses: audit details forms, token and key-file forms, each Python-shaped error and what its catchers make of it, and the bytes those paths produce. */
import { createHmac } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type * as NodeCrypto from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { auditEvent, configureAudit, oublierConfigurationAudit } from "../src/audit";
import { verifierJournalAudit } from "../src/audit-verification";
import { urlsafeB64Decode } from "../src/base64";
import {
  cleFernetPresente,
  coerceToFernetKey,
  configurerChiffrement,
  decrypt,
  decryptStrict,
  deriveFernetKey,
  encrypt,
  encryptFromParts,
  Fernet,
  loadOrCreateKey,
} from "../src/chiffrement";
import { creerIdentite, sign, signClaims, verify, verifyClaims } from "../src/identite";
import { compareDigest, hashPassword, hexBytes, tokenDigest, verifyPassword } from "../src/mots-de-passe";
import { brancherJournal } from "../src/ports";
import { capturerJournal } from "./aides";

vi.mock("node:crypto", async (importOriginal) => {
  const original = await importOriginal<typeof NodeCrypto>();
  // The audit writer id (`boot`) is the only 8-byte random string drawn here; fix it so whole lines are literals.
  return {
    ...original,
    randomBytes: (n: number) => (n === 8 ? Buffer.alloc(8, 0xab) : original.randomBytes(n)),
  };
});

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-readers-"));
  oublierConfigurationAudit();
});

afterEach(() => {
  oublierConfigurationAudit();
  brancherJournal(null);
  rmSync(dir, { recursive: true, force: true });
});

/** What a call gives: its value, or the name and message of what it throws. */
type Outcome = { value: unknown } | { thrown: [string, string] };

function outcome(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    return e instanceof Error ? { thrown: [e.name, e.message] } : { thrown: ["non-error", String(e)] };
  }
}

async function outcomeAsync(f: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { value: await f() };
  } catch (e) {
    return e instanceof Error ? { thrown: [e.name, e.message] } : { thrown: ["non-error", String(e)] };
  }
}

const AUDIT_KEY_TEXT = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff\n";

/** The day file after the given events, written at the given times, with or without a signing key. */
function auditFile(
  events: { at: number; event: Parameters<typeof auditEvent>[0] }[],
  signed: boolean,
): string {
  const keyPath = join(dir, "audit.key");
  if (signed) writeFileSync(keyPath, AUDIT_KEY_TEXT, { mode: 0o600 });
  let now = 0;
  configureAudit({
    auditDir: join(dir, "audit"),
    hmacKeyPath: keyPath,
    maintenant: () => now,
    hote: "host-1",
    service: "main",
  });
  for (const { at, event } of events) {
    now = at;
    auditEvent(event);
  }
  const name = readdirSync(join(dir, "audit")).find((n) => n.endsWith(".jsonl")) ?? "";
  return readFileSync(join(dir, "audit", name), "utf8");
}

describe("audit `details`: form given by the caller → `details` bytes of the v1 line (K1)", () => {
  class Empty {}
  class WithKey {
    hits = 1;
  }
  const ABSENT = Symbol("absent");
  const FORMS: [string, () => unknown, string][] = [
    ["absent", () => ABSENT, "{}"],
    ["undefined", () => undefined, "{}"],
    ["null", () => null, "{}"],
    ["empty object", () => ({}), "{}"],
    ["object", () => ({ b: 1, a: "é" }), '{"a":"é","b":1}'],
    ["null-prototype object without keys", () => Object.create(null), "{}"],
    ["true", () => true, "true"],
    ["1", () => 1, "1"],
    ["NaN", () => Number.NaN, "null"],
    ["text", () => "x", '"x"'],
    ["blank text", () => " ", '" "'],
    ["list", () => [1], "[1]"],
    ["empty Map", () => new Map(), "{}"],
    ["Map with an entry", () => new Map([[1, 2]]), "{}"],
    ["Set with an item", () => new Set([1]), "{}"],
    ["class instance without own keys", () => new Empty(), "{}"],
    ["class instance with an own key", () => new WithKey(), '{"hits":1}'],
    ["1n", () => 1n, "1"],
  ];
  /** Forms whose bytes this step changes (no caller passes them: every caller gives a record or nothing): base `details`, `details` now. */
  const FORMS_CHANGED: [string, () => unknown, string, string][] = [
    ["false", () => false, "{}", "false"],
    ["0", () => 0, "{}", "0"],
    ["-0", () => -0, "{}", "0"],
    ["empty text", () => "", "{}", '""'],
    ["empty list", () => [], "{}", "[]"],
    ["Date", () => new Date(0), "{}", '"1970-01-01T00:00:00.000Z"'],
    ["0n", () => 0n, "{}", "0"],
  ];
  it("changed rows: 7 (only absent and null read as no details)", () => {
    expect(FORMS_CHANGED).toHaveLength(7);
  });
  const rows: [string, () => unknown, string][] = [
    ...FORMS,
    ...FORMS_CHANGED.map(([label, make, , now]): [string, () => unknown, string] => [label, make, now]),
  ];
  for (const [label, make, expected] of rows) {
    it(label, () => {
      const value = make();
      const event = {
        userId: 7,
        username: "alice",
        action: "x.y",
        ...(value === ABSENT ? {} : { details: value }),
      };
      const line = auditFile([{ at: 1764000000.5, event }], false);
      expect(line).toBe(
        `{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":${expected}}\n`,
      );
    });
  }

  it("a function or a symbol as details: the event is kept as `audit.event.lost`", () => {
    for (const details of [() => 1, Symbol("s")]) {
      oublierConfigurationAudit();
      rmSync(join(dir, "audit"), { recursive: true, force: true });
      const line = auditFile(
        [{ at: 1764000000.5, event: { userId: 7, username: "alice", action: "x.y", details } }],
        false,
      );
      expect(line).toBe(
        '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"audit.event.lost","outcome":"unknown","user_id":7,"username":null,"ip":null,"details":{"action":"x.y","error":"canonical JSON: the root value has no JSON form"}}\n',
      );
    }
  });

  it("signed line without details: the HMAC covers the same bytes", () => {
    const line = auditFile(
      [{ at: 1764000000.5, event: { userId: 7, username: "alice", action: "x.y" } }],
      true,
    );
    expect(line).toBe(
      '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{},"kid":"2a8abfa8","hmac":"4419f8610bbafdc8f57434ab815637a7fb0f2d89d8ae7953d0a3edf2ae53d6bd"}\n',
    );
  });
});

describe("audit chain written by this version (K1): same bytes, and it verifies intact", () => {
  const CHAIN =
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"audit.writer.start","outcome":"success","user_id":null,"username":null,"ip":null,"details":{"pid":1,"prev":null},"kid":"2a8abfa8","hmac":"e277ba353ecd9c954e77f3a67f7b848187d4da370b9e1d5337152bdb9898f409"}\n' +
    '{"v":1,"time":"2025-11-24T16:00:01.250Z","ts":1764000001.25,"host":"host-1","service":"main","boot":"abababababababab","seq":2,"action":"auth.login","outcome":"success","user_id":7,"username":"alice","ip":"10.0.0.1","details":{"reason":null,"user_agent":"Zoë"},"kid":"2a8abfa8","hmac":"5ece19a091d08b8cccc98c0e1f2c6bfd2f6c02ac73e810cf0f513b5f3674fcdf"}\n' +
    '{"v":1,"time":"2025-11-24T16:00:02.250Z","ts":1764000002.25,"host":"host-1","service":"main","boot":"abababababababab","seq":3,"action":"audit.writer.stop","outcome":"success","user_id":null,"username":null,"ip":null,"details":{"pid":1},"kid":"2a8abfa8","hmac":"bb1ba5fc956e27b3f516f42db9cad275bd6577eb14432b59b1c2ad367a4f0edf"}\n';

  it("the writer produces the pinned chain", () => {
    const written = auditFile(
      [
        {
          at: 1764000000.25,
          event: {
            userId: null,
            username: null,
            action: "audit.writer.start",
            details: { pid: 1, prev: null },
          },
        },
        {
          at: 1764000001.25,
          event: {
            userId: 7,
            username: "alice",
            action: "auth.login",
            ip: "10.0.0.1",
            details: { user_agent: "Zoë", reason: null },
          },
        },
        {
          at: 1764000002.25,
          event: { userId: null, username: null, action: "audit.writer.stop", details: { pid: 1 } },
        },
      ],
      true,
    );
    expect(written).toBe(CHAIN);
  });

  it("the pinned chain verifies intact with its key", async () => {
    mkdirSync(join(dir, "copy"));
    writeFileSync(join(dir, "copy", "audit-2025-11-24.jsonl"), CHAIN);
    const r = await verifierJournalAudit({
      dossier: join(dir, "copy"),
      cles: [Buffer.from(AUDIT_KEY_TEXT.trim())],
      maintenant: () => 1764000012.25,
    });
    expect([r.statut, r.lignes, r.valides, r.signees]).toEqual(["intact", 3, 3, 3]);
  });
});

describe("oversized details: the summary is the details as JSON, cut at 500 characters (K1)", () => {
  /** Written by the base version: its summary is the Python repr of the details. */
  const BASE_CHAIN =
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"audit.writer.start","outcome":"success","user_id":null,"username":null,"ip":null,"details":{"pid":1,"prev":null},"kid":"2a8abfa8","hmac":"e277ba353ecd9c954e77f3a67f7b848187d4da370b9e1d5337152bdb9898f409"}\n{"v":1,"time":"2025-11-24T16:00:01.250Z","ts":1764000001.25,"host":"host-1","service":"main","boot":"abababababababab","seq":2,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"_orig_len":7538,"_truncated":true,"summary":"{\'text\': \'é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀"},"kid":"2a8abfa8","hmac":"cd22642f2e1304b006a9d6331c686c7cd664bd4c87aa78e52b9bc590e3b1c4e0"}\n{"v":1,"time":"2025-11-24T16:00:02.250Z","ts":1764000002.25,"host":"host-1","service":"main","boot":"abababababababab","seq":3,"action":"audit.writer.stop","outcome":"success","user_id":null,"username":null,"ip":null,"details":{"pid":1},"kid":"2a8abfa8","hmac":"bb1ba5fc956e27b3f516f42db9cad275bd6577eb14432b59b1c2ad367a4f0edf"}\n';
  /** Written by this version from the same events. */
  const CHAIN =
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"audit.writer.start","outcome":"success","user_id":null,"username":null,"ip":null,"details":{"pid":1,"prev":null},"kid":"2a8abfa8","hmac":"e277ba353ecd9c954e77f3a67f7b848187d4da370b9e1d5337152bdb9898f409"}\n{"v":1,"time":"2025-11-24T16:00:01.250Z","ts":1764000001.25,"host":"host-1","service":"main","boot":"abababababababab","seq":2,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"_orig_len":7538,"_truncated":true,"summary":"{\\"n\\":1,\\"quote\\":\\"it\'s\\",\\"text\\":\\"é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀é😀"},"kid":"2a8abfa8","hmac":"891cc49f12eb297ef883e9aa7be06e04a6e84d429816a9b7c363c3849e58aede"}\n{"v":1,"time":"2025-11-24T16:00:02.250Z","ts":1764000002.25,"host":"host-1","service":"main","boot":"abababababababab","seq":3,"action":"audit.writer.stop","outcome":"success","user_id":null,"username":null,"ip":null,"details":{"pid":1},"kid":"2a8abfa8","hmac":"bb1ba5fc956e27b3f516f42db9cad275bd6577eb14432b59b1c2ad367a4f0edf"}\n';
  const events = (): { at: number; event: Parameters<typeof auditEvent>[0] }[] => [
    {
      at: 1764000000.25,
      event: { userId: null, username: null, action: "audit.writer.start", details: { pid: 1, prev: null } },
    },
    {
      at: 1764000001.25,
      event: {
        userId: 7,
        username: "alice",
        action: "x.y",
        details: { text: "é😀".repeat(1200), n: 1, quote: "it's" },
      },
    },
    {
      at: 1764000002.25,
      event: { userId: null, username: null, action: "audit.writer.stop", details: { pid: 1 } },
    },
  ];
  const verifies = async (file: string): Promise<unknown[]> => {
    mkdirSync(join(dir, "copy"), { recursive: true });
    writeFileSync(join(dir, "copy", "audit-2025-11-24.jsonl"), file);
    const r = await verifierJournalAudit({
      dossier: join(dir, "copy"),
      cles: [Buffer.from(AUDIT_KEY_TEXT.trim())],
      maintenant: () => 1764000012.25,
    });
    return [r.statut, r.lignes, r.valides];
  };

  it("a chain the base version wrote, with an oversized line, still verifies intact", async () => {
    expect(BASE_CHAIN).toContain(`"summary":"{'text': 'é😀`);
    expect(await verifies(BASE_CHAIN)).toEqual(["intact", 3, 3]);
  });

  it("this version writes the pinned chain, which verifies intact", async () => {
    expect(auditFile(events(), true)).toBe(CHAIN);
    expect(await verifies(CHAIN)).toEqual(["intact", 3, 3]);
  });

  it("the summary is the first 500 code points of the line's details JSON, never half a surrogate pair", () => {
    const line = CHAIN.split("\n")[1] ?? "";
    const summary = (JSON.parse(line) as { details: { summary: string } }).details.summary;
    const full = JSON.stringify({ n: 1, quote: "it's", text: "é😀".repeat(1200) });
    expect([...summary]).toHaveLength(500);
    expect(full.startsWith(summary)).toBe(true);
    expect(summary.isWellFormed()).toBe(true);
    expect(summary.endsWith("é") || summary.endsWith("😀")).toBe(true);
  });
});

const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const OTHER_KEY = "__________________________________________8=";
const IV = Buffer.alloc(16, 7);
/** Tokens written by this version under KEY (IV and time fixed). */
const TOKEN_TEXT =
  "gAAAAABpJIEABwcHBwcHBwcHBwcHBwcHB48eys1B5w0gk-SDhWtxI6vgolI1_-Dhia-MaSsF1ArUmnfNaXBaDyhafOIs3HNXcQ==";
const TOKEN_NOT_UTF8 =
  "gAAAAABpJIEABwcHBwcHBwcHBwcHBwcHB6A6SzTjrk9pKRRUpWFVQvsw3Mz7UCYE_B_FUrpyjONtsArWnLsFOgD5T2LSEg0WVw==";
const TOKEN_OTHER_KEY =
  "gAAAAABpJIEABwcHBwcHBwcHBwcHBwcHB28_NX0q5VPdEreOpkQYdLwWrqO4Uzz5xIx_dFD5PqlSRroBvFj-elmxo2pNNd4xsg==";

describe("Fernet tokens of this version (K7)", () => {
  it("fixed IV and time: the same token bytes, read back", () => {
    expect(encryptFromParts(KEY, Buffer.from("secret é", "utf8"), 1764000000n, IV)).toBe(TOKEN_TEXT);
    expect(encryptFromParts(KEY, Buffer.from([0xff, 0xfe]), 1764000000n, IV)).toBe(TOKEN_NOT_UTF8);
    expect(encryptFromParts(OTHER_KEY, Buffer.from("x"), 1764000000n, IV)).toBe(TOKEN_OTHER_KEY);
    expect(new Fernet(KEY).decrypt(TOKEN_TEXT).toString("utf8")).toBe("secret é");
  });
});

describe("token form → `decryptStrict` and `decrypt` (master key set)", () => {
  const WARNING = ["WARNING", "[encryption] token Fernet invalide (clé tournée ?)"];
  const TOKENS: [string, string, string | null][] = [
    ["valid token", TOKEN_TEXT, "secret é"],
    ["plaintext not UTF-8", TOKEN_NOT_UTF8, null],
    ["token of another key", TOKEN_OTHER_KEY, null],
    ["MAC altered", TOKEN_TEXT.slice(0, -4) + "AAA=", null],
    ["non-ASCII character appended", TOKEN_TEXT + "é", null],
    ["one base64 character", "A", null],
    ["incorrect padding", "QUJDRA", null],
    ["too short for a token", "QUJDRA==", null],
    ["empty text", "", null],
  ];
  for (const [label, token, plain] of TOKENS) {
    it(label, () => {
      configurerChiffrement({ cleEnv: KEY, fichierCle: join(dir, "absent", ".encryption_key") });
      const lines = capturerJournal();
      expect(outcome(() => decryptStrict(token))).toEqual(
        plain === null ? { thrown: ["InvalidToken", "jeton Fernet invalide"] } : { value: plain },
      );
      expect(lines).toEqual([]);
      expect(decrypt(token)).toBe(plain ?? "");
      expect(lines).toEqual(plain === null ? [WARNING] : []);
    });
  }

  it("no master key: `decryptStrict` refuses without creating one, `cleFernetPresente` is false", () => {
    configurerChiffrement({ fichierCle: join(dir, "db", ".encryption_key") });
    const lines = capturerJournal();
    expect(outcome(() => decryptStrict(TOKEN_TEXT))).toEqual({
      thrown: ["EncryptionUnavailable", "Clé de chiffrement indisponible — définir APP_ENCRYPTION_KEY."],
    });
    expect(cleFernetPresente()).toBe(false);
    expect(lines).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("key file that is not UTF-8 → refusal with its reason, file kept", () => {
  it("next to the database, explicit, and read-only lookup", () => {
    const file = join(dir, "db", ".encryption_key");
    mkdirSync(join(dir, "db"));
    writeFileSync(file, Buffer.from([0xff, 0xfe, 0x41]));
    const lines = capturerJournal();
    expect(loadOrCreateKey({ fichierCle: file })).toBeNull();
    expect(loadOrCreateKey({ fichierCle: join(dir, "other", ".k"), fichierExplicite: file })).toBeNull();
    configurerChiffrement({ fichierCle: file });
    expect(cleFernetPresente()).toBe(false);
    expect(lines.map(([level, m]) => [level, m?.replaceAll(dir, "<dir>")])).toEqual([
      [
        "CRITICAL",
        "[encryption] Fichier de clé <dir>/db/.encryption_key illisible (UTF-8 invalide) : laissé intact, chiffrement indisponible. Le réparer, ou définir APP_ENCRYPTION_KEY.",
      ],
      [
        "CRITICAL",
        "[encryption] APP_ENCRYPTION_KEY_PATH (<dir>/db/.encryption_key) illisible (UTF-8 invalide) : fichier laissé intact, chiffrement indisponible. Le fournir au service, ou définir APP_ENCRYPTION_KEY.",
      ],
    ]);
    expect(readFileSync(file)).toEqual(Buffer.from([0xff, 0xfe, 0x41]));
  });
});

describe("key text → Fernet key (K7): the forms the tolerant decoder refuses are derived", () => {
  const TEXTS: [string, string][] = [
    ["clé", "UcvPMFFNCALrXGCgGPOE6j-5tpMHxVTuY-y0MXdZTeQ="],
    ["QUJD", "2crg29vweLICDiq-X810vB7bqDw19riobWOO2bjT0fk="],
    ["A", "VZrq0IJk1XldOQlxjN0Fq9SVcuhP5VWQ7vMaiKCP3_0="],
    [KEY, KEY],
  ];
  for (const [text, key] of TEXTS) {
    it(JSON.stringify(text), () => {
      expect(coerceToFernetKey(text)).toBe(key);
    });
  }
});

describe("signed envelope form → `verify` / `verifyClaims` and the debug trace (K4)", () => {
  const key = "unit-test-key";
  const signed = (raw: Buffer): string =>
    `${raw.toString("base64url")}.${createHmac("sha256", key).update(raw).digest().toString("base64url")}`;
  const ENVELOPES: [string, string, string | null][] = [
    [
      "valid MAC over text that is not JSON",
      signed(Buffer.from("nope")),
      "[securite] identity: signed payload is not JSON, refused: SyntaxError",
    ],
    ["valid MAC over a JSON list", signed(Buffer.from("[1]")), null],
  ];
  /** Rows whose debug trace this step changes: base trace, trace now, reason. */
  const ENVELOPES_CHANGED: [string, string, string, string, string][] = [
    [
      "non-ASCII text",
      "é.é",
      "[securite] identity: undecodable envelope refused: ValueError",
      "[securite] identity: undecodable envelope refused: Base64DecodeError",
      "the decoder's role error",
    ],
    [
      "one base64 character",
      "A.AAAA",
      "[securite] identity: undecodable envelope refused: binascii.Error",
      "[securite] identity: undecodable envelope refused: Base64DecodeError",
      "the decoder's role error",
    ],
    [
      "one character on each side",
      "a.a",
      "[securite] identity: undecodable envelope refused: binascii.Error",
      "[securite] identity: undecodable envelope refused: Base64DecodeError",
      "the decoder's role error",
    ],
    [
      "valid MAC over bytes that are not UTF-8",
      signed(Buffer.from([0xff, 0x7b])),
      "[securite] identity: signed payload is not JSON, refused: ValueError",
      "[securite] identity: signed payload is not UTF-8, refused",
      "the strict decoder answers `undefined`, traced on its own line",
    ],
  ];
  it("changed rows: 4", () => {
    expect(ENVELOPES_CHANGED).toHaveLength(4);
  });
  const rows: [string, string, string | null][] = [
    ...ENVELOPES,
    ...ENVELOPES_CHANGED.map(([label, header, , now]): [string, string, string] => [label, header, now]),
  ];
  for (const [label, header, trace] of rows) {
    it(label, () => {
      const lines = capturerJournal();
      expect(verify(header, key)).toBeNull();
      expect(verifyClaims(header, key, { aud: "x" })).toBeNull();
      const expected = trace === null ? [] : [["DEBUG", trace]];
      expect(lines).toEqual([...expected, ...expected]);
    });
  }

  it("service token holding a lone surrogate: refused with a warning naming no value (no throw)", () => {
    const lines = capturerJournal();
    const header = signed(Buffer.from('{"ts":1764000000.5,"user_id":7,"username":"hugo"}'));
    expect(verify(header, "tok\ud800en", { now: 1764000000.5 })).toBeNull();
    expect(verifyClaims(header, "tok\ud800en", { aud: "x", now: 1764000000.5 })).toBeNull();
    expect(lines).toEqual([
      [
        "WARNING",
        "[best-effort] identity: the service token has no UTF-8 form, envelope refused: Utf8EncodeError: details withheld",
      ],
    ]);
  });

  it("non-ASCII service token: the signer's bytes, read back", () => {
    const token = "clé-été 😀";
    const hugo = creerIdentite({
      user_id: 7,
      username: "hugo",
      roles: ["user"],
      network_profile_id: "lan",
      chat_id: "c-1",
    });
    const envelope =
      "eyJjaGF0X2lkIjoiYy0xIiwiaXNfYWRtaW4iOmZhbHNlLCJuZXR3b3JrX3Byb2ZpbGVfaWQiOiJsYW4iLCJyb2xlcyI6WyJ1c2VyIl0sInRzIjoxNzY0MDAwMDAwLjUsInR5cCI6ImlkZW50aXRlIiwidXNlcl9pZCI6NywidXNlcm5hbWUiOiJodWdvIn0.8njFhCmbtedSIerqQULRdCZrlk4-WD4u31UgvSVZLKY";
    const claims =
      "eyJhdWQiOiJlbHBpcy1tY3AiLCJzdWIiOiJodWdvIiwidHMiOjE3NjQwMDAwMDAuNSwidWlkIjo3fQ.IOQdImBGyo1D-LOIR6Lg7oS2cy87wtjIc3lLU0aGNnc";
    expect(sign(hugo, token, { now: 1764000000.5 })).toBe(envelope);
    expect(verify(envelope, token, { now: 1764000000.5 })).toEqual(hugo);
    expect(signClaims({ sub: "hugo", uid: 7 }, token, { aud: "elpis-mcp", now: 1764000000.5 })).toBe(claims);
    expect(verifyClaims(claims, token, { aud: "elpis-mcp", now: 1764000000.5 })).toEqual({
      aud: "elpis-mcp",
      sub: "hugo",
      ts: 1764000000.5,
      uid: 7,
    });
  });
});

describe("Python-shaped errors: input → name and message thrown", () => {
  const hugo = creerIdentite({ user_id: 7, username: "hugo" });
  const fernet = new Fernet(KEY);
  const SURROGATE = ["ValueError", "'utf-8' codec can't encode character: surrogates not allowed"] as const;
  const ENCODE = ["Utf8EncodeError", "'utf-8' codec can't encode character: surrogates not allowed"] as const;
  const KEY_LENGTH = ["RangeError", "Fernet key must be 32 url-safe base64-encoded bytes."] as const;
  const ROWS: [string, () => unknown, readonly [string, string]][] = [
    [
      "Fernet decrypt: undecodable token",
      () => fernet.decrypt("A"),
      ["InvalidToken", "jeton Fernet invalide"],
    ],
    [
      "digest comparison: non-ASCII texts",
      () => compareDigest("é", "é"),
      ["TypeError", "comparing strings with non-ASCII characters is not supported"],
    ],
    [
      "digest comparison: text and bytes",
      () => compareDigest("a", Buffer.from("a")),
      ["TypeError", "a bytes-like object is required, not 'str'"],
    ],
  ];
  for (const [label, f, thrown] of ROWS) {
    it(label, () => {
      expect(outcome(f)).toEqual({ thrown: [...thrown] });
    });
  }

  /** Rows whose outcome this step changes: base outcome, outcome now, reason. */
  const ROWS_CHANGED: [string, () => unknown, Outcome, Outcome, string][] = [
    [
      "base64: non-ASCII text",
      () => urlsafeB64Decode("é"),
      { thrown: ["ValueError", "string argument should contain only ASCII characters"] },
      { thrown: ["Base64DecodeError", "string argument should contain only ASCII characters"] },
      "the decoder's role error",
    ],
    [
      "base64: 4n+1 characters",
      () => urlsafeB64Decode("QUJDR"),
      {
        thrown: [
          "binascii.Error",
          "Invalid base64-encoded string: number of data characters (5) cannot be 1 more than a multiple of 4",
        ],
      },
      {
        thrown: [
          "Base64DecodeError",
          "Invalid base64-encoded string: number of data characters (5) cannot be 1 more than a multiple of 4",
        ],
      },
      "the decoder's role error",
    ],
    [
      "base64: incorrect padding",
      () => urlsafeB64Decode("QUJDRA"),
      { thrown: ["binascii.Error", "Incorrect padding"] },
      { thrown: ["Base64DecodeError", "Incorrect padding"] },
      "the decoder's role error",
    ],
    [
      "Fernet key: wrong length",
      () => new Fernet("QUJD"),
      { thrown: ["ValueError", "Fernet key must be 32 url-safe base64-encoded bytes."] },
      { thrown: [...KEY_LENGTH] },
      "a native error for an argument the caller gives",
    ],
    [
      "Fernet key: undecodable",
      () => new Fernet("A"),
      { thrown: ["ValueError", "Fernet key must be 32 url-safe base64-encoded bytes."] },
      { thrown: [...KEY_LENGTH] },
      "a native error for an argument the caller gives",
    ],
    [
      "Fernet key: non-ASCII",
      () => new Fernet("clé"),
      { thrown: ["ValueError", "string argument should contain only ASCII characters"] },
      { thrown: [...KEY_LENGTH] },
      "every undecodable key has one refusal",
    ],
    [
      "Fernet decrypt: non-ASCII token",
      () => fernet.decrypt("é"),
      { thrown: ["ValueError", "string argument should contain only ASCII characters"] },
      { thrown: ["InvalidToken", "jeton Fernet invalide"] },
      "every undecodable token has one refusal",
    ],
    [
      "Fernet decrypt: fractional ttl",
      () => fernet.decrypt(TOKEN_TEXT, 1.5),
      { thrown: ["TypeError", "ttl doit être un entier"] },
      { thrown: ["RangeError", "ttl doit être un entier"] },
      "a native error for the content of an argument",
    ],
    [
      "Fernet encrypt: fractional time",
      () => fernet.encryptAtTime(Buffer.from("x"), 1.5),
      { thrown: ["TypeError", "current_time doit être un entier"] },
      { thrown: ["RangeError", "current_time doit être un entier"] },
      "a native error for the content of an argument",
    ],
    [
      "Fernet encrypt: negative time",
      () => fernet.encryptAtTime(Buffer.from("x"), -1),
      { thrown: ["OverflowError", "int too big to convert"] },
      { thrown: ["RangeError", "int too big to convert"] },
      "a native error for the content of an argument",
    ],
    [
      "Fernet encrypt: time of 2^64",
      () => fernet.encryptAtTime(Buffer.from("x"), 2n ** 64n),
      { thrown: ["OverflowError", "int too big to convert"] },
      { thrown: ["RangeError", "int too big to convert"] },
      "a native error for the content of an argument",
    ],
    [
      "Fernet encrypt: IV of 8 bytes",
      () => encryptFromParts(KEY, Buffer.from("x"), 0, Buffer.alloc(8)),
      { thrown: ["ValueError", "Invalid IV size (8) for CBC."] },
      { thrown: ["RangeError", "Invalid IV size (8) for CBC."] },
      "a native error for the content of an argument",
    ],
    [
      "key derivation: lone surrogate",
      () => deriveFernetKey("\ud800"),
      { thrown: [...SURROGATE] },
      { thrown: [...ENCODE] },
      "the strict encoder's role error",
    ],
    [
      "key text: lone surrogate",
      () => coerceToFernetKey("\ud800"),
      { thrown: [...SURROGATE] },
      { thrown: [...ENCODE] },
      "the strict encoder's role error",
    ],
    [
      "identity: empty service token",
      () => sign(hugo, ""),
      { thrown: ["ValueError", "jeton de service absent : impossible de signer l'identité"] },
      { thrown: ["MissingServiceTokenError", "jeton de service absent : impossible de signer l'identité"] },
      "the signer's role error",
    ],
    [
      "claims: empty service token",
      () => signClaims({}, "", { aud: "x" }),
      { thrown: ["ValueError", "jeton de service absent : impossible de signer"] },
      { thrown: ["MissingServiceTokenError", "jeton de service absent : impossible de signer"] },
      "the signer's role error",
    ],
    [
      "identity: lone surrogate in the token",
      () => sign(hugo, "\ud800"),
      { thrown: [...SURROGATE] },
      { thrown: [...ENCODE] },
      "the strict encoder's role error",
    ],
    [
      "verify: lone surrogate in the token",
      () => verify("eyJ0cyI6MX0.AAAA", "\ud800"),
      { thrown: [...SURROGATE] },
      { value: null },
      "a refusal, never an exception (traced)",
    ],
    [
      "verifyClaims: lone surrogate in the token",
      () => verifyClaims("eyJ0cyI6MX0.AAAA", "\ud800", { aud: "x" }),
      { thrown: [...SURROGATE] },
      { value: null },
      "a refusal, never an exception (traced)",
    ],
    [
      "hex: not hexadecimal",
      () => hexBytes("zz"),
      { thrown: ["ValueError", "non-hexadecimal number found in fromhex() arg at position 0"] },
      { value: null },
      "the strict reader answers null",
    ],
    [
      "hex: odd length",
      () => hexBytes("0"),
      { thrown: ["ValueError", "non-hexadecimal number found in fromhex() arg at position 1"] },
      { value: null },
      "the strict reader answers null",
    ],
    [
      "hex: white space between pairs",
      () => hexBytes("00 ff"),
      { value: Buffer.from([0x00, 0xff]) },
      { value: null },
      "`.hex()` never writes white space",
    ],
    [
      "token digest: lone surrogate",
      () => tokenDigest("\ud800"),
      { thrown: [...SURROGATE] },
      { thrown: [...ENCODE] },
      "the strict encoder's role error",
    ],
  ];
  /** Rows retired: the call no longer type-checks, so no run-time check is kept for it. */
  const ROWS_RETIRED: [string, string][] = [
    ["Fernet decryptAtTime: no ttl", "the signature requires a ttl"],
    ["Fernet encrypt: data that is not bytes", "the signature requires bytes"],
    ["Fernet decrypt: token that is neither text nor bytes", "the signature requires text or bytes"],
  ];
  it("changed rows: 23, retired rows: 3", () => {
    expect([ROWS_CHANGED.length, ROWS_RETIRED.length]).toEqual([23, 3]);
  });
  for (const [label, f, , now] of ROWS_CHANGED) {
    it(label, () => {
      expect(outcome(f)).toEqual(now);
    });
  }

  it("module encrypt: lone surrogate in the plaintext (changed: the strict encoder's role error)", () => {
    configurerChiffrement({ cleEnv: KEY, fichierCle: join(dir, "absent", ".encryption_key") });
    expect(outcome(() => encrypt("a\ud800"))).toEqual({ thrown: [...ENCODE] });
  });

  it("password hashing: lone surrogate, salt that is not hexadecimal (changed: role and native errors)", async () => {
    expect(await outcomeAsync(() => hashPassword("\ud800", "00"))).toEqual({ thrown: [...ENCODE] });
    expect(await outcomeAsync(() => hashPassword("x", "zz"))).toEqual({
      thrown: ["RangeError", "password salt is not hexadecimal text"],
    });
  });
});

describe("key text holding a lone surrogate (environment or config.json): refused, never thrown", () => {
  const CRITICAL = (source: string): string[] => [
    "CRITICAL",
    `[encryption] ${source}: the key text is not well-formed Unicode (lone surrogate): key refused, encryption unavailable.`,
  ];
  it("creating lookup: CRITICAL and no key; read-only lookup: no key, nothing logged", () => {
    const lines = capturerJournal();
    const fichierCle = join(dir, "db", ".encryption_key");
    expect(loadOrCreateKey({ cleEnv: "a\ud800", fichierCle })).toBeNull();
    expect(loadOrCreateKey({ cleConfig: "a\ud800", fichierCle })).toBeNull();
    expect(lines).toEqual([CRITICAL("APP_ENCRYPTION_KEY"), CRITICAL("app.encryption_key (config.json)")]);
    configurerChiffrement({ cleConfig: "a\ud800", fichierCle });
    expect(cleFernetPresente()).toBe(false);
    configurerChiffrement({ cleEnv: "a\ud800", fichierCle });
    expect(cleFernetPresente()).toBe(false);
    expect(outcome(() => encrypt("x"))).toEqual({
      thrown: ["EncryptionUnavailable", "Clé de chiffrement indisponible — définir APP_ENCRYPTION_KEY."],
    });
    expect(lines).toHaveLength(3);
    expect(existsSync(join(dir, "db"))).toBe(false);
  });
});

describe("stored password form → `verifyPassword` (each stored format this version accepts)", () => {
  const SALT = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
  const PASSWORD = "mot de passe é😀";
  const CURRENT = `pbkdf2_sha256$600000$${SALT}$1f4e098a4b4ec0c3eb3a2f38581687cb4d46573b8a2edcf9ff3445d476cd0f87`;
  const FEWER = `pbkdf2_sha256$1000$${SALT}$264ac5a25f8ae81153edd0777a3a51c150f8e039e26fa98a917bbad0d49ade6c`;
  const LEGACY = "6466b0b44d78f4478b90cfa0c45382442bdb48cdb0030be74507b0179488f5e8";
  const SPACED_SALT = "a1 b2 c3 d4 e5 f6 07 18 29 3a 4b 5c 6d 7e 8f 90";

  it("the current format is written with the same bytes", async () => {
    expect(await hashPassword(PASSWORD, SALT)).toBe(CURRENT);
  });

  const ROWS: [string, string, string, string, Outcome][] = [
    ["current format", PASSWORD, "", CURRENT, { value: true }],
    ["fewer iterations", PASSWORD, "", FEWER, { value: true }],
    ["fewer iterations, other password", "other", "", FEWER, { value: false }],
    ["legacy digest with its salt column", PASSWORD, SALT, LEGACY, { value: true }],
    ["legacy digest, other password", "other", SALT, LEGACY, { value: false }],
    ["versioned, salt not hexadecimal", PASSWORD, "", "pbkdf2_sha256$1$zz$00", { value: false }],
    ["versioned, digest not ASCII", PASSWORD, "", "pbkdf2_sha256$1$00$é", { value: false }],
    ["versioned, lone surrogate in the password", "\ud800", "", "pbkdf2_sha256$1$00$00", { value: false }],
    ["versioned, iteration count unreadable", PASSWORD, "", `pbkdf2_sha256$0$${SALT}$00`, { value: false }],
  ];
  /** Rows whose outcome this step changes: base outcome, outcome now, reason. */
  const ROWS_CHANGED: [string, string, string, string, Outcome, Outcome, string][] = [
    [
      "legacy, salt column not hexadecimal",
      PASSWORD,
      "zz",
      LEGACY,
      { thrown: ["ValueError", "non-hexadecimal number found in fromhex() arg at position 0"] },
      { value: false },
      "an unreadable stored part refuses the login (no HTTP 500)",
    ],
    [
      "legacy, stored digest not ASCII",
      PASSWORD,
      SALT,
      "é",
      { thrown: ["TypeError", "comparing strings with non-ASCII characters is not supported"] },
      { value: false },
      "an unreadable stored part refuses the login (no HTTP 500)",
    ],
    [
      "legacy, salt column with white space between pairs",
      PASSWORD,
      SPACED_SALT,
      LEGACY,
      { value: true },
      { value: false },
      "`.hex()` never writes white space",
    ],
  ];

  it("an unreadable stored part: one throttled warning that names the part, never its text", async () => {
    const lines = capturerJournal();
    expect(await verifyPassword(PASSWORD, "zz-stored-salt", LEGACY)).toBe(false);
    expect(await verifyPassword(PASSWORD, "", "pbkdf2_sha256$1$00$digest-é")).toBe(false);
    expect(lines).toEqual([
      ["WARNING", "[best-effort] [security] password check refused: Error: stored hash unreadable: salt"],
    ]);
  });

  it("changed rows: 3", () => {
    expect(ROWS_CHANGED).toHaveLength(3);
  });
  for (const [label, password, saltColumn, stored, , now] of ROWS_CHANGED) {
    it(label, async () => {
      expect(await outcomeAsync(() => verifyPassword(password, saltColumn, stored))).toEqual(now);
    });
  }

  for (const [label, password, saltColumn, stored, expected] of ROWS) {
    it(label, async () => {
      expect(await outcomeAsync(() => verifyPassword(password, saltColumn, stored))).toEqual(expected);
    });
  }

  it("token digest of a non-ASCII token", () => {
    expect(tokenDigest("ept_é😀")).toBe("fa5575581187eec2fbbb0c34909bfd1c4c21c9401c01ad06b067c73af3ff8a6f");
  });
});
