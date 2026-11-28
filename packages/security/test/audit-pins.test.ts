// SPDX-License-Identifier: MIT
/** packages/security/test/audit-pins.test.ts — complete v1 audit lines (unsigned and signed) for fixed events, written once by the serializer before its rewrite; every byte is a literal. */
import { createHmac } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type * as NodeCrypto from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { auditEvent, configureAudit, oublierConfigurationAudit } from "../src/audit";
import { CASES } from "./pin-cases";

vi.mock("node:crypto", async (importOriginal) => {
  const original = await importOriginal<typeof NodeCrypto>();
  // The writer id (`boot`) is the only random byte string the audit module draws; fix it.
  return {
    ...original,
    randomBytes: (n: number) => (n === 8 ? Buffer.alloc(8, 0xab) : original.randomBytes(n)),
  };
});

const KEY_TEXT = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff\n";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-audit-pin-"));
  oublierConfigurationAudit();
});

afterEach(() => {
  oublierConfigurationAudit();
  rmSync(dir, { recursive: true, force: true });
});

/** The bytes of the day file after one event, with or without a signing key. */
function written(ts: number, details: unknown, signed: boolean): Buffer {
  const keyPath = join(dir, "key");
  if (signed) writeFileSync(keyPath, KEY_TEXT, { mode: 0o600 });
  configureAudit({
    auditDir: dir,
    hmacKeyPath: keyPath,
    maintenant: () => ts,
    hote: "host-1",
    service: "main",
  });
  auditEvent({ userId: 7, username: "alice", action: "x.y", details });
  const file = readdirSync(dir).find((n) => n.endsWith(".jsonl")) ?? "";
  return readFileSync(join(dir, file));
}

