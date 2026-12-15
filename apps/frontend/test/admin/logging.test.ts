// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/logging.test.ts — console › Système › Journalisation : chargement, erreur, conservation par la barre, gel et levée à confirmation tapée, test 429, alertes visibles sans « Ouvrir » pour un modérateur. */
import * as Vue from "vue";
import { createApp, defineComponent, h, nextTick, reactive, ref } from "vue";
import type { App, Component } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import OverviewPage from "../../src/components/admin/OverviewPage.vue";
import LoggingPage from "../../src/components/admin/LoggingPage.vue";
import { forgetDrafts } from "../../src/features/admin/drafts";
import { setupAdmin } from "../../src/features/admin/console";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import { formatBytes } from "../../src/features/admin/formats";
import { inMonths } from "../../src/features/admin/logging";
import { loadingOf, resetLoadTracking } from "../../src/features/admin/load-tracking";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { installI18n } from "../../src/platform/i18n";
import { json, vider } from "../aides";

const SETTINGS = {
  retention_days: 365,
  hold: false,
  hold_reason: "",
  forwarding_expected: false,
  out_of_bounds: false,
  invalid: false,
  from_witness: false,
  bounds: { min: 180, max: 1095, default: 365 },
};

const STATE = {
  directory: "/var/lib/elpis/audit",
  fallback_directory: false,
  mode: "2750",
  group_id: 990,
  world_readable: false,
  signed: true,
  kid: "k1",
  files: 400,
  bytes: 123456789,
  oldest: "2025-10-01",
  newest: "2026-11-07",
  daily_avg_bytes: 300000,
  disk: { free_bytes: 26 * 1024 ** 3, total_bytes: 100 * 1024 ** 3, days_left: 80 },
  clock_synchronized: true,
  forwarding: {
    collector: "logs.example.lan:6514",
    transport: "TCP + TLS (x509/name)",
    queue: { type: "LinkedList", file: "elpis-fwd", max_disk: "1g" },
    expected: true,
    agent: "rsyslog",
    active: true,
    rule: "/etc/rsyslog.d/60-elpis.conf",
    certificates: [
      {
        path: "/etc/elpis/client.pem",
        role: "client",
        readable: true,
        expires_at: "2026-12-01T00:00:00.000Z",
        days_left: 24,
      },
    ],
  },
  retention: {
    retention_days: 365,
    hold: false,
    hold_reason: "",
    forwarding_expected: false,
    out_of_bounds: false,
    invalid: false,
    from_witness: false,
    eligible_files: 0,
  },
  write_failures: { count: 0, last_error: null },
  writers: [
    {
      host: "h",
      service: "main",
      boot: "abcdef0123456789",
      last_ts: 1_762_500_000,
      last_action: "audit.writer.heartbeat",
      failures: 0,
      stopped: false,
    },
  ],
  alerts: [],
  generated_at: 1_762_500_100,
};

type Reponse = Response | (() => Response);
let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  resetLoadTracking();
  forgetDrafts();
});

