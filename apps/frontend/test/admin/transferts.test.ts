// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/transferts.test.ts — les téléchargements de la console (métriques, archive de sauvegarde) portent l'en-tête de la console ; la sauvegarde est une tâche suivie puis téléchargée, annulable ; l'export d'une exécution passe par un fetch avec cet en-tête. */
import * as Vue from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { creerTransferts, libelleProgresSauvegarde } from "../../src/features/admin/transferts";
import type { BaseAdmin } from "../../src/features/admin/etat";
import { setupRunDetails } from "../../src/features/chat/details-run";
import { clientSurFetch, json } from "../aides";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function reponseCsv(): Response {
  return new Response("a,b\n1,2\n", {
    status: 200,
    headers: { "content-disposition": 'attachment; filename="m.csv"' },
  });
}

describe("downloadWithModal", () => {
  it("envoie l'en-tête de la console sur l'export des métriques", async () => {
    const fetchSimule = vi.fn(async () => reponseCsv());
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const base = {
      vue: Vue,
      http: clientSurFetch(fetchSimule),
      ctx: { showToast: () => {}, openConfirm: async () => true },
    };
    const t = creerTransferts(base as unknown as BaseAdmin);
    await t.exportMetrics(3);
    const appels = fetchSimule.mock.calls as unknown as [string, RequestInit][];
    expect(appels.map(([url]) => url)).toEqual(["/api/admin/export-metrics?days=3"]);
    for (const [, init] of appels) expect(init.headers).toEqual({ "X-Elpis-Console": "1" });
  });
});

