// SPDX-License-Identifier: MIT
/** apps/frontend/test/platform/deferred.test.ts — morceaux à la demande : import partagé, nouvel essai, version remplacée qui recharge la page (une fois par minute), coupure signalée. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { memoizeImport, createChunks, reloadPage, isVersionReplaced } from "../../src/platform/deferred";

const PAGE = '<script type="module" src="/static/dist/assets/main-AAAA1111.js"></script>';
let recharge: ReturnType<typeof vi.fn<() => void>>;

function servir(reponse: () => Promise<Response>): void {
  vi.stubGlobal("fetch", vi.fn(reponse));
}

beforeEach(() => {
  // Script inerte à l'insertion (happy-dom ne charge rien), module ensuite : seule la balise compte.
  document.head.innerHTML = '<script type="text/plain" src="/static/dist/assets/main-AAAA1111.js"></script>';
  document.head.querySelector("script")?.setAttribute("type", "module");
  sessionStorage.clear();
  recharge = vi.fn<() => void>();
  vi.spyOn(location, "reload").mockImplementation(recharge);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.innerHTML = "";
});

describe("morceaux à la demande", () => {
  it("un import partagé par les appels concurrents, relancé après un échec", async () => {
    let n = 0;
    const charger = memoizeImport(() =>
      ++n === 1 ? Promise.reject(new Error("coupure")) : Promise.resolve(n),
    );
    await expect(charger()).rejects.toThrow("coupure");
    const [a, b] = await Promise.all([charger(), charger()]);
    expect([a, b, n]).toEqual([2, 2, 2]);
  });

  it("version remplacée : la page servie n'annonce plus le module chargé ; réseau coupé ou même page : non", async () => {
    servir(() => Promise.resolve(new Response(PAGE.replace("AAAA1111", "BBBB2222"))));
    expect(await isVersionReplaced()).toBe(true);
    servir(() => Promise.resolve(new Response(PAGE)));
    expect(await isVersionReplaced()).toBe(false);
    servir(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await isVersionReplaced()).toBe(false);
    servir(() => Promise.resolve(new Response("", { status: 502 })));
    expect(await isVersionReplaced()).toBe(false);
  });

  it("au plus un rechargement par minute", () => {
    expect(reloadPage()).toBe(true);
    expect(reloadPage()).toBe(false);
    expect(recharge).toHaveBeenCalledTimes(1);
  });

  it("préchargement silencieux ; ouverture : monté, message puis nouvel essai sur une coupure, après une mise à jour rechargement proposé (saisie en cours) ou d'office", async () => {
    const charges: string[] = [];
    const echecs: (() => void)[] = [];
    const propositions: (() => void)[] = [];
    let coupure = true;
    let saisie = "";
    const m = createChunks(
      {
        settings: () => Promise.resolve({ default: "SettingsModal" }),
        agents: () =>
          coupure ? Promise.reject(new Error("coupure")) : Promise.resolve({ default: "AgentsPage" }),
        routines: () => Promise.reject(new Error("404")),
      },
      {
        loaded: (k) => charges.push(k),
        failed: (_k, reessayer) => echecs.push(reessayer),
        canReload: () => !saisie,
        updated: (recharger) => propositions.push(recharger),
      },
    );
    await m.preload("settings");
    await m.open("settings");
    expect(charges).toEqual(["settings"]);

    servir(() => Promise.resolve(new Response(PAGE)));
    await m.open("agents");
    expect([charges, echecs.length, recharge.mock.calls.length]).toEqual([["settings"], 1, 0]);
    coupure = false;
    echecs[0]?.();
    await vi.waitFor(() => expect(charges).toEqual(["settings", "agents"]));

    servir(() => Promise.resolve(new Response(PAGE.replace("AAAA1111", "CCCC3333"))));
    saisie = "brouillon en cours";
    await m.open("routines");
    expect([echecs.length, propositions.length, recharge.mock.calls.length]).toEqual([1, 1, 0]);
    propositions[0]?.();
    expect(recharge).toHaveBeenCalledTimes(1);
    sessionStorage.clear();
    recharge.mockClear();
    saisie = "";
    await m.open("routines");
    expect([echecs.length, propositions.length, recharge.mock.calls.length]).toEqual([1, 1, 1]);
    await expect(m.preload("routines")).rejects.toThrow("404");
    expect(recharge).toHaveBeenCalledTimes(1);
  });
});