function mount(role = "admin") {
  const appels: string[] = [];
  const corps: Record<string, unknown[]> = {};
  const reponses: Record<string, Reponse[]> = {};
  const mots: string[] = [];
  let accepter = true;
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> => {
    const key = (init?.method ?? "GET") + " " + url;
    appels.push(key);
    if (init?.body) (corps[key] ??= []).push(JSON.parse(String(init.body)));
    const file = reponses[key];
    const r = file && file.length > 1 ? file.shift() : file?.[0];
    if (r) return Promise.resolve(typeof r === "function" ? r() : r);
    if (key === "GET /api/admin/audit/status") return Promise.resolve(json(STATE));
    return Promise.resolve(json({}, 404));
  };
  const refs: RefsAdmin = {
    user: ref({ id: 1, username: "root", role, is_admin: role === "admin" ? 1 : 0 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: () => undefined,
    openConfirm: () => Promise.resolve(true),
    openTypedConfirm: (_t, _x, word) => {
      mots.push(word);
      return Promise.resolve(accepter);
    },
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const A = setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
  A.adminTab.value = "audit-logging";
  return {
    A,
    appels,
    corps,
    mots,
    reponses,
    refuser: () => {
      accepter = false;
    },
  };
}

function show(A: ReturnType<typeof mount>["A"], page: Component = LoggingPage) {
  const adm = reactive({ ...A }) as unknown as AdminDomain;
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp(defineComponent({ setup: () => () => h(page) }));
  installI18n(app);
  app.provide(ADMIN_KEY, adm);
  app.mount(hote);
  return hote;
}

const button = (hote: HTMLElement, id: string): HTMLButtonElement =>
  hote.querySelector<HTMLButtonElement>(`#${id}`) as HTMLButtonElement;

describe("Journalisation : formats", () => {
  it("tailles et durées", () => {
    expect(formatBytes(26 * 1024 ** 3)).toBe("26 Gio");
    expect(inMonths(365)).toBe("1 an");
    expect(inMonths(730)).toBe("2 ans");
    expect(inMonths(180)).toBe("≈ 6 mois");
  });
});

describe("Journalisation : chargement", () => {
  it("squelettes tant que rien n'est lu, puis la page", async () => {
    const { A } = mount();
    const hote = show(A);
    expect(hote.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(hote.querySelector("#jnl-duree")).toBeNull();
    await A.loadAuditStatus();
    await vider();
    expect(hote.querySelector('[aria-busy="true"]')).toBeNull();
    expect((hote.querySelector("#jnl-duree") as HTMLInputElement).value).toBe("365");
    expect(hote.textContent).toContain("/etc/rsyslog.d/60-elpis.conf");
    expect(hote.textContent).toContain("Expire le");
    expect(A.adminDirtyCount.value).toBe(0);
  });

  it("l'entrée sur la page : une requête status, aucune requête settings", async () => {
    const { A, appels } = mount();
    await A.loadAuditStatus();
    expect(appels.filter((a) => a.includes("/api/admin/audit/"))).toEqual(["GET /api/admin/audit/status"]);
    expect(A.auditSettings.value).toMatchObject({ retention_days: 365, hold: false, invalid: false });
    expect(A.auditSettings.value?.bounds).toEqual({ min: 180, max: 1095, default: 365 });
  });

  it("un échec est suivi avec « Réessayer » et la page reste en squelette", async () => {
    const { A, reponses } = mount();
    reponses["GET /api/admin/audit/status"] = [json({}, 500), json(STATE)];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.querySelector('[aria-busy="true"]')).not.toBeNull();
    const [failure] = loadingOf(["loadAuditStatus"]).failures;
    expect(failure?.name).toBe("loadAuditStatus");
    await failure?.retry();
    await vider();
    expect(hote.querySelector("#jnl-duree")).not.toBeNull();
    expect(loadingOf(["loadAuditStatus"]).failures).toEqual([]);
  });
});

describe("Journalisation : conservation par la barre", () => {
  it("la modification est comptée, enregistrée par PUT, puis propre", async () => {
    const { A, corps, reponses } = mount();
    reponses["PUT /api/admin/audit/settings"] = [json({ ...SETTINGS, retention_days: 730 })];
    await A.loadAuditStatus();
    A.auditForm.value!.retention_days = 730;
    expect(A.adminDirtyCount.value).toBe(1);
    expect(A.adminPageSavable.value).toBe(true);
    expect(await A.saveAdminPage()).toBe(true);
    expect(corps["PUT /api/admin/audit/settings"]).toEqual([{ retention_days: 730 }]);
    expect(A.adminDirtyCount.value).toBe(0);
  });

  it("un 400 du serveur reste affiché en ligne et la barre reste ouverte", async () => {
    const { A, reponses } = mount();
    reponses["PUT /api/admin/audit/settings"] = [json({ detail: "Durée refusée par le serveur." }, 400)];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    A.auditForm.value!.forwarding_expected = true;
    expect(await A.saveAdminPage()).toBe(false);
    await vider();
    expect(hote.textContent).toContain("Durée refusée par le serveur.");
    expect(A.adminDirtyCount.value).toBe(1);
  });

  it("une durée hors bornes n'est pas envoyée", async () => {
    const { A, appels } = mount();
    await A.loadAuditStatus();
    A.auditForm.value!.retention_days = 100;
    await nextTick();
    expect(await A.saveAuditSettings()).toBe(false);
    expect(appels.some((a) => a.startsWith("PUT"))).toBe(false);
    expect(A.auditSaveError.value).toContain("180");
  });
});

describe("Journalisation : gel de la purge", () => {
  it("le motif est obligatoire : bouton inactif sous 5 caractères", async () => {
    const { A } = mount();
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(button(hote, "jnl-geler").disabled).toBe(true);
    A.auditReason.value = "abc";
    await vider();
    expect(button(hote, "jnl-geler").disabled).toBe(true);
    A.auditReason.value = "enquête 2026-15";
    await vider();
    expect(button(hote, "jnl-geler").disabled).toBe(false);
  });

  it("geler demande GELER puis écrit hold et le motif", async () => {
    const { A, corps, mots, reponses } = mount();
    reponses["PUT /api/admin/audit/settings"] = [
      json({ ...SETTINGS, hold: true, hold_reason: "enquête 2026-15" }),
    ];
    await A.loadAuditStatus();
    A.auditReason.value = "  enquête 2026-15 ";
    expect(await A.geler()).toBe(true);
    expect(mots).toEqual(["GELER"]);
    expect(corps["PUT /api/admin/audit/settings"]).toEqual([{ hold: true, hold_reason: "enquête 2026-15" }]);
    expect(A.auditReason.value).toBe("");
  });

  it("confirmation refusée : rien n'est envoyé et le motif est gardé", async () => {
    const { A, appels, mots, refuser: refuse } = mount();
    await A.loadAuditStatus();
    A.auditReason.value = "enquête 2026-15";
    refuse();
    expect(await A.geler()).toBe(false);
    expect(mots).toEqual(["GELER"]);
    expect(appels.some((a) => a.startsWith("PUT"))).toBe(false);
    expect(A.auditReason.value).toBe("enquête 2026-15");
  });

  it("le motif en cours de saisie est un brouillon hors barre", async () => {
    const { A } = mount();
    await A.loadAuditStatus();
    expect(A.adminDrafts.value).toEqual([]);
    A.auditReason.value = "motif en cours";
    expect(A.adminDrafts.value.map((b) => b.id)).toEqual(["audit-gel"]);
  });

  it("lever demande LEVER puis écrit hold:false ; une erreur du serveur reste en ligne", async () => {
    const { A, corps, mots, reponses } = mount();
    reponses["GET /api/admin/audit/status"] = [
      json({ ...STATE, retention: { ...STATE.retention, hold: true, hold_reason: "x motif" } }),
      json(STATE),
    ];
    reponses["PUT /api/admin/audit/settings"] = [json({ detail: "Gel impossible." }, 400), json(SETTINGS)];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).toContain("Gel actif");
    expect(button(hote, "jnl-geler")).toBeNull();
    expect(await A.liftFreeze()).toBe(false);
    await vider();
    expect(hote.textContent).toContain("Gel impossible.");
    expect(button(hote, "jnl-lever")).not.toBeNull();
    expect(await A.liftFreeze()).toBe(true);
    await vider();
    expect(hote.textContent).not.toContain("Gel actif");
    expect(button(hote, "jnl-geler")).not.toBeNull();
    expect(mots).toEqual(["LEVER", "LEVER"]);
    expect(corps["PUT /api/admin/audit/settings"]).toEqual([{ hold: false }, { hold: false }]);
  });
});

describe("Journalisation : état après geler / lever", () => {
  it("la carte reste sur l'état du PUT après Geler, même si l'état relu est VRAIMENT périmé", async () => {
    const { A, reponses } = mount();
    reponses["PUT /api/admin/audit/settings"] = [
      json({ ...SETTINGS, hold: true, hold_reason: "enquête 2026" }),
    ];
    reponses["GET /api/admin/audit/status"] = [json(STATE)];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).not.toContain("Gel actif");
    A.auditReason.value = "enquête 2026";
    await A.geler();
    await vider();
    expect(hote.textContent).toContain("Gel actif");
    expect(hote.textContent).toContain("enquête 2026");
    expect(button(hote, "jnl-geler")).toBeNull();
  });
});

describe("Journalisation : centralisation et purge", () => {
  it("collecteur, transport et file affichés ; encadré d'aide quand aucune règle n'est trouvée", async () => {
    const { A, reponses } = mount();
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).toContain("logs.example.lan:6514");
    expect(hote.textContent).toContain("TCP + TLS (x509/name)");
    expect(hote.textContent).toContain("elpis-fwd");
    expect(hote.textContent).toContain("1g au plus");
    expect(hote.textContent).not.toContain("Mettre en place l'envoi");
    reponses["GET /api/admin/audit/status"] = [
      json({
        ...STATE,
        forwarding: { ...STATE.forwarding, rule: null, collector: null, transport: null, queue: null },
      }),
    ];
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).toContain("Mettre en place l'envoi");
    expect(hote.textContent).toContain("deploy/rsyslog/60-elpis.conf.example");
  });

  it("agent d'état inconnu avec centralisation attendue : purge dite suspendue", async () => {
    const { A, reponses } = mount();
    reponses["GET /api/admin/audit/status"] = [
      json({ ...STATE, forwarding: { ...STATE.forwarding, active: null } }),
    ];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).toContain("Suspendue");
    expect(hote.textContent).not.toContain("Cette nuit");
  });

  it("zéro jour : « aujourd'hui » pour le certificat ; échecs au pluriel correct", async () => {
    const { A, reponses } = mount();
    reponses["GET /api/admin/audit/status"] = [
      json({
        ...STATE,
        forwarding: {
          ...STATE.forwarding,
          certificates: [{ ...STATE.forwarding.certificates[0], days_left: 0 }],
        },
        writers: [{ ...STATE.writers[0], failures: 1 }],
      }),
    ];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).toContain("aujourd'hui");
    expect(hote.textContent).toContain("1 échec");
    expect(hote.textContent).not.toContain("échec(s)");
  });
});