describe("downloadWithModal : échecs", () => {
  function monter(reponse: Response | null) {
    const base = {
      vue: Vue,
      http: clientSurFetch(async () => reponse),
      ctx: { showToast: () => {}, openConfirm: async () => true },
    };
    return creerTransferts(base as unknown as BaseAdmin);
  }

  it("panne serveur : renvoi à l'administrateur ; refus : détail du serveur ; coupure : réseau", async () => {
    const t = monter(json({ detail: "trace interne" }, 500));
    await t.exportMetrics(3);
    expect(t.transferModal.value.error).toBe(
      "Échec : Le serveur a rencontré un problème. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    );
    const u = monter(json({ detail: "Accès refusé ici." }, 403));
    await u.exportMetrics(3);
    expect(u.transferModal.value.error).toBe("Échec : Accès refusé ici.");
    const v = monter(null);
    await v.exportMetrics(3);
    expect(v.transferModal.value.error).toBe("Échec : Erreur réseau");
  });

  it("refusal without a detail: no status code, the administrator is named; forced password change: the modal closes", async () => {
    const t = monter(new Response("", { status: 404 }));
    await t.exportMetrics(3);
    expect(t.transferModal.value.error).toBe(
      "Échec : Le serveur a refusé le téléchargement. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    );
    const u = monter(json({ detail: "must_change_password" }, 403));
    await u.exportMetrics(3);
    expect(u.transferModal.value.active).toBe(false);
    expect(u.transferModal.value.error).toBeNull();
  });

  it("session expirée : la modale se ferme, la garde de session parle", async () => {
    const t = monter(json({ detail: "not logged in" }, 401));
    await t.exportMetrics(3);
    expect(t.transferModal.value.active).toBe(false);
    expect(t.transferModal.value.error).toBeNull();
  });
});

describe("sauvegarde de la console : tâche suivie puis téléchargée", () => {
  const tache = (o: Record<string, unknown> = {}) => ({
    id: "t",
    scope: "db",
    state: "running",
    cancelling: false,
    step: "user_db",
    files: 1234,
    bytes: 5 * 1024 * 1024,
    started_at: 1,
    finished_at: null,
    filename: null,
    size: null,
    incomplete: false,
    error: null,
    ...o,
  });
  const fini = tache({ state: "done", step: "fin de l'archive", filename: "backup_db_1.zip", size: 3 });

  /** Console on a fake server: `debut` answers the start, `etats` the successive polls. */
  function monter(debut: Response, etats: Record<string, unknown>[]) {
    vi.useFakeTimers();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const appels: string[] = [];
    const entetesArchive: unknown[] = [];
    const f = async (url: string, init?: RequestInit): Promise<Response | null> => {
      appels.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/admin/backup/job" && init?.method === "POST") return debut;
      if (url === "/api/admin/backup/job") return json({ job: etats.shift() ?? null });
      if (url === "/api/admin/backup/job/cancel") return json({ ok: true });
      if (url === "/api/admin/backup/job/archive") {
        entetesArchive.push(init?.headers);
        return new Response("zip", {
          headers: { "content-disposition": 'attachment; filename="backup_db_1.zip"' },
        });
      }
      return null;
    };
    const base = {
      vue: Vue,
      http: clientSurFetch(f),
      ctx: { showToast: () => {}, openConfirm: async () => true },
    };
    return { t: creerTransferts(base as unknown as BaseAdmin), appels, entetesArchive };
  }

  it("lance, montre l'étape, les fichiers et les octets lus, puis télécharge l'archive avec l'en-tête", async () => {
    const { t, appels, entetesArchive } = monter(json({ ok: true, job: tache({ step: "" }) }), [
      tache(),
      fini,
    ]);
    const fin = t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.transferModal.value.waitLabel).toBe(
      `Compression : user_db · ${(1234).toLocaleString("fr-FR")} fichiers · 5.0 Mo lus`,
    );
    await vi.advanceTimersByTimeAsync(1000);
    await fin;
    expect([t.transferModal.value.done, t.transferModal.value.filename]).toEqual([true, "backup_db_1.zip"]);
    expect(appels).toEqual([
      "POST /api/admin/backup/job",
      "GET /api/admin/backup/job",
      "GET /api/admin/backup/job",
      "GET /api/admin/backup/job/archive",
    ]);
    expect(entetesArchive).toEqual([{ "X-Elpis-Console": "1" }]);
  });

  it("Annuler arrête la sauvegarde sur le serveur ; rien n'est téléchargé", async () => {
    const { t, appels } = monter(json({ ok: true, job: tache() }), [tache(), tache(), fini]);
    const fin = t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    t.closeTransferModal();
    await vi.advanceTimersByTimeAsync(3000);
    await fin;
    expect(appels).toEqual([
      "POST /api/admin/backup/job",
      "GET /api/admin/backup/job",
      "POST /api/admin/backup/job/cancel",
    ]);
  });

  it("une sauvegarde déjà en cours (409) est suivie ; un échec sur le serveur montre son message", async () => {
    const encours = monter(json({ detail: "Une sauvegarde est déjà en cours." }, 409), [fini]);
    const fin = encours.t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    await fin;
    expect(encours.appels.at(-1)).toBe("GET /api/admin/backup/job/archive");
    vi.useRealTimers();
    const panne = monter(json({ ok: true, job: tache() }), [
      tache({ state: "error", error: "Sauvegarde impossible : ENOSPC: no space left on device" }),
    ]);
    const fin2 = panne.t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    await fin2;
    expect(panne.t.transferModal.value.error).toBe(
      "Échec : Sauvegarde impossible : ENOSPC: no space left on device",
    );
  });

  it("une sauvegarde annulée qui s'arrête (409, ou annulée ailleurs) est signalée, pas fermée en silence", async () => {
    expect(libelleProgresSauvegarde({ ...tache({ cancelling: true }), state: "running" })).toBe(
      "Annulation en cours…",
    );
    const relance = monter(
      json({ detail: "La sauvegarde annulée s'arrête : relancez dans un instant." }, 409),
      [tache({ cancelling: true })],
    );
    const fin = relance.t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    await fin;
    vi.useRealTimers();
    const ailleurs = monter(json({ ok: true, job: tache() }), [tache(), tache({ state: "cancelled" })]);
    const fin2 = ailleurs.t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(2000);
    await fin2;
    expect([relance.t.transferModal.value.error, ailleurs.t.transferModal.value.error]).toEqual([
      "Échec : Sauvegarde annulée : relancez-la dans un instant.",
      "Échec : Sauvegarde annulée : relancez-la dans un instant.",
    ]);
  });
});

describe("export d'une exécution depuis la console", () => {
  function monter(reponse: Response | null) {
    const fetchAuth = vi.fn(async (_url: string, _init?: RequestInit) => reponse);
    const d = setupRunDetails(null, { http: clientSurFetch(fetchAuth) });
    d.runDetails.value = {
      runId: "r1",
      ids: ["r1"],
      admin: true,
      loading: false,
      error: "",
      data: null,
      open: {},
    };
    return { d, fetchAuth };
  }

  it("télécharge par fetch avec l'en-tête puis enregistre le fichier", async () => {
    const creer = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: creer, revokeObjectURL: () => {} }));
    const { d, fetchAuth } = monter(new Response("{}", { status: 200 }));
    await d.exporterRun("r1");
    expect(fetchAuth).toHaveBeenCalledOnce();
    const [url, init] = fetchAuth.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/admin/runs/r1/export");
    expect(init.headers).toEqual({ "X-Elpis-Console": "1" });
    expect(creer).toHaveBeenCalledOnce();
    expect(d.runDetails.value?.exportError).toBe("");
  });

  it("affiche le refus du serveur sans rien enregistrer", async () => {
    const creer = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: creer, revokeObjectURL: () => {} }));
    const refus = json({ detail: "Lecture refusée : requête sans l'en-tête." }, 403);
    const { d } = monter(refus);
    await d.exporterRun("r1");
    expect(d.runDetails.value?.exportError).toContain("Lecture refusée");
    expect(creer).not.toHaveBeenCalled();
  });

  it("réseau ou session perdue : message d'erreur", async () => {
    const { d } = monter(null);
    await d.exporterRun("r1");
    expect(d.runDetails.value?.exportError).toContain("Export impossible");
  });
});