/** Expected lines in the order of CASES: [name, unsigned, signed]. */
const PINNED: [string, string, string][] = [
  [
    "non-ASCII text",
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"nom":"Zoë 日本 😀","z":1}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"nom":"Zoë 日本 😀","z":1},"kid":"2a8abfa8","hmac":"5f674f75727488fbf2250a430f89998da45f789fb686fe6e9bb3dde826be4557"}\n',
  ],
  [
    "key needing escapes",
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a\\"b\\\\c\\nd\\u0001":1,"é":" "}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a\\"b\\\\c\\nd\\u0001":1,"é":" "},"kid":"2a8abfa8","hmac":"ce86e691c4b22e6b2f3a8f8e637511bc6d8f964a89375a471e54bc920249b805"}\n',
  ],
  [
    "nested details",
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a":[],"b":{"a":1.5,"z":[1,{"a":true,"y":null}]}}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.250Z","ts":1764000000.25,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a":[],"b":{"a":1.5,"z":[1,{"a":true,"y":null}]}},"kid":"2a8abfa8","hmac":"8d44186a125084dbec8d65b9fbfcd42ad88c211e98b31b3b235f4567edbb803e"}\n',
  ],
  [
    "integral timestamp",
    '{"v":1,"time":"2025-11-24T16:00:00.000Z","ts":1764000000.0,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a":1}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.000Z","ts":1764000000.0,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a":1},"kid":"2a8abfa8","hmac":"49f89ac439a6f1d38f33a0f926804cb49cdea6ccb91b9cd577fbf5b2c65794a4"}\n',
  ],
  [
    "fractional timestamp",
    '{"v":1,"time":"2025-11-24T16:00:00.123Z","ts":1764000000.123,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a":1}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.123Z","ts":1764000000.123,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a":1},"kid":"2a8abfa8","hmac":"1dbcbf1eb31ccf404225677a34024729cc68a38f3045d77e691606a2fbd89fa6"}\n',
  ],
  [
    "slow path: integer-like key, large and small numbers",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":"x","b":1152921504606846976,"c":1e-07,"d":0.1}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":"x","b":1152921504606846976,"c":1e-07,"d":0.1},"kid":"2a8abfa8","hmac":"715ac26181002039b30c8a739056038fe1f81da44b28afedc6b83750887b079e"}\n',
  ],
  [
    "slow path: Date, Map, Set, undefined, function, symbol, bigint, class, toJSON, typed array",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":1,"a":[null,null,null],"b":12,"d":"1970-01-01T00:00:00.000Z","m":{},"o":{"hits":1,"label":"é"},"r":{},"s":{},"t":{"a":2,"b":1},"x":{"0":1,"1":2}}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":1,"a":[null,null,null],"b":12,"d":"1970-01-01T00:00:00.000Z","m":{},"o":{"hits":1,"label":"é"},"r":{},"s":{},"t":{"a":2,"b":1},"x":{"0":1,"1":2}},"kid":"2a8abfa8","hmac":"9e5f7ba6e36764fd281a8d447671a589fe672c39967323e8214c71be04bf7479"}\n',
  ],
  [
    "slow path: negative zero, huge and tiny numbers",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":1,"big":1000000000000000000000,"e":1500000000000000078757140382806630373056702871662238732373781173267703686983362293679557062620671796065556665749325817265413784853040645863467188277180060474272580801389863705606745350692182135089053429852456199917621678558451461320111979114170213741868888183230085264257173504208294580298189100810240,"f":1234567890000000,"small":1e-07,"z":0}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":1,"big":1000000000000000000000,"e":1500000000000000078757140382806630373056702871662238732373781173267703686983362293679557062620671796065556665749325817265413784853040645863467188277180060474272580801389863705606745350692182135089053429852456199917621678558451461320111979114170213741868888183230085264257173504208294580298189100810240,"f":1234567890000000,"small":1e-07,"z":0},"kid":"2a8abfa8","hmac":"81a36b812c1228880666c438c9273714e9434257d5ac7b3cdac982330e3d4a4f"}\n',
  ],
  [
    "slow path: nesting beyond 16 levels",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":19,"n":{"5":18,"n":{"5":17,"n":{"5":16,"n":{"5":15,"n":{"5":14,"n":{"5":13,"n":{"5":12,"n":{"5":11,"n":{"5":10,"n":{"5":9,"n":{"5":8,"n":{"5":7,"n":{"5":6,"n":{"5":5,"n":{"5":4,"n":"[…]"}}}}}}}}}}}}}}}}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":19,"n":{"5":18,"n":{"5":17,"n":{"5":16,"n":{"5":15,"n":{"5":14,"n":{"5":13,"n":{"5":12,"n":{"5":11,"n":{"5":10,"n":{"5":9,"n":{"5":8,"n":{"5":7,"n":{"5":6,"n":{"5":5,"n":{"5":4,"n":"[…]"}}}}}}}}}}}}}}}},"kid":"2a8abfa8","hmac":"92d514e86672e5a3d7773bd204fcacf1a23a30a6e252c6ea17fcaed887edb3c1"}\n',
  ],
  [
    "lone surrogates in a value, a key and an array item",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"arr":["�x"],"k�":1,"s":"a�b"}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"arr":["�x"],"k�":1,"s":"a�b"},"kid":"2a8abfa8","hmac":"5135a65c8e5b90b5a6e482caa286a655ab0fef0e29101aaf444563cdffb48009"}\n',
  ],
  [
    "lone surrogate in a key on the slow path",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":"x","�k":1}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"5":"x","�k":1},"kid":"2a8abfa8","hmac":"017005614910899609749ea6aa58db9f15fdc15257654dcc5404c0e131127691"}\n',
  ],
  [
    "non-finite numbers in plain details",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"i":null,"n":null,"nested":{"m":null}}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"i":null,"n":null,"nested":{"m":null}},"kid":"2a8abfa8","hmac":"ea8cf99709955d1ab1fa1b938d2681ff300a72a3498a4806e8c09783f7eaa9fb"}\n',
  ],
  [
    "keys above the BMP and at U+FFEE",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a":3,"￮":1,"😀":2}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"a":3,"￮":1,"😀":2},"kid":"2a8abfa8","hmac":"5372dd5ac8b72db7bc247a236117327fe8849663e9e2d16a6bf18b5ba458ccb2"}\n',
  ],
  [
    "details larger than the line limit",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"_orig_len":5231,"_truncated":true,"summary":"{\\"n\\":1,\\"text\\":\\"ééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé"}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"_orig_len":5322,"_truncated":true,"summary":"{\\"n\\":1,\\"text\\":\\"ééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé"},"kid":"2a8abfa8","hmac":"ee6b511d221515d4edcc0bf8ed8b4e13f77589e4771b2db98fe1e81de3f76668"}\n',
  ],
  [
    "non-finite number inside a class instance",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"audit.event.lost","outcome":"unknown","user_id":7,"username":null,"ip":null,"details":{"action":"x.y","error":"valeur flottante hors JSON : NaN"}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"audit.event.lost","outcome":"unknown","user_id":7,"username":null,"ip":null,"details":{"action":"x.y","error":"valeur flottante hors JSON : NaN"},"kid":"2a8abfa8","hmac":"7f6a49302f53b16d4f0d3a0cf95d0d9a1ba3979d8a00212703a8a74db00746d7"}\n',
  ],
];

