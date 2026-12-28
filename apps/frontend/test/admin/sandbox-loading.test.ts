// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/sandbox-loading.test.ts — console › Sandbox: settings shown only once read from the core (no input on default values overwritten afterwards). */
import * as Vue from "vue";
import { createApp, defineComponent, h, nextTick, reactive, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import SandboxPage from "../../src/components/admin/SandboxPage.vue";
import { SessionManager } from "../../src/features/auth/session";
import { setupAdmin } from "../../src/features/admin/console";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import { DEFAULT_DISK, DEFAULT_JOBS } from "../../src/features/admin/state";
import { loadingOf, resetLoadTracking } from "../../src/features/admin/load-tracking";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const CONFIG = {
  limits: { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 },
  force_user_docker: false,
  idle_kill_hours: 24,
  network_profiles: [],
  exec_user: "10001:10001",
  runtime: "",
  extra_run_args: [],
  jobs: { ...DEFAULT_JOBS, max_per_chat: 4 },
};

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  resetLoadTracking();
});

function domaine(statuses: number[]) {
  const fetchFaux = (url: string): Promise<Response> => {
    if (url === "/api/admin/executors") {
      const status = statuses.shift() ?? 200;
      return Promise.resolve(
        status === 200 ? json({ config: CONFIG, image: "elpis/sandbox:1.0.0" }) : json({}, status),
      );
    }
    return Promise.resolve(json({}));
  };
  const refs: RefsAdmin = {
    user: ref({ username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: () => undefined,
    openConfirm: () => Promise.resolve(true),
    openTypedConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  return setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
}

function mount(tab: string, execLoaded: boolean) {
  const adm = reactive({
    adminTab: tab,
    execLoaded,
    execHealthcheck: null,
    execExtraArgsText: "",
    execConfig: {
      image: "elpis/sandbox:1.0.0",
      limits: { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 },
      force_user_docker: false,
      idle_kill_hours: 24,
      network_profiles: [],
      exec_user: "10001:10001",
      runtime: "",
      extra_run_args: [],
      jobs: { ...DEFAULT_JOBS },
      disk: { ...DEFAULT_DISK },
    },
    netFields: [],
    toolhosts: null,
    sandboxContainers: [],
    staleNetContainers: [],
  }) as unknown as AdminDomain;
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp(defineComponent({ setup: () => () => h(SandboxPage) }));
  app.provide(ADMIN_KEY, adm);
  app.mount(hote);
  return { hote, adm };
}

describe("console › Sandbox : réglages lus avant d'être présentés", () => {
  it("le domaine ne se dit chargé qu'après une lecture réussie ; un échec est suivi avec « Réessayer »", async () => {
    const A = domaine([500, 200]);
    expect(A.execLoaded.value).toBe(false);
    await A.loadExecConfig();
    expect(A.execLoaded.value).toBe(false);
    const [failure] = loadingOf(["loadExecConfig"]).failures;
    expect(failure?.name).toBe("loadExecConfig");
    await failure?.retry();
    expect(A.execLoaded.value).toBe(true);
    expect(A.execConfig.value.jobs.max_per_chat).toBe(4);
    expect(loadingOf(["loadExecConfig"]).failures).toEqual([]);
  });

  it.each(["sandbox-limits", "sandbox-network"])(
    "%s : pas de champ sur des valeurs par défaut tant que le core n'a pas répondu",
    async (tab) => {
      const { hote, adm } = mount(tab, false);
      expect(hote.querySelector(`#${tab}`)).toBeNull();
      expect(hote.querySelector("input, select, textarea")).toBeNull();
      expect(hote.querySelector('[aria-busy="true"]')).not.toBeNull();
      adm.execLoaded = true;
      await nextTick();
      expect(hote.querySelector('[aria-busy="true"]')).toBeNull();
      expect(hote.querySelector(`#${tab}`)).not.toBeNull();
    },
  );
});
