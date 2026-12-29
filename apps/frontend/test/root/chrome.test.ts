// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/chrome.test.ts — couche commune de la racine : toasts (fusion des doublons, pause au survol et au focus), fenêtre de confirmation, de saisie et de choix, menu contextuel au clavier. */
import { effectScope, nextTick } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAnnouncer, createModal, createToasts } from "../../src/app/root/chrome";
import { createContextMenu } from "../../src/app/root/context-menu";
import { CHROME_KEY } from "../../src/app/root/domain";
import ChromeApp from "../../src/components/root/AppChrome.vue";
import { restartAt } from "../../src/features/auth/system-sse";
import { closeOpenLayer } from "../../src/utils/layers";
import { appelsDe, demonter, etat, monter } from "../chat/page/montage";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  demonter();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("toasts", () => {
  it("deux toasts identiques : un seul, prolongé", () => {
    const t = createToasts();
    const a = t.showToast("Sauvegardé !");
    vi.advanceTimersByTime(3000);
    const b = t.showToast("Sauvegardé !");
    expect(a).toBe(b);
    expect(t.toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(3000);
    expect(t.toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(t.toasts.value).toHaveLength(0);
  });

  it("une erreur reste jusqu'à sa fermeture, une durée explicite reste respectée", () => {
    const t = createToasts();
    const id = t.showToast("Enregistrement refusé", "error");
    t.showToast("Court", "error", { duration: 1000 });
    vi.advanceTimersByTime(60_000);
    expect(t.toasts.value.map((x) => x.message)).toEqual(["Enregistrement refusé"]);
    t.removeToast(id);
    expect(t.toasts.value).toHaveLength(0);
  });

  it("les erreurs persistantes sont plafonnées et fusionnées quand elles sont identiques", () => {
    const t = createToasts();
    t.showToast("Identique", "error");
    t.showToast("Identique", "error");
    expect(t.toasts.value).toHaveLength(1);
    for (let i = 0; i < 8; i++) t.showToast("Erreur " + i, "error");
    expect(t.toasts.value.length).toBeLessThanOrEqual(5);
    expect(t.toasts.value.at(-1)?.message).toBe("Erreur 7");
  });

  it("texte ou type différent : deux toasts", () => {
    const t = createToasts();
    t.showToast("Sauvegardé !");
    t.showToast("Sauvegardé !", "error");
    t.showToast("Autre");
    expect(t.toasts.value).toHaveLength(3);
  });

  it("un toast avec action ou rappel n'est jamais fusionné", () => {
    const t = createToasts();
    t.showToast("Conversation supprimée", "success", { actionLabel: "Annuler", onAction() {} });
    t.showToast("Conversation supprimée", "success", { actionLabel: "Annuler", onAction() {} });
    t.showToast("X", "success", { onExpire() {} });
    t.showToast("X", "success", { onExpire() {} });
    expect(t.toasts.value).toHaveLength(4);
  });

  it("en pause au survol ou au focus, un toast « Annuler » ne part pas ; il repart pour le temps qui restait", () => {
    const t = createToasts();
    const expire = vi.fn();
    const id = t.showToast("Supprimée", "success", {
      actionLabel: "Annuler",
      onAction() {},
      onExpire: expire,
    });
    vi.advanceTimersByTime(1500);
    t.pauseToast(id);
    vi.advanceTimersByTime(60_000);
    expect(t.toasts.value).toHaveLength(1);
    t.resumeToast(id);
    vi.advanceTimersByTime(2400);
    expect(t.toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(t.toasts.value).toHaveLength(0);
    expect(expire).toHaveBeenCalledOnce();
  });

  it("un toast identique réaffiché pendant la pause ne relance pas la minuterie sous le pointeur", () => {
    const t = createToasts();
    const id = t.showToast("Copié");
    t.pauseToast(id);
    expect(t.showToast("Copié")).toBe(id);
    vi.advanceTimersByTime(10_000);
    expect(t.toasts.value.map((x) => x.id)).toEqual([id]);
    t.resumeToast(id);
    vi.advanceTimersByTime(3999);
    expect(t.toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(t.toasts.value).toHaveLength(0);
  });

  it("le toast affiché se met en pause au focus de ses boutons et reprend quand le focus le quitte", () => {
    const toast = { id: 7, message: "Supprimée", type: "success", actionLabel: "Annuler", onAction() {} };
    monter(ChromeApp, [
      [
        CHROME_KEY as InjectionKey<object>,
        etat({
          systemAlert: "",
          announcerText: "",
          announcerAssertive: false,
          toasts: [toast],
          modalState: { isOpen: false },
        }),
      ],
    ]);
    const [annuler, fermer] = [...document.querySelectorAll<HTMLButtonElement>(".elpis-toast button")];
    annuler?.focus();
    expect(appelsDe("pauseToast")).toEqual([[7]]);
    fermer?.focus();
    vi.advanceTimersByTime(20);
    expect(appelsDe("resumeToast")).toEqual([]);
    fermer?.blur();
    vi.advanceTimersByTime(20);
    expect(appelsDe("resumeToast")).toEqual([[7]]);
  });

  it("après expiration, un nouveau toast identique réapparaît ; le rappel d'expiration est joué", () => {
    const t = createToasts();
    const expire = vi.fn();
    t.showToast("Sauvegardé !");
    vi.advanceTimersByTime(4000);
    expect(t.toasts.value).toHaveLength(0);
    t.showToast("Sauvegardé !");
    expect(t.toasts.value).toHaveLength(1);
    const id = t.showToast("Supprimé", "success", { onExpire: expire });
    t.removeToast(id, true);
    expect(expire).toHaveBeenCalledOnce();
  });

  it("un toast à clé est mis à jour sur place, durée relancée, seul le dernier rappel joue", () => {
    const t = createToasts();
    const premier = vi.fn();
    const dernier = vi.fn();
    const a = t.showToast("Enregistré", "success", { key: "k", duration: 6000, onExpire: premier });
    vi.advanceTimersByTime(5000);
    const action = vi.fn();
    const b = t.showToast("Enregistré", "success", {
      key: "k",
      duration: 6000,
      actionLabel: "Annuler",
      onAction: action,
      onExpire: dernier,
    });
    expect(b).toBe(a);
    expect(t.toasts.value).toHaveLength(1);
    expect(t.toasts.value[0]?.actionLabel).toBe("Annuler");
    vi.advanceTimersByTime(5000);
    expect(t.toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(t.toasts.value).toHaveLength(0);
    expect(premier).not.toHaveBeenCalled();
    expect(dernier).toHaveBeenCalledOnce();
  });

  it("un toast à clé mis à jour pendant la pause reste en pause, puis repart pour sa nouvelle durée", () => {
    const t = createToasts();
    const id = t.showToast("Enregistré", "success", { key: "k", duration: 6000 });
    vi.advanceTimersByTime(1000);
    t.pauseToast(id);
    expect(t.showToast("Enregistré", "success", { key: "k", duration: 6000 })).toBe(id);
    vi.advanceTimersByTime(60_000);
    expect(t.toasts.value).toHaveLength(1);
    t.resumeToast(id);
    vi.advanceTimersByTime(5999);
    expect(t.toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(t.toasts.value).toHaveLength(0);
  });

  it("un toast à clé mis à jour hors pause peut ensuite être mis en pause avec le bon temps restant", () => {
    const t = createToasts();
    const id = t.showToast("Enregistré", "success", { key: "k", duration: 6000 });
    vi.advanceTimersByTime(5000);
    t.showToast("Enregistré", "success", { key: "k", duration: 6000 });
    vi.advanceTimersByTime(2000);
    t.pauseToast(id);
    vi.advanceTimersByTime(60_000);
    t.resumeToast(id);
    vi.advanceTimersByTime(3999);
    expect(t.toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(t.toasts.value).toHaveLength(0);
  });
});

describe("annonceur", () => {
  it("vide puis remplit au tick suivant (même texte relu)", () => {
    const a = createAnnouncer();
    a.announce("Réponse prête", true);
    expect(a.announcerText.value).toBe("");
    expect(a.announcerAssertive.value).toBe(true);
    vi.advanceTimersByTime(30);
    expect(a.announcerText.value).toBe("Réponse prête");
  });
});

describe("fenêtre", () => {
  it("confirmation : vrai à la validation, faux à l'annulation", async () => {
    const f = createModal();
    const p = f.openConfirm("Supprimer ?", "", true);
    expect(f.modalState.value.confirmLabel).toBe("Supprimer");
    f.handleModalSubmit();
    expect(await p).toBe(true);
    const q = f.openConfirm("Encore ?");
    f.handleModalCancel();
    expect(await q).toBe(false);
    expect(f.modalState.value.isOpen).toBe(false);
  });

  it("confirmation : la note arrivée après l'ouverture prend sa ligne réservée ; une validation demandée avant est retenue", async () => {
    const f = createModal();
    const arrivees: ((t: string) => void)[] = [];
    const note = () => new Promise<string>((r) => arrivees.push(r));
    const p = f.openConfirm("Supprimer ?", "Vous pourrez annuler.", true, undefined, undefined, note());
    expect(f.modalState.value.message).toBe("Vous pourrez annuler.");
    expect(f.modalState.value.note).toBe("");
    // Le bouton garde son aspect (rien de grisé) ; la validation attend la note.
    expect(f.modalTypedBlocked()).toBe(false);
    f.handleModalSubmit();
    expect(f.modalState.value.isOpen).toBe(true);
    arrivees[0]?.("2 tâches de fond seront arrêtées.");
    await vi.waitFor(() => expect(f.modalState.value.note).toBe("2 tâches de fond seront arrêtées."));
    // La note change la décision : la validation retenue ne passe pas, l'utilisateur la relit.
    expect(f.modalState.value.isOpen).toBe(true);
    expect(f.modalState.value.message).toBe("Vous pourrez annuler.");
    f.handleModalSubmit();
    expect(await p).toBe(true);
    // Note vide : la validation retenue passe à son arrivée.
    const vide = f.openConfirm("Vide ?", "garde", true, undefined, undefined, note());
    f.handleModalSubmit();
    arrivees[1]?.("");
    expect(await vide).toBe(true);
    // Sans note : aucune ligne réservée.
    const simple = f.openConfirm("Simple ?", "s");
    expect(f.modalState.value.note).toBeUndefined();
    f.handleModalSubmit();
    expect(await simple).toBe(true);
    // Note tardive d'une fenêtre fermée : ignorée par la suivante.
    const q = f.openConfirm("A ?", "a", false, undefined, undefined, note());
    f.handleModalCancel();
    expect(await q).toBe(false);
    const r = f.openConfirm("B ?", "b");
    arrivees[2]?.("note de A");
    await Promise.resolve();
    await Promise.resolve();
    expect(f.modalState.value.note).toBeUndefined();
    expect(f.modalState.value.isOpen).toBe(true);
    f.handleModalCancel();
    await r;
  });

  it("saisie : la valeur, ou null à l'annulation", async () => {
    const f = createModal();
    const p = f.openPrompt("Nom", "a.txt");
    f.modalState.value.inputValue = "b.txt";
    f.handleModalSubmit();
    expect(await p).toBe("b.txt");
    const q = f.openPrompt("Nom");
    f.handleModalCancel();
    expect(await q).toBeNull();
  });

  it("choix : l'identifiant, ou null ; confirmation saisie bloquée tant que le mot n'est pas recopié", async () => {
    const f = createModal();
    const p = f.openChoice("Fermer", "", [{ id: "save", label: "Enregistrer", tone: "primary" }]);
    f.handleModalChoice("save");
    expect(await p).toBe("save");
    const q = f.openTypedConfirm("Purger", "", "PURGER");
    f.handleModalSubmit();
    expect(f.modalState.value.isOpen).toBe(true);
    f.modalState.value.inputValue = " purger ";
    expect(f.modalTypedBlocked()).toBe(false);
    f.handleModalSubmit();
    expect(await q).toBe(true);
  });
});

describe("menu contextuel", () => {
  it("borné à la fenêtre, focus sur la première entrée, flèches et Fin", async () => {
    document.body.innerHTML =
      '<div id="custom-context-menu" role="menu"><button role="menuitem">a</button><button role="menuitem">b</button><button role="menuitem">c</button></div>';
    const m = effectScope().run(createContextMenu)!;
    m.openContextMenu(new MouseEvent("contextmenu", { clientX: 99999, clientY: 99999 }), "file", {
      path: "x",
    });
    expect(m.contextMenu.value.x).toBe(window.innerWidth - 234);
    expect(m.contextMenu.value.y).toBe(window.innerHeight - 360);
    await nextTick();
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(document.activeElement).toBe(items[0]);
    m.onContextMenuKeydown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    expect(document.activeElement).toBe(items[1]);
    m.onContextMenuKeydown(new KeyboardEvent("keydown", { key: "End" }));
    expect(document.activeElement).toBe(items[2]);
    // Escape closes it like any other layer.
    expect(closeOpenLayer()).toBe(true);
    expect(m.contextMenu.value.isOpen).toBe(false);
  });

  it("opened by a button in the lower half, it grows above the button, which stays in sight", () => {
    const m = effectScope().run(createContextMenu)!;
    const button = document.body.appendChild(document.createElement("button"));
    button.getBoundingClientRect = () => ({ left: 250, top: 700, bottom: 732 }) as DOMRect;
    button.addEventListener("click", (e) => m.openContextMenu(e, "chat", { id: "c1" }));
    button.click();
    expect(m.contextMenu.value).toMatchObject({ x: 250, bottom: window.innerHeight - 700 });
  });

  it("by right click on a conversation, just beside the pointer, upwards from the lower half", () => {
    const m = effectScope().run(createContextMenu)!;
    const row = document.body.appendChild(document.createElement("p"));
    row.addEventListener("contextmenu", (e) => m.openContextMenu(e, "chat", { id: "c1" }));
    for (const [clientY, place] of [
      [116, { x: 124, y: 120, bottom: null }],
      [716, { x: 124, bottom: window.innerHeight - 712 }],
    ] as const) {
      row.dispatchEvent(new MouseEvent("contextmenu", { clientX: 120, clientY }));
      expect(m.contextMenu.value).toMatchObject(place);
    }
  });
});

describe("restart window", () => {
  it("announced ahead: counted down and closed at will, back for the restart itself, gone once the server is back", async () => {
    const host = monter(ChromeApp, [
      [
        CHROME_KEY as InjectionKey<object>,
        etat({
          systemAlert: "",
          announcerText: "",
          announcerAssertive: false,
          toasts: [],
          modalState: { isOpen: false },
          contextMenu: { isOpen: false, x: 0, y: 0, type: "", item: null },
        }),
      ],
    ]);
    const shown = async (): Promise<(string | undefined)[]> => {
      await nextTick();
      vi.advanceTimersByTime(100);
      return [...host.querySelectorAll("[role=alert] > div > *")]
        .map((x) => x.textContent?.trim())
        .filter(Boolean);
    };
    expect(await shown()).toEqual([]);
    restartAt.value = Date.now() / 1000 + 120;
    expect(await shown()).toEqual([
      "Redémarrage dans 2 min 00 s",
      "Les conversations en cours seront interrompues. Ce qui est déjà écrit est conservé.",
      "Fermer",
    ]);
    vi.advanceTimersByTime(75_000);
    expect((await shown())[0]).toBe("Redémarrage dans 45 s");
    host.querySelector<HTMLButtonElement>("[role=alert] button")?.click();
    expect(await shown()).toEqual([]);
    restartAt.value = Date.now() / 1000 - 1;
    expect(await shown()).toEqual([
      "Redémarrage en cours",
      "Le serveur redémarre…",
      "Reconnexion automatique...",
    ]);
    restartAt.value = 0;
    expect(await shown()).toEqual([]);
  });
});