describe("Journalisation : état de la conservation", () => {
  it("durée illisible : mention et bouton « Réécrire dans config.json » qui envoie les deux valeurs", async () => {
    const { A, corps, reponses } = mount();
    reponses["GET /api/admin/audit/status"] = [
      json({ ...STATE, retention: { ...STATE.retention, invalid: true } }),
    ];
    reponses["PUT /api/admin/audit/settings"] = [json(SETTINGS)];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).toContain("Durée illisible dans config.json : purge suspendue.");
    expect(hote.textContent).toContain("Suspendue : durée illisible");
    button(hote, "jnl-reecrire").click();
    await vider();
    expect(corps["PUT /api/admin/audit/settings"]).toEqual([
      { retention_days: 365, forwarding_expected: false },
    ]);
    expect(hote.textContent).not.toContain("Durée illisible dans config.json");
  });

  it("réglages repris du témoin : mention et bouton de réécriture", async () => {
    const { A, reponses } = mount();
    reponses["GET /api/admin/audit/status"] = [
      json({ ...STATE, retention: { ...STATE.retention, from_witness: true } }),
    ];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).toContain("reprises du témoin");
    expect(button(hote, "jnl-reecrire")).not.toBeNull();
  });

  it("l'avertissement de suppression ne vaut que pour une durée plus courte, durée + 1 fichiers gardés", async () => {
    const { A } = mount();
    await A.loadAuditStatus();
    expect(A.auditDeleted.value).toBe(0);
    A.auditForm.value!.retention_days = 730;
    expect(A.auditDeleted.value).toBe(0);
    A.auditForm.value!.retention_days = 200;
    expect(A.auditDeleted.value).toBe(400 - 201);
  });

  it("un rechargement ne remplace pas une saisie en cours ; Annuler la remplace et efface l'erreur", async () => {
    const { A } = mount();
    await A.loadAuditStatus();
    A.auditForm.value!.retention_days = 500;
    await A.loadAuditStatus();
    expect(A.auditForm.value!.retention_days).toBe(500);
    A.auditSaveError.value = "erreur";
    await A.discardAdminPage(true);
    expect(A.auditForm.value!.retention_days).toBe(365);
    expect(A.auditSaveError.value).toBe("");
    expect(A.adminDirtyCount.value).toBe(0);
  });

  it("« Rétablir » un champ du store audit remet sa valeur", async () => {
    const { A } = mount();
    await A.loadAuditStatus();
    A.auditForm.value!.retention_days = 500;
    A.auditForm.value!.forwarding_expected = true;
    const rows = A.adminPageChanges.value;
    expect(rows.map((l) => l.path).sort()).toEqual(["forwarding_expected", "retention_days"]);
    A.revertAdminChange(rows.find((l) => l.path === "retention_days")!);
    expect(A.auditForm.value!.retention_days).toBe(365);
    expect(A.adminDirtyCount.value).toBe(1);
  });

  it("gel enregistré depuis la confirmation de sortie avec un motif trop court : erreur dite", async () => {
    const { A } = mount();
    await A.loadAuditStatus();
    A.auditReason.value = "abc";
    const [b] = A.adminDrafts.value;
    expect(await b?.save()).toBe(false);
    expect(A.auditFreezeError.value).toContain("5 caractères");
  });
});

