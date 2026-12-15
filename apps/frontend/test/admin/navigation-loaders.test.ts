// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/navigation-loaders.test.ts — chargeurs et flux des journaux selon page et onglet, avec un compte connu après l'ancre (câblage de racine.ts). */
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { filterTree } from "../../src/features/admin/tree";
import { setupAdmin } from "../../src/features/admin/console";
import { trackConsoleLoading } from "../../src/features/admin/page-loaders";
import { NAV_ADMIN } from "../../src/features/admin/registry";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

type Account = { username: string; role: string; is_admin: number };
const MODO: Account = { username: "mo", role: "moderator", is_admin: 2 };
const ROOT: Account = { username: "root", role: "admin", is_admin: 1 };
const wait = (): Promise<unknown> => new Promise((r) => setTimeout(r, 0));

const liberations: (() => void)[] = [];
const vueDeTest = { ...Vue, onUnmounted: (f: () => void) => void liberations.push(f) } as typeof Vue;

/** Console montée dans une portée arrêtée à la fin, avec le vrai observateur de chargement de racine.ts. */
function mount(account: Account | null, vueOuverte = true, route?: (url: string) => Response | undefined) {
  const scope = Vue.effectScope();
  const urls: string[] = [];
  const flux: string[] = [];
  const histo: string[] = [];
  const toasts: string[] = [];
  const fetchFaux = (url: string): Promise<Response> => {
    urls.push(url);
    const own = route?.(url);
    if (own) return Promise.resolve(own);
    if (url.startsWith("/api/admin/audit/events"))
      return Promise.resolve(
        json({
          events: [],
          cursor: null,
          scanned_bytes: 0,
          budget_reached: false,
          unreadable: 0,
          last_ts: null,
        }),
      );
    return Promise.resolve(json({}));
  };
  const user = ref<Account | null>(account);
  const isAdminView = ref(vueOuverte);
  const refs = { user, isAdminView } as unknown as RefsAdmin;
  const ctx = {
    showToast: (m: string) => void toasts.push(m),
    openConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
    createLogSource: (url: string) => {
      flux.push("open:" + url);
      return { close: () => flux.push("close"), readyState: 0 } as never;
    },
  } as unknown as CtxAdmin;
  const push = history.pushState.bind(history);
  const replaces = history.replaceState.bind(history);
  history.pushState = (d, t, u) => {
    histo.push("push " + String(u));
    push(d, t, u);
  };
  history.replaceState = (d, t, u) => {
    histo.push("replace " + String(u));
    replaces(d, t, u);
  };
  const A = scope.run(() => {
    const surface = setupAdmin(vueDeTest, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
    trackConsoleLoading(
      isAdminView,
      () => surface,
      () => [surface],
    );
    return surface;
  })!;
  return {
    A,
    urls,
    flux,
    histo,
    toasts,
    user,
    isAdminView,
    arreter: () => {
      scope.stop();
      for (const f of liberations.splice(0)) f();
      history.pushState = push;
      history.replaceState = replaces;
    },
  };
}

const count = (urls: string[], prefix: string): number => urls.filter((u) => u.startsWith(prefix)).length;

describe("arrivée avant l'authentification (checkAuth : compte puis console ouverte dans le même tour)", () => {
  const fenetre = window as unknown as { __ADMIN_ONLY_MODE__?: boolean };

  for (const anchor of ["#logs/security", "#audit"]) {
    it(`admin sur ${anchor} : ancre gardée, aucune entrée d'historique, une seule recherche`, async () => {
      fenetre.__ADMIN_ONLY_MODE__ = true;
      location.hash = anchor;
      const m = mount(null, false);
      try {
        expect(location.hash).toBe(anchor);
        m.user.value = ROOT;
        m.isAdminView.value = true;
        await wait();
        await wait();
        expect([m.A.adminTab.value, m.A.adminCurrentTab.value]).toEqual(["logs", "security"]);
        expect(location.hash).toBe("#logs/security");
        expect(m.histo.filter((h) => h.startsWith("push"))).toEqual([]);
        expect(count(m.urls, "/api/admin/audit/events")).toBe(1);
        expect(count(m.urls, "/api/admin/audit/status")).toBe(1);
        expect(m.flux.filter((f) => f.startsWith("open:"))).toEqual([]);
      } finally {
        fenetre.__ADMIN_ONLY_MODE__ = false;
        m.arreter();
        location.hash = "";
      }
    });

    it(`modérateur sur ${anchor} : Technique, avertissement, aucune requête d'audit, flux ouvert`, async () => {
      fenetre.__ADMIN_ONLY_MODE__ = true;
      location.hash = anchor;
      const m = mount(null, false);
      try {
        m.user.value = MODO;
        m.isAdminView.value = true;
        await wait();
        await wait();
        expect([m.A.adminTab.value, m.A.adminCurrentTab.value]).toEqual(["logs", "technical"]);
        expect(location.hash).toBe("#logs/technical");
        expect(m.toasts).toHaveLength(1);
        expect(m.histo.filter((h) => h.startsWith("push"))).toEqual([]);
        expect(count(m.urls, "/api/admin/audit")).toBe(0);
        expect(m.flux.filter((f) => f.startsWith("open:"))).toHaveLength(1);
      } finally {
        fenetre.__ADMIN_ONLY_MODE__ = false;
        m.arreter();
        location.hash = "";
      }
    });
  }

  it("session expirée puis même admin reconnecté : l'onglet demandé est gardé, sans entrée d'historique", async () => {
    fenetre.__ADMIN_ONLY_MODE__ = true;
    location.hash = "#logs/security";
    const m = mount(ROOT, true);
    try {
      await wait();
      m.user.value = null;
      await wait();
      m.user.value = ROOT;
      await wait();
      expect(m.A.adminCurrentTab.value).toBe("security");
      expect(location.hash).toBe("#logs/security");
      expect(m.histo.filter((h) => h.startsWith("push"))).toEqual([]);
    } finally {
      fenetre.__ADMIN_ONLY_MODE__ = false;
      m.arreter();
      location.hash = "";
    }
  });
});

describe("chargeurs par onglet", () => {
  it("chaque changement d'onglet lance une fois les seuls chargeurs de l'onglet ; le flux suit logs/technical", async () => {
    const m = mount(ROOT);
    try {
      await m.A.goAdminPage("logs", "technical");
      await wait();
      expect(m.flux).toEqual([expect.stringContaining("open:")]);
      await m.A.goAdminTab("logs", "security");
      await wait();
      expect(count(m.urls, "/api/admin/audit/events")).toBe(1);
      expect(m.flux).toEqual([expect.stringContaining("open:"), "close"]);
      await m.A.goAdminTab("logs", "technical");
      await wait();
      expect(m.flux.filter((f) => f.startsWith("open:"))).toHaveLength(2);
      await m.A.goAdminPage("activity", "tool-calls");
      await wait();
      expect(m.flux.at(-1)).toBe("close");
      const before = m.urls.length;
      await m.A.goAdminPage("activity", "tool-calls");
      await wait();
      expect(m.urls.length).toBe(before);
    } finally {
      m.arreter();
    }
  });
});

describe("registre et arbre : invariants", () => {
  it("clés du prototype : aucune page, aucune erreur", () => {
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(NAV_ADMIN.resolveLink(key)).toBeNull();
      expect(NAV_ADMIN.resolveLink(key + "/x")).toBeNull();
      expect(NAV_ADMIN.roleOf(key, "x")).toBe("staff");
    }
  });

  it("une page à onglets ne déclare aucun `stores` (le changement d'onglet ne confirme aucun brouillon)", () => {
    for (const p of Object.values(NAV_ADMIN.pages)) {
      if (p.tabs.length) expect(p.stores, p.id).toEqual([]);
    }
  });

  it("recherche de l'arbre : un libellé d'onglet désigne cet onglet, un libellé de page non", () => {
    const g = filterTree(NAV_ADMIN.pages, true, "securite").find((x) =>
      x.pagesVisibles.some((p) => p.id === "logs"),
    );
    expect(g?.foundTab["logs"]).toBe("security");
    const h = filterTree(NAV_ADMIN.pages, true, "journaux").find((x) =>
      x.pagesVisibles.some((p) => p.id === "logs"),
    );
    expect(h?.foundTab["logs"]).toBeUndefined();
  });
});

