// SPDX-License-Identifier: MIT
/** apps/core/test/admin/body-schemas-proof.test.ts — the readers of the executors body, the voice form and the launcher's config.json sections give a typed value or exactly their declared refusal on 10,000 arbitrary values, and never change their input. */
import { isDeepStrictEqual } from "node:util";

import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import {
  readExecutorSettings,
  readProfileBody,
  readProfileEntries,
  readProfileHead,
} from "../../src/admin/executors-body-schema";
import { readVoiceSection } from "../../src/admin/voice-form-schema";
import {
  readDatabaseSettings,
  readListenSettings,
  readRemoteBackupSettings,
} from "../../src/cli/launcher-config-schema";

/** Seeded generator (mulberry32) of JSON-like values, deeper levels getting smaller. */
function generator(seed: number): (depth?: number) => unknown {
  let a = seed;
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const scalars: unknown[] = [
    null,
    true,
    false,
    0,
    1,
    -1,
    2.5,
    80,
    "",
    " ",
    "x",
    " 12 ",
    "false",
    "list",
    1e21,
    "٣",
  ];
  const keys = [
    "id",
    "name",
    "mode",
    "ips",
    "ports",
    "domains",
    "dns",
    "limits",
    "memory_mb",
    "model",
    "verify",
    "timeout_sec",
    "enabled",
    "security",
    "https",
    "listen",
    "backup",
    "remote",
    "database",
    "backend",
    "host",
    "connector",
    "git_servers",
    "git_access",
    "__proto__",
  ];
  const make = (depth = 0): unknown => {
    const r = next();
    if (depth > 3 || r < 0.45) return scalars[Math.floor(next() * scalars.length)];
    if (r < 0.7) return Array.from({ length: Math.floor(next() * 4) }, () => make(depth + 1));
    const o: Dict = {};
    for (let i = Math.floor(next() * 5); i > 0; i--)
      Object.defineProperty(o, keys[Math.floor(next() * keys.length)] ?? "id", {
        value: make(depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    return o;
  };
  return make;
}

const isDict = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);

describe("readers of unknown input", () => {
  const cases: [string, (raw: Dict) => unknown, new (...a: never[]) => Error][] = [
    ["profile entries", (raw) => readProfileEntries(raw), HttpError],
    ["profile head", (raw) => readProfileHead(raw, 0), HttpError],
    ["profile body", (raw) => readProfileBody("p", raw), HttpError],
    ["executor settings", (raw) => readExecutorSettings(raw), HttpError],
    ["voice section", (raw) => readVoiceSection("stt", raw), HttpError],
    ["listen settings", (raw) => readListenSettings(raw), TypeError],
    ["database settings", (raw) => readDatabaseSettings(raw), TypeError],
    ["remote backup settings", (raw) => readRemoteBackupSettings(raw), TypeError],
  ];
  it.each(cases)(
    "%s: a value or the declared refusal, input untouched (10,000 values)",
    (_name, read, refusal) => {
      const make = generator(20261205);
      let readable = 0;
      for (let i = 0; i < 10_000; i++) {
        const raw = make();
        if (!isDict(raw)) continue;
        const before = structuredClone(raw);
        try {
          read(raw);
          readable++;
        } catch (e) {
          expect(e instanceof refusal, String(e)).toBe(true);
        }
        expect(isDeepStrictEqual(raw, before)).toBe(true);
      }
      expect(readable).toBeGreaterThan(0);
    },
  );
});
