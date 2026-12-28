// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/disk-config.test.ts — console › Sandbox: "Disk space" block (alert and refusal thresholds of the N-08 harness) read, completed by its defaults, sent back on save, indexed for the palette. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAUTS_SEUILS_DISQUE } from "@elpis/contracts";
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupAdmin } from "../../src/features/admin/console";
import { DEFAULT_DISK } from "../../src/features/admin/state";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { ADMIN_FIELDS } from "virtual:admin-fields";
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
};

function mount(disk?: unknown) {
  const corps: unknown[] = [];
  const route = (url: string, init?: RequestInit): Response => {
    if (url === "/api/admin/executors" && init?.method === "POST") {
      corps.push(JSON.parse(String(init.body)));
      return json({ ok: true, config: {}, warnings: [], stale_containers: [] });
    }
    if (url === "/api/admin/executors")
      return json({
        config: disk === undefined ? CONFIG : { ...CONFIG, disk },
        image: "elpis/sandbox:1.0.0",
      });
    return json({});
  };
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> => Promise.resolve(route(url, init));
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
  const A = setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
  return { A, corps };
}

describe("console › Sandbox › Espace disque (harnais N-08)", () => {
  it("défauts du contrat : alerte 85 %, refus 97 % ; serveur sans section disk → défauts", async () => {
    expect(DEFAULT_DISK).toEqual(DEFAUTS_SEUILS_DISQUE);
    expect(DEFAULT_DISK).toEqual({ warn_pct: 85, refuse_pct: 97 });
    const { A } = mount();
    await A.loadExecConfig();
    expect(A.execConfig.value.disk).toEqual(DEFAULT_DISK);
  });

  it("lecture : seuils servis par le core repris dans le formulaire", async () => {
    const { A } = mount({ warn_pct: 50, refuse_pct: 60 });
    await A.loadExecConfig();
    expect(A.execConfig.value.disk).toEqual({ warn_pct: 50, refuse_pct: 60 });
  });

  it("enregistrement : la section disk modifiée part dans le corps", async () => {
    const { A, corps } = mount();
    await A.loadExecConfig();
    A.execConfig.value.disk.warn_pct = 70;
    A.execConfig.value.disk.refuse_pct = 90;
    expect(await A.saveExecConfig()).toBe(true);
    const sent = corps[0] as { executors: { disk: Record<string, number> } };
    expect(sent.executors.disk).toEqual({ warn_pct: 70, refuse_pct: 90 });
  });

  it("deux champs indexés pour la palette, bornes du serveur dans le formulaire, rappel alerte < refus", () => {
    const paths = ADMIN_FIELDS.filter((c) => c.path.startsWith("disk.")).map((c) => [
      c.path,
      c.page,
      c.store,
    ]);
    expect(paths.sort()).toEqual([
      ["disk.refuse_pct", "sandbox-limits", "exec"],
      ["disk.warn_pct", "sandbox-limits", "exec"],
    ]);
    const vue = readFileSync(
      join(import.meta.dirname, "..", "..", "src", "components", "admin", "SandboxPage.vue"),
      "utf8",
    );
    expect(vue).toMatch(/id="sb-disk-warn"[\s\S]*?min="10"\s+max="99"/u);
    expect(vue).toMatch(/id="sb-disk-refuse"[\s\S]*?min="11"\s+max="100"/u);
    expect(vue).toContain("disk.warn_pct >= adm.execConfig.disk.refuse_pct");
  });
});
