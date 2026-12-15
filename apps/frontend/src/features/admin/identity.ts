// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/identity.ts — console › Users & access › SSO OpenID Connect: reading and writing the `auth` settings, the provider drawer, the trial and the local-password and public-address cards. */
import {
  adminsToujoursRefuses,
  AMR_MULTI_FACTEUR,
  amrFortExige,
  amrNormal,
  REGEX_ID_FOURNISSEUR,
  schemaHoteNonCanonique,
  schemaReglagesAuth,
  schemaReponseDernierEssai,
  schemaReponseEssaiFournisseur,
  schemaReponseLancementEssai,
  secondFacteurDemande,
  secondFacteurPourTous,
} from "@elpis/contracts";
import type {
  ExigencesSecondFacteur,
  FournisseurAuth,
  RaisonEssai,
  ReglagesAuthConsole,
  ReponseEssaiFournisseur,
  ReponseLancementEssai,
  ResultatEssaiBlanc,
} from "@elpis/contracts";
import type { Ref } from "vue";

import { serverNowSeconds } from "../../platform/clock";
import { httpsUrl } from "../auth/sso";
import { focusKeeper as creerGardeFocus, trapTab } from "../../utils/focus";
import { copyText } from "../../utils/dom";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { confirmByWord } from "./confirmation";
import type { BaseAdmin } from "./state";
import { trackLoading } from "./load-tracking";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
const LOADER_NAME = "loadEnterpriseAuth";
const BASE = "/api/admin/auth";

/** Text of an SSO screen for a failed call: network loss, the server's detail or the referral to the administrator; `null` when the session guard has said it all. */
export function serverError(r: ApiResult<unknown>): string | null {
  if (r.type === "network") return t("admin:fields.network_error");
  if (r.type === "server" || r.type === "invalid") return t("admin:sso.errors.request_failed");
  return failureMessage(r, t("admin:sso.errors.refused"), { detail: true });
}

export const TOKEN_ALGORITHMS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
] as const;

const TRIAL_WAIT_MS = 300000;
const TRIAL_STEP_MS = 2000;

/** Sentence for each reason the server can return on a trial (closed list of contracts): the cause, then what to do and where. */
export const TRIAL_REASON_KEYS: Readonly<Record<RaisonEssai, TextKey>> = {
  denied: "admin:sso.trial.reasons.denied",
  expired: "admin:sso.trial.reasons.expired",
  not_in_group: "admin:sso.trial.reasons.not_in_group",
  groups_unknown: "admin:sso.trial.reasons.groups_unknown",
  conflict: "admin:sso.trial.reasons.conflict",
  suspended: "admin:sso.trial.reasons.suspended",
  mfa_required: "admin:sso.trial.reasons.mfa_required",
  unavailable: "admin:sso.trial.reasons.unavailable",
  failed: "admin:sso.trial.reasons.failed",
  issuer_mismatch: "admin:sso.trial.reasons.issuer_mismatch",
  name_invalid: "admin:sso.trial.reasons.name_invalid",
  account_conflict: "admin:sso.trial.reasons.account_conflict",
  no_local_admin: "admin:sso.trial.reasons.no_local_admin",
  prelink_invalid: "admin:sso.trial.reasons.prelink_invalid",
  settings_changed: "admin:sso.trial.reasons.settings_changed",
  secret_missing: "admin:sso.trial.reasons.secret_missing",
  client_auth_rejected: "admin:sso.trial.reasons.client_auth_rejected",
  code_rejected: "admin:sso.trial.reasons.code_rejected",
  alg_unexpected: "admin:sso.trial.reasons.alg_unexpected",
  signing_key: "admin:sso.trial.reasons.signing_key",
  aud_untrusted: "admin:sso.trial.reasons.aud_untrusted",
  token_mismatch: "admin:sso.trial.reasons.token_mismatch",
  clock: "admin:sso.trial.reasons.clock",
  subject_invalid: "admin:sso.trial.reasons.subject_invalid",
  id_token_missing: "admin:sso.trial.reasons.id_token_missing",
};

/** Name conflict with an account already linked: it cannot be prepared, since an account carries only one identity. */
const LINK_CONFLICT_PHRASE = "admin:sso.trial.conflict_linked";

/** Decision of the trial in one sentence; the reason comes from a closed list, never from the provider. */
export function decisionPhrase(d: ResultatEssaiBlanc["decision"]): string {
  const name = d.username ?? "";
  if (d.outcome === "login") return t("admin:sso.trial.outcome_login", { name });
  if (d.outcome === "link") return t("admin:sso.trial.outcome_link", { name });
  if (d.outcome === "proof") return t("admin:sso.trial.outcome_proof", { name });
  if (d.outcome === "create") return t("admin:sso.trial.outcome_create", { name });
  const sentences: Readonly<Record<string, TextKey | undefined>> = TRIAL_REASON_KEYS;
  const reason =
    d.reason === "account_conflict" && d.conflict_linked === true
      ? t(LINK_CONFLICT_PHRASE)
      : t((d.reason !== null ? sentences[d.reason] : undefined) ?? "admin:sso.trial.no_reason");
  if (d.outcome === "error") return t("admin:sso.trial.error", { reason });
  return d.username === null
    ? t("admin:sso.trial.refused", { reason })
    : t("admin:sso.trial.refused_for", { name, reason });
}

/** State label of a provider; `alert` when it is enabled but not active (inoperative). */
export function providerState(p: { enabled: boolean; active: boolean }): {
  label: string;
  alert: boolean;
} {
  if (p.active) return { label: t("admin:sso.state.active"), alert: false };
  return p.enabled
    ? { label: t("admin:sso.state.inoperative"), alert: true }
    : { label: t("admin:sso.state.off"), alert: false };
}

interface ActivationCondition {
  id: "public_url" | "https" | "local_admin" | "required_group" | "secret" | "trial" | "saved";
  ok: boolean;
  /** What to do before enabling. */
  reason: string;
  /** Cause and remedy when the provider is already enabled but inoperative (only what is still doable is offered). */
  inoperative: string;
}

