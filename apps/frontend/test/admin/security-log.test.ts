// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/security-log.test.ts — Journaux › Sécurité : chargeur et curseur, filtres en paramètres, marqueurs masqués, export POST, vérification (quatre statuts), aucun appel en modérateur. */
import type { EvenementJournal, VerificationJournal } from "@elpis/contracts";
import * as Vue from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  effectiveAction,
  emptyFilters,
  periodDays,
  searchParams,
} from "../../src/features/admin/security-log";
import {
  boundedAnomalies,
  anomaliesOf,
  bannerCells,
  actionClass,
  actionLabel,
  unverifiedReasons,
  detailsSummary,
} from "../../src/features/admin/security-log-display";
import { writePeriod } from "../../src/features/admin/period";
import { json } from "../aides";
import { MAINTENANT, etatJournal, event, mount, page, verification } from "./security-log-helpers";

const evenementsDe = (urls: string[]) => urls.filter((u) => u.startsWith("/api/admin/audit/events"));
const params = (url: string) => new URL(url, "http://x").searchParams;

afterEach(() => vi.unstubAllGlobals());

describe("paramètres de recherche", () => {
  it("filtres → paramètres : action saisie avant catégorie, marqueurs exclus par défaut", () => {
    const f = {
      ...emptyFilters(),
      category: "auth.",
      account: " zoe ",
      outcome: "failure",
      ip: "10.0.",
      service: "main",
      text: "x",
    };
    const qs = searchParams({ from: "2026-11-01", to: "2026-11-07", filters: f, markers: false });
    expect(Object.fromEntries(qs)).toEqual({
      from: "2026-11-01",
      to: "2026-11-07",
      action: "auth.",
      user: "zoe",
      outcome: "failure",
      ip: "10.0.",
      service: "main",
      q: "x",
      limit: "50",
      exclude_markers: "1",
    });
    expect(effectiveAction({ ...f, action: "admin.user.role" })).toBe("admin.user.role");
    const avec = searchParams({
      from: "a",
      to: "b",
      filters: emptyFilters(),
      markers: true,
      cursor: "c1",
    });
    expect(avec.has("exclude_markers")).toBe(false);
    expect(avec.get("cursor")).toBe("c1");
  });

  it("export : ni pagination ni filtre de marqueurs", () => {
    const qs = searchParams({
      from: "a",
      to: "b",
      filters: emptyFilters(),
      markers: false,
      export: true,
    });
    expect([...qs.keys()]).toEqual(["from", "to"]);
  });

  it("période en dates : contrôle des jours, de l'ordre et de la durée", () => {
    const p = { range: "dates" as const, hours: 24, from: "2026-11-01", to: "2026-11-07" };
    expect(periodDays(p, MAINTENANT)).toEqual({ from: "2026-11-01", to: "2026-11-07" });
    expect(periodDays({ ...p, from: "2026-13-01" }, MAINTENANT)).toHaveProperty("error");
    expect(periodDays({ ...p, from: "2026-11-08" }, MAINTENANT)).toHaveProperty("error");
    expect(periodDays({ ...p, from: "2025-01-01" }, MAINTENANT, 366)).toHaveProperty("error");
  });
});

