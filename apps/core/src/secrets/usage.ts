// SPDX-License-Identifier: MIT
/** apps/core/src/secrets/usage.ts — `lireSecretPourUsage`: secret of a chosen owner picked by name or by target (origin, host, connector, server), checked (kind, attachment to the conversation, state, scope), decrypted, counted and logged; `secretsApplicables`: the same checks without value, to open a session for a secret. */
import { pathCovers, typedPath } from "@elpis/common/repo-url";
import type { GenreSecret, PolitiqueSecret, SecretApplicable } from "@elpis/contracts";
import type { Base, Executeur } from "@elpis/db";

import { contexteDeConversation, genreAttachable, idsAttaches } from "./attache";
import { ErreurSecret } from "./erreurs";
import { hoteExact, lirePolitique, origineExacte, origines, parOrigines, porteeGit } from "./portee";
import { dechiffrerLigne, journaliser, lignesDe, lireLigneParNom, maintenant, porteeDe } from "./stockage";
import type { Acteur, LigneSecret, Proprietaire } from "./stockage";

/** What the caller asks: the usage (the expected kind), the target, and the secret designated by name when there is one. */
export interface DemandeUsage {
  usage: GenreSecret;
  /** Origin (web-login, http-auth), `host[/repo path]` (git), connector id (llm), server id (mcp); nothing for a token. */
  cible?: string | number | null;
  nom?: string | null;
}

/** Context of the call, read from the signed envelope: owner, logged actor, conversation, run, sub-agent, routine. */
export interface ContexteUsage {
  proprietaire: Proprietaire;
  acteur: Acteur;
  /** True for a tool call (tool host: `/resolve`, `/match`): the signed conversation must belong to the account and the secret be attached to it; `lireSecretPourUsage` derives it from the kind (required for web-login and http-auth, never for git, token and mcp: connectors without a conversation). */
  exigeAttachement: boolean;
  chatId?: string | null;
  run?: string | null;
  /** Sub-agent carried by the envelope; with the attachment, also derived from the conversation (`root#task-…`). */
  sousAgent?: boolean;
  /** Routine run; with the attachment, derived from the signed conversation (`routine:<id>:run:<n>` of the account, running). */
  routine?: boolean;
}

export interface SecretResolu {
  id: number;
  name: string;
  username: string | null;
  secret: string;
  tls: PolitiqueSecret["tls"];
  version: number;
}

/** Attachment to the conversation of the call (`exigeAttachement`): secret of the account, signed conversation of the account; a routine run of the account defers to the policy; otherwise the secret is attached to the root conversation (`chats.meta_json.secrets`, inherited by its sub-agents). Without the requirement (core connectors): true. */
export async function estAttache(
  x: Executeur,
  secret: { id: number; name: string; user_id: number | null },
  c: ContexteUsage,
): Promise<boolean> {
  if (!c.exigeAttachement) return true;
  if (secret.user_id === null || c.proprietaire === null || secret.user_id !== c.proprietaire) return false;
  const conv = await contexteDeConversation(x, c.proprietaire, c.chatId);
  if (conv === null) return false;
  if (conv.routine) return true;
  return (await idsAttaches(x, c.proprietaire, c.chatId ?? ""))?.includes(secret.id) ?? false;
}

/** Verified context of a usage that requires attachment: sub-agent and routine markers derived from the signed conversation (added to those of the envelope); `null` when it cannot be determined. */
async function verifiedContext(x: Executeur, c: ContexteUsage): Promise<ContexteUsage | null> {
  if (!c.exigeAttachement) return c;
  const conv = await contexteDeConversation(x, c.proprietaire, c.chatId);
  if (conv === null) return null;
  return { ...c, sousAgent: c.sousAgent === true || conv.sousAgent, routine: conv.routine };
}

/** Refusal of an `http-auth` secret without a user name (never counted as a usage). */
function noUsername(name: string): string {
  return `Secret '${name}' has no user name: HTTP authentication needs one. Ask the user to add it in Settings › Secrets.`;
}

const OUTSIDE_CONVERSATION =
  "This call comes from no conversation of this account: secrets are only usable in a conversation they are attached to.";

/** Policy of the secret toward the caller: a sub-agent or a routine only if it allows it. */
function allowedByPolicy(l: LigneSecret, c: ContexteUsage): boolean {
  const p = lirePolitique(l.policy_json);
  return !((c.sousAgent === true && !p.subagents) || (c.routine === true && !p.routines));
}

async function canUse(x: Executeur, l: LigneSecret, c: ContexteUsage): Promise<boolean> {
  return (
    allowedByPolicy(l, c) &&
    (await estAttache(
      x,
      { id: Number(l.id), name: l.name, user_id: l.user_id === null ? null : Number(l.user_id) },
      c,
    ))
  );
}

/** Policy (sub-agent, routine) and attachment of the secret for this context, checked as by `lireSecretPourUsage`, without reading, counting or logging (presence probe). */
export function permisPourContexte(x: Executeur, l: LigneSecret, c: ContexteUsage): Promise<boolean> {
  return canUse(x, l, c);
}