describe("Journalisation : durée illisible ou hors bornes", () => {
  it("durée illisible : la barre inclut toujours retention_days avec la centralisation", async () => {
    const { A, corps, reponses } = mount();
    reponses["GET /api/admin/audit/status"] = [
      json({ ...STATE, retention: { ...STATE.retention, invalid: true } }),
    ];
    reponses["PUT /api/admin/audit/settings"] = [json({ ...SETTINGS, forwarding_expected: true })];
    await A.loadAuditStatus();
    A.auditForm.value!.forwarding_expected = true;
    expect(await A.saveAdminPage()).toBe(true);
    expect(corps["PUT /api/admin/audit/settings"]).toEqual([
      { retention_days: 365, forwarding_expected: true },
    ]);
  });

  it("hors bornes : texte sans nombre, valeur bornée proposée, « Réécrire » l'enregistre", async () => {
    const { A, corps, reponses } = mount();
    reponses["GET /api/admin/audit/status"] = [
      json({ ...STATE, retention: { ...STATE.retention, retention_days: 2000, out_of_bounds: true } }),
    ];
    reponses["PUT /api/admin/audit/settings"] = [json(SETTINGS)];
    const hote = show(A);
    await A.loadAuditStatus();
    await vider();
    expect(hote.textContent).toContain("hors des bornes");
    expect(hote.textContent).not.toContain("2000");
    expect((hote.querySelector("#jnl-duree") as HTMLInputElement).value).toBe("1095");
    expect(button(hote, "jnl-reecrire").disabled).toBe(false);
    button(hote, "jnl-reecrire").click();
    await vider();
    expect(corps["PUT /api/admin/audit/settings"]).toEqual([
      { retention_days: 1095, forwarding_expected: false },
    ]);
  });
});

