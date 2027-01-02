// SPDX-License-Identifier: MIT
/** apps/toolhost/src/callback-schema.ts — what the core answers on `/api/internal/*`, one schema per reply the host reads: a reply that does not fit is refused as a whole (the caller treats the core as unreachable) and a list of independent items is read item by item. */
import { z } from "zod";

/** `GET /api/internal/sandbox/quota`: `quota_mb` is the number of megabytes of the account, 0 without limit. */
export const quotaReplySchema = z.object({ quota_mb: z.number().nullish() });

/** The account of `/api/internal/identity`: the id and the name the core stores. */
export const accountReplySchema = z.object({ user_id: z.number().int(), username: z.string() });

/** `POST /api/internal/tokens/introspect`: the account a tool token belongs to, its kind and the families it opens. */
export const introspectReplySchema = accountReplySchema.extend({
  kind: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  families: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
});

/** `POST /api/internal/network/approval`: whether the connection may open. */
export const approvalReplySchema = z.object({ approved: z.boolean() });

/** `GET /api/internal/identity`: the account, its network profile, whether it is a full administrator, the machines it drives (`*`: all) and whether it sees Office files. */
export const identityReplySchema = accountReplySchema.extend({
  network_profile_id: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  /** Connections of its sandbox the core has to be asked about; absent: all. */
  connections_asked: z.enum(["none", "local", "all"]).optional(),
  is_admin: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  machines: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  office_preview: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
});

/** One Git account scope of `/api/internal/git/connector-hosts` (read item by item): without its path or its case, it would cover more than the account. */
export const connectorScopeSchema = z.object({
  host: z.string().min(1),
  path: z.string(),
  exact: z.boolean(),
});

export const connectorScopesReplySchema = z.object({ scopes: z.array(z.unknown()) });

/** `POST /api/internal/git/credential`: whether the credential typed at a clone was saved, and the connector that holds it. */
export const savedCredentialReplySchema = z.object({
  saved: z.boolean(),
  connector_id: z.number().int().nullish(),
});

/** `POST /api/internal/git/legacy-credentials`: connectors created, and how many hosts were refused (absent when none). */
export const legacyImportReplySchema = z.object({
  created: z.number().int(),
  refused: z.number().int().nonnegative().nullish(),
});

/** `POST /api/internal/git/pr`: the outcome is read as text (a newer core may name one this build does not know), the rest of the issue is forwarded as it came. */
export const pullRequestReplySchema = z.object({ result: z.looseObject({ outcome: z.string() }) });

/** The value of a secret the core resolved; an unknown `tls` reads as the strict mode. */
const tlsMode = z
  .string()
  .nullish()
  .transform((v) => (v === "insecure" ? ("insecure" as const) : ("strict" as const)));

export const resolvedSecretReplySchema = z.object({
  name: z.string(),
  username: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  secret: z.string().min(1),
  tls: tlsMode,
});

export const secretsListReplySchema = z.object({ secrets: z.array(z.unknown()) });

/** A secret attached to a conversation that covers an origin (read item by item; no value). */
export const applicableSecretSchema = z.object({
  name: z.string(),
  kind: z.enum(["web-login", "http-auth"]).default("web-login"),
  username: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  origins: z.array(z.string()).default([]),
  tls: tlsMode,
  subagents: z.boolean().default(false),
});

export const tripwireReplySchema = z.object({ ok: z.literal(true), detached: z.boolean().default(false) });

export const axImportReplySchema = z.object({ results: z.array(z.unknown()) });

/** One line of the AX import report; a line that does not read counts as failed. */
export const axImportLineSchema = z.object({
  status: z
    .string()
    .nullish()
    .transform((v) => v ?? "failed"),
  reason: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  name: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
});
