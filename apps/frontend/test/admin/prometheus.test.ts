// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/prometheus.test.ts — console › Prometheus : lecture du jeton, génération, révocation confirmée, copie. */
import { describe, expect, it } from "vitest";

import { setupAdminPrometheus } from "../../src/features/admin/prometheus";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

function mount(route: (u: string, o?: RequestInit) => Response, confirmed = true) {
  const vus: Array<[string, string, unknown]> = [];
  const toasts: string[] = [];
  const fetch = (u: string, o?: RequestInit): Promise<Response> => {
    vus.push([u, o?.method ?? "GET", o?.body]);
    return Promise.resolve(route(u, o));
  };
  const P = setupAdminPrometheus(
    { showToast: (m) => toasts.push(m), openConfirm: () => Promise.resolve(confirmed) },
    new HttpClient(new SessionManager(), fetch),
  );
  return { P, vus, toasts };
}

describe("setupAdminPrometheus", () => {
  it("lit l'état ; échec : chargement levé, état inchangé", async () => {
    const { P } = mount(() => json({ configured: true, token: "pm_abc" }));
    await P.loadScrapeToken();
    expect(P.scrapeToken.value).toEqual({ configured: true, token: "pm_abc", loading: false });
    const ko = mount(() => json({ detail: "non" }, 500));
    await ko.P.loadScrapeToken();
    expect(ko.P.scrapeToken.value).toEqual({ configured: false, token: null, loading: false });
  });

  it("génération puis révocation : action envoyée, révocation confirmée", async () => {
    const { P, vus, toasts } = mount((_u, o) =>
      json(
        JSON.parse(String(o?.body)).action === "revoke"
          ? { configured: false, token: null }
          : { configured: true, token: "t" },
      ),
    );
    await P.setScrapeToken("generate");
    expect(P.scrapeToken.value.token).toBe("t");
    await P.setScrapeToken("revoke");
    expect(P.scrapeToken.value.configured).toBe(false);
    expect(vus.map((v) => JSON.parse(String(v[2])).action)).toEqual(["generate", "revoke"]);
    expect(toasts).toEqual(["Jeton généré", "Jeton révoqué"]);
    const no = mount(() => json({}), false);
    await no.P.setScrapeToken("revoke");
    expect(no.vus).toEqual([]);
  });

  it("refus : toast d'erreur ; URL de scrape à l'origine de la page", async () => {
    const { P, toasts } = mount(() => json({ detail: "non" }, 403));
    await P.setScrapeToken("generate");
    expect(toasts).toEqual(["Opération refusée"]);
    expect(P.prometheusUrl()).toBe(window.location.origin + "/api/admin/metrics/prometheus");
  });
});