describe("Journalisation : événement de test", () => {
  it("affiche le nonce, puis refuse un second essai immédiat", async () => {
    vi.useFakeTimers();
    try {
      const { A, appels, reponses } = mount();
      reponses["POST /api/admin/audit/test"] = [
        json({ ok: true, nonce: "7f3a9c21e4b05d18", ts: 1_762_500_000 }),
      ];
      await A.writeTestAudit();
      expect(A.auditTest.value?.nonce).toBe("7f3a9c21e4b05d18");
      expect(A.auditTestPending.value).toBe(true);
      await A.writeTestAudit();
      expect(appels.filter((a) => a.startsWith("POST")).length).toBe(1);
      await vi.advanceTimersByTimeAsync(10_001);
      expect(A.auditTestPending.value).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("un 429 du serveur est affiché et le bouton reste inactif 10 s", async () => {
    vi.useFakeTimers();
    try {
      const { A, reponses } = mount();
      reponses["POST /api/admin/audit/test"] = [
        json({ detail: "Un événement de test vient d'être écrit, réessayez dans quelques secondes." }, 429),
      ];
      await A.writeTestAudit();
      expect(A.auditTestError.value).toContain("réessayez");
      expect(A.auditTest.value).toBeNull();
      expect(A.auditTestPending.value).toBe(true);
      await vi.advanceTimersByTimeAsync(10_001);
      expect(A.auditTestPending.value).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Alertes du journal pour un modérateur", () => {
  it("l'alerte est visible mais « Ouvrir » reste masqué (pages réservées aux admins)", () => {
    const staff = mount("staff");
    expect(staff.A.adminCanOpen("audit-logging")).toBe(false);
    expect(staff.A.adminCanOpen("logs/security")).toBe(false);
    expect(staff.A.adminCanOpen("logs")).toBe(true);
    const admin = mount("admin");
    expect(admin.A.adminCanOpen("audit-logging")).toBe(true);
    expect(admin.A.adminCanOpen("logs/security")).toBe(true);
  });
});

describe("Vue d'ensemble : alertes du journal", () => {
  const alertes = (action: string, detail: string) => [
    {
      id: "audit-hold",
      level: "info",
      title: "Gel de la purge du journal actif",
      detail,
      page: "audit-logging",
      action,
    },
    {
      id: "audit-write",
      level: "danger",
      title: "Écritures en échec",
      detail,
      page: "audit-logging",
      action,
    },
  ];
  function preview(role: "admin" | "staff", list: ReturnType<typeof alertes>) {
    const { A } = mount(role);
    A.adminTab.value = "overview";
    A.overview.value = {
      role: role === "admin" ? "admin" : "moderator",
      alerts: list,
      services: [],
      kpis: { users: 0, turns: 0, tokens: 0, tool_calls: 0, tool_failures: 0 },
      backup: {},
      install: [],
    } as never;
    const hote = show(A, OverviewPage);
    return { hote, A };
  }

  it("modérateur : alerte visible, titre seul, aucun bouton « Ouvrir »", async () => {
    const { hote } = preview("staff", alertes("page", ""));
    await vider();
    expect(hote.textContent).toContain("Gel de la purge du journal actif");
    expect(hote.textContent).toContain("Écritures en échec");
    expect(hote.querySelector('button[aria-label^="Ouvrir"]')).toBeNull();
  });

  it("admin : bouton « Ouvrir » présent, la page cible est ouvrable", async () => {
    const { hote, A } = preview("admin", alertes("page", "motif"));
    await vider();
    expect(hote.querySelectorAll('button[aria-label^="Ouvrir"]').length).toBe(2);
    expect(hote.textContent).toContain("motif");
    expect(A.adminCanOpen("audit-logging")).toBe(true);
  });
});