describe("chargeur et curseur", () => {
  it("lit la page et l'état, sans marqueurs par défaut ; la case les affiche (plus de paramètre)", async () => {
    const urls: string[] = [];
    const { A } = mount((url) => {
      urls.push(url);
      if (url === "/api/admin/audit/status") return json(etatJournal());
      return json(page([event(1), event(2)]));
    });
    await A.loadSecurityLog();
    expect(A.securityRows.value.map((l: EvenementJournal) => l.seq)).toEqual([1, 2]);
    expect(A.securityState.value?.kid).toBe("k1");
    expect(params(evenementsDe(urls)[0] ?? "").get("exclude_markers")).toBe("1");
    urls.length = 0;
    await A.securityToggleMarkers(true);
    expect(params(evenementsDe(urls)[0] ?? "").has("exclude_markers")).toBe(false);
  });

  it("suit le curseur quand le budget coupe la page ; « résultats partiels » après 8 requêtes", async () => {
    const urls: string[] = [];
    let sansFin = false;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      urls.push(url);
      const n = urls.length;
      const last = !sansFin && n === 2;
      return json(page([event(n)], { cursor: last ? null : `c${n}`, budget_reached: !last, unreadable: 1 }));
    });
    await A.loadSecurityLog();
    expect(A.securityRows.value.map((l: EvenementJournal) => l.seq)).toEqual([1, 2]);
    const u2 = params(urls[1] ?? "");
    expect([u2.get("cursor"), u2.get("limit")]).toEqual(["c1", "49"]);
    expect([A.securityPartial.value, A.securityUnreadable.value, A.securityNext.value]).toEqual([
      false,
      2,
      null,
    ]);
    urls.length = 0;
    sansFin = true;
    await A.loadSecurityLog();
    expect([urls.length, A.securityRows.value.length, A.securityPartial.value, A.securityNext.value]).toEqual(
      [8, 8, true, "c8"],
    );
  });

  it("lecture passée sous le début de la période : pas partiel, pas de suite", async () => {
    let n = 0;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      n += 1;
      return json(
        page([event(n)], { cursor: `c${n}`, budget_reached: true, last_ts: MAINTENANT - 48 * 3600 }),
      );
    });
    await A.loadSecurityLog();
    expect([n, A.securityRows.value.length, A.securityPartial.value, A.securityNext.value]).toEqual([
      1,
      1,
      false,
      null,
    ]);
  });

  it("lignes plus anciennes que la période écartées ; requête de suite en échec : lignes gardées, partiel", async () => {
    let n = 0;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      n += 1;
      if (n === 2 || n === 3) return new Response("{}", { status: 429, headers: { "Retry-After": "0" } });
      return json(
        page([event(n), event(100_000, { ts: MAINTENANT - 30 * 3600 })].slice(0, n === 1 ? 1 : 2), {
          cursor: "c1",
          budget_reached: true,
          last_ts: MAINTENANT - 10,
        }),
      );
    });
    await A.loadSecurityLog();
    expect([n, A.securityRows.value.length, A.securityPartial.value, A.securityFailure.value]).toEqual([
      3,
      1,
      true,
      true,
    ]);
    n = 10;
    await A.loadSecurityLog();
    expect(A.securityRows.value.map((l: EvenementJournal) => l.seq)).toEqual([11]);
    expect(A.securityNext.value).toBeNull();
  });

  it("« Plus ancien » remplace la page par la suite, « Plus récent » revient à la page précédente", async () => {
    const urls: string[] = [];
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      urls.push(url);
      const c = params(url).get("cursor");
      if (c === null) return json(page([event(1)], { cursor: "c1" }));
      if (c === "c1") return json(page([event(2)], { cursor: "c2" }));
      return json(page([event(3)]));
    });
    await A.loadSecurityLog();
    await A.securityOlder();
    await A.securityOlder();
    expect([
      A.securityPageNumber.value,
      A.securityRows.value.map((l: EvenementJournal) => l.seq),
      A.securityNext.value,
    ]).toEqual([2, [3], null]);
    await A.securityNewer();
    expect([A.securityPageNumber.value, A.securityRows.value.map((l: EvenementJournal) => l.seq)]).toEqual([
      1,
      [2],
    ]);
    await A.securityNewer();
    expect(params(urls.at(-1) ?? "").has("cursor")).toBe(false);
    expect(A.securityRows.value.map((l: EvenementJournal) => l.seq)).toEqual([1]);
  });

  it("un filtre appliqué revient à la première page avec ses paramètres ; catégorie et action s'excluent", async () => {
    const urls: string[] = [];
    const { A } = mount((url) => {
      urls.push(url);
      return url.startsWith("/api/admin/audit/events")
        ? json(page([event(1)], { cursor: "c1" }))
        : json(etatJournal());
    });
    await A.loadSecurityLog();
    await A.securityOlder();
    urls.length = 0;
    A.securityFilters.value.account = "zoe";
    await A.securityChooseCategory("admin.");
    expect(A.securityPageNumber.value).toBe(0);
    const u = params(evenementsDe(urls)[0] ?? "");
    expect([u.get("action"), u.get("user"), u.has("cursor")]).toEqual(["admin.", "zoe", false]);
    await A.securityEnterAction("auth.login");
    expect(A.securityFilters.value.category).toBe("");
    await A.securityClear();
    expect(params(evenementsDe(urls).at(-1) ?? "").has("action")).toBe(false);
  });

  it("un changement de filtre ou de période : une requête events, aucune requête status", async () => {
    const urls: string[] = [];
    const { A } = mount((url) => {
      urls.push(url);
      return url.startsWith("/api/admin/audit/events") ? json(page([event(1)])) : json(etatJournal());
    });
    await A.loadSecurityLog();
    expect(urls.filter((u) => u === "/api/admin/audit/status")).toHaveLength(1);
    urls.length = 0;
    await A.securityChooseCategory("admin.");
    await A.securityChooseResult("failure");
    await A.securityClear();
    expect(evenementsDe(urls)).toHaveLength(3);
    expect(urls.filter((u) => u === "/api/admin/audit/status")).toHaveLength(0);
  });

  it("modérateur : aucun appel aux routes du journal de sécurité", async () => {
    const urls: string[] = [];
    const { A } = mount(
      (url) => {
        urls.push(url);
        return json({});
      },
      { username: "mo", role: "moderator", is_admin: 2 },
    );
    await A.loadSecurityLog();
    await A.loadLogState();
    await A.checkIntegrity();
    A.securityExportFrom.value = "2026-11-01";
    A.securityExportTo.value = "2026-11-02";
    await A.startExport();
    expect(urls.filter((u) => u.startsWith("/api/admin/audit"))).toEqual([]);
  });
});

