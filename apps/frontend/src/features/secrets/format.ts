// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/secrets/format.ts — pure rules of the vault in the interface: actions allowed per kind and owner, scope shown, last use, form (slug, exact origins, scope widening) and request bodies. */
import {
  GENRES_ATTACHABLES,
  ORIGINES_SECRET_MAX,
  RE_NOM_SECRET,
  SECRETS_PAR_PROPRIETAIRE_MAX,
  VALEUR_SECRET_MAX,
} from "@elpis/contracts";
import type { CorpsCreationSecret, CorpsMajSecret, GenreSecret, Secret } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import type { VaultScope } from "./api";

/** Kinds created from Settings › Secrets; git, llm and mcp are born in their connector's form. */
export const CREATABLE_KINDS = ["web-login", "http-auth", "token"] as const;
export type CreatableKind = (typeof CREATABLE_KINDS)[number];

/** Place that manages a connector's secret: id of the target and the label of its page. */
export interface Manager {
  readonly target: string;
  readonly label: TextKey;
}

export interface SecretRights {
  readonly rotate: boolean;
  readonly edit: boolean;
  readonly verify: boolean;
  readonly remove: boolean;
  readonly managedBy: Manager | null;
}

const ACCOUNT_MANAGERS: Readonly<Partial<Record<GenreSecret, Manager>>> = {
  git: { target: "secrets:git", label: "secrets:managed_by.git" },
  llm: { target: "ai_models", label: "secrets:managed_by.llm_account" },
  mcp: { target: "mcp", label: "secrets:managed_by.mcp_account" },
};
const INSTANCE_MANAGERS: Readonly<Partial<Record<GenreSecret, Manager>>> = {
  llm: { target: "inference", label: "secrets:managed_by.llm_instance" },
  mcp: { target: "mcp", label: "secrets:managed_by.mcp_instance" },
};
const IMAGES_MANAGER: Manager = { target: "images", label: "secrets:managed_by.images" };
/** Kinds whose secret belongs to a connector: edited and deleted from its page (refusal `secret_managed`). */
const CONNECTOR_KINDS: readonly GenreSecret[] = ["git", "llm", "mcp"];

/** Account web secrets without connector secrets (managed in AI models, MCP servers, Git accounts), except an imported git token to verify; the console lists them all. */
export function visibleInScope(s: Pick<Secret, "kind" | "state">, scope: VaultScope): boolean {
  if (scope === "instance" || !CONNECTOR_KINDS.includes(s.kind)) return true;
  return s.kind === "git" && s.state === "unverified";
}

function isCreatable(kind: string): kind is CreatableKind {
  return (CREATABLE_KINDS as readonly string[]).includes(kind);
}

export function isAttachable(s: Pick<Secret, "kind" | "state">): boolean {
  return (GENRES_ATTACHABLES as readonly string[]).includes(s.kind) && s.state === "active";
}

/** Same rule for the account and the instance: a connector secret (git, llm, mcp, image engine) is managed from its page; an `mcp` value is JSON, never replaced by a bare value; the console has no verification route. */
export function rightsOf(s: Pick<Secret, "kind" | "state" | "name">, scope: VaultScope): SecretRights {
  const imageEngine = scope === "instance" && s.kind === "token" && s.name === "image-engine";
  const connector = CONNECTOR_KINDS.includes(s.kind) || imageEngine;
  const managedBy = imageEngine
    ? IMAGES_MANAGER
    : ((scope === "instance" ? INSTANCE_MANAGERS : ACCOUNT_MANAGERS)[s.kind] ?? null);
  return {
    rotate: s.kind !== "mcp",
    edit: scope === "compte" && isCreatable(s.kind),
    verify: scope === "compte" && s.state === "unverified",
    remove: !connector,
    managedBy,
  };
}