describe("pages de réglages : config.json et sondes", () => {
  it("config.json relu seulement s'il date de plus de 30 s ou vient d'être enregistré ; chaque sonde sur sa seule page", async () => {
    const content = JSON.stringify({
      voice: { stt: { endpoint_url: "http://stt" }, tts: { endpoint_url: "http://tts" } },
      image: { url: "http://img" },
    });
    const m = mount(ROOT, true, (url) =>
      url.startsWith("/api/admin/config-file") ? json({ content }) : undefined,
    );
    const aller = async (page: string): Promise<void> => {
      await m.A.goAdminPage(page);
      await wait();
      await wait();
    };
    try {
      await aller("instance");
      const form = m.A.configForm.value;
      for (const page of ["https", "sessions", "rights", "instance"]) await aller(page);
      expect(count(m.urls, "/api/admin/config-file")).toBe(1);
      expect(m.A.configForm.value).toBe(form);
      expect(count(m.urls, "/api/admin/security/https")).toBe(1);
      expect(count(m.urls, "/api/admin/security/sessions")).toBe(1);
      expect(count(m.urls, "/api/admin/voice/models") + count(m.urls, "/api/admin/image/models")).toBe(0);

      await aller("voice");
      expect(count(m.urls, "/api/admin/voice/models")).toBe(2);
      await aller("images");
      expect(count(m.urls, "/api/admin/image/models")).toBe(1);

      await aller("instance");
      m.A.configForm.value!.app_info.name = "Autre nom";
      expect(await m.A.saveAdminPage()).toBe(true);
      await aller("https");
      expect(count(m.urls, "/api/admin/config-file")).toBe(2);

      const maintenant = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(maintenant + 31_000);
      await aller("sessions");
      expect(count(m.urls, "/api/admin/config-file")).toBe(3);
    } finally {
      vi.restoreAllMocks();
      m.arreter();
    }
  });

  it("une saisie faite pendant la relecture est gardée ; « Annuler » repart du fichier même inchangé", async () => {
    let rendre: ((r: Response) => void) | null = null;
    let lent = false;
    const content = JSON.stringify({ app_info: { name: "Elpis" } });
    const m = mount(ROOT, true, (url) => {
      if (!url.startsWith("/api/admin/config-file")) return undefined;
      if (!lent) return json({ content });
      return new Promise<Response>((r) => {
        rendre = r;
      }) as unknown as Response;
    });
    try {
      await m.A.goAdminPage("instance");
      await wait();
      lent = true;
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
      await m.A.goAdminPage("https");
      await vi.waitFor(() => expect(rendre).not.toBeNull());
      m.A.configForm.value!.app_info.name = "Saisie";
      (rendre as unknown as (r: Response) => void)(
        json({ content: JSON.stringify({ app_info: { name: "Ailleurs" } }) }),
      );
      await wait();
      await wait();
      expect(m.A.configForm.value!.app_info.name).toBe("Saisie");
      lent = false;
      await m.A.goAdminPage("instance");
      await wait();
      await m.A.discardAdminPage();
      expect(m.A.configForm.value!.app_info.name).toBe("Elpis");
      expect(m.A.adminDirtyCount.value).toBe(0);
    } finally {
      vi.restoreAllMocks();
      m.arreter();
    }
  });

  it("après un enregistrement, un fichier redevenu identique à la première lecture est relu et affiché ; un secret saisi est remasqué", async () => {
    let content = JSON.stringify({ app_info: { name: "Elpis" }, voice: { stt: { token: "********" } } });
    const m = mount(ROOT, true, (url) =>
      url.startsWith("/api/admin/config-file") ? json({ content }) : undefined,
    );
    const aller = async (page: string): Promise<void> => {
      await m.A.goAdminPage(page);
      await wait();
      await wait();
    };
    try {
      await aller("instance");
      m.A.configForm.value!.app_info.name = "Nouveau";
      expect(await m.A.saveAdminPage()).toBe(true);
      content = JSON.stringify({ app_info: { name: "Elpis" }, voice: { stt: { token: "********" } } });
      await aller("https");
      expect(count(m.urls, "/api/admin/config-file")).toBe(2);
      expect(m.A.configForm.value!.app_info.name).toBe("Elpis");

      await aller("voice");
      m.A.configForm.value!.voice.stt.token = "cle-en-clair";
      expect(await m.A.saveAdminPage()).toBe(true);
      await aller("instance");
      expect(count(m.urls, "/api/admin/config-file")).toBe(3);
      expect(m.A.configForm.value!.voice.stt.token).toBe("********");
    } finally {
      m.arreter();
    }
  });
});