describe("relecture de J1", () => {
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  const enTete = (init?: RequestInit): string | undefined =>
    (init?.headers as Record<string, string> | undefined)?.["X-Elpis-Console"];

  it("en-tête de console sur chaque requête de recherche", async () => {
    const headers: (string | undefined)[] = [];
    const { A } = mount((url, init) => {
      if (url.startsWith("/api/admin/audit/events")) headers.push(enTete(init));
      return url.startsWith("/api/admin/audit/events") ? json(page([event(1)])) : json(etatJournal());
    });
    await A.loadSecurityLog();
    expect(headers).toEqual(["1"]);
  });

  it("première lecture sur la période choisie ailleurs (30 j) : from à J-30", async () => {
    const urls: string[] = [];
    const { A } = mount((url) => {
      urls.push(url);
      return url.startsWith("/api/admin/audit/events") ? json(page([event(1)])) : json(etatJournal());
    });
    writePeriod(720);
    try {
      await A.loadSecurityLog();
      const u = params(evenementsDe(urls)[0] ?? "");
      expect(u.get("from")).toBe(new Date((MAINTENANT - 720 * 3600) * 1000).toISOString().slice(0, 10));
      expect(A.securityHours.value).toBe(720);
    } finally {
      writePeriod(24);
    }
  });

  it("filtres figés pour toute la page : une frappe en cours de lecture ne change pas les requêtes de suite", async () => {
    const urls: string[] = [];
    let release: (() => void) | null = null;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      urls.push(url);
      const n = urls.length;
      const r = json(page([event(n)], { cursor: n < 3 ? `c${n}` : null, budget_reached: n < 3 }));
      if (n !== 1) return r;
      return new Promise<Response>((end) => {
        release = () => end(r);
      });
    });
    const lecture = A.loadSecurityLog();
    await flush();
    A.securityFilters.value.account = "zoe";
    A.securityMarkers.value = true;
    (release as unknown as () => void)();
    await lecture;
    expect(urls).toHaveLength(3);
    for (const u of urls) {
      const q = params(u);
      expect([q.has("user"), q.get("exclude_markers")]).toEqual([false, "1"]);
    }
  });

  it("« Plus ancien » en échec : page, curseurs et rangs inchangés ; « Réessayer » relance la page affichée (page > 0)", async () => {
    const urls: string[] = [];
    let fail = false;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      urls.push(url);
      const c = params(url).get("cursor");
      if (fail && c === "c2") return json({ detail: "x" }, 500);
      if (c === "c1") return json(page([event(3), event(4)], { cursor: "c2" }));
      return json(page([event(1), event(2)], { cursor: "c1" }));
    });
    await A.loadSecurityLog();
    await A.securityOlder();
    fail = true;
    await A.securityOlder();
    expect([A.securityPageNumber.value, A.securityFailure.value]).toEqual([1, true]);
    expect(A.securityRows.value.map((l: EvenementJournal) => l.seq)).toEqual([3, 4]);
    expect(A.securityPageRanks.value).toEqual([0, 2]);
    fail = false;
    urls.length = 0;
    await A.securityRetry();
    expect(params(urls[0] ?? "").get("cursor")).toBe("c1");
    expect([A.securityFailure.value, A.securityPageNumber.value]).toEqual([false, 1]);
  });

  it("nouvelle recherche dont la première page échoue : plus d'anciennes lignes, ni « Plus ancien », ni rang décalé", async () => {
    const urls: string[] = [];
    let fail = false;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      urls.push(url);
      if (fail) return json({ detail: "x" }, 500);
      return json(page([event(1), event(2)], { cursor: params(url).has("cursor") ? "c2" : "c1" }));
    });
    await A.loadSecurityLog();
    await A.securityOlder();
    expect(A.securityPageNumber.value).toBe(1);
    fail = true;
    await A.securityChooseResult("failure");
    expect([
      A.securityRows.value.length,
      A.securityNext.value,
      A.securityPageNumber.value,
      A.securityFailure.value,
    ]).toEqual([0, null, 0, true]);
    expect(A.securityPageRanks.value).toEqual([0]);
    urls.length = 0;
    fail = false;
    await A.securityRetry();
    expect(params(urls[0] ?? "").has("cursor")).toBe(false);
    expect(params(urls[0] ?? "").get("outcome")).toBe("failure");
  });

  it("rang des lignes d'après les lignes réellement affichées (page partielle)", async () => {
    let n = 0;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      n += 1;
      return json(page([event(n)], { cursor: `c${n}`, budget_reached: true }));
    });
    await A.loadSecurityLog();
    expect(A.securityRows.value).toHaveLength(8);
    await A.securityOlder();
    expect([A.securityPageNumber.value, A.securityPageRanks.value]).toEqual([1, [0, 8]]);
  });

  it("erreur de dates : une lecture en vol n'écrit plus et « Plus ancien » est désactivé", async () => {
    let release: (() => void) | null = null;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      return new Promise<Response>((end) => {
        release = () => end(json(page([event(1)], { cursor: "c1" })));
      });
    });
    const lecture = A.loadSecurityLog();
    await flush();
    A.securityRange.value = "dates";
    A.securityFrom.value = "2026-11-09";
    A.securityTo.value = "2026-11-01";
    await A.securityChooseDates();
    (release as unknown as () => void)();
    await lecture;
    expect([A.securityRows.value.length, A.securityNext.value, A.securityLoading.value]).toEqual([
      0,
      null,
      false,
    ]);
    expect(A.securityDatesError.value).toContain("suit");
  });

  it("429 : un seul nouvel essai après Retry-After", async () => {
    let n = 0;
    let always = false;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/audit/events")) return json(etatJournal());
      n += 1;
      if (always || n === 1) return new Response("{}", { status: 429, headers: { "Retry-After": "0" } });
      return json(page([event(1)]));
    });
    await A.loadSecurityLog();
    expect([n, A.securityRows.value.length, A.securityFailure.value]).toEqual([2, 1, false]);
    n = 0;
    always = true;
    await A.loadSecurityLog();
    expect([n, A.securityFailure.value]).toEqual([2, true]);
  });
});

