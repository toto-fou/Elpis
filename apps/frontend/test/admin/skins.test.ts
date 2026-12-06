// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/skins.test.ts — console › Apparence : liste validée, activation, suppression confirmée, aperçu des rayons, valeurs de jeton refusées. */
import { describe, expect, it } from "vitest";

import { setupAdminSkins, valeurJetonOk } from "../../src/features/admin/skins";
import { GestionnaireSession } from "../../src/features/auth/session";
import { ClientHttp } from "../../src/platform/http/client";
import { json } from "../aides";

const skin = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  label: id || "Ardoise",
  desc: "",
  darkBase: false,
  sw: ["#000", "#fff", "#00f"],
  builtin: id !== "plugin",
  enabled: true,
  source: id === "plugin" ? "plugin" : "builtin",
  is_default: id === "elpis",
  locked: id === "elpis",
  enabled_by_default: true,
  version: "",
  author: "",
  license: "",
  ...over,
});
const LISTE = { default: "elpis", skins: [skin("elpis"), skin("plugin")] };

function monter(route: (u: string, o?: RequestInit) => Response, confirme = true) {
  const vus: Array<[string, string, unknown]> = [];
  const toasts: string[] = [];
  const fetch = (u: string, o?: RequestInit): Promise<Response> => {
    vus.push([u, o?.method ?? "GET", o?.body]);
    return Promise.resolve(route(u, o));
  };
  const S = setupAdminSkins(
    {
      showToast: (m) => toasts.push(m),
      openConfirm: () => Promise.resolve(confirme),
      reloadAppSkins: () => undefined,
    },
    new ClientHttp(new GestionnaireSession(), fetch),
  );
  return { S, vus, toasts };
}

describe("setupAdminSkins", () => {
  it("charge la liste ; réponse hors contrat ou refus : message d'erreur", async () => {
    const bon = monter(() => json(LISTE));
    await bon.S.loadAdminSkins();
    expect(bon.S.skinAdm.value.list).toHaveLength(2);
    expect(bon.S.skinAdm.value.loaded).toBe(true);
    expect(bon.S.skinAdmPlugins.value).toBe(1);
    const refus = monter(() => json({ detail: "Réservé." }, 403));
    await refus.S.loadAdminSkins();
    expect(refus.S.skinAdm.value.error).toBe("Réservé.");
    const vide = monter(() => json({}));
    await vide.S.loadAdminSkins();
    expect(vide.S.skinAdm.value.loaded).toBe(false);
  });

  it("activation : PUT ciblé, verrouillé sans appel", async () => {
    const { S, vus } = monter((_u, o) => (o?.method === "PUT" ? json(LISTE) : json(LISTE)));
    await S.loadAdminSkins();
    expect(S.skinToggle(S.skinAdm.value.list[0]!)).toBeUndefined();
    await S.skinToggle(S.skinAdm.value.list[1]!);
    const put = vus.find((v) => v[1] === "PUT")!;
    expect(JSON.parse(put[2] as string)).toEqual({ enabled: { plugin: false } });
    expect(S.skinAdmBusy.value).toBe("");
  });

  it("suppression : rien sans confirmation, ni pour un intégré", async () => {
    const non = monter(() => json({ ok: true, ...LISTE }), false);
    await non.S.skinDelete(skin("plugin") as never);
    expect(non.vus).toEqual([]);
    const oui = monter(() => json({ ok: true, ...LISTE }));
    await oui.S.skinDelete(skin("elpis") as never);
    expect(oui.vus).toEqual([]);
    await oui.S.skinDelete(skin("plugin") as never);
    expect(oui.vus[0]).toEqual(["/api/admin/skins/plugin", "DELETE", undefined]);
    expect(oui.toasts).toEqual(["Skin supprimé."]);
  });

  it("jetons : interdits du serveur refusés", () => {
    expect(valeurJetonOk("#a21caf")).toBe(true);
    expect(valeurJetonOk("url(http://x)")).toBe(false);
    expect(valeurJetonOk("red; color: blue")).toBe(false);
    expect(valeurJetonOk("")).toBe(false);
  });
});

describe("setupAdminSkins: failures", () => {
  const ADMIN = "demandez à votre administrateur";
  const CHECK = " : vérifiez la liste ou " + ADMIN + ".";
  const crash = (): Response => json({ detail: "Traceback (most recent call last)" }, 500);
  const lost = (): Response => {
    throw new TypeError("Failed to fetch");
  };

  it("list: a server failure, an unreadable answer or a refusal without detail refer to the administrator; a session end adds nothing", async () => {
    const cases: Array<[() => Response, string]> = [
      [crash, "Liste des skins indisponible : " + ADMIN + "."],
      [() => json({}), "Liste des skins indisponible : " + ADMIN + "."],
      [() => json({}, 403), "Liste des skins indisponible : " + ADMIN + "."],
      [lost, "Erreur réseau."],
      [() => json({ detail: "x" }, 401), ""],
    ];
    for (const [answer, expected] of cases) {
      const m = monter(answer);
      await m.S.loadAdminSkins();
      expect(m.S.skinAdm.value.error).toBe(expected);
    }
  });

  it("toggle and delete: a server failure is unconfirmed and the server's text is not shown", async () => {
    const m = monter((_u, o) => (o?.method === "PUT" || o?.method === "DELETE" ? crash() : json(LISTE)));
    await m.S.loadAdminSkins();
    await m.S.skinToggle(m.S.skinAdm.value.list[1]!);
    await m.S.skinDelete(skin("plugin") as never);
    expect(m.toasts).toEqual(["Modification non confirmée" + CHECK, "Suppression non confirmée" + CHECK]);
  });

  it("toggle after the session ended: no network message", async () => {
    const m = monter((_u, o) => (o?.method === "PUT" ? json({ detail: "x" }, 401) : json(LISTE)));
    await m.S.loadAdminSkins();
    await m.S.skinToggle(m.S.skinAdm.value.list[1]!);
    expect(m.toasts).toEqual([]);
  });

  it("import: unconfirmed on a server failure, the administrator for a refusal without detail, the network said", async () => {
    const importError = async (answer: () => Response): Promise<string> => {
      const m = monter((u) => (u === "/api/admin/skins/import" ? answer() : json(LISTE)));
      const input = document.createElement("input");
      Object.defineProperty(input, "files", { value: [new File(["zip"], "skin.zip")] });
      await m.S.skinImportFile({ target: input } as unknown as Event);
      return m.S.skinImportErr.value;
    };
    expect(await importError(crash)).toBe("Import non confirmé" + CHECK);
    expect(await importError(() => json({}, 404))).toBe("Import refusé : " + ADMIN + ".");
    expect(await importError(() => json({ detail: "Archive sans skin.json" }, 400))).toBe(
      "Archive sans skin.json",
    );
    expect(await importError(lost)).toBe("Erreur réseau.");
  });

  it("editor save: unconfirmed on a server failure, the administrator for a refusal without detail", async () => {
    const saveError = async (answer: () => Response): Promise<string | undefined> => {
      const m = monter((_u, o) => (o?.method === "POST" ? answer() : json(LISTE)));
      await m.S.skinNew();
      await m.S.skinEdSave();
      return m.S.skinEd.value?.error;
    };
    expect(await saveError(crash)).toBe("Enregistrement non confirmé" + CHECK);
    expect(await saveError(() => json({}, 404))).toBe("Enregistrement refusé : " + ADMIN + ".");
    expect(await saveError(() => json({ detail: "Identifiant déjà pris" }, 409))).toBe(
      "Identifiant déjà pris",
    );
  });
});
