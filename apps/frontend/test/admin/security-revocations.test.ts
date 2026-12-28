// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/security-revocations.test.ts — console › Sessions: an account revocation can be read (expiry, help) but not lifted. */
import * as Vue from "vue";
import { createApp, h, proxyRefs, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import SecurityPage from "../../src/components/admin/SecurityPage.vue";
import { setupAdmin } from "../../src/features/admin/console";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json, vider } from "../aides";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

async function mountPage(): Promise<HTMLElement> {
  const fetchFaux = (): Promise<Response> => Promise.resolve(json({ ok: true }));
  const refs: RefsAdmin = {
    user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: () => undefined,
    openConfirm: () => Promise.resolve(false),
    openTypedConfirm: () => Promise.resolve(false),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const A = setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
  A.adminTab.value = "sessions";
  A.configForm.value = {
    security: {
      password_policy: {},
      session: {
        max_age_sec: 3600,
        idle_timeout_sec: 0,
        cookie_name: "c",
        same_site: "lax",
        https_only: false,
      },
    },
  } as unknown as typeof A.configForm.value;
  A.securityOverview.value = {
    session_cfg: { max_age_sec: 3600, global_min_ts: 0 },
    revoked_users: [{ user_id: 7, username: "bob", session_min_ts: 1_800_000_000 }],
  } as unknown as typeof A.securityOverview.value;
  const domaine = proxyRefs({ ...A, user: { id: 1, username: "root" } }) as unknown as AdminDomain;
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(SecurityPage) });
  app.provide(ADMIN_KEY, domaine);
  app.mount(host);
  await vider();
  return host;
}

describe("révocations individuelles", () => {
  it("pas de bouton « Lever » : l'échéance et l'aide sont affichées", async () => {
    const host = await mountPage();
    const text = host.textContent ?? "";
    expect(text).not.toContain("Lever");
    expect(text).toContain("Révocation en vigueur jusqu'au");
    expect(text).toContain("Une révocation ne se lève pas");
    expect(text).toContain("La personne peut se reconnecter tout de suite.");
  });
});
