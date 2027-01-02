// SPDX-License-Identifier: MIT
/** packages/auth/test/stored-settings-schema.test.ts — `users.settings_json` read through its schema: accepted forms and defaults per key, fail-closed keys, traces, and a seeded proof that the parse never throws. */
import { brancherJournal } from "@elpis/common";
import { APPROVAL_SENSITIVE_DEFAULTS } from "@elpis/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseStoredSettings, storedSettingsFromText } from "../src/stored-settings-schema";
import type { StoredSettings } from "../src/stored-settings-schema";

/** The keys the schema declares. */
const KEYS = [
  "memory_enabled",
  "agents_enabled",
  "live_shell_enabled",
  "web_step_screenshots",
  "enable_mcp",
  "routine_tool_enabled",
  "image_enabled",
  "image_tool_enabled",
  "jobs_wake",
  "voice_input_enabled",
  "voice_reply_enabled",
  "compression_enabled",
  "compression_threshold_pct",
  "compression_threshold_tokens",
  "compression_max_rounds",
  "system_prompt",
  "ui_lang",
  "network_profile_id",
  "forced_network_profile_id",
  "sandbox_quota_mb",
  "mcp_servers",
  "shared_mcp_visible",
  "custom_agents",
  "image_prefs",
  "tool_approvals",
  "approval_mode_default",
  "approval_custom_rules",
  "approval_sensitive_paths",
  "approval_sensitive_mode",
  "approval_always",
  "beta_features",
];

const warnings: string[] = [];
beforeEach(() => {
  warnings.length = 0;
  brancherJournal(() => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (m: unknown) => void warnings.push(String(m)),
    error: () => undefined,
  }));
});
afterEach(() => brancherJournal(null));

const read = (o: Record<string, unknown>): StoredSettings => parseStoredSettings(o).settings;
const fellBack = (o: Record<string, unknown>): string[] => parseStoredSettings(o).fallbacks;

/** [key, default, value an unreadable form gives (the default unless the key relaxes a protection)]. */
const FLAGS: [keyof StoredSettings, boolean, boolean][] = [
  ["memory_enabled", false, false],
  ["agents_enabled", false, false],
  ["live_shell_enabled", true, false],
  ["web_step_screenshots", false, false],
  ["enable_mcp", true, false],
  ["routine_tool_enabled", true, false],
  ["image_enabled", true, false],
  ["image_tool_enabled", true, false],
  ["jobs_wake", true, false],
  ["voice_input_enabled", false, false],
  ["voice_reply_enabled", false, false],
  ["compression_enabled", false, false],
];
/** Keys the previous readers read as off when they held `null`: `null` is not "unset" there. */
const NULL_IS_RESTRICTIVE: (keyof StoredSettings)[] = ["live_shell_enabled", "enable_mcp"];
const UNREADABLE_FLAGS: unknown[] = ["false", "true", "", "1", [], {}, 2, -1, 0.5, Number.NaN];

describe("boolean keys", () => {
  it.each(FLAGS)("%s: JSON booleans and 0/1 read, null and absent take the default", (key, dflt) => {
    expect(read({})[key]).toBe(dflt);
    if (NULL_IS_RESTRICTIVE.includes(key)) {
      expect(read({ [key]: null })[key]).toBe(false);
      expect(fellBack({ [key]: null })).toEqual([`${key}: expected a boolean; restrictive value used`]);
    } else {
      expect(read({ [key]: null })[key]).toBe(dflt);
      expect(fellBack({ [key]: null })).toEqual([]);
    }
    for (const [form, want] of [
      [true, true],
      [false, false],
      [1, true],
      [0, false],
    ] as const) {
      expect(read({ [key]: form })[key]).toBe(want);
      expect(fellBack({ [key]: form })).toEqual([]);
    }
  });

  it.each(FLAGS)("%s: any other form gives its fallback and is traced by key", (key, _dflt, fallback) => {
    for (const form of UNREADABLE_FLAGS) {
      const { settings, fallbacks } = parseStoredSettings({ [key]: form });
      expect(settings[key]).toBe(fallback);
      expect(fallbacks).toEqual([
        `${key}: expected a boolean; ${fallback === _dflt ? "default" : "restrictive value"} used`,
      ]);
    }
  });
});

