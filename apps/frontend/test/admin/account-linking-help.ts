// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/account-linking-help.ts — mounting of the SSO OpenID Connect page with a fake server, for the tests of the page, its drawer and the accounts' identities. */
import * as Vue from "vue";
import { createApp, defineComponent, h, reactive, ref } from "vue";
import type { App } from "vue";

import ConsoleModals from "../../src/components/admin/ConsoleModals.vue";
import AccountsPage from "../../src/components/admin/AccountsPage.vue";
import EnterpriseSignInPage from "../../src/components/admin/EnterpriseSignInPage.vue";
import { setupAdmin } from "../../src/features/admin/console";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json, vider } from "../aides";

export const BOUNDS = {
  providers_max: 10,
  label_max: 40,
  required_groups_max: 20,
  secret_max: 16384,
  freshness_days: { min: 1, max: 90, default: 14 },
  clock_skew_sec: { min: 0, max: 300, default: 60 },
};

const COMMUN = {
  enabled: true,
  ca_pem: "",
  required_groups: ["elpis"],
  roles: { enabled: false, admin_groups: [], moderator_groups: [] },
  group_map: { enabled: false, map: [] },
  freshness_days: 14,
  has_secret: true,
  tested: true,
  active: true,
  identities: 0,
};
export const OIDC = {
  ...COMMUN,
  enabled: false,
  tested: false,
  active: false,
  type: "oidc" as const,
  id: "sso",
  label: "SSO siège",
  issuer: "https://sso.example.lan/realms/x",
  client_id: "elpis",
  client_auth: "basic" as const,
  scopes: ["openid", "profile", "email"],
  subject_claim: "sub",
  username_claim: "preferred_username",
  email_claim: "email",
  name_claim: "name",
  groups_claim: "groups",
  required_acr: [],
  required_amr: [],
  mfa_acr: [],
  max_age_sec: 0,
  clock_skew_sec: 60,
  session_max_age_sec: 0,
  logout: { rp_initiated: false, backchannel: false },
};

export function state(providers: unknown[], over: Record<string, unknown> = {}) {
  return {
    public_url: "https://elpis.example.lan",
    local: { mode: "all" },
    providers,
    invalid_providers: [],
    prerequisites: { public_url_https: true, cookie_secure: true, local_admins: 1 },
    bounds: BOUNDS,
    ...over,
  };
}

export function compteConsole(id: number, name: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    username: name,
    is_admin: 0,
    created_at: 1,
    avatar: null,
    suspended_at: 0,
    suspended_by: null,
    group_names: "",
    group_ids: [],
    sandbox_quota_mb: 0,
    network_profile_id: "",
    forced_network_profile_id: "",
    sandbox_used_mb: 0,
    identity: null,
    has_local_password: true,
    llm_engine_keys: null,
    llm_can_manage_models: null,
    llm_effective_engine_keys: null,
    llm_engine_source: "default",
    llm_effective_can_manage_models: true,
    llm_manage_source: "default",
    ...extra,
  };
}

type Reponse = Response | (() => Response | Promise<Response>);
let app: App | null = null;
export function demonter(): void {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
}

export function mount(
  initial: unknown = state([]),
  opts: { page?: "oidc" | "accounts"; utilisateurs?: unknown[]; accepter?: boolean } = {},
) {
  const appels: string[] = [];
  const corps: Record<string, unknown[]> = {};
  const reponses: Record<string, Reponse[]> = {};
  const confirmations: string[] = [];
  const messages: string[] = [];
  const mots: string[] = [];
  const textes: string[] = [];
  const toasts: string[] = [];
  let accepter = opts.accepter ?? true;
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> => {
    const key = (init?.method ?? "GET") + " " + url.split("?")[0];
    appels.push((init?.method ?? "GET") + " " + url);
    if (init?.body) (corps[key] ??= []).push(JSON.parse(String(init.body)));
    const file = reponses[key];
    const r = file && file.length > 1 ? file.shift() : file?.[0];
    if (r) return Promise.resolve(typeof r === "function" ? r() : r.clone());
    if (key === "GET /api/admin/auth") return Promise.resolve(json(initial));
    if (/^GET \/api\/admin\/auth\/providers\/[^/]+\/prelinks$/u.test(key))
      return Promise.resolve(json({ items: [] }));
    if (key === "GET /api/admin/users-with-groups")
      return Promise.resolve(
        json({ users: opts.utilisateurs ?? [], groups: [], network_profiles: [], desktop_targets: [] }),
      );
    return Promise.resolve(json({}, 404));
  };
  const refs: RefsAdmin = {
    user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: (m: string) => {
      toasts.push(m);
    },
    openConfirm: (title, message) => {
      confirmations.push(title);
      messages.push(message);
      return Promise.resolve(accepter);
    },
    openTypedConfirm: (_t, text, word) => {
      textes.push(text);
      mots.push(word);
      return Promise.resolve(accepter);
    },
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const A = setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
  A.adminTab.value = opts.page ?? "oidc";
  const adm = reactive({ ...A, user: { id: 1, username: "root" } }) as unknown as AdminDomain;
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp(
    defineComponent({
      setup: () => () =>
        h("div", [h(opts.page === "accounts" ? AccountsPage : EnterpriseSignInPage), h(ConsoleModals)]),
    }),
  );
  app.provide(ADMIN_KEY, adm);
  app.mount(hote);
  return {
    A,
    hote,
    appels,
    corps,
    reponses,
    confirmations,
    messages,
    mots,
    textes,
    toasts,
    refuser: () => {
      accepter = false;
    },
  };
}

export const el = <T extends HTMLElement>(sel: string): T | null => document.querySelector<T>(sel);
export const tous = <T extends HTMLElement>(sel: string): T[] => [...document.querySelectorAll<T>(sel)];
export async function click(sel: string): Promise<void> {
  el(sel)?.click();
  await vider();
}
export async function type(sel: string, value: string): Promise<void> {
  const c = el<HTMLInputElement | HTMLSelectElement>(sel);
  if (!c) throw new Error("champ absent : " + sel);
  c.value = value;
  c.dispatchEvent(new Event(c.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  await vider();
}
/** Va à l'étape `n` du tiroir SSO ; les modifications partent avant, comme au clic dans l'interface. */
export async function step(n: number): Promise<void> {
  await click(`[data-etape="${n}"]`);
  await vider();
}
export async function tick(c: HTMLInputElement | null): Promise<void> {
  if (!c) throw new Error("case absente");
  c.click();
  await vider();
}
export { vider };
