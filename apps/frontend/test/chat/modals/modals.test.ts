// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/modals/modals.test.ts — fenêtres du chat en SFC : clés attendues de la racine (chat, console), détails d'exécution. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App, Component, InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import RunDetails from "../../../src/components/chat/modals/RunDetails.vue";
import {
  readTimeline,
  runClock,
  runDuration,
  runEventLabel,
  runEventMeta,
  runEventState,
  runInput,
  runOutput,
  runTokensTitle,
} from "../../../src/features/chat/details-run";
import { MODALS_DOMAIN_KEY, missingModalKeys } from "../../../src/features/chat/modals/domain";

let app: App | null = null;
const appels: unknown[][] = [];

afterEach(() => {
  app?.unmount();
  app = null;
  appels.length = 0;
  document.body.innerHTML = "";
});

/** Domaine de test : état réactif (écritures comprises), toute méthode inconnue est enregistrée. */
function etat<T extends object>(valeurs: Record<string, unknown>): T {
  const cible = reactive({ ...valeurs });
  return new Proxy(cible, {
    set(c, cle: string, v: unknown) {
      (c as Record<string, unknown>)[cle] = v;
      return true;
    },
    get(c, cle: string) {
      if (cle in c) return (c as Record<string, unknown>)[cle];
      return (...args: unknown[]) => {
        appels.push([cle, ...args]);
        return undefined;
      };
    },
  }) as unknown as T;
}

function monter(composant: Component, cle: InjectionKey<object>, domaine: object): HTMLElement {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: () => h(composant) });
  app.provide(cle, domaine);
  app.mount(hote);
  return hote;
}

describe("domaine des fenêtres", () => {
  it("la console n'attend que les fenêtres communes ; le chat attend aussi les siennes", () => {
    const communes = Object.fromEntries(missingModalKeys({}, true).map((k) => [k, 1]));
    expect(Object.keys(communes)).toEqual(expect.arrayContaining(["runDetails", "exportRun"]));
    expect(missingModalKeys(communes, true)).toEqual([]);
    const chat = missingModalKeys(communes, false);
    expect(chat).toEqual(
      expect.arrayContaining(["templateFill", "imageViewer", "showAxModal", "taskModalRun"]),
    );
    expect(chat).not.toContain("runDetails");
  });
});

describe("détails d'exécution", () => {
  const FORMATS = {
    runDuration,
    runEventLabel,
    runEventMeta,
    runEventState,
    runClock,
    runInput,
    runOutput,
    runTokensTitle,
    runExportHref: (id: string) => "/api/runs/" + id + "/export",
  };

  it("agrégats et événements de la chronologie ; Fermer appelle la racine ; onglets après « Continuer »", async () => {
    const data = readTimeline({
      run: {
        status: "completed",
        started_at: 100,
        ended_at: 103,
        tool_calls: 2,
        tool_errors: 1,
        input_tokens: 1200,
      },
      events: [
        { type: "llm", at: 100.5, status: "ok", source: "local", duration_ms: 800 },
        { type: "tool", at: 101, tool_name: "bash", status: "error", argument: "ls", error_short: "refusé" },
      ],
    });
    expect(data?.events).toHaveLength(2);
    const m = etat<Record<string, unknown>>({
      ...FORMATS,
      runDetails: { runId: "r2", ids: ["r1", "r2"], admin: false, loading: false, error: "", data, open: {} },
    });
    const hote = monter(RunDetails, MODALS_DOMAIN_KEY as InjectionKey<object>, m);
    const texte = hote.textContent ?? "";
    expect(texte).toContain("completed");
    expect(texte).toContain("2 (1)");
    expect(texte).toContain("bash");
    expect(hote.querySelector("a[href='/api/runs/r2/export']")).not.toBeNull();
    const onglets = [...hote.querySelectorAll("button")].filter((b) =>
      /Réponse|Suite/.test(b.textContent ?? ""),
    );
    expect(onglets.map((b) => b.textContent?.trim())).toEqual(["Réponse", "Suite 1"]);
    onglets[0]?.click();
    (hote.querySelector('button[aria-label="Fermer"]') as HTMLElement).click();
    await nextTick();
    expect(appels).toEqual([["showRunDetails", "r1", ["r1", "r2"]], ["closeRunDetails"]]);
  });

  it("variante console : bouton d'export (pas de lien) qui appelle exportRun", () => {
    const m = etat<Record<string, unknown>>({
      ...FORMATS,
      runDetails: {
        runId: "r9",
        ids: ["r9"],
        admin: true,
        loading: false,
        error: "",
        data: null,
        open: {},
        exportError: "Lecture refusée.",
      },
    });
    const hote = monter(RunDetails, MODALS_DOMAIN_KEY as InjectionKey<object>, m);
    expect(hote.querySelector("a[href$='/export']")).toBeNull();
    expect(hote.textContent).toContain("Lecture refusée.");
    const bouton = [...hote.querySelectorAll("button")].find((b) => /Exporter/.test(b.textContent ?? ""));
    bouton?.click();
    expect(appels).toEqual([["exportRun", "r9"]]);
  });

  it("réponse hors forme : chronologie illisible", () => {
    expect(readTimeline({ run: null })).toBeNull();
    expect(readTimeline("x")).toBeNull();
  });
});
