// SPDX-License-Identifier: MIT
/** apps/core/src/admin/executors-body-schema.ts — the `executors` object of `POST /api/admin/executors`, read once per profile and for the sandbox limits: a malformed field is a 400 that names it. */
import { HttpError, integerFromText } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

const LIST_OF_TEXTS = { error: "doit être une liste de textes" };

/** Text or nothing (`null` and absent read as empty), trimmed. */
const text = z
  .string({ error: "doit être du texte" })
  .nullish()
  .transform((v) => (v ?? "").trim());

/** A list of texts or nothing; the items are trimmed and blank ones dropped. */
const textList = z
  .array(z.string({ error: "doit être une liste de textes" }), LIST_OF_TEXTS)
  .nullish()
  .transform((items) => (items ?? []).map((x) => x.trim()).filter((x) => x !== ""));

/** A protection flag: a JSON boolean or 0 as written, `null` and absent are off; any other form is on, never wider than the box ticked. */
const flag = z
  .unknown()
  .optional()
  .transform((v) => v !== undefined && v !== null && v !== false && v !== 0);

/** The two fields that decide whether a profile entry is read at all (an entry without id or name is skipped). */
const profileHeadSchema = z.object({ id: text, name: text });

const profileSchema = z.object({
  mode: z.unknown().optional(),
  description: text,
  ips: textList,
  domains: textList,
  dns: textList,
  ports: z.array(z.unknown(), { error: "doit être une liste" }).nullish(),
  block_metadata: flag,
  block_lan: flag,
  block_host: flag,
  git_access: z.unknown().optional(),
  git_servers: z
    .array(z.string({ error: "doit être une liste de textes" }), { error: "doit être une liste" })
    .nullish()
    .transform((items) => (items ?? []).map((x) => x.trim()).filter((x) => x !== "")),
});

export type ProfileHead = z.infer<typeof profileHeadSchema>;
export type ProfileBody = z.infer<typeof profileSchema>;

function refusal(prefix: string, error: z.ZodError): HttpError {
  const issue = error.issues[0];
  const path = (issue?.path ?? []).filter((p) => typeof p === "string").join(".");
  return new HttpError(400, `${prefix}${path === "" ? "" : `${path} `}${issue?.message ?? "invalide"}`);
}

/** The profile entries of the body: `null` and absent are none; anything but a list is refused. */
export function readProfileEntries(executors: Dict): unknown[] {
  const parsed = z
    .array(z.unknown(), { error: "doit être une liste" })
    .nullish()
    .safeParse(executors["network_profiles"]);
  if (!parsed.success) throw refusal("network_profiles ", parsed.error);
  return parsed.data ?? [];
}

export function readProfileHead(entry: Dict, index: number): ProfileHead {
  const parsed = profileHeadSchema.safeParse(entry);
  if (!parsed.success) throw refusal(`network_profiles[${String(index)}] : `, parsed.error);
  return parsed.data;
}

export function readProfileBody(profileId: string, entry: Dict): ProfileBody {
  const parsed = profileSchema.safeParse(entry);
  if (!parsed.success) throw refusal(`Profil ${JSON.stringify(profileId)} : `, parsed.error);
  return parsed.data;
}

/** A whole number as a number or as integer text; anything else is `undefined`. */
export function wholeNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : undefined;
  return typeof v === "string" ? integerFromText(v) : undefined;
}

/** A whole number (a number or integer text); absent is the fallback; anything else is refused. */
const wholeOr = (fallback: number) =>
  z
    .unknown()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return fallback;
      const n = wholeNumber(v);
      if (n === undefined) ctx.addIssue({ code: "custom", message: "doit être un entier" });
      return n ?? fallback;
    });

const DEFAULT_LIMITS = { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 };

const settingsSchema = z.object({
  limits: z
    .object(
      {
        memory_mb: wholeOr(DEFAULT_LIMITS.memory_mb),
        cpu_quota_pct: wholeOr(DEFAULT_LIMITS.cpu_quota_pct),
        pids_max: wholeOr(DEFAULT_LIMITS.pids_max),
        timeout_s: wholeOr(DEFAULT_LIMITS.timeout_s),
      },
      { error: "doit être un objet" },
    )
    .nullish(),
  force_user_docker: flag,
  idle_kill_hours: wholeOr(24),
});

export type ExecutorSettings = z.infer<typeof settingsSchema> & { limits: typeof DEFAULT_LIMITS };

/** Sandbox limits, the forced per-user Docker flag and the idle hours of the body; a malformed number is a 400 that names it. */
export function readExecutorSettings(executors: Dict): ExecutorSettings {
  const parsed = settingsSchema.safeParse(executors);
  if (!parsed.success) throw refusal("", parsed.error);
  return { ...parsed.data, limits: parsed.data.limits ?? DEFAULT_LIMITS };
}