/** Pinned lines this version writes differently: the summary of an oversized line is the details as JSON (base: their Python repr), cut at the same 500 code points; base unsigned and signed lines, and why. */
const PINNED_CHANGED: [string, string, string, string][] = [
  [
    "details larger than the line limit",
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"_orig_len":5231,"_truncated":true,"summary":"{\'text\': \'éééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé"}}\n',
    '{"v":1,"time":"2025-11-24T16:00:00.500Z","ts":1764000000.5,"host":"host-1","service":"main","boot":"abababababababab","seq":1,"action":"x.y","outcome":"success","user_id":7,"username":"alice","ip":null,"details":{"_orig_len":5322,"_truncated":true,"summary":"{\'text\': \'éééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé"},"kid":"2a8abfa8","hmac":"bf20b9b49eb62b59934b34bc953597ea762fdff26d505dae26c7793623cb998b"}\n',
    "one spelling in the file: the line's own JSON",
  ],
];

describe("v1 audit lines, byte for byte", () => {
  it("changed pinned cases: 1, each still a pinned case", () => {
    expect(PINNED_CHANGED.map(([name]) => name)).toEqual(["details larger than the line limit"]);
    for (const [name] of PINNED_CHANGED) expect(PINNED.some(([n]) => n === name)).toBe(true);
  });

  for (const [index, [name, plain, signed]] of PINNED.entries()) {
    const pinCase = CASES[index];
    if (pinCase === undefined || pinCase.name !== name)
      throw new Error(`pinned case ${index} is out of order`);
    // The text of an `audit.event.lost` reason is diagnostic prose, not a contract: compare the line around it.
    const lost = name === "non-finite number inside a class instance";
    const normal = (line: string): string => (lost ? line.replace(/"error":"[^"]*"/, '"error":"E"') : line);
    it(`${name}: unsigned`, () => {
      expect(normal(written(pinCase.ts, pinCase.details, false).toString("utf8"))).toBe(normal(plain));
    });
    it(`${name}: signed`, () => {
      const line = written(pinCase.ts, pinCase.details, true);
      if (lost) {
        expect(normal(line.toString("utf8")).replace(/,"hmac":"[0-9a-f]{64}"/, "")).toBe(
          normal(signed).replace(/,"hmac":"[0-9a-f]{64}"/, ""),
        );
        return;
      }
      expect(line.toString("utf8")).toBe(signed);
      const body = signed.replace(/,"hmac":"[0-9a-f]{64}"\}\n$/, "}");
      const mac = createHmac("sha256", Buffer.from(KEY_TEXT.trim(), "utf8"))
        .update(body, "utf8")
        .digest("hex");
      expect(signed).toContain(`"hmac":"${mac}"`);
    });
  }

  it("lone surrogates reach the disk as U+FFFD (EF BF BD), never as an error", () => {
    const pinCase = CASES.find((c) => c.name.startsWith("lone surrogates in a value"));
    const line = written(pinCase?.ts ?? 0, pinCase?.details, false);
    expect(line.toString("hex")).toContain("226befbfbd223a31"); // "k<U+FFFD>":1
    expect(line.toString("hex")).toContain("2261efbfbd6222"); // "a<U+FFFD>b"
    expect(line.toString("hex")).toContain("5b22efbfbd7822"); // ["<U+FFFD>x"
    expect(line.includes(Buffer.from([0xed]))).toBe(false); // no CESU-style surrogate bytes
  });

  it("a non-finite number in a class instance writes an audit.event.lost line that names the action", () => {
    const pinCase = CASES.find((c) => c.name.startsWith("non-finite number inside"));
    const line = JSON.parse(written(pinCase?.ts ?? 0, pinCase?.details, false).toString("utf8")) as {
      action: string;
      outcome: string;
      username: null;
      details: { action: string; error: string };
    };
    expect(line).toMatchObject({ action: "audit.event.lost", outcome: "unknown", username: null });
    expect(line.details.action).toBe("x.y");
    expect(line.details.error).toContain("NaN");
  });
});
