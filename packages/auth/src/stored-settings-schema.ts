// SPDX-License-Identifier: MIT
/** packages/auth/src/stored-settings-schema.ts — `users.settings_json` read through one schema: the forms each key the server reads accepts, its default, and the value an unreadable protection key falls back to. */
import { estDict, journalDe, parseStoredJson, readEach } from "@elpis/common";
import {
  APPROVAL_SENSITIVE_DEFAULTS,
  approvalChatModeSchema,
  approvalCustomRuleSchema,
  approvalModeSchema,
  approvalRulesSchema,
  approvalSensitivePathsSchema,
} from "@elpis/contracts";
import { z } from "zod";

/** `null` reads as unset: the key takes its default, without a trace. */
const unsetWhenNull = (v: unknown): unknown => (v === null ? undefined : v);

/** A JSON boolean, or the 0 and 1 the PUT can store for the boolean keys it does not coerce. */
const BOOLEAN_FORMS = z.union([z.boolean(), z.literal([0, 1]).transform((n) => n === 1)], {
  error: "expected a boolean",
});

function flag(fallback: boolean) {
  return z.preprocess(unsetWhenNull, BOOLEAN_FORMS.default(fallback));
}

/** A protection holding `null` is not "unset": it does not parse here, so it takes its restrictive value (off). */
function protectionFlag(fallback: boolean) {
  return BOOLEAN_FORMS.default(fallback);
}

/** Finite number: the stored forms `NaN` and `Infinity` written by earlier versions never reach the schema as numbers. */
function number(fallback: number) {
  return z.preprocess(unsetWhenNull, z.number({ error: "expected a number" }).default(fallback));
}

function text(fallback: string) {
  return z.preprocess(unsetWhenNull, z.string({ error: "expected text" }).default(fallback));
}

/** A value other lots own (a list of servers, of agents, a preference object): forwarded as stored, `fallback` when unset. */
function opaque(fallback?: unknown[]) {
  return z.preprocess(
    unsetWhenNull,
    fallback === undefined ? z.unknown().optional() : z.unknown().default(fallback),
  );
}

/** Keys that relax a protection: an unreadable value gives this restrictive value instead of the default. */
const RESTRICTIVE = {
  live_shell_enabled: false,
  enable_mcp: false,
  routine_tool_enabled: false,
  image_enabled: false,
  image_tool_enabled: false,
  jobs_wake: false,
  forced_network_profile_id: "isolated",
} as const;

const storedSettingsSchema = z.object({
  memory_enabled: flag(false),
  agents_enabled: flag(false),
  live_shell_enabled: protectionFlag(true),
  web_step_screenshots: flag(false),
  enable_mcp: protectionFlag(true),
  routine_tool_enabled: flag(true),
  image_enabled: flag(true),
  image_tool_enabled: flag(true),
  jobs_wake: flag(true),
  voice_input_enabled: flag(false),
  voice_reply_enabled: flag(false),
  compression_enabled: flag(false),
  compression_threshold_pct: number(0),
  compression_threshold_tokens: number(0),
  compression_max_rounds: number(0),
  system_prompt: text(""),
  /** Interface language the account chose; `""` follows the instance. */
  ui_lang: text(""),
  network_profile_id: text(""),
  /** Profile the administrator imposes; `""` imposes none. */
  forced_network_profile_id: z.string({ error: "expected text" }).default(""),
  /** Sandbox quota of the account in MiB; `null` takes the instance default, which the reader knows. */
  sandbox_quota_mb: z.preprocess(
    unsetWhenNull,
    z.number({ error: "expected a number" }).nullable().default(null),
  ),
  mcp_servers: opaque([]),
  shared_mcp_visible: opaque([]),
  custom_agents: opaque([]),
  image_prefs: opaque(),
  /** A choice that does not read is left out: the others, Deny among them, still hold. */
  tool_approvals: z.preprocess((v) => {
    if (!estDict(v)) return unsetWhenNull(v);
    const choices = Object.entries(v).map(([rule, mode]) => ({ [rule]: mode }));
    return Object.assign({}, ...readEach(approvalRulesSchema, choices, "[users] approval rules")) as unknown;
  }, approvalRulesSchema.default({})),
  approval_mode_default: z.preprocess(unsetWhenNull, approvalChatModeSchema.default("standard")),
  /** A rule that does not read is left out: the others, Deny among them, still hold. */
  approval_custom_rules: z.preprocess(
    (v) =>
      Array.isArray(v) ? readEach(approvalCustomRuleSchema, v, "[users] own approval rules") : (v ?? []),
    z.array(approvalCustomRuleSchema),
  ),
  approval_sensitive_paths: z.preprocess(
    unsetWhenNull,
    approvalSensitivePathsSchema.default([...APPROVAL_SENSITIVE_DEFAULTS]),
  ),
  approval_sensitive_mode: z.preprocess(unsetWhenNull, approvalModeSchema.default("ask")),
  approval_always: z.preprocess(unsetWhenNull, z.array(z.string()).default([])),
  beta_features: opaque(),
});