/** One-line vault refusals by code, as catalogue keys with their parameters; the server's English `detail` only serves for an unknown code. */
const CODE_MESSAGES = {
  secret_request_invalid: () => t("secrets:code.request_invalid"),
  secret_name_invalid: () => t("secrets:code.name_invalid"),
  secret_name_taken: () => t("secrets:code.name_taken"),
  secret_scope_invalid: () => t("secrets:code.scope_invalid"),
  secret_value_required: () => t("secrets:code.value_required"),
  secret_value_invalid: () => t("secrets:code.value_invalid", { max: VALEUR_SECRET_MAX }),
  secret_meta_invalid: () => t("secrets:code.meta_invalid"),
  secret_limit: () => t("secrets:code.limit", { max: SECRETS_PAR_PROPRIETAIRE_MAX }),
  secret_unknown: () => t("secrets:code.unknown"),
  secret_type_mismatch: () => t("secrets:code.type_mismatch"),
  secret_unverified: () => t("secrets:code.unverified"),
  secret_scope_mismatch: () => t("secrets:code.scope_mismatch"),
  secret_not_attached: () => t("secrets:code.not_attached"),
  secret_ambiguous: () => t("secrets:code.ambiguous"),
  secret_undecryptable: () => t("secrets:code.undecryptable"),
  secret_key_unavailable: () => t("secrets:code.key_unavailable"),
  secret_managed: () => t("secrets:code.managed"),
} as const satisfies Record<string, () => string>;

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Message of a refusal: the name quoted by the server (`'name'`) first when there is one; `null` for an unknown code. */
export function secretMessage(code: string | null, detail: string | null): string | null {
  const message = code ? (CODE_MESSAGES as Record<string, (() => string) | undefined>)[code] : undefined;
  if (message === undefined) return null;
  const text = message();
  const name = /'([a-z0-9][a-z0-9._-]{0,47})'/u.exec(detail ?? "")?.[1];
  return name ? t("secrets:code.named", { name, text }) : capitalize(text);
}

/** Readable scope: origins, host (with its organization or repository path), connector or server; empty for a token. */
export function scopeText(s: Pick<Secret, "scope">): string[] {
  const p = s.scope as Record<string, unknown>;
  if (Array.isArray(p["origins"])) return p["origins"].filter((o): o is string => typeof o === "string");
  if (typeof p["host"] === "string")
    return [typeof p["path"] === "string" && p["path"] ? `${p["host"]}/${p["path"]}` : p["host"]];
  if (typeof p["connector_id"] === "number") return [`connector_id=${p["connector_id"]}`];
  if (typeof p["server"] === "string") return [`server=${p["server"]}`];
  return [];
}

/** Summary of a menu line: kind, first scope, username. */
export function secretSummary(s: Pick<Secret, "kind" | "scope" | "username">): string {
  const scope = scopeText(s);
  const first = scope[0] ? scope[0] + (scope.length > 1 ? ` +${scope.length - 1}` : "") : "";
  return [s.kind, first, s.username ? `user=${s.username}` : ""].filter(Boolean).join(" · ");
}

/** Compact last use ("3 min", "2 h", "5 d"); "—" when it never served. */
export function lastUsage(ts: number | null, nowSeconds: number): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor(nowSeconds - ts));
  if (s < 60) return t("secrets:usage.under_a_minute");
  if (s < 3600) return t("secrets:usage.minutes", { value: Math.floor(s / 60) });
  if (s < 86400) return t("secrets:usage.hours", { value: Math.floor(s / 3600) });
  return t("secrets:usage.days", { value: Math.floor(s / 86400) });
}

export const isValidName = (name: string): boolean => RE_NOM_SECRET.test(name);

/** Exact origin `scheme://host[:port]` of an input (no account, path, query or fragment), like the server; `null` otherwise. */
export function exactOrigin(raw: string): string | null {
  const text = raw.trim();
  if (!text || text.length > 2048 || !URL.canParse(text) || text.endsWith("?") || text.endsWith("#"))
    return null;
  const u = new URL(text);
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname || u.username || u.password || u.pathname !== "/" || u.search || u.hash) return null;
  return u.origin;
}

/** Origin of a site input: a full URL (path, query, fragment) is reduced to its origin; `null` if it is not an http(s) address with a host. */
export function originOfInput(raw: string): string | null {
  const text = raw.trim();
  if (!text || text.length > 2048 || !URL.canParse(text)) return null;
  const u = new URL(text);
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname || u.username || u.password)
    return null;
  return u.origin;
}

