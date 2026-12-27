// SPDX-License-Identifier: MIT
/** apps/core/src/cli/launcher-config-schema.ts — the keys of config.json the launcher reads before the app starts (listen address, HTTPS, local database, remote backup), read without loading the app configuration: a section or key of another form fails the read, and the question takes its fallback answer. */
import { journalDe } from "@elpis/common";
import { z } from "zod";

const text = z.string({ error: "expected text" }).nullish();

const object = { error: "expected an object" };

/** Each question reads its own section only: a section another question reads, in any form, does not change its answer. */
const listenSchema = z.object({
  security: z
    .object(
      {
        listen: z.unknown().optional(),
        https: z
          .object({ enabled: z.unknown().optional(), preview_port: z.unknown().optional() }, object)
          .nullish(),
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

/** The boolean word `v` spells (trimmed, any case), or `undefined`. */
function booleanWord(v: unknown): boolean | undefined {
  if (typeof v !== "string") return undefined;
  const word = v.trim().toLowerCase();
  return TRUE_WORDS.has(word) ? true : FALSE_WORDS.has(word) ? false : undefined;
}

/** Warns that the switch `key` is written in a form the console never writes, naming the key and the side it reads as, never the value. */
function warnOddSwitch(key: string, on: boolean): void {
  journalDe("launcher").warn(`config.json › ${key}: unexpected form, read as ${on ? "on" : "off"}`);
}

/** A switch that opens something (remote backup): a boolean, 0 or 1, or a boolean word; anything else is off, with a warning naming `key`. */
export function isSwitchOn(v: unknown, key: string): boolean {
  if (typeof v === "boolean") return v;
  if (v === undefined || v === null || v === 0 || v === 1) return v === 1;
  const word = booleanWord(v);
  if (word === undefined) warnOddSwitch(key, false);
  return word === true;
}

/** A switch that closes something (HTTPS: the app is then reached through its proxy): off only when absent, `null`, `false` or 0; any other form counts as on, with a warning naming `key` unless it is `true`, 1 or a true word. */
export function isSwitchSet(v: unknown, key: string): boolean {
  if (v === undefined || v === null || v === false || v === 0) return false;
  if (v !== true && v !== 1 && booleanWord(v) !== true) warnOddSwitch(key, true);
  return true;
}