/** Host and path of a git target `host[:port][/path]` (empty path: the host alone). */
function gitTargetParts(target: string): [string, string] {
  const slash = target.indexOf("/");
  return slash < 0 ? [target, ""] : [target.slice(0, slash), target.slice(slash + 1)];
}

/** Normalized git target: exact host and repo path, already in form; any other path is the host alone (covered only by a whole-host scope); unreadable host: `null`. */
function gitTarget(target: string): string | null {
  const [rawHost, rawPath] = gitTargetParts(target);
  const host = hoteExact(rawHost);
  if (host === null) return null;
  return rawPath && typedPath(rawPath) === rawPath ? `${host}/${rawPath}` : host;
}

/** Target normalized by usage; unreadable: `null`. */
function normalizedTarget(usage: GenreSecret, target: DemandeUsage["cible"]): string | number | null {
  if (parOrigines(usage)) return typeof target === "string" ? origineExacte(target) : null;
  if (usage === "git") return typeof target === "string" ? gitTarget(target) : null;
  if (usage === "llm") return typeof target === "number" && Number.isSafeInteger(target) ? target : null;
  if (usage === "mcp") return typeof target === "string" && target.trim() ? target.trim() : null;
  return null;
}

/** The scope of the secret covers the target (a token has no target: it is designated by name). */
function covers(l: LigneSecret, usage: GenreSecret, target: string | number | null): boolean {
  if (usage === "token") return true;
  if (target === null) return false;
  const p = porteeDe(l);
  if (parOrigines(usage)) return origines(p).includes(String(target));
  if (usage === "git") {
    const [host, path] = gitTargetParts(String(target));
    const g = porteeGit(p);
    return g.host === host && pathCovers(g.path, path);
  }
  const fields = p as Record<string, unknown>;
  if (usage === "llm") return fields["connector_id"] === target;
  return fields["server"] === target;
}

/** Normalized target as written in the log and in messages (never the raw address: path and query stay out of the log). */
function targetText(target: string | number | null): string {
  return target === null ? "(none)" : String(target).slice(0, 300);
}

/** Refusal logged (`vault.secret.refused`, no value) then thrown. */
function refuse(
  d: DemandeUsage,
  c: ContexteUsage,
  status: number,
  code: ErreurSecret["code"],
  message: string,
): never {
  journaliser(
    c.acteur,
    "vault.secret.refused",
    {
      code,
      usage: d.usage,
      target: targetText(normalizedTarget(d.usage, d.cible)),
      name: d.nom ?? null,
      chat_id: c.chatId ?? null,
      run: c.run ?? null,
      subagent: c.sousAgent === true,
    },
    "failure",
  );
  throw new ErreurSecret(status, code, message);
}

/** Secret designated by name: attached (with attachment required, an unknown name, one of another kind or of another account has the same refusal; without it, an existing secret refused by its policy stays `secret_not_attached`), of the right kind, verified, scope covering the target. */
async function byName(
  x: Executeur,
  d: DemandeUsage,
  c: ContexteUsage,
  name: string,
  target: string | number | null,
): Promise<LigneSecret> {
  const l = await lireLigneParNom(x, c.proprietaire, name);
  if (l === null || !(await canUse(x, l, c)))
    return c.exigeAttachement || l !== null
      ? refuse(d, c, 422, "secret_not_attached", `Secret '${name}' is not attached to this conversation.`)
      : refuse(d, c, 404, "secret_unknown", `No secret named '${name}'.`);
  if (l.kind !== d.usage)
    return refuse(
      d,
      c,
      422,
      "secret_type_mismatch",
      `Secret '${name}' is a ${l.kind} secret, not ${d.usage}.`,
    );
  if (l.state !== "active")
    return refuse(
      d,
      c,
      422,
      "secret_unverified",
      `Secret '${name}' is unverified: its owner must verify it in Settings › Secrets.`,
    );
  if (!covers(l, d.usage, target))
    return refuse(
      d,
      c,
      422,
      "secret_scope_mismatch",
      `Secret '${name}' does not apply to ${targetText(target)}.`,
    );
  return l;
}

/** Secret chosen by its target: exactly one attached, verified secret of the right kind must cover it. */
async function byTarget(
  x: Executeur,
  d: DemandeUsage,
  c: ContexteUsage,
  target: string | number | null,
): Promise<LigneSecret> {
  const shownTarget = targetText(target);
  if (d.usage === "token")
    return refuse(d, c, 404, "secret_unknown", "A token secret is designated by its name.");
  const candidates = (await lignesDe(x, c.proprietaire, d.usage)).filter((l) => covers(l, d.usage, target));
  const attachedRows: LigneSecret[] = [];
  for (const l of candidates) if (await canUse(x, l, c)) attachedRows.push(l);
  if (attachedRows.length === 0)
    return c.exigeAttachement
      ? refuse(
          d,
          c,
          422,
          "secret_not_attached",
          `No secret attached to this conversation applies to ${shownTarget}.`,
        )
      : refuse(d, c, 404, "secret_unknown", `No secret applies to ${shownTarget}.`);
  const activeRows = attachedRows.filter((l) => l.state === "active");
  if (activeRows.length === 0)
    return refuse(
      d,
      c,
      422,
      "secret_unverified",
      `The secret for ${shownTarget} is unverified: its owner must verify it in Settings › Secrets.`,
    );
  if (activeRows.length > 1)
    return refuse(
      d,
      c,
      409,
      "secret_ambiguous",
      `Several secrets apply to ${shownTarget}: name one (${activeRows.map((l) => l.name).join(", ")}).`,
    );
  return activeRows[0] as LigneSecret;
}