describe("numbers, texts and opaque keys", () => {
  it("numbers: finite numbers read as stored, 0 by default", () => {
    for (const key of [
      "compression_threshold_pct",
      "compression_threshold_tokens",
      "compression_max_rounds",
    ] as const) {
      expect(read({})[key]).toBe(0);
      expect(read({ [key]: 50 })[key]).toBe(50);
      expect(read({ [key]: -3 })[key]).toBe(-3);
      expect(read({ [key]: 1.5 })[key]).toBe(1.5);
      expect(read({ [key]: null })[key]).toBe(0);
      for (const form of ["50", true, [], {}, Number.NaN, Infinity]) {
        expect(read({ [key]: form })[key]).toBe(0);
        expect(fellBack({ [key]: form })).toEqual([`${key}: expected a number; default used`]);
      }
    }
  });

  it("texts: text as stored, empty by default; the imposed profile fails closed to isolated", () => {
    for (const key of ["system_prompt", "network_profile_id", "forced_network_profile_id"] as const) {
      expect(read({})[key]).toBe("");
      expect(read({ [key]: " x " })[key]).toBe(" x ");
      expect(read({ [key]: null })[key]).toBe(key === "forced_network_profile_id" ? "isolated" : "");
    }
    expect(read({ system_prompt: 5 }).system_prompt).toBe("");
    expect(read({ network_profile_id: true }).network_profile_id).toBe("");
    expect(read({ forced_network_profile_id: 5 }).forced_network_profile_id).toBe("isolated");
    expect(fellBack({ forced_network_profile_id: ["a"] })).toEqual([
      "forced_network_profile_id: expected text; restrictive value used",
    ]);
  });

  it("sandbox_quota_mb: a number, null when unset (the reader knows the instance default)", () => {
    expect(read({}).sandbox_quota_mb).toBeNull();
    expect(read({ sandbox_quota_mb: null }).sandbox_quota_mb).toBeNull();
    expect(read({ sandbox_quota_mb: 2048 }).sandbox_quota_mb).toBe(2048);
    expect(read({ sandbox_quota_mb: "2048" }).sandbox_quota_mb).toBeNull();
    expect(fellBack({ sandbox_quota_mb: "2048" })).toEqual([
      "sandbox_quota_mb: expected a number; default used",
    ]);
  });

  it("opaque keys are forwarded as stored; lists default to empty", () => {
    expect(read({}).mcp_servers).toEqual([]);
    expect(read({}).shared_mcp_visible).toEqual([]);
    expect(read({}).custom_agents).toEqual([]);
    expect(read({}).image_prefs).toBeUndefined();
    const servers = [{ id: "a", n: 1 }];
    expect(read({ mcp_servers: servers }).mcp_servers).toEqual(servers);
    expect(read({ mcp_servers: "x" }).mcp_servers).toBe("x");
    expect(read({ mcp_servers: null }).mcp_servers).toEqual([]);
    expect(read({ image_prefs: { n: 2 } }).image_prefs).toEqual({ n: 2 });
  });

  it("approvals: Ask by default, the choices of the account as the contract reads them", () => {
    expect(read({})).toMatchObject({
      tool_approvals: {},
      approval_mode_default: "standard",
      approval_custom_rules: [],
      approval_sensitive_paths: APPROVAL_SENSITIVE_DEFAULTS,
      approval_sensitive_mode: "ask",
      approval_always: [],
    });
    const chosen = {
      tool_approvals: { git_push: "deny" },
      approval_mode_default: "step",
      approval_custom_rules: [{ kind: "type", type: "delete", action: "deny" }],
      approval_sensitive_paths: [],
      approval_sensitive_mode: "deny",
      approval_always: ["network_lan:nas.lan"],
    };
    expect(read(chosen)).toMatchObject(chosen);
    const unreadable = Object.fromEntries(Object.keys(chosen).map((k) => [k, "sometimes"]));
    expect(read(unreadable)).toEqual(read({}));
    expect(fellBack(unreadable)).toHaveLength(6);
  });

  it("a choice of the approval rules that does not read is left out, the others hold", () => {
    const stored = { tool_approvals: { git_push: "deny", network_lan: "sometimes", gone: "ask" } };
    expect(read(stored).tool_approvals).toEqual({ git_push: "deny" });
    expect(fellBack(stored)).toEqual([]);
    expect(warnings.join("\n")).toContain("approval rules");
  });

  it("an own approval rule that does not read is left out, the others hold; the trace gives its place, not its text", () => {
    const deny = { kind: "command", pattern: "rm *", action: "deny" };
    const rules = [{ kind: "command", pattern: "secret-looking-value", action: "allow" }, null, deny];
    expect(read({ approval_custom_rules: rules }).approval_custom_rules).toEqual([deny]);
    expect(fellBack({ approval_custom_rules: rules })).toEqual([]);
    expect(warnings.join("\n")).toContain("own approval rules");
    expect(warnings.join("\n")).not.toContain("secret-looking-value");
  });

  it("keys no reader uses are not part of the parsed settings", () => {
    const { settings } = parseStoredSettings({ dark_mode: true, old_key: 1, skin: "x" });
    expect(Object.keys(settings).every((k) => KEYS.includes(k))).toBe(true);
    for (const key of ["dark_mode", "old_key", "skin"]) expect(settings).not.toHaveProperty(key);
  });

  it("anything but an object reads as no settings, without a fallback", () => {
    for (const raw of [null, [], "x", 5, true, undefined]) {
      const { settings, fallbacks } = parseStoredSettings(raw);
      expect(settings).toEqual(parseStoredSettings({}).settings);
      expect(fallbacks).toEqual([]);
    }
  });

  it("own __proto__ and constructor keys are inert", () => {
    const raw = JSON.parse(
      '{"__proto__": {"memory_enabled": true}, "constructor": 1, "memory_enabled": 0}',
    ) as Record<string, unknown>;
    expect(Object.hasOwn(raw, "__proto__")).toBe(true);
    const { settings, fallbacks } = parseStoredSettings(raw);
    expect(settings.memory_enabled).toBe(false);
    expect(fallbacks).toEqual([]);
    expect(Object.getPrototypeOf(settings)).toBe(Object.prototype);
  });
});

