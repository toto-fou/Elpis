// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/transfers.test.ts — les téléchargements de la console (métriques, archive de sauvegarde) portent l'en-tête de la console ; la sauvegarde est une tâche suivie puis téléchargée, annulable ; l'export d'une exécution passe par un fetch avec cet en-tête. */
import * as Vue from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTransfers, backupProgressLabel } from "../../src/features/admin/transfers";
import type { BaseAdmin } from "../../src/features/admin/state";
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
    const t = createTransfers(base as unknown as BaseAdmin);
    await t.exportMetrics(3);
    const appels = fetchSimule.mock.calls as unknown as [string, RequestInit][];
    expect(appels.map(([url]) => url)).toEqual(["/api/admin/export-metrics?days=3"]);
    for (const [, init] of appels) expect(init.headers).toEqual({ "X-Elpis-Console": "1" });
  });
});

describe("downloadWithModal : échecs", () => {
  function mount(response: Response | null) {
    const base = {
      vue: Vue,
      http: clientSurFetch(async () => response),
      ctx: { showToast: () => {}, openConfirm: async () => true },
    };
    return createTransfers(base as unknown as BaseAdmin);
  }

  it("panne serveur : renvoi à l'administrateur ; refus : détail du serveur ; coupure : réseau", async () => {
    const t = mount(json({ detail: "trace interne" }, 500));
    await t.exportMetrics(3);
    expect(t.transferModal.value.error).toBe(
      "Échec : Le serveur a rencontré un problème. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    );
    const u = mount(json({ detail: "Accès refusé ici." }, 403));
    await u.exportMetrics(3);
    expect(u.transferModal.value.error).toBe("Échec : Accès refusé ici.");
    const v = mount(null);
    await v.exportMetrics(3);
    expect(v.transferModal.value.error).toBe("Échec : Erreur réseau");
  });

  it("refusal without a detail: no status code, the administrator is named; forced password change: the modal closes", async () => {
    const t = mount(new Response("", { status: 404 }));
    await t.exportMetrics(3);
    expect(t.transferModal.value.error).toBe(
      "Échec : Le serveur a refusé le téléchargement. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    );
    const u = mount(json({ detail: "must_change_password" }, 403));
    await u.exportMetrics(3);
    expect(u.transferModal.value.active).toBe(false);
    expect(u.transferModal.value.error).toBeNull();
  });

  it("session expirée : la modale se ferme, la garde de session parle", async () => {
    const t = mount(json({ detail: "not logged in" }, 401));
    await t.exportMetrics(3);
    expect(t.transferModal.value.active).toBe(false);
    expect(t.transferModal.value.error).toBeNull();
  });
});

describe("sauvegarde de la console : tâche suivie puis téléchargée", () => {
  const task = (o: Record<string, unknown> = {}) => ({
    id: "t",
    scope: "db",
    state: "running",
    cancelling: false,
    step: "user_db" as const,
    account: null,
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
  const finished = task({ state: "done", step: "end", filename: "backup_db_1.zip", size: 3 });

  /** Console on a fake server: `debut` answers the start, `etats` the successive polls. */
  function mount(start: Response, states: Record<string, unknown>[]) {
    vi.useFakeTimers();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const appels: string[] = [];
    const entetesArchive: unknown[] = [];
    const f = async (url: string, init?: RequestInit): Promise<Response | null> => {
      appels.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/admin/backup/job" && init?.method === "POST") return start;
      if (url === "/api/admin/backup/job") return json({ job: states.shift() ?? null });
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
    return { t: createTransfers(base as unknown as BaseAdmin), appels, entetesArchive };
  }

  it("lance, montre l'étape, les fichiers et les octets lus, puis télécharge l'archive avec l'en-tête", async () => {
    const { t, appels, entetesArchive } = mount(json({ ok: true, job: task({ step: null }) }), [
      task(),
      finished,
    ]);
    const end = t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.transferModal.value.waitLabel).toBe(
      `Compression : user_db · ${(1234).toLocaleString("fr-FR")} fichiers · 5,0 Mo lus`,
    );
    await vi.advanceTimersByTimeAsync(1000);
    await end;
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
    const { t, appels } = mount(json({ ok: true, job: task() }), [task(), task(), finished]);
    const end = t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    t.closeTransferModal();
    await vi.advanceTimersByTimeAsync(3000);
    await end;
    expect(appels).toEqual([
      "POST /api/admin/backup/job",
      "GET /api/admin/backup/job",
      "POST /api/admin/backup/job/cancel",
    ]);
  });

  it("une sauvegarde déjà en cours (409) est suivie ; un échec sur le serveur montre son message", async () => {
    const encours = mount(json({ detail: "Une sauvegarde est déjà en cours." }, 409), [finished]);
    const end = encours.t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    await end;
    expect(encours.appels.at(-1)).toBe("GET /api/admin/backup/job/archive");
    vi.useRealTimers();
    const outage = mount(json({ ok: true, job: task() }), [
      task({ state: "error", error: "Sauvegarde impossible : ENOSPC: no space left on device" }),
    ]);
    const fin2 = outage.t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    await fin2;
    expect(outage.t.transferModal.value.error).toBe(
      "Échec : Sauvegarde impossible : ENOSPC: no space left on device",
    );
  });

  it("une sauvegarde annulée qui s'arrête (409, ou annulée ailleurs) est signalée, pas fermée en silence", async () => {
    expect(backupProgressLabel({ ...task({ cancelling: true }), state: "running" })).toBe(
      "Annulation en cours…",
    );
    const retry = mount(json({ detail: "La sauvegarde annulée s'arrête : relancez dans un instant." }, 409), [
      task({ cancelling: true }),
    ]);
    const end = retry.t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(1000);
    await end;
    vi.useRealTimers();
    const elsewhere = mount(json({ ok: true, job: task() }), [task(), task({ state: "cancelled" })]);
    const fin2 = elsewhere.t.downloadBackup("db");
    await vi.advanceTimersByTimeAsync(2000);
    await fin2;
    expect([retry.t.transferModal.value.error, elsewhere.t.transferModal.value.error]).toEqual([
      "Échec : Sauvegarde annulée : relancez-la dans un instant.",
      "Échec : Sauvegarde annulée : relancez-la dans un instant.",
    ]);
  });
});

describe("export d'une exécution depuis la console", () => {
  function mount(response: Response | null) {
    const fakeFetch = vi.fn(async (_url: string, _init?: RequestInit) => response);
    const d = setupRunDetails(null, { http: clientSurFetch(fakeFetch) });
    d.runDetails.value = {
      runId: "r1",
      ids: ["r1"],
      admin: true,
      loading: false,
      error: "",
      data: null,
      open: {},
    };
    return { d, fakeFetch };
  }

  it("télécharge par fetch avec l'en-tête puis enregistre le fichier", async () => {
    const create = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: () => {} }));
    const { d, fakeFetch } = mount(new Response("{}", { status: 200 }));
    await d.exportRun("r1");
    expect(fakeFetch).toHaveBeenCalledOnce();
    const [url, init] = fakeFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/admin/runs/r1/export");
    expect(init.headers).toEqual({ "X-Elpis-Console": "1" });
    expect(create).toHaveBeenCalledOnce();
    expect(d.runDetails.value?.exportError).toBe("");
  });

  it("affiche le refus du serveur sans rien enregistrer", async () => {
    const create = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: () => {} }));
    const refusal = json({ detail: "Lecture refusée : requête sans l'en-tête." }, 403);
    const { d } = mount(refusal);
    await d.exportRun("r1");
    expect(d.runDetails.value?.exportError).toContain("Lecture refusée");
    expect(create).not.toHaveBeenCalled();
  });

  it("réseau ou session perdue : message d'erreur", async () => {
    const { d } = mount(null);
    await d.exportRun("r1");
    expect(d.runDetails.value?.exportError).toContain("Export impossible");
  });
});
