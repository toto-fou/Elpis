// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/tool-hosts.test.ts — console › Tool hosts: validated reading, confirmed assignment and migration, server refusal. */
import { describe, expect, it } from "vitest";

import { setupAdminToolHosts } from "../../src/features/admin/tool-hosts";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const HOSTS = { ok: true, hosts: [], placement: {}, placements: [] };

function mount(route: (u: string, o?: RequestInit) => Response, confirmed = true) {
  const vus: Array<[string, string, unknown]> = [];
  const toasts: string[] = [];
  const fetch = (u: string, o?: RequestInit): Promise<Response> => {
    vus.push([u, o?.method ?? "GET", o?.body]);
    return Promise.resolve(route(u, o));
  };
  const H = setupAdminToolHosts(
    { showToast: (m) => toasts.push(m), openConfirm: () => Promise.resolve(confirmed) },
    new HttpClient(new SessionManager(), fetch),
  );
  return { H, vus, toasts };
}

describe("setupAdminToolHosts", () => {
  it("lit les hôtes ; réponse hors contrat : null", async () => {
    const bon = mount(() => json(HOSTS));
    await bon.H.loadToolhosts();
    expect(bon.H.toolhosts.value?.ok).toBe(true);
    const bad = mount(() => json({}));
    await bad.H.loadToolhosts();
    expect(bad.H.toolhosts.value).toBeNull();
  });

  it("migration : POST /migrate, toast du nombre de fichiers, cible vidée, relecture", async () => {
    const { H, vus, toasts } = mount((u) =>
      u.endsWith("/migrate") ? json({ ok: true, files: 4 }) : json(HOSTS),
    );
    H.toolhostMoveTarget.value["7"] = "h2";
    await H.migrateToolhostPlacement(7);
    expect(vus[0]).toEqual([
      "/api/admin/toolhosts/placements/7/migrate",
      "POST",
      JSON.stringify({ host_id: "h2" }),
    ]);
    expect(toasts).toEqual(["Migré : 4 fichiers"]);
    expect(H.toolhostMoveTarget.value["7"]).toBe("");
    expect(vus.at(-1)![0]).toBe("/api/admin/toolhosts");
    expect(H.toolhostBusy.value).toBe(false);
  });

  it("affectation refusée : détail du serveur ; sans cible ou sans confirmation : aucun appel", async () => {
    const { H, toasts } = mount((u) =>
      u.includes("placements") ? json({ detail: "Hôte inconnu." }, 404) : json(HOSTS),
    );
    H.toolhostMoveTarget.value["3"] = "x";
    await H.assignToolhostPlacement(3);
    expect(toasts).toEqual(["Hôte inconnu."]);
    const empty = mount(() => json(HOSTS));
    await empty.H.assignToolhostPlacement(9);
    const no = mount(() => json(HOSTS), false);
    no.H.toolhostMoveTarget.value["1"] = "h";
    await no.H.assignToolhostPlacement(1);
    expect(empty.vus).toEqual([]);
    expect(no.vus).toEqual([]);
  });
});