/** Verified context (attachment required: signed conversation of the account), secret checked then decrypted; `use_count` and `last_used_at` updated, `vault.secret.used` logged; any refusal throws an `ErreurSecret` and logs `vault.secret.refused`. */
export async function lireSecretPourUsage(
  base: Base,
  d: DemandeUsage,
  context: ContexteUsage,
): Promise<SecretResolu> {
  const target = normalizedTarget(d.usage, d.cible);
  const name = d.nom?.trim() || null;
  const attachmentContext = { ...context, exigeAttachement: parOrigines(d.usage) };
  const c =
    (await verifiedContext(base, attachmentContext)) ??
    refuse(d, attachmentContext, 422, "secret_not_attached", OUTSIDE_CONVERSATION);
  if (target === null && d.usage !== "token")
    refuse(
      d,
      c,
      422,
      "secret_scope_mismatch",
      parOrigines(d.usage) ? "Secrets apply to http(s) origins only." : "Invalid target for this secret.",
    );
  const l = await (name === null ? byTarget(base, d, c, target) : byName(base, d, c, name, target));
  if (d.usage === "http-auth" && !l.username)
    refuse({ ...d, nom: l.name }, c, 422, "secret_username_required", noUsername(l.name));
  let secret: string;
  try {
    secret = dechiffrerLigne(l);
  } catch (e) {
    if (e instanceof ErreurSecret) return refuse({ ...d, nom: l.name }, c, e.statut, e.code, e.message);
    throw e;
  }
  const t = maintenant();
  await base.ecriture((x) =>
    x.run("UPDATE vault_secrets SET use_count = use_count + 1, last_used_at = ? WHERE id = ?", [t, l.id]),
  );
  journaliser(c.acteur, "vault.secret.used", {
    secret_id: Number(l.id),
    name: l.name,
    kind: l.kind,
    owner: l.user_id === null ? "instance" : "user",
    usage: d.usage,
    target: targetText(target),
    version: Number(l.version),
    chat_id: c.chatId ?? null,
    run: c.run ?? null,
    subagent: c.sousAgent === true,
  });
  return {
    id: Number(l.id),
    name: l.name,
    username: l.username ?? null,
    secret,
    tls: lirePolitique(l.policy_json).tls,
    version: Number(l.version),
  };
}

/** Secret applicable as seen by the tool host: name, kind, username, origins, TLS and sub-agent policy, never the value. */
function applicable(l: LigneSecret): SecretApplicable {
  const p = lirePolitique(l.policy_json);
  return {
    name: l.name,
    kind: l.kind === "http-auth" ? "http-auth" : "web-login",
    username: l.username ?? null,
    origins: origines(porteeDe(l)),
    tls: p.tls,
    subagents: p.subagents,
  };
}

/** By name, the designated secret (attached — an unknown name, one of another kind or of another account has the same refusal —, verified, scope covering the origin) or its coded refusal; without a name, all attached and verified secrets that cover the origin (no value, no counted usage, no log). */
export async function secretsApplicables(
  x: Executeur,
  origin: string,
  name: string | null,
  context: ContexteUsage,
): Promise<SecretApplicable[]> {
  const c = await verifiedContext(x, { ...context, exigeAttachement: true });
  if (c === null) throw new ErreurSecret(422, "secret_not_attached", OUTSIDE_CONVERSATION);
  const exactOrigin = origineExacte(origin);
  if (exactOrigin === null)
    throw new ErreurSecret(422, "secret_scope_mismatch", "Secrets apply to http(s) origins only.");
  if (name !== null) {
    const l = await lireLigneParNom(x, c.proprietaire, name);
    if (l === null || !genreAttachable(l.kind) || !(await canUse(x, l, c)))
      throw new ErreurSecret(
        422,
        "secret_not_attached",
        `Secret '${name}' is not attached to this conversation.`,
      );
    if (l.state !== "active")
      throw new ErreurSecret(
        422,
        "secret_unverified",
        `Secret '${name}' is unverified: its owner must verify it in Settings › Secrets.`,
      );
    if (!origines(porteeDe(l)).includes(exactOrigin))
      throw new ErreurSecret(
        422,
        "secret_scope_mismatch",
        `Secret '${name}' does not apply to ${exactOrigin}.`,
      );
    return [applicable(l)];
  }
  const out: SecretApplicable[] = [];
  for (const l of await lignesDe(x, c.proprietaire)) {
    if (!genreAttachable(l.kind) || l.state !== "active" || !origines(porteeDe(l)).includes(exactOrigin))
      continue;
    if (await canUse(x, l, c)) out.push(applicable(l));
  }
  return out;
}