/** The six activation conditions of a registered provider, in the order the server checks them. */
function activationConditions(state: ReglagesAuthConsole, p: FournisseurAuth | null): ActivationCondition[] {
  return [
    {
      id: "public_url",
      ok: state.public_url !== "",
      reason: t("admin:sso.conditions.base_url"),
      inoperative: t("admin:sso.conditions.base_url"),
    },
    {
      id: "https",
      ok: state.prerequisites.cookie_secure,
      reason: t("admin:sso.conditions.https"),
      inoperative: t("admin:sso.conditions.https_broken"),
    },
    {
      id: "local_admin",
      ok: state.prerequisites.local_admins >= 1,
      reason: t("admin:sso.conditions.no_local_admin"),
      inoperative: t("admin:sso.conditions.no_local_admin_broken"),
    },
    {
      id: "required_group",
      ok: (p?.required_groups.length ?? 0) > 0,
      reason: t("admin:sso.conditions.required_missing"),
      inoperative: t("admin:sso.conditions.required_missing"),
    },
    {
      id: "secret",
      ok: p?.has_secret ?? false,
      reason: t("admin:sso.conditions.secret_missing"),
      inoperative: t("admin:sso.conditions.secret_missing"),
    },
    {
      id: "trial",
      ok: p?.tested ?? false,
      reason: t("admin:sso.conditions.trial_required"),
      inoperative: t("admin:sso.conditions.trial_redo"),
    },
  ];
}

/** Reason written on the row of a provider enabled but inoperative. */
export function inoperativeReason(state: ReglagesAuthConsole, p: FournisseurAuth): string {
  return activationConditions(state, p).find((c) => !c.ok)?.inoperative ?? t("admin:sso.conditions.missing");
}

const ID_MAX = 31;

/** Identifier derived from a label: without accents, in lowercase, each run of other characters becomes a dash. */
function idOf(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+/u, "")
    .slice(0, ID_MAX)
    .replace(/-+$/u, "");
}

const PROOFS = { acr: "admin:sso.proofs.acr", amr: "admin:sso.proofs.amr" } as const;

/** What is missing when the token does not prove a second factor: with declared levels, the `acr` level AND the `amr` methods (which always prove), otherwise the `acr` level alone. */
function missingProof(c: NonNullable<ResultatEssaiBlanc["claims"]>, e: ExigencesSecondFacteur): string {
  const byAcr = e.mfa_acr.length > 0;
  const byAmr = amrFortExige(e);
  const amrInsufficient =
    c.amr.length > 0 ? t("admin:sso.second_factor.amr_insufficient") : t("admin:sso.second_factor.amr_none");
  const acrUndeclared =
    c.acr !== null && c.acr !== ""
      ? t("admin:sso.second_factor.acr_undeclared")
      : t("admin:sso.second_factor.acr_none");
  if (byAcr)
    return t("admin:sso.second_factor.not_proven_both", { acr: acrUndeclared, amr: amrInsufficient });
  if (byAmr) return t("admin:sso.second_factor.not_proven", { reason: amrInsufficient });
  return t("admin:sso.second_factor.not_proven_not_required");
}

/** Claims received in compact list form (label, value); `e`: second-factor requirements of the settings tried. */
export function claimRows(
  c: NonNullable<ResultatEssaiBlanc["claims"]>,
  e: ExigencesSecondFacteur,
): [string, string][] {
  return [
    [t("admin:sso.fields.issuer"), c.iss],
    [t("admin:sso.claims.subject"), c.subject],
    [t("admin:sso.fields.identifier"), c.identifier],
    [t("admin:sso.fields.name"), c.name],
    [
      t("admin:sso.fields.email"),
      c.email === ""
        ? ""
        : t("admin:sso.claims.email_status", {
            email: c.email,
            status: c.email_verified ? t("admin:sso.claims.verified") : t("admin:sso.claims.unverified"),
          }),
    ],
    ["acr", c.acr ?? ""],
    ["amr", c.amr.join(", ")],
    ["2FA", c.second_factor === null ? missingProof(c, e) : t(PROOFS[c.second_factor])],
    [
      t("admin:sso.claims.groups"),
      c.groups === null ? t("admin:sso.claims.groups_missing") : c.groups.join(", "),
    ],
  ];
}

const ROLE_NAMES = {
  user: "admin:sso.roles.user",
  moderator: "admin:sso.roles.moderator",
  admin: "admin:sso.roles.admin",
} as const;

/** Sentences of the trial on the role and Elpis groups the test person would get; nothing if no option acts. */
export function rightsRows(d: ResultatEssaiBlanc["rights"]): string[] {
  if (!d || (!d.roles_enabled && !d.groups_enabled)) return [];
  const l: string[] = [];
  if (!d.readable) l.push(t("admin:sso.rights.unreadable"));
  else {
    if (d.roles_enabled && d.role !== null)
      l.push(t("admin:sso.rights.role", { role: t(ROLE_NAMES[d.role]) }));
    if (d.groups_enabled)
      l.push(
        t("admin:sso.rights.groups", {
          groups: d.groups.length ? d.groups.map((g) => g.name).join(", ") : t("admin:sso.rights.none"),
        }),
      );
  }
  if (d.admin_ignored) l.push(t("admin:sso.rights.admin_ignored"));
  const n = d.missing_group_ids.length;
  if (n > 0) l.push(t("admin:sso.rights.missing", { count: n }));
  return l;
}

type LocalMode = ReglagesAuthConsole["local"]["mode"];
type Match = FournisseurAuth["group_map"]["map"][number];

const ROLE_GROUPS_MAX = 20;
const FROZEN_BY_ACCOUNTS = ["issuer", "client_id", "subject_claim"];
const EDITABLE_ACTIVE = ["label", "freshness_days"];
const MATCHES_MAX = 50;