describe("rechargement hors de l'onglet Sécurité", () => {
  it("Actualiser ou changer la période d'Appels d'outils (même modérateur) n'appelle jamais le journal de sécurité", async () => {
    const urls: string[] = [];
    const { A } = mount(
      (url) => {
        urls.push(url);
        return json({ totals: { n: 0 }, per_tool: [], items: [] });
      },
      { username: "mo", role: "moderator", is_admin: 2 },
    );
    A.adminTab.value = "logs";
    A.reloadPage();
    A.setObsScope(168);
    await Vue.nextTick();
    expect(urls.filter((u) => u.startsWith("/api/admin/audit"))).toEqual([]);
  });
});

describe("vérification", () => {
  it("POST sur la période ; les quatre statuts sont rendus tels quels", async () => {
    const body: unknown[] = [];
    let status: VerificationJournal["status"] = "intact";
    const { A } = mount((url, init) => {
      if (url !== "/api/admin/audit/verify") return json({});
      body.push(JSON.parse(String(init?.body)));
      expect(init?.method).toBe("POST");
      return json(verification({ status, intact: status === "intact" }));
    });
    A.securityRange.value = "dates";
    A.securityFrom.value = "2026-11-01";
    A.securityTo.value = "2026-11-07";
    for (const s of ["intact", "anomalies", "non_verifie", "vide"] as const) {
      status = s;
      const pending = A.checkIntegrity();
      expect(A.securityVerification.value).toEqual({ status: "running" });
      await pending;
      expect(A.securityVerification.value).toMatchObject({ status: "result", result: { status: s } });
    }
    expect(body[0]).toEqual({ from: "2026-11-01", to: "2026-11-07" });
  });

  it("429 : message clair ; une seule vérification à la fois côté client", async () => {
    let n = 0;
    const { A } = mount((url) => {
      if (url !== "/api/admin/audit/verify") return json({});
      n += 1;
      return json({ detail: "Une vérification est déjà en cours." }, 429);
    });
    const a = A.checkIntegrity();
    await A.checkIntegrity();
    await a;
    expect(n).toBe(1);
    expect(A.securityVerification.value).toMatchObject({ status: "error" });
    A.closeVerification();
    expect(A.securityVerification.value).toBeNull();
  });

  it("anomalies listées et motifs du statut « non vérifié »", () => {
    const v = verification({
      status: "anomalies",
      invalid_signatures: [{ file: "audit-2026-11-05.jsonl", line: 3 }],
      gaps: [
        {
          file: "audit-2026-11-04.jsonl",
          line: 9,
          host: "h",
          service: "main",
          boot: "abcdef0123",
          from: 10,
          to: 14,
          kind: "milieu",
        },
      ],
      uncertain_ends: [
        {
          host: "h",
          service: "toolhost",
          boot: "ffff0000",
          last_ts: MAINTENANT,
          reason: "silence_fin_periode",
        },
      ],
    });
    expect(anomaliesOf(v).map((a) => a.type)).toEqual([
      "Signature invalide",
      "Numéros manquants",
      "Fin incertaine",
    ]);
    expect(anomaliesOf(v)[1]?.text).toContain("5 lignes");
    const nv = verification({
      status: "non_verifie",
      unsigned: 2,
      key_available: false,
      reasons: [
        {
          kind: "fin_ancienne",
          host: "poste-1",
          service: null,
          last_ts: 1_790_000_000,
          day: null,
          text: "x",
        },
        {
          kind: "fin_incertaine",
          host: "poste-1",
          service: "core",
          last_ts: 1_790_000_000,
          day: null,
          text: "x",
        },
        { kind: "purge_sans_borne", host: null, service: null, last_ts: null, day: "2026-01-02", text: "x" },
      ],
    });
    const reasons = unverifiedReasons(nv);
    expect(reasons).toHaveLength(5);
    expect(reasons[2]).toMatch(/^dernière ligne de poste-1 le \d/);
    expect(reasons[3]).toMatch(/^poste-1\/core silencieux depuis le \d.*, sans ligne de fin$/);
    expect(reasons[4]).toMatch(/^début du journal \(.*2026\) non vérifiable/);
  });
});

