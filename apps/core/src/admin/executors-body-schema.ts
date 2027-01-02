// SPDX-License-Identifier: MIT
/** apps/core/src/admin/executors-body-schema.ts — the `executors` object of `POST /api/admin/executors`, read once per group and per profile and for the sandbox limits: a malformed field is a 400 that names it. */
import { HttpError, integerFromText } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

const LIST_OF_TEXTS = { error: "must be a list of texts" };

/** Text or nothing (`null` and absent read as empty), trimmed. */
const text = z
  .string({ error: "must be text" })
  .nullish()
  .transform((v) => (v ?? "").trim());

/** A list of texts or nothing; the items are trimmed and blank ones dropped. */
const textList = z
  .array(z.string({ error: "must be a list of texts" }), LIST_OF_TEXTS)
  .nullish()
  .transform((items) => (items ?? []).map((x) => x.trim()).filter((x) => x !== ""));

/** A flag: a JSON boolean or 0 as written, `null` and absent are `unset`; any other form is on, never wider than the box ticked. */
const flag = (unset: boolean) =>
  z
    .unknown()
    .optional()
    .transform((v) => (v ?? unset) !== false && v !== 0);

/** The two fields that decide whether a profile entry is read at all (an entry without id or name is skipped). */
const profileHeadSchema = z.object({ id: text, name: text });

const groupSchema = z.object(
  { id: text, name: text, addresses: textList },
  { error: "must be a list of objects" },
);

const profileSchema = z.object({
  mode: z.unknown().optional(),
  description: text,
  groups: textList,
  dns: textList,
  ports: z.array(z.unknown(), { error: "must be a list" }).nullish(),
  block_metadata: flag(true),
  block_lan: flag(true),
  block_host: flag(true),
  git_access: z.unknown().optional(),
  git_servers: z
    .array(z.string({ error: "must be a list of texts" }), { error: "must be a list" })
    .nullish()
    .transform((items) => (items ?? []).map((x) => x.trim()).filter((x) => x !== "")),
});

type GroupBody = z.infer<typeof groupSchema>;
type ProfileHead = z.infer<typeof profileHeadSchema>;
export type ProfileBody = z.infer<typeof profileSchema>;

function refusal(prefix: string, error: z.ZodError): HttpError {
  const issue = error.issues[0];
  const path = (issue?.path ?? []).filter((p) => typeof p === "string").join(".");
  return new HttpError(400, `${prefix}${path === "" ? "" : `${path} `}${issue?.message ?? "invalid"}`);
}

/** The groups of the body, `null` when it does not name them; anything but a list of groups is refused. */
export function readGroups(executors: Dict): GroupBody[] | null {
  const parsed = z
    .array(groupSchema, { error: "must be a list" })
    .nullish()
    .safeParse(executors["network_groups"]);
  if (!parsed.success) throw refusal("network_groups ", parsed.error);
  return parsed.data ?? null;
}

/** The profile entries of the body: `null` and absent are none; anything but a list is refused. */
export function readProfileEntries(executors: Dict): unknown[] {
  const parsed = z
    .array(z.unknown(), { error: "must be a list" })
    .nullish()
    .safeParse(executors["network_profiles"]);
  if (!parsed.success) throw refusal("network_profiles ", parsed.error);
  return parsed.data ?? [];
}

export function readProfileHead(entry: Dict, index: number): ProfileHead {
  const parsed = profileHeadSchema.safeParse(entry);
  if (!parsed.success) throw refusal(`network_profiles[${String(index)}]: `, parsed.error);
  return parsed.data;
}

export function readProfileBody(profileId: string, entry: Dict): ProfileBody {
  const parsed = profileSchema.safeParse(entry);
  if (!parsed.success) throw refusal(`Profile ${JSON.stringify(profileId)}: `, parsed.error);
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
      if (n === undefined) ctx.addIssue({ code: "custom", message: "must be an integer" });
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
      { error: "must be an object" },
    )
    .nullish(),
  force_user_docker: flag(false),
  idle_kill_hours: wholeOr(24),
});

type ExecutorSettings = z.infer<typeof settingsSchema> & { limits: typeof DEFAULT_LIMITS };

/** Sandbox limits, the forced per-user Docker flag and the idle hours of the body; a malformed number is a 400 that names it. */
export function readExecutorSettings(executors: Dict): ExecutorSettings {
  const parsed = settingsSchema.safeParse(executors);
  if (!parsed.success) throw refusal("", parsed.error);
  return { ...parsed.data, limits: parsed.data.limits ?? DEFAULT_LIMITS };
}