/** Message of a refused site line, as close to the cause as possible. */
export function originError(raw: string): string {
  if (!/^https?:\/\//iu.test(raw.trim())) return t("secrets:origin.start_with_http");
  return t("secrets:origin.invalid");
}

/** Non-empty lines of an origins input, without duplicates. */
function originLines(text: string): string[] {
  return [...new Set(text.split(/\r?\n/u).map((l) => l.trim()))].filter(Boolean);
}

export interface SecretFormState {
  /** `null`: creation. */
  id: number | null;
  kind: GenreSecret;
  name: string;
  origins: string;
  username: string;
  value: string;
  tls: "strict" | "insecure";
  subagents: boolean;
  routines: boolean;
  /** Saved values (edit): what changes is sent alone, and widening requires the value. */
  before: {
    name: string;
    origins: string[];
    username: string;
    tls: "strict" | "insecure";
    subagents: boolean;
    routines: boolean;
  } | null;
}

export function emptyForm(kind: CreatableKind = "web-login"): SecretFormState {
  return {
    id: null,
    kind,
    name: "",
    origins: "",
    username: "",
    value: "",
    tls: "strict",
    subagents: true,
    routines: false,
    before: null,
  };
}

export function formFrom(s: Secret): SecretFormState {
  const origins = Array.isArray((s.scope as { origins?: unknown }).origins) ? scopeText(s) : [];
  const before = {
    name: s.name,
    origins,
    username: s.username ?? "",
    tls: s.policy.tls,
    subagents: s.policy.subagents,
    routines: s.policy.routines,
  };
  return { id: s.id, kind: s.kind, ...before, origins: origins.join("\n"), value: "", before };
}

export const usesOrigins = (kind: string): boolean => kind === "web-login" || kind === "http-auth";

interface FormVerdict {
  readonly errors: Readonly<Partial<Record<"name" | "origins" | "username" | "value", string>>>;
  /** Reason why the value must be typed again (edit), otherwise `null`. */
  readonly requiredValueReason: string | null;
  readonly body: CorpsCreationSecret | CorpsMajSecret | null;
}

/** Local check (same rules as the server) and request body: creation in full, edit carries only what changes. */
export function formVerdict(f: SecretFormState): FormVerdict {
  const errors: Partial<Record<"name" | "origins" | "username" | "value", string>> = {};
  if (!isValidName(f.name)) errors.name = t("secrets:verdict.name");
  const origins: string[] = [];
  if (usesOrigins(f.kind)) {
    const lines = originLines(f.origins);
    const faulty = lines.find((l) => exactOrigin(l) === null);
    if (!lines.length) errors.origins = t("secrets:verdict.origin_required");
    else if (faulty !== undefined) errors.origins = t("secrets:verdict.origin_invalid", { origin: faulty });
    else {
      for (const l of lines) {
        const o = exactOrigin(l) as string;
        if (!origins.includes(o)) origins.push(o);
      }
      if (origins.length > ORIGINES_SECRET_MAX)
        errors.origins = t("secrets:verdict.origins_max", { max: ORIGINES_SECRET_MAX });
    }
  }
  if (f.username.trim().length > 256) errors.username = t("secrets:verdict.username_max");
  if (f.value.length > VALEUR_SECRET_MAX)
    errors.value = t("secrets:verdict.value_max", { max: VALEUR_SECRET_MAX });
  const a = f.before;
  const widened = !!a && usesOrigins(f.kind) && origins.some((o) => !a.origins.includes(o));
  const insecure = !!a && f.tls === "insecure" && a.tls !== "insecure";
  const requiredValueReason =
    f.id === null
      ? null
      : widened
        ? t("secrets:verdict.value_required_widened")
        : insecure
          ? t("secrets:verdict.value_required_insecure")
          : null;
  if (!errors.value && f.value === "" && (f.id === null || requiredValueReason))
    errors.value = requiredValueReason ?? t("secrets:verdict.value_required");
  if (Object.keys(errors).length) return { errors, requiredValueReason, body: null };
  const username = f.username.trim() || null;
  const policy = { tls: f.tls, subagents: f.subagents, routines: f.routines };
  if (f.id === null || !a) {
    const common = { name: f.name, username, value: f.value, policy };
    const body: CorpsCreationSecret =
      f.kind === "web-login" || f.kind === "http-auth"
        ? { kind: f.kind, scope: { origins }, ...common }
        : { kind: "token", ...common };
    return { errors, requiredValueReason, body };
  }
  const body: CorpsMajSecret = {};
  if (f.name !== a.name) body.name = f.name;
  if (usesOrigins(f.kind) && origins.join("\n") !== a.origins.join("\n")) body.scope = { origins };
  if ((username ?? "") !== a.username) body.username = username;
  if (f.value !== "") body.value = f.value;
  if (f.tls !== a.tls || f.subagents !== a.subagents || f.routines !== a.routines) body.policy = policy;
  return { errors, requiredValueReason, body };
}

/** The input differs from the starting state (close guard). */
export function formChanged(f: SecretFormState | null): boolean {
  if (!f) return false;
  if (f.value !== "") return true;
  const a = f.before;
  if (!a) return f.name !== "" || f.origins.trim() !== "" || f.username.trim() !== "";
  return (
    f.name !== a.name ||
    originLines(f.origins).join("\n") !== a.origins.join("\n") ||
    f.username.trim() !== a.username ||
    f.tls !== a.tls ||
    f.subagents !== a.subagents ||
    f.routines !== a.routines
  );
}