describe("export", () => {
  it("POST avec les filtres de la liste, marqueurs compris ; un blob est téléchargé", async () => {
    const calls: { url: string; methode?: string }[] = [];
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const { A } = mount((url, init) => {
      if (url.startsWith("/api/admin/audit/export")) {
        calls.push({ url, ...(init?.method ? { methode: init.method } : {}) });
      }
      return new Response("a,b\n", { headers: { "content-disposition": 'attachment; filename="x.csv"' } });
    });
    A.securityFilters.value.account = "zoe";
    A.securityExportFormat.value = "csv";
    A.openExport();
    A.securityExportFrom.value = "2026-11-01";
    A.securityExportTo.value = "2026-11-07";
    await A.startExport();
    expect(A.securityExportOpen.value).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.methode).toBe("POST");
    const u = params(calls[0]?.url ?? "");
    expect(Object.fromEntries(u)).toEqual({
      from: "2026-11-01",
      to: "2026-11-07",
      user: "zoe",
      format: "csv",
    });
    expect(A.transferModal.value.done).toBe(true);
  });

  it("429 et 503 : messages clairs dans la modale de transfert", async () => {
    let status = 429;
    const { A } = mount(() => json({ detail: "brut" }, status));
    A.securityExportFrom.value = "2026-11-01";
    A.securityExportTo.value = "2026-11-07";
    await A.startExport();
    expect(A.transferModal.value.error).toContain("Deux exports sont déjà en cours");
    status = 503;
    await A.startExport();
    expect(A.transferModal.value.error).toContain("n'a pas pu être écrite");
  });

  it("plus de 366 jours ou dates invalides : refusé avant tout appel", async () => {
    const fetchEspion = vi.fn(() => json({}));
    const { A } = mount((url) => (url.includes("/audit/export") ? fetchEspion() : json({})));
    A.securityExportOpen.value = true;
    A.securityExportFrom.value = "2025-01-01";
    A.securityExportTo.value = "2026-11-07";
    await A.startExport();
    expect(A.securityExportError.value).toContain("366");
    expect(A.securityExportOpen.value).toBe(true);
    expect(fetchEspion).not.toHaveBeenCalled();
  });
});

