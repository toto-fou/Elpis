// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/activity.test.ts — Activité › Appels d'outils et Exécutions : requêtes (pagination, recherche, tri, filtres), en-têtes aria-sort, pied « 1-50 sur N », lien run_id. */
import * as Vue from "vue";
import { createApp, defineComponent, h, reactive, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import ToolCallsTab from "../../src/components/admin/ToolCallsTab.vue";
import RunsTab from "../../src/components/admin/RunsTab.vue";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import { setupAdmin } from "../../src/features/admin/console";
import { setupAdminRuns } from "../../src/features/admin/runs";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { isRunId } from "../../src/features/admin/activity-labels";
import { writePeriod, readPeriod } from "../../src/features/admin/period";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json, vider } from "../aides";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const ERROR = {
  ts: 1_780_000_000,
  run_id: "subagent-ab12cd34ef56gh",
  user_id: 3,
  pipeline_id: null,
  node_id: "n1",
  member_id: null,
  tool_name: "shell",
  server_name: "srv",
  status: "error",
  duration_ms: 45,
  error_short: "exit 1",
};
const SUMMARY = {
  totals: { n: 10, total_ms: 10, n_error: 4, n_blocked: 2, n_timeout: 1 },
  per_tool: [
    { tool_name: "shell", n: 6, total_ms: 6, n_failed: 4, avg_ms: 1 },
    { tool_name: "git", n: 4, total_ms: 4, n_failed: 3, avg_ms: 1 },
  ],
  hours: 24,
};

function mount(role = "admin", total = 1284, error: Record<string, unknown> = ERROR) {
  const vus: string[] = [];
  const fetch = (url: string): Promise<Response> => {
    vus.push(url);
    if (url.includes("tool-summary")) return Promise.resolve(json(SUMMARY));
    if (url.includes("tool-failures"))
      return Promise.resolve(json({ items: [error], total, offset: 0, limit: 50, hours: 24 }));
    if (url.startsWith("/api/admin/runs/accounts")) return Promise.resolve(json({ hours: 24, items: [] }));
    return Promise.resolve(json({ items: [], total: 0, offset: 0, limit: 50 }));
  };
  const refs: RefsAdmin = { user: ref({ username: "root", role, is_admin: 1 }), isAdminView: ref(true) };
  const ctx: CtxAdmin = {
    showToast: () => undefined,
    openConfirm: () => Promise.resolve(true),
    openTypedConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const http = new HttpClient(new SessionManager(), fetch);
  const A = setupAdmin(Vue, refs, ctx, http);
  const R = setupAdminRuns(http);
  const showRunDetails = vi.fn();
  const goAdminTab = vi.fn(() => Promise.resolve(true));
  const adm = reactive({
    ...A,
    ...R,
    goAdminTab,
    showRunDetails,
    user: { username: "root", role },
  }) as unknown as AdminDomain;
  return { adm, vus, showRunDetails, goAdminTab };
}

function show(adm: AdminDomain, component: typeof ToolCallsTab): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp(defineComponent({ setup: () => () => h(component) }));
  app.provide(ADMIN_KEY, adm);
  app.mount(host);
  return host;
}