describe("storedSettingsFromText", () => {
  it("decodes plain numbers: 1.0 reads as 1 and a flag stored as 1.0 is on", () => {
    expect(
      storedSettingsFromText('{"memory_enabled": 1.0, "compression_threshold_pct": 50.0}', 1).memory_enabled,
    ).toBe(true);
    expect(storedSettingsFromText('{"compression_threshold_pct": 50.0}', 1).compression_threshold_pct).toBe(
      50,
    );
  });

  it("a bare NaN or Infinity from the Python era reads as unset: the default, no trace", () => {
    const s = storedSettingsFromText(
      '{"compression_threshold_pct": NaN, "sandbox_quota_mb": Infinity, "jobs_wake": NaN}',
      2,
    );
    expect([s.compression_threshold_pct, s.sandbox_quota_mb, s.jobs_wake]).toEqual([0, null, true]);
    expect(warnings).toEqual([]);
  });

  it("empty and missing texts give the defaults silently; corrupt text and JSON that is not an object give the restrictive values and call back", () => {
    let corrupt = 0;
    const defaults = parseStoredSettings({}).settings;
    for (const text of [undefined, null, ""])
      expect(storedSettingsFromText(text, 3, () => corrupt++)).toEqual(defaults);
    expect(corrupt).toBe(0);
    for (const text of ["pas du json", "[]", "null", '"x"', "5"])
      expect(
        storedSettingsFromText(text, 3, () => corrupt++),
        text,
      ).toEqual({
        ...defaults,
        live_shell_enabled: false,
        enable_mcp: false,
        routine_tool_enabled: false,
        image_enabled: false,
        image_tool_enabled: false,
        jobs_wake: false,
        forced_network_profile_id: "isolated",
      });
    expect(corrupt).toBe(5);
  });

  it("a key that keeps failing is reported once, by key and never its value; again after a good read", () => {
    const bad = '{"enable_mcp": "secret-looking-value"}';
    storedSettingsFromText(bad, 7);
    storedSettingsFromText(bad, 7);
    expect(warnings).toEqual([
      "settings_json uid=7 › enable_mcp: expected a boolean; restrictive value used",
    ]);
    storedSettingsFromText(bad, 8);
    expect(warnings).toHaveLength(2);
    storedSettingsFromText("{}", 7);
    storedSettingsFromText(bad, 7);
    expect(warnings).toHaveLength(3);
    expect(warnings.join("\n")).not.toContain("secret-looking-value");
  });
});

/** Seeded generator (mulberry32): same values on every run. */
function generator(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SCALARS: readonly unknown[] = [
  true, false, 0, 1, -1, 12, 1.5, 2 ** 53, 1e308, Number.NaN, Infinity, -Infinity, "", "0", "false", "x", null, [], {},
]; // prettier-ignore

function setOwn(o: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

function snapshot(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(snapshot);
  if (typeof v === "object" && v !== null) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) setOwn(o, k, snapshot(x));
    return o;
  }
  return v;
}

describe("proof: 10,000 arbitrary objects", () => {
  it("never throws, never mutates its input, and the result satisfies the schema", () => {
    const next = generator(20260527);
    const keys = [...KEYS, "__proto__", "constructor", "old_key"];
    for (let i = 0; i < 10_000; i++) {
      const raw: Record<string, unknown> = {};
      for (const key of keys)
        if (next() < 0.5) setOwn(raw, key, SCALARS[Math.floor(next() * SCALARS.length)]);
      const before = snapshot(raw);
      const { settings, fallbacks } = parseStoredSettings(raw);
      expect(snapshot(raw)).toEqual(before);
      expect(parseStoredSettings(settings)).toEqual({ settings, fallbacks: [] });
      for (const line of fallbacks)
        expect(line).toMatch(/^[a-z_]+: [\w |":,-]+; (default|restrictive value) used$/u);
    }
  });
});