export const LIST_INPUTS = {
  required_groups: "groupe_saisi",
  admin_groups: "admin_saisi",
  moderator_groups: "moderator_saisi",
} as const;
type GroupList = keyof typeof LIST_INPUTS;

/** Provider form: all text, converted on send; the secret lives there only while typing. */
interface ProviderForm {
  isNew: boolean;
  type: "oidc";
  id: string;
  /** True as soon as the administrator types the identifier: it is no longer derived from the label. */
  id_touche: boolean;
  label: string;
  ca_pem: string;
  required_groups: string[];
  groupe_saisi: string;
  droits_actifs: boolean;
  roles_enabled: boolean;
  admin_groups: string[];
  moderator_groups: string[];
  admin_saisi: string;
  moderator_saisi: string;
  map_enabled: boolean;
  map: Match[];
  map_externe: string;
  map_groupe: number;
  freshness_days: string;
  secret: string;
  issuer: string;
  client_id: string;
  client_auth: string;
  id_token_alg: string;
  scopes: string;
  subject_claim: string;
  username_claim: string;
  email_claim: string;
  name_claim: string;
  groups_claim: string;
  required_acr: string;
  required_amr: string;
  mfa_acr: string;
  max_age_sec: string;
  clock_skew_sec: string;
  session_max_age_sec: string;
  rp_initiated: boolean;
  backchannel: boolean;
}

const digit = (n: number): string => String(n);
const words = (t: string): string[] => t.split(/[\s,]+/u).filter((x) => x !== "");

/** Requirements in clear: `acr` and `amr` go together, one value from each list is enough. */
const requirements = (acr: readonly string[], amr: readonly string[]): string =>
  [
    ...(acr.length ? [`acr ${acr.join(t("admin:sso.second_factor.or"))}`] : []),
    ...(amr.length ? [`amr ${amr.join(t("admin:sso.second_factor.or"))}`] : []),
  ].join(t("admin:sso.second_factor.and"));

/** Form fields that state the second factor. */
type SecondFactorInput = Pick<ProviderForm, "required_acr" | "required_amr" | "mfa_acr">;

/** Second-factor requirements entered in the form. */
const typedRequirements = (f: SecondFactorInput): ExigencesSecondFacteur => ({
  required_acr: words(f.required_acr),
  required_amr: words(f.required_amr),
  mfa_acr: words(f.mfa_acr),
});

/** Second-factor status row, always shown, per the server rule: proven at each sign-in, proven only by whoever receives an admin group. */
export function secondFactorPhrase(f: SecondFactorInput, adminGroups: boolean): string {
  const e = typedRequirements(f);
  if (secondFacteurPourTous(e))
    return t("admin:sso.second_factor.all", { list: requirements(e.required_acr, e.required_amr) });
  if (!adminGroups || !secondFacteurDemande(e)) return t("admin:sso.second_factor.none");
  if (adminsToujoursRefuses(e)) return t("admin:sso.second_factor.admins_refused");
  const weak = requirements(
    e.required_acr.filter((a) => !e.mfa_acr.includes(a)),
    e.required_amr.filter((m) => !AMR_MULTI_FACTEUR.has(amrNormal(m))),
  );
  return t("admin:sso.second_factor.admins_only", {
    weak: weak || t("admin:sso.second_factor.without"),
  });
}

function emptyForm(): ProviderForm {
  return {
    isNew: true,
    type: "oidc",
    id: "",
    id_touche: false,
    label: "",
    ca_pem: "",
    required_groups: [],
    groupe_saisi: "",
    droits_actifs: false,
    roles_enabled: false,
    admin_groups: [],
    moderator_groups: [],
    admin_saisi: "",
    moderator_saisi: "",
    map_enabled: false,
    map: [],
    map_externe: "",
    map_groupe: 0,
    freshness_days: "",
    secret: "",
    issuer: "",
    client_id: "",
    client_auth: "",
    id_token_alg: "RS256",
    scopes: "",
    subject_claim: "",
    username_claim: "",
    email_claim: "",
    name_claim: "",
    groups_claim: "",
    required_acr: "",
    required_amr: "",
    mfa_acr: "",
    max_age_sec: "",
    clock_skew_sec: "",
    session_max_age_sec: "",
    rp_initiated: false,
    backchannel: false,
  };
}

/** True when a roles or groups option is on or filled in. */
function rightsPresent(f: ProviderForm): boolean {
  return (
    f.roles_enabled ||
    f.admin_groups.length > 0 ||
    f.moderator_groups.length > 0 ||
    f.map_enabled ||
    f.map.length > 0
  );
}

/** Form filled from a provider's read settings (never a secret). */
function formOf(f: FournisseurAuth): ProviderForm {
  const base: ProviderForm = {
    ...emptyForm(),
    isNew: false,
    id: f.id,
    id_touche: true,
    label: f.label,
    ca_pem: f.ca_pem,
    required_groups: [...f.required_groups],
    roles_enabled: f.roles.enabled,
    admin_groups: [...f.roles.admin_groups],
    moderator_groups: [...f.roles.moderator_groups],
    map_enabled: f.group_map.enabled,
    map: f.group_map.map.map((c) => ({ ...c })),
    freshness_days: digit(f.freshness_days),
  };
  base.droits_actifs = rightsPresent(base);
  return {
    ...base,
    issuer: f.issuer,
    client_id: f.client_id,
    client_auth: f.client_auth,
    id_token_alg: f.id_token_alg,
    scopes: f.scopes.join(" "),
    subject_claim: f.subject_claim,
    username_claim: f.username_claim,
    email_claim: f.email_claim,
    name_claim: f.name_claim,
    groups_claim: f.groups_claim,
    required_acr: f.required_acr.join(" "),
    required_amr: f.required_amr.join(" "),
    mfa_acr: f.mfa_acr.join(" "),
    max_age_sec: digit(f.max_age_sec),
    clock_skew_sec: digit(f.clock_skew_sec),
    session_max_age_sec: digit(f.session_max_age_sec),
    rp_initiated: f.logout.rp_initiated,
    backchannel: f.logout.backchannel,
  };
}