describe("Appels d'outils : chargeur", () => {
  it("fenêtre de 50, tri par défaut absent, filtres et recherche dans les paramètres", async () => {
    const { adm, vus } = mount();
    await adm.loadToolCalls();
    const first = new URL(vus.find((u) => u.includes("tool-failures")) ?? "", "http://x");
    expect(Object.fromEntries(first.searchParams)).toEqual({ hours: "24", limit: "50", offset: "0" });
    expect(adm.toolsTotal).toBe(1284);
    adm.filterTools({ statut: "blocked", outil: "git" });
    await vider();
    const u = new URL(vus.filter((x) => x.includes("tool-failures")).at(-1) ?? "", "http://x");
    expect([u.searchParams.get("status"), u.searchParams.get("tool"), u.searchParams.get("offset")]).toEqual([
      "blocked",
      "git",
      "0",
    ]);
    adm.clearToolFilters();
    await vider();
    expect(vus.filter((x) => x.includes("tool-failures")).at(-1)).not.toContain("status=");
  });

  it("pagination, tri (sens inversé au second clic) et recherche à 300 ms", async () => {
    vi.useFakeTimers();
    const { adm, vus } = mount();
    await adm.loadToolCalls();
    const last = (): URL => new URL(vus.filter((x) => x.includes("tool-failures")).at(-1) ?? "", "http://x");
    adm.setToolsPage(3);
    await vi.advanceTimersByTimeAsync(0);
    expect(last().searchParams.get("offset")).toBe("100");
    adm.sortTools("tool_name");
    await vi.advanceTimersByTimeAsync(0);
    expect([last().searchParams.get("sort"), last().searchParams.get("dir")]).toEqual(["tool_name", "asc"]);
    expect(adm.toolsPage).toBe(1);
    adm.sortTools("tool_name");
    await vi.advanceTimersByTimeAsync(0);
    expect(last().searchParams.get("dir")).toBe("desc");
    const n = vus.length;
    adm.searchTools("100% _");
    await vi.advanceTimersByTimeAsync(299);
    expect(vus.length).toBe(n);
    await vi.advanceTimersByTimeAsync(2);
    expect(last().searchParams.get("q")).toBe("100% _");
  });
});

describe("Appels d'outils : cache serveur", () => {
  it("la synthèse ne demande fresh=1 que sur Actualiser, pas à l'entrée ni au changement de période", async () => {
    const { adm, vus } = mount();
    const summary = (): string[] => vus.filter((u) => u.includes("tool-summary"));
    await adm.loadToolCalls();
    expect(summary().at(-1)).not.toContain("fresh=1");
    adm.reloadPage(true);
    await vider();
    expect(summary().at(-1)).toContain("&fresh=1");
    adm.setObsScope(168);
    await vider();
    expect(summary().at(-1)).not.toContain("fresh=1");
  });
});