export type StoredSettings = z.infer<typeof storedSettingsSchema>;

const isRestrictive = (key: string): key is keyof typeof RESTRICTIVE => Object.hasOwn(RESTRICTIVE, key);

/** Settings of a decoded `settings_json`, key by key: an unreadable key takes its default (its restrictive value on a protection) and is listed in `fallbacks` with its reason; anything but an object reads as no settings. */
export function parseStoredSettings(raw: unknown): { settings: StoredSettings; fallbacks: string[] } {
  const input: Record<string, unknown> = estDict(raw) ? { ...raw } : {};
  const first = storedSettingsSchema.safeParse(input);
  if (first.success) return { settings: first.data, fallbacks: [] };
  const fallbacks: string[] = [];
  for (const issue of first.error.issues) {
    const key = issue.path[0];
    if (typeof key !== "string") continue;
    const restrictive = isRestrictive(key);
    fallbacks.push(`${key}: ${issue.message}; ${restrictive ? "restrictive value" : "default"} used`);
    input[key] = restrictive ? RESTRICTIVE[key] : null;
  }
  const second = storedSettingsSchema.safeParse(input);
  if (second.success) return { settings: second.data, fallbacks };
  throw new Error(
    `[users] settings schema: ${second.error.issues[0]?.path.join(".")} still fails after its fallback`,
  );
}

/** Lines already reported for an account: a key that keeps failing is reported once, again if it fails anew after a good read. */
const failing = new Map<number, ReadonlySet<string>>();

/** The stored settings document as plain JSON values (a bare NaN or Infinity written by earlier versions reads as null); a text that is not a JSON object gives the restrictive values, which the next save writes, and calls `onCorrupt`. */
export function reglagesDepuis(text: unknown, onCorrupt?: () => void): Record<string, unknown> {
  if (typeof text !== "string" || !text) return {};
  let decoded: unknown = null;
  try {
    decoded = parseStoredJson(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  if (estDict(decoded)) return decoded;
  onCorrupt?.();
  return { ...RESTRICTIVE };
}

/** Settings of a stored column text; an unreadable key is reported once while it keeps failing (the key and why, never the value). */
export function storedSettingsFromText(text: unknown, uid: number, onCorrupt?: () => void): StoredSettings {
  const { settings, fallbacks } = parseStoredSettings(reglagesDepuis(text, onCorrupt));
  const lines = new Set(fallbacks.map((f) => `settings_json uid=${uid} › ${f}`));
  const before = failing.get(uid);
  for (const line of lines) if (before?.has(line) !== true) journalDe("users").warn(line);
  if (lines.size > 0) failing.set(uid, lines);
  else failing.delete(uid);
  return settings;
}