/** Settings re-read from the saved ones `p`; the label and freshness changed on screen since `before` (the only editable ones of an enabled provider). */
function reread(p: FournisseurAuth, f: ProviderForm, before: FournisseurAuth): ProviderForm {
  const read = formOf(p);
  if (f.label.trim() !== before.label) read.label = f.label;
  if (String(f.freshness_days).trim() !== digit(before.freshness_days))
    read.freshness_days = f.freshness_days;
  return read;
}

/** Integer entered (text, or a number given by an `type="number"` field): `undefined` if empty, error message if not an integer. */
function typedInt(v: string | number, name: string): number | undefined | string {
  const text = String(v).trim();
  if (text === "") return undefined;
  return /^\d{1,9}$/u.test(text) ? Number(text) : t("admin:sso.errors.integer_expected", { name });
}

const REQUIRED: readonly (readonly [keyof ProviderForm, TextKey])[] = [
  ["id", "admin:sso.fields.identifier"],
  ["label", "admin:sso.fields.name"],
  ["issuer", "admin:sso.fields.issuer"],
  ["client_id", "admin:sso.fields.client_id"],
];

/** Body of a create or update of a provider; a bare string is an input error message. */
function bodyProvider(f: ProviderForm): Record<string, unknown> | string {
  if (f.isNew)
    for (const [key, name] of REQUIRED)
      if (String(f[key]).trim() === "") return t("admin:sso.errors.missing", { name: t(name) });
  const body: Record<string, unknown> = {
    label: f.label.trim(),
    ca_pem: f.ca_pem,
    required_groups: f.required_groups,
  };
  if (f.isNew) {
    body["id"] = f.id.trim();
    body["type"] = f.type;
  }
  if (f.droits_actifs || rightsPresent(f)) {
    body["roles"] = {
      enabled: f.roles_enabled,
      admin_groups: f.admin_groups,
      moderator_groups: f.moderator_groups,
    };
    body["group_map"] = { enabled: f.map_enabled, map: f.map.map((c) => ({ ...c })) };
  }
  const text = (key: string, v: string): void => {
    if (v.trim() !== "") body[key] = v.trim();
  };
  const numbers: [string, string, string][] = [
    ["freshness_days", f.freshness_days, t("admin:sso.fields.freshness")],
  ];
  text("issuer", f.issuer);
  text("client_id", f.client_id);
  text("client_auth", f.client_auth);
  text("id_token_alg", f.id_token_alg);
  for (const k of ["subject_claim", "username_claim", "email_claim", "name_claim", "groups_claim"] as const)
    text(k, f[k]);
  if (words(f.scopes).length > 0) body["scopes"] = words(f.scopes);
  body["required_acr"] = words(f.required_acr);
  body["required_amr"] = words(f.required_amr);
  body["mfa_acr"] = words(f.mfa_acr);
  body["logout"] = { rp_initiated: f.rp_initiated, backchannel: f.backchannel };
  numbers.push(
    ["max_age_sec", f.max_age_sec, "max_age"],
    ["clock_skew_sec", f.clock_skew_sec, t("admin:sso.fields.clock_skew")],
    ["session_max_age_sec", f.session_max_age_sec, t("admin:sso.fields.session_duration")],
  );
  for (const [key, v, name] of numbers) {
    const n = typedInt(v, name);
    if (typeof n === "string") return n;
    if (n !== undefined) body[key] = n;
  }
  return body;
}

/** Settings as "Check the settings" sends them: never the secret, only that a secret is typed without being saved; a bare string is an error. */
function bodyCheck(f: ProviderForm): Record<string, unknown> | string {
  const body = bodyProvider({ ...f, isNew: false });
  if (typeof body === "string") return body;
  return { ...body, id: f.id.trim(), type: f.type, ...(f.secret !== "" ? { secret_entered: true } : {}) };
}

/** Body of an enabled provider: the label and freshness, the only editable ones without disabling it; `null` if nothing changes. */
function bodyActive(f: ProviderForm, p: FournisseurAuth): Record<string, unknown> | string | null {
  const body: Record<string, unknown> = {};
  if (f.label.trim() !== p.label) body["label"] = f.label.trim();
  const n = typedInt(f.freshness_days, t("admin:sso.fields.freshness"));
  if (typeof n === "string") return n;
  if (n !== undefined && n !== p.freshness_days) body["freshness_days"] = n;
  return Object.keys(body).length ? body : null;
}

interface Reply {
  r?: ReglagesAuthConsole;
  error?: string;
}