describe("Appels d'outils : page", () => {
  it("pied « 1-50 sur 1 284 », aria-sort, date locale avec ISO UTC en infobulle", async () => {
    const { adm } = mount();
    await adm.loadToolCalls();
    const host = show(adm, ToolCallsTab);
    await vider();
    const pied = host.querySelector(".sup-pied")?.textContent?.replace(/\s+/gu, " ") ?? "";
    expect(pied).toContain("1-1 sur 1 284");
    expect(pied).toContain("Page 1 sur 26");
    const sort = [...host.querySelectorAll("th[aria-sort]")].map((t) => [
      t.textContent?.trim(),
      t.getAttribute("aria-sort"),
    ]);
    expect(sort).toEqual([["Quand", "descending"]]);
    const t = host.querySelector("td.sup-quand time");
    expect(t?.getAttribute("title")).toBe("2026-05-28T20:26:40.000Z");
    expect(host.querySelector(".sup-etat")?.textContent).toBe("erreur");
  });

  it("clic sur un en-tête : tri demandé ; Suivant : page 2 ; Précédent désactivé en page 1", async () => {
    const { adm, vus } = mount();
    await adm.loadToolCalls();
    const host = show(adm, ToolCallsTab);
    await vider();
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".sup-pied button")];
    expect(buttons[0]?.disabled).toBe(true);
    buttons[1]?.click();
    await vider();
    expect(vus.filter((u) => u.includes("tool-failures")).at(-1)).toContain("offset=50");
    const header = [...host.querySelectorAll<HTMLButtonElement>("th .sup-tri")].find((b) =>
      b.textContent?.includes("Durée"),
    );
    header?.click();
    await vider();
    expect(vus.filter((u) => u.includes("tool-failures")).at(-1)).toContain("sort=duration_ms&dir=desc");
    expect(host.querySelector("th[aria-sort]")?.textContent).toContain("Durée");
  });

  it("puce de statut et clic sur un outil du top filtrent les erreurs", async () => {
    const { adm, vus } = mount();
    await adm.loadToolCalls();
    const host = show(adm, ToolCallsTab);
    await vider();
    [...host.querySelectorAll<HTMLButtonElement>(".sup-puces .adm-chip")][2]?.click();
    await vider();
    expect(vus.filter((u) => u.includes("tool-failures")).at(-1)).toContain("status=blocked");
    host.querySelector<HTMLElement>("tr.sup-ligne")?.click();
    await vider();
    expect(vus.filter((u) => u.includes("tool-failures")).at(-1)).toContain("tool=shell");
    expect(adm.toolsFilter.outil).toBe("shell");
  });

  it("run_id cliquable : filtre exact, onglet ouvert une fois, chronologie pour un admin", async () => {
    writePeriod(24);
    const { adm, showRunDetails, goAdminTab, vus } = mount("admin");
    await adm.loadToolCalls();
    const host = show(adm, ToolCallsTab);
    await vider();
    const link = host.querySelector<HTMLAnchorElement>("a.sup-lien-run");
    expect(link?.getAttribute("href")).toBe("#activity/runs");
    const before = vus.length;
    link?.click();
    expect(adm.admRunsFilter).toMatchObject({ runId: ERROR.run_id, q: "", kind: "" });
    expect(goAdminTab).toHaveBeenCalledTimes(1);
    expect(goAdminTab).toHaveBeenCalledWith("activity", "runs");
    expect(showRunDetails).toHaveBeenCalledWith(ERROR.run_id, [ERROR.run_id], { admin: true });
    // Le serveur lit un run_id sans tenir compte de la période : elle ne bouge pas, et aucune requête ne part d'ici.
    expect(readPeriod()).toBe(24);
    expect(vus.length).toBe(before);
  });

  it("run_id de repli (« chat », identifiant de chat) : texte simple, pas de lien", async () => {
    const { adm, goAdminTab } = mount("admin", 1, { ...ERROR, run_id: "chat" });
    await adm.loadToolCalls();
    const host = show(adm, ToolCallsTab);
    await vider();
    expect(host.querySelector("a.sup-lien-run")).toBeNull();
    expect(host.textContent).toContain("chat");
    expect(isRunId("chat")).toBe(false);
    expect(isRunId("chat-ab12")).toBe(true);
    expect(goAdminTab).not.toHaveBeenCalled();
  });

  it("synthèse en échec puis page : l'erreur reste signalée et Réessayer relance la synthèse", async () => {
    const vus: string[] = [];
    let summary = 503;
    const fetch = (url: string): Promise<Response> => {
      vus.push(url);
      if (url.includes("tool-summary")) return Promise.resolve(json(SUMMARY, summary));
      return Promise.resolve(json({ items: [ERROR], total: 200, offset: 0, limit: 50, hours: 24 }));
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
    const A = setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetch));
    await A.loadToolCalls();
    expect(A.obsFailure.value).toBe(true);
    await A.loadToolErrors();
    expect(A.obsFailure.value).toBe(true);
    summary = 200;
    const before = vus.filter((u) => u.includes("tool-summary")).length;
    await A.loadToolCalls();
    expect(A.obsFailure.value).toBe(false);
    expect(vus.filter((u) => u.includes("tool-summary")).length).toBe(before + 1);
    await A.loadToolErrors();
    expect(A.obsFailure.value).toBe(false);
  });

  it("Top outils limité à 50 lignes avec « et N autres » ; la liste des outils garde tout", async () => {
    const { adm } = mount();
    await adm.loadToolCalls();
    adm.obsSummary = {
      totals: { n: 1 },
      per_tool: Array.from({ length: 120 }, (_, i) => ({
        tool_name: `outil_${String(i).padStart(3, "0")}`,
        n: 1,
        total_ms: 1,
        n_failed: 0,
        avg_ms: 1,
      })),
    };
    const host = show(adm, ToolCallsTab);
    await vider();
    expect(host.querySelectorAll("tr.sup-ligne")).toHaveLength(50);
    expect(host.textContent).toContain("et 70 autres outils");
    expect(host.querySelectorAll("select[aria-label=Outil] option")).toHaveLength(121);
  });

  it("cellule Serveur cliquable : pose le filtre de serveur, retirable par sa pastille", async () => {
    const { adm, vus } = mount();
    await adm.loadToolCalls();
    const host = show(adm, ToolCallsTab);
    await vider();
    const summary = vus.filter((u) => u.includes("tool-summary")).length;
    host.querySelector<HTMLButtonElement>("td button.sup-lien-run")?.click();
    await vider();
    expect(adm.toolsFilter.serveur).toBe("srv");
    expect(vus.filter((u) => u.includes("tool-failures")).at(-1)).toContain("server=srv");
    // Le filtre ne relance pas la synthèse par outil.
    expect(vus.filter((u) => u.includes("tool-summary")).length).toBe(summary);
    host.querySelector<HTMLButtonElement>("button[aria-label='Retirer le filtre de serveur']")?.click();
    await vider();
    expect(adm.toolsFilter.serveur).toBe("");
  });

  it("requêtes par action : synthèse à l'entrée et à l'actualisation, erreurs seules pour page, tri, filtre, recherche", async () => {
    vi.useFakeTimers();
    const { adm, vus } = mount();
    const summary = (): number => vus.filter((u) => u.includes("tool-summary")).length;
    const errors = (): number => vus.filter((u) => u.includes("tool-failures")).length;
    await adm.loadToolCalls();
    expect([summary(), errors()]).toEqual([1, 1]);
    adm.setToolsPage(2);
    adm.sortTools("status");
    adm.filterTools({ statut: "error" });
    adm.searchTools("x");
    await vi.advanceTimersByTimeAsync(400);
    expect([summary(), errors()]).toEqual([1, 5]);
    await adm.loadToolCalls();
    expect([summary(), errors()]).toEqual([2, 6]);
  });

  it("run_id cliquable pour un modérateur : pas de chronologie (réservée aux admins)", async () => {
    const { adm, showRunDetails, goAdminTab } = mount("moderator");
    await adm.loadToolCalls();
    const host = show(adm, ToolCallsTab);
    await vider();
    host.querySelector<HTMLAnchorElement>("a.sup-lien-run")?.click();
    expect(goAdminTab).toHaveBeenCalledWith("activity", "runs");
    expect(showRunDetails).not.toHaveBeenCalled();
  });

  it("échec sans donnée : message et Réessayer ; liste vide filtrée : message dédié", async () => {
    const { adm } = mount();
    adm.obsFailure = true;
    const host = show(adm, ToolCallsTab);
    await vider();
    expect(host.textContent).toContain("Erreurs d'outils indisponibles");
    expect(host.textContent).toContain("Réessayer");
    adm.obsFailure = false;
    adm.obsLastUpdate = Date.now();
    adm.obsFailures = [];
    await vider();
    expect(host.querySelector(".sup-liste td.adm-empty")?.textContent?.trim()).toBe(
      "Aucune erreur sur la fenêtre choisie.",
    );
    adm.toolsFilter = { statut: "blocked", outil: "", serveur: "", q: "" };
    await vider();
    expect(host.querySelector(".sup-liste td.adm-empty")?.textContent?.trim()).toBe(
      "Aucune erreur pour ces filtres sur la période.",
    );
  });
});

describe("Exécutions : page", () => {
  it("en-têtes triables avec aria-sort, pied de pagination, recherche transmise au serveur", async () => {
    vi.useFakeTimers();
    const { adm, vus } = mount();
    await adm.loadAdminRuns();
    const host = show(adm, RunsTab);
    await vi.advanceTimersByTimeAsync(0);
    expect(host.querySelector("th[aria-sort]")?.textContent).toContain("Début");
    expect(host.querySelector(".sup-pied")?.textContent).toContain("0 sur 0");
    const field = host.querySelector<HTMLInputElement>("input[type=search]");
    expect(field).not.toBeNull();
    field!.value = "alice";
    field!.dispatchEvent(new Event("input"));
    await vi.advanceTimersByTimeAsync(301);
    expect(vus.filter((u) => u.startsWith("/api/admin/runs?")).at(-1)).toContain("q=alice");
    [...host.querySelectorAll<HTMLButtonElement>("th .sup-tri")]
      .find((b) => b.textContent?.includes("Compte"))
      ?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(vus.filter((u) => u.startsWith("/api/admin/runs?")).at(-1)).toContain("sort=username&dir=asc");
  });
});