describe("affichage", () => {
  it("anomalies bornées : 20 par catégorie, « et X autres »", () => {
    const v = verification({
      status: "anomalies",
      invalid_signatures: Array.from({ length: 100 }, (_, i) => ({
        file: "audit-2026-11-05.jsonl",
        line: i + 1,
      })),
      unreadable: [{ file: "audit-2026-11-05.jsonl", line: 500 }],
      totals: { ...verification().totals, invalid_signatures: 130, unreadable: 1 },
    });
    const b = boundedAnomalies(v);
    expect(b.rows.filter((a) => a.type === "Signature invalide")).toHaveLength(20);
    expect(b.rows.filter((a) => a.type === "Ligne illisible")).toHaveLength(1);
    expect(b.others).toBe(80 + 30);
  });

  it("anomalies bornées : les lignes v0 tardives comptent parmi les autres", () => {
    const v = verification({ status: "anomalies", totals: { ...verification().totals, late_v0: 4 } });
    expect(boundedAnomalies(v)).toEqual({ rows: [], others: 4 });
  });

  it("bandeau : tailles en Kio/Gio et jour du plus ancien fichier", () => {
    const per = Object.fromEntries(
      bannerCells(
        etatJournal({
          bytes: 2048,
          disk: { free_bytes: 50 * 1024 ** 3, total_bytes: 60 * 1024 ** 3, days_left: 400 },
        }),
      ).map((c) => [c.key, c]),
    );
    expect(per["conservation"]?.detail).toBe("Depuis le 01/10/2026 · 2 Kio");
    expect(per["disque"]?.value).toBe("50 Gio libres");
  });

  it("bandeau : centralisation attendue et absente, gel, disque presque plein", () => {
    const cells = bannerCells(
      etatJournal({
        forwarding: {
          expected: true,
          agent: null,
          active: null,
          rule: null,
          collector: null,
          transport: null,
          queue: null,
          certificates: [],
        },
        retention: { ...etatJournal().retention, hold: true, hold_reason: "enquête" },
        disk: { free_bytes: 1024, total_bytes: 2048, days_left: 3 },
        clock_synchronized: false,
      }),
    );
    const per = Object.fromEntries(cells.map((c) => [c.key, c]));
    expect(per["centralisation"]?.state).toBe("down");
    expect(per["gel"]).toMatchObject({ state: "info", detail: "enquête" });
    expect(per["disque"]?.state).toBe("down");
    expect(per["horloge"]?.state).toBe("warn");
  });

  it("résumé de ligne : champs techniques écartés, rafale signalée", () => {
    const e = event(1, {
      details: { path: "a", user_agent: "x", repeated: 4, window_s: 60, n: 2, z: 3, y: 4 },
    });
    expect(detailsSummary(e)).toBe("+4 en 60 s · path=a · n=2 · z=3");
  });

  it("clé du journal indisponible : libellé français, affichée en rouge", () => {
    expect(actionLabel("audit.key.unavailable")).toMatch(/non signé/u);
    expect(actionClass("audit.key.unavailable")).toBe("sup-secu-action--refus");
  });
});