export function createIdentity(b: BaseAdmin) {
  const { vue, ctx, e, http } = b;
  const { computed, ref, watch } = vue;
  const { showToast } = ctx;

  const authState: Ref<ReglagesAuthConsole | null> = ref(null);
  const authUrl = ref("");
  const authMode: Ref<LocalMode> = ref("all");
  const authUrlError = ref("");
  const authModeError = ref("");
  const authListError = ref("");
  const authBusy = ref(false);
  const authForm: Ref<ProviderForm | null> = ref(null);
  const authDrawerError = ref("");
  const authDrawer: Ref<HTMLElement | null> = ref(null);
  const focusGuard = creerGardeFocus();
  const authCheck: Ref<ReponseEssaiFournisseur | null> = ref(null);
  const authCheckRunning = ref(false);
  const authCheckError = ref("");
  const authTrial: Ref<ResultatEssaiBlanc | null> = ref(null);
  const authTrialSteps: Ref<ReponseLancementEssai["steps"]> = ref([]);
  const authTrialRunning = ref(false);
  const authTrialPending = ref(false);
  const authTrialError = ref("");
  let sequence = 0;
  let trialSequence = 0;
  let trialSeq = 0;
  let trialTimer: ReturnType<typeof setTimeout> | null = null;
  /** Settings checked by the last "Check the settings": its result only holds for them. */
  let keyTrial = "";
  const keyCheck = (f: ProviderForm | null): string => (f ? JSON.stringify(bodyCheck(f)) : "");

  const authUrlChanged = computed(
    () => authState.value !== null && authUrl.value.trim() !== authState.value.public_url,
  );
  const authModeChanged = computed(
    () => authState.value !== null && authMode.value !== authState.value.local.mode,
  );
  const authProvider = computed<FournisseurAuth | null>(() => {
    const f = authForm.value;
    return f && !f.isNew ? (authState.value?.providers.find((p) => p.id === f.id) ?? null) : null;
  });
  /** Admin groups entered while this SSO does not require a second factor (same rule as the server). */
  const authAdminWithoutSecondFactor = computed(() => {
    const f = authForm.value;
    return !!f && f.admin_groups.length > 0 && !secondFacteurDemande(typedRequirements(f));
  });
  /** Save is unavailable: the server refuses active admin groups without a required second factor. */
  const authRolesLocked = computed(
    () => authAdminWithoutSecondFactor.value && !!authForm.value?.roles_enabled,
  );
  /** True when the active admin groups, or the way to read them, are new or changed from the saved state. */
  const authAdminToConfirm = computed(() => {
    const f = authForm.value;
    if (!f || !f.roles_enabled || f.admin_groups.length === 0) return false;
    const p = authProvider.value;
    if (!p || !p.roles.enabled) return true;
    const a = [...p.roles.admin_groups].sort();
    const b = [...f.admin_groups].sort();
    if (a.length !== b.length || a.some((x, i) => x !== b[i])) return true;
    const sortedWords = (t: string[]): string => [...t].sort().join(" ");
    return (
      f.groups_claim.trim() !== p.groups_claim ||
      sortedWords(words(f.required_acr)) !== sortedWords(p.required_acr) ||
      sortedWords(words(f.required_amr)) !== sortedWords(p.required_amr) ||
      sortedWords(words(f.mfa_acr)) !== sortedWords(p.mfa_acr)
    );
  });
  const authActive = computed(() => (authState.value?.providers ?? []).filter((p) => p.active));
  /** Reason the public address cannot be changed (empty text: editable). */
  const authUrlFrozen = computed(() =>
    authState.value?.providers.some((p) => p.enabled) ? t("admin:sso.drawer.locked_active_source") : "",
  );
  /** Reason "Administrators only" cannot be chosen: no active provider (going back to "All accounts" stays possible). */
  const authModeAdminsReason = computed(() => {
    const state = authState.value;
    if (!state || state.local.mode === "admins" || authActive.value.length > 0) return "";
    return t("admin:sso.drawer.no_active_source");
  });
  /** Warning of the "Local sign-in" card: admins only with no active source (empty text: nothing to say). */
  const authModeHelp = computed(() =>
    authState.value?.local.mode === "admins" && authActive.value.length === 0
      ? t("admin:sso.drawer.admins_only_warning")
      : "",
  );

  /** Copies the read state; a settings field changed on screen is only overwritten for the saved card (`force`). */
  function apply(r: ReglagesAuthConsole, force: "url" | "mode" | null = null): void {
    const keepUrl = authUrlChanged.value && force !== "url";
    const keepMode = authModeChanged.value && force !== "mode";
    authState.value = r;
    if (!keepUrl) authUrl.value = r.public_url;
    if (!keepMode) authMode.value = r.local.mode;
  }

  /** API call: fully validated state, or the server message. */
  async function call(method: string, path: string, body?: unknown): Promise<Reply> {
    const init = { method };
    if (method === "DELETE") {
      const r = await http.request(BASE + path, init);
      return r.type === "ok" ? {} : { error: serverError(r) ?? "" };
    }
    const r = await http.request(
      BASE + path,
      init,
      body === undefined ? { schema: schemaReglagesAuth } : { json: body, schema: schemaReglagesAuth },
    );
    return r.type === "ok" ? { r: r.value } : { error: serverError(r) ?? "" };
  }

  async function loadEnterpriseAuth(): Promise<void> {
    const me = ++sequence;
    await trackLoading(
      LOADER_NAME,
      async () => {
        const r = await http.request(BASE, {}, { schema: schemaReglagesAuth });
        if (me !== sequence) return true;
        if (r.type !== "ok") return false;
        apply(r.value);
        return true;
      },
      loadEnterpriseAuth,
    );
  }

  /** Saves the "Public address" or "Local passwords" card: only its field is sent. */
  async function authSaveSettings(part: "url" | "mode"): Promise<boolean> {
    const state = authState.value;
    if (!state || authBusy.value) return false;
    const body: Record<string, unknown> = {};
    if (part === "url" && authUrlChanged.value) body["public_url"] = authUrl.value.trim();
    if (part === "mode" && authModeChanged.value) body["local"] = { mode: authMode.value };
    if (Object.keys(body).length === 0) return true;
    if (body["local"] && authMode.value === "admins") {
      if (authModeAdminsReason.value !== "") return false;
      const ok = await ctx.openConfirm(
        t("admin:sso.local.restricted_title"),
        t("admin:sso.local.restricted_body"),
        true,
        t("common:actions.confirm"),
      );
      if (!ok) return false;
    }
    const cardError = part === "url" ? authUrlError : authModeError;
    authBusy.value = true;
    cardError.value = "";
    try {
      const { r, error } = await call("PUT", "/settings", body);
      if (!r) {
        cardError.value = error ?? "";
        return false;
      }
      apply(r, part);
      showToast(t("admin:sso.settings_saved"), "success");
      return true;
    } finally {
      authBusy.value = false;
    }
  }

  /** Forgets the test result (and the reply of a test still in flight). */
  function clearTrial(): void {
    trialSequence += 1;
    keyTrial = "";
    authCheck.value = null;
    authCheckError.value = "";
    authCheckRunning.value = false;
  }

  /** Stops waiting for a sign-in trial and forgets its result. */
  function stopTrialWait(): void {
    trialSeq += 1;
    if (trialTimer !== null) clearTimeout(trialTimer);
    trialTimer = null;
    authTrial.value = null;
    authTrialSteps.value = [];
    authTrialError.value = "";
    authTrialRunning.value = false;
    authTrialPending.value = false;
  }

  /** After rendering, puts focus on a control of the drawer (on the drawer itself if it is greyed out). */
  function focusInDrawer(selector: string): void {
    void ctx.nextTick().then(() => {
      const drawer = authDrawer.value;
      const target = drawer?.querySelector<HTMLInputElement>(selector) ?? null;
      (target && !target.disabled ? target : drawer)?.focus();
    });
  }

  function openDrawer(f: ProviderForm): void {
    if (!authForm.value) focusGuard.remember();
    stopTrialWait();
    authDrawerError.value = "";
    authForm.value = f;
    clearTrial();
    void ctx.nextTick().then(() => {
      const el = authDrawer.value;
      (el?.querySelector<HTMLElement>("input, select, textarea") ?? el)?.focus();
    });
  }
  function authNew(): void {
    openDrawer(emptyForm());
  }
  function authEdit(id: string): void {
    const f = authState.value?.providers.find((p) => p.id === id);
    if (f) openDrawer(formOf(f));
  }
  function authClose(): void {
    clearTrial();
    stopTrialWait();
    const open = authForm.value !== null;
    authForm.value = null;
    authDrawerError.value = "";
    if (open) focusGuard.restore();
  }
  function authKey(ev: KeyboardEvent): void {
    trapTab(ev, authDrawer.value);
  }

  // The check result clears as soon as the checked settings change on screen.
  watch(
    () => keyCheck(authForm.value),
    (key) => {
      if (key !== keyTrial) clearTrial();
    },
  );

  // Enabled, even from another session: the drawer is re-read from the server (typed label and freshness kept); never a typed secret.
  watch(authProvider, (p, before) => {
    const f = authForm.value;
    if (!f || !p?.enabled) return;
    if (before?.id === p.id && !before.enabled) authForm.value = reread(p, f, before);
    else f.secret = "";
  });

  // Identifier of a new provider derived from the label until the administrator types it.
  watch(
    () => authForm.value?.label,
    (label) => {
      const f = authForm.value;
      if (f && f.isNew && !f.id_touche) f.id = idOf(label ?? "");
    },
  );

  watch(e.adminTab, (page) => {
    if (page !== "oidc") {
      stopTrialWait();
      authForm.value = null;
    }
  });

  function authAddGroup(key: GroupList = "required_groups"): void {
    const f = authForm.value;
    if (!f) return;
    const g = f[LIST_INPUTS[key]].trim();
    if (g === "") return;
    const max =
      key === "required_groups" ? (authState.value?.bounds.required_groups_max ?? 0) : ROLE_GROUPS_MAX;
    if (f[key].length >= max) {
      authDrawerError.value = t("admin:sso.drawer.groups_max", { max });
      return;
    }
    if (!f[key].includes(g)) f[key].push(g);
    f[LIST_INPUTS[key]] = "";
  }
  function authRemoveGroup(key: GroupList, i: number): void {
    authForm.value?.[key].splice(i, 1);
  }
  function authAddMapping(): void {
    const f = authForm.value;
    const external = f?.map_externe.trim() ?? "";
    if (!f || external === "" || f.map_groupe < 1) return;
    if (f.map.length >= MATCHES_MAX) {
      authDrawerError.value = t("admin:sso.drawer.mappings_max", { max: MATCHES_MAX });
      return;
    }
    if (!f.map.some((c) => c.external === external && c.group_id === f.map_groupe))
      f.map.push({ external: external, group_id: f.map_groupe });
    f.map_externe = "";
    f.map_groupe = 0;
  }
  function authRemoveMapping(i: number): void {
    authForm.value?.map.splice(i, 1);
  }

  /** Reason a field cannot be changed (empty text: editable): linked accounts, then enabled provider (label and freshness excepted). */
  function authFrozen(field: string): string {
    const p = authProvider.value;
    if (!p) return "";
    if (p.identities > 0 && FROZEN_BY_ACCOUNTS.includes(field)) return t("admin:sso.drawer.frozen_linked");
    return p.enabled && !EDITABLE_ACTIVE.includes(field) ? t("admin:sso.drawer.locked_active") : "";
  }

  /** Drawer banner: what can no longer be changed (empty text: everything can). */
  const authStateDrawer = computed(() => {
    const p = authProvider.value;
    if (!authForm.value || !p) return "";
    if (p.enabled) return t("admin:sso.drawer.state_active_editable");
    return p.identities > 0 ? t("admin:sso.drawer.state_frozen") : "";
  });

  /** True when the drawer differs from the saved settings (typed secret included): what would be sent on save. */
  const authChanged = computed(() => {
    const f = authForm.value;
    const p = authProvider.value;
    if (!f || !p) return true;
    return f.secret !== "" || JSON.stringify(bodyProvider(f)) !== JSON.stringify(bodyProvider(formOf(p)));
  });

  /** Activation conditions from the saved settings, then the drawer's: nothing pending a save. */
  const authConditions = computed((): ActivationCondition[] =>
    authState.value
      ? [
          ...activationConditions(authState.value, authProvider.value),
          { id: "saved", ok: !authChanged.value, reason: t("admin:sso.drawer.unsaved"), inoperative: "" },
        ]
      : [],
  );

  /** Reason the provider cannot be enabled (empty text: can be enabled). */
  const authActivationReason = computed(() => {
    if (!authState.value || !authForm.value) return "";
    if (!authProvider.value) return t("admin:sso.drawer.source_unsaved");
    return authConditions.value.find((c) => !c.ok)?.reason ?? "";
  });

  /** Reason "Test" is unavailable (empty text: available). */
  const authTrialReason = computed(() => {
    const f = authForm.value;
    if (!f) return "";
    if (f.isNew || !authProvider.value) return t("admin:sso.drawer.source_unsaved");
    if (authProvider.value.enabled) return t("admin:sso.drawer.disable_first");
    return authState.value?.public_url === "" ? t("admin:sso.conditions.base_url") : "";
  });

  /** Addresses to declare at an OIDC provider; empty until the public address or identifier is missing. */
  const authAddresses = computed(() => {
    const f = authForm.value;
    const base = authState.value?.public_url ?? "";
    const id = f?.id.trim() ?? "";
    if (!f || base === "" || !REGEX_ID_FOURNISSEUR.test(id)) return null;
    return {
      retour: `${base}/api/auth/oidc/${id}/callback`,
      deconnexion: `${base}/api/auth/oidc/${id}/backchannel-logout`,
    };
  });
  /** What is missing to write the addresses to declare (empty text: nothing). */
  const authAddressesMissing = computed(() => {
    const id = authForm.value?.id.trim() ?? "";
    if ((authState.value?.public_url ?? "") === "") return t("admin:sso.conditions.base_url");
    if (id === "") return t("admin:sso.drawer.id_missing");
    return REGEX_ID_FOURNISSEUR.test(id) ? "" : t("admin:sso.drawer.id_invalid");
  });

  async function sendSecret(id: string, secret: string): Promise<boolean> {
    const { r, error } = await call("PUT", `/providers/${encodeURIComponent(id)}/secret`, { secret });
    if (!r) {
      authDrawerError.value = error ?? "";
      return false;
    }
    apply(r);
    return true;
  }

  /** Creates or updates the drawer's provider, then stores the typed secret if it stays disabled; the drawer stays open, re-read from the saved settings. */
  async function authSave(): Promise<boolean> {
    const f = authForm.value;
    const state = authState.value;
    if (!f || !state || authBusy.value) return false;
    authDrawerError.value = "";
    const enabledProvider = authProvider.value?.enabled ? authProvider.value : null;
    if (!enabledProvider && authRolesLocked.value) return false;
    const confirm = !enabledProvider && authAdminToConfirm.value;
    if (
      confirm &&
      !(await confirmByWord(
        ctx,
        t("admin:sso.admin_role_title"),
        t("admin:sso.admin_role_body", { word: t("admin:sso.confirm_word") }),
        t("admin:sso.confirm_word"),
        t("common:actions.confirm"),
      ))
    )
      return false;
    if (authBusy.value) return false;
    authBusy.value = true;
    const add = f.isNew;
    const keyBefore = keyCheck(f);
    let secretSent = false;
    try {
      if (enabledProvider) {
        const body = bodyActive(f, enabledProvider);
        if (typeof body === "string") {
          authDrawerError.value = body;
          return false;
        }
        const saved = { ...formOf(enabledProvider), label: f.label, freshness_days: f.freshness_days };
        const discarded =
          f.secret !== "" || JSON.stringify(bodyProvider(saved)) !== JSON.stringify(bodyProvider(f));
        if (body) {
          const { r, error } = await call("PUT", `/providers/${encodeURIComponent(f.id)}`, body);
          if (!r) {
            authDrawerError.value = error ?? "";
            return false;
          }
          apply(r);
        }
        if (discarded) {
          const p = authProvider.value;
          if (p && authForm.value === f) authForm.value = reread(p, f, enabledProvider);
          authDrawerError.value = t("admin:sso.drawer.active_only_name");
          return false;
        }
      } else {
        const body = bodyProvider(f);
        if (typeof body === "string") {
          authDrawerError.value = body;
          return false;
        }
        if (confirm) body["confirm_admin_mapping"] = true;
        const { r, error } = f.isNew
          ? await call("POST", "/providers", body)
          : await call("PUT", `/providers/${encodeURIComponent(f.id)}`, body);
        if (!r) {
          authDrawerError.value = error ?? "";
          return false;
        }
        apply(r);
        f.isNew = false;
        f.id = f.id.trim();
        if (f.secret !== "") {
          if (authProvider.value?.enabled) {
            authDrawerError.value = t("admin:sso.drawer.secret_not_saved");
            return false;
          }
          if (!(await sendSecret(f.id, f.secret))) return false;
          f.secret = "";
          secretSent = true;
        }
      }
      if (add) showToast(t("admin:sso.source_added"), "success");
      const p = authProvider.value;
      if (p && authForm.value === f) {
        authForm.value = formOf(p);
        if (secretSent) clearTrial();
        else if (keyTrial === keyBefore) keyTrial = keyCheck(authForm.value);
      }
      return true;
    } finally {
      authBusy.value = false;
    }
  }

  async function authDeleteSecret(): Promise<void> {
    const f = authForm.value;
    if (!f || f.isNew || authBusy.value || authProvider.value?.enabled !== false) return;
    const ok = await ctx.openConfirm(
      t("admin:sso.secret_delete_title"),
      t("admin:sso.secret_delete_body"),
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    authBusy.value = true;
    authDrawerError.value = "";
    try {
      await sendSecret(f.id, "");
    } finally {
      authBusy.value = false;
    }
  }

  /** Tests the form settings as they are; the result clears as soon as these settings change on screen. */
  async function authTest(): Promise<void> {
    const f = authForm.value;
    const state = authState.value;
    if (!f || !state || authCheckRunning.value) return;
    const body = bodyCheck(f);
    if (typeof body === "string") {
      authCheckError.value = body;
      authCheck.value = null;
      return;
    }
    const me = ++trialSequence;
    keyTrial = JSON.stringify(body);
    authCheck.value = null;
    authCheckError.value = "";
    authCheckRunning.value = true;
    const r = await http.request(
      `${BASE}/providers/test`,
      { method: "POST" },
      { json: body, schema: schemaReponseEssaiFournisseur },
    );
    if (me !== trialSequence) return;
    authCheckRunning.value = false;
    authCheck.value = r.type === "ok" ? r.value : null;
    const error = r.type === "ok" ? "" : (serverError(r) ?? "");
    authCheckError.value = error;
  }

  /** Polls the last result every 2 s, 5 minutes at most, until a result later than the launch. */
  function awaitTrial(id: string, since: number, previous: number): void {
    const token = ++trialSeq;
    const end = Date.now() + TRIAL_WAIT_MS;
    authTrialPending.value = true;
    const turn = async (): Promise<void> => {
      trialTimer = null;
      const r = await http.request(
        `${BASE}/providers/${encodeURIComponent(id)}/trial`,
        {},
        { schema: schemaReponseDernierEssai },
      );
      const result = r.type === "ok" ? (r.value.result ?? null) : null;
      if (token !== trialSeq) return;
      if (result !== null && result.at >= since - 2 && result.at > previous) {
        authTrial.value = result;
        authTrialPending.value = false;
        await loadEnterpriseAuth();
        return;
      }
      if (Date.now() >= end) {
        authTrialPending.value = false;
        authTrialError.value = t("admin:sso.trial.expired_retry");
        return;
      }
      trialTimer = setTimeout(() => void turn(), TRIAL_STEP_MS);
    };
    trialTimer = setTimeout(() => void turn(), TRIAL_STEP_MS);
  }

  /** Launches the sign-in trial: steps, then, if they pass, the address opens in a new tab. */
  async function authTryConnection(): Promise<void> {
    const f = authForm.value;
    if (!f || f.isNew || authTrialRunning.value) return;
    const id = f.id;
    const previous = authTrial.value?.at ?? 0;
    stopTrialWait();
    const since = serverNowSeconds();
    const token = trialSeq;
    authTrialRunning.value = true;
    try {
      const reply = await http.request(
        `${BASE}/providers/${encodeURIComponent(id)}/trial`,
        { method: "POST" },
        { json: {}, schema: schemaReponseLancementEssai },
      );
      if (token !== trialSeq) return;
      if (reply.type !== "ok") {
        const h = reply.type === "conflict" ? schemaHoteNonCanonique.safeParse(reply.error.raw) : null;
        authTrialError.value = h?.success
          ? t("admin:sso.trial.open_from", { canonical: h.data.canonical })
          : (serverError(reply) ?? "");
        return;
      }
      const r = reply.value;
      authTrialSteps.value = r.steps;
      const url = r.ok ? httpsUrl(r.url) : null;
      if (url === null) {
        if (r.ok) authTrialError.value = t("admin:sso.errors.request_failed");
        return;
      }
      window.open(url, "_blank", "noopener");
      awaitTrial(id, since, previous);
    } finally {
      if (token === trialSeq) authTrialRunning.value = false;
    }
  }

  /** Enables or disables the drawer's provider, then reloads the drawer from the rendered state; focus stays on the button. */
  async function authToggle(activer: boolean): Promise<boolean> {
    const f = authForm.value;
    const p = authProvider.value;
    if (!f || !p || authBusy.value) return false;
    if (activer && authActivationReason.value !== "") return false;
    if (!activer) {
      const ok = await ctx.openConfirm(
        t("admin:sso.disable_title"),
        t("admin:sso.disable_body", {
          label: p.label,
          lost: authChanged.value ? t("admin:sso.disable_lost") : "",
        }),
        true,
        t("admin:sso.disable"),
      );
      if (!ok) return false;
    }
    authBusy.value = true;
    authDrawerError.value = "";
    try {
      const { r, error } = await call(
        "POST",
        `/providers/${encodeURIComponent(f.id)}/${activer ? "enable" : "disable"}`,
      );
      if (!r) {
        authDrawerError.value = error ?? "";
        return false;
      }
      apply(r);
      const read = r.providers.find((x) => x.id === f.id);
      if (read && authForm.value === f) authForm.value = formOf(read);
      return true;
    } finally {
      authBusy.value = false;
      focusInDrawer("[data-bascule] input");
    }
  }

  /** Deletes a provider after typing its identifier; `ouvert`: called from the drawer. */
  async function authDelete(id: string, open = true): Promise<boolean> {
    if (authBusy.value || id === "") return false;
    const ok = await confirmByWord(
      ctx,
      t("admin:sso.delete_title"),
      t("admin:sso.delete_body", { id }),
      id,
      t("common:actions.delete"),
    );
    if (!ok) return false;
    authBusy.value = true;
    authDrawerError.value = "";
    authListError.value = "";
    try {
      const { error } = await call("DELETE", `/providers/${encodeURIComponent(id)}`);
      if (error !== undefined) {
        if (open) authDrawerError.value = error;
        else authListError.value = error;
        return false;
      }
      if (open) authClose();
      showToast(t("admin:sso.deleted"), "success");
    } finally {
      authBusy.value = false;
    }
    await loadEnterpriseAuth();
    return true;
  }

  async function authCopy(text: string): Promise<void> {
    try {
      await copyText(text);
      showToast(t("admin:sso.address_copied"), "success");
    } catch {
      showToast(t("admin:sso.copy_failed"), "error");
    }
  }

  return {
    authState,
    authUrl,
    authMode,
    authUrlError,
    authModeError,
    authListError,
    authUrlChanged,
    authModeChanged,
    authUrlFrozen,
    authModeAdminsReason,
    authModeHelp,
    authBusy,
    authForm,
    authDrawerError,
    authDrawer,
    authProvider,
    authActive,
    authAdminWithoutSecondFactor,
    authRolesLocked,
    authAddMapping,
    authRemoveMapping,
    authAddresses,
    authAddressesMissing,
    authStateDrawer,
    authChanged,
    authActivationReason,
    authTrialReason,
    authCheck,
    authCheckRunning,
    authCheckError,
    authTest,
    authTrial,
    authTrialSteps,
    authTrialRunning,
    authTrialPending,
    authTrialError,
    authTryConnection,
    loadEnterpriseAuth,
    authSaveSettings,
    authNew,
    authEdit,
    authClose,
    authKey,
    authAddGroup,
    authRemoveGroup,
    authFrozen,
    authSave,
    authDeleteSecret,
    authToggle,
    authDelete,
    authCopy,
  };
}
