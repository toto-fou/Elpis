// SPDX-License-Identifier: MIT
/** apps/core/src/cli/launcher-config-schema.ts — the keys of config.json the launcher reads before the app starts (listen address, HTTPS, local database, remote backup), read without loading the app configuration: a section or key of another form fails the read, and the question takes its fallback answer. */
import { z } from "zod";

const text = z.string({ error: "expected text" }).nullish();

const object = { error: "expected an object" };

/** Each question reads its own section only: a section another question reads, in any form, does not change its answer. */
const listenSchema = z.object({
  security: z
    .object(
      {
        listen: z.unknown().optional(),
        https: z.object({ enabled: z.unknown().optional() }, object).nullish(),
      },
      object,
    )
    .nullish(),
});
const databaseSchema = z.object({
  database: z.object({ backend: z.unknown().optional(), host: z.unknown().optional() }, object).nullish(),
});
const backupSchema = z.object({
  backup: z
    .object(
      { remote: z.object({ enabled: z.unknown().optional(), connector: text }, object).nullish() },
      object,
    )
    .nullish(),
});

function read<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new TypeError(
      `config.json ${issue?.path.map(String).join(".") ?? ""}: ${issue?.message ?? "unreadable"}`,
    );
  }
  return parsed.data;
}

/** `security` of config.json (listen address, HTTPS); throws when a part is not an object. */
export const readListenSettings = (raw: unknown) => read(listenSchema, raw).security;
/** `database` of config.json (backend and host as written: read with `textOrDefault` where the environment does not decide); throws when it is not an object. */
export const readDatabaseSettings = (raw: unknown) => read(databaseSchema, raw).database;
/** `backup.remote` of config.json (switch and connector); throws when a part is not an object or the connector is not text. */
export const readRemoteBackupSettings = (raw: unknown) => read(backupSchema, raw).backup?.remote;

/** A text key of config.json: absent, `null` and blank read as `fallback`; any other form that is not text throws. */
export function textOrDefault(v: unknown, fallback: string): string {
  if (v === undefined || v === null || v === "") return fallback;
  if (typeof v === "string") return v;
  throw new TypeError("config.json key: expected text");
}

const TRUE_WORDS = new Set(["1", "true", "yes", "oui", "o", "on"]);
const FALSE_WORDS = new Set(["0", "false", "no", "non", "n", "off"]);

/** A switch that opens something (remote backup): a boolean, 0 or 1, or a boolean word; anything else is off. */
export function isSwitchOn(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (v === 1) return true;
  if (typeof v !== "string") return false;
  const word = v.trim().toLowerCase();
  return TRUE_WORDS.has(word) && !FALSE_WORDS.has(word);
}

/** A switch that closes something (HTTPS: the app is then reached through its proxy): off only when absent, `null`, `false` or 0; any other form counts as on. */
export function isSwitchSet(v: unknown): boolean {
  return v !== undefined && v !== null && v !== false && v !== 0;
}
