// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/login-cards.test.ts — cartes de connexion : libellés liés aux champs, erreur annoncée et focus, changement forcé avec confirmation contrôlée avant envoi. */
import { createApp, defineComponent, h, nextTick, provide, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import CartesConnexion from "../../src/components/root/LoginCards.vue";
import { LOGIN_KEY } from "../../src/app/root/domain";
import type { LoginDomain } from "../../src/app/root/domain";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function monter(etat: Partial<LoginDomain> = {}) {
  const domaine = reactive({
    user: null,
    mustChangePassword: false,
    loginConfig: {},
    loginForm: { username: "", password: "" },
    loginError: "",
    isLoading: false,
    newPasswordForce: "",
    login: vi.fn(),
    submitForcePasswordChange: vi.fn(),
    ...etat,
  }) as LoginDomain & { loginError: string };
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp(
    defineComponent({
      setup() {
        provide(LOGIN_KEY, domaine);
        return () => h(CartesConnexion);
      },
    }),
  );
  app.mount(hote);
  return { domaine, hote };
}

const saisir = (el: HTMLInputElement, valeur: string): void => {
  el.value = valeur;
  el.dispatchEvent(new Event("input"));
};

describe("carte de connexion", () => {
  it("chaque champ a un libellé visible lié par for/id", () => {
    const { hote } = monter();
    for (const [libelle, id] of [
      ["Identifiant", "login-identifiant"],
      ["Mot de passe", "login-mdp"],
    ] as const) {
      const l = [...hote.querySelectorAll("label")].find((x) => x.textContent?.trim() === libelle);
      expect(l?.getAttribute("for")).toBe(id);
      expect(hote.querySelector(`#${id}`)).not.toBeNull();
    }
  });

  it("l'erreur est annoncée (role=alert), reliée aux champs, et le focus revient au mot de passe", async () => {
    const { domaine, hote } = monter();
    expect(hote.querySelector('[role="alert"]')).toBeNull();
    domaine.loginError = "Identifiant ou mot de passe incorrect.";
    await nextTick();
    await nextTick();
    const alerte = hote.querySelector('[role="alert"]');
    expect(alerte?.textContent).toContain("Identifiant ou mot de passe incorrect.");
    const mdp = hote.querySelector<HTMLInputElement>("#login-mdp")!;
    expect(mdp.getAttribute("aria-describedby")).toBe(alerte?.id);
    expect(mdp.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(mdp);
  });

  it("l'œil affiche puis masque le mot de passe", async () => {
    const { hote } = monter();
    const mdp = hote.querySelector<HTMLInputElement>("#login-mdp")!;
    const oeil = hote.querySelector<HTMLButtonElement>('button[aria-label="Afficher le mot de passe"]')!;
    oeil.click();
    await nextTick();
    expect(mdp.type).toBe("text");
    expect(hote.querySelector('button[aria-label="Masquer le mot de passe"]')).not.toBeNull();
  });
});

describe("colors of the sign-in card", () => {
  const styles = (hote: HTMLElement) => ({
    page: (hote.firstElementChild as HTMLElement).getAttribute("style") ?? "",
    card: hote.querySelector(".bg-white")!.getAttribute("style") ?? "",
    button: hote.querySelector('button[type="submit"]')!.getAttribute("style") ?? "",
  });

  it("without a color of the administrator, those of the skin", () => {
    const { page, card, button } = styles(monter({ loginConfig: { bg_color: "", card_color: "" } }).hote);
    expect(page).toContain("var(--app-bg)");
    expect(card + button).toBe("");
  });

  it("one color chosen: the others are completed, never mixed with the skin", () => {
    const { page, card, button } = styles(monter({ loginConfig: { btn_color: "#123456" } }).hote);
    expect(page).toContain("#f8fafc");
    expect(card).toContain("--surface: #ffffff");
    expect(card, "labels and logo follow the text color").toMatch(/--text-600: #1e293b.*--text-900: #1e293b/);
    expect(button).toContain("#123456");
  });
});

describe("carte de connexion avant la session", () => {
  it("rien n'est peint tant que la session n'est pas connue, puis la carte paraît", async () => {
    const { domaine, hote } = monter({ sessionPending: true });
    expect(hote.querySelector("form")).toBeNull();
    domaine.sessionPending = false;
    await nextTick();
    expect(hote.querySelector("#login-identifiant")).not.toBeNull();
  });

  it("session connue et utilisateur présent : aucune carte ; utilisateur retiré : la carte revient aussitôt", async () => {
    const { domaine, hote } = monter({ sessionPending: false, user: { id: 1 } });
    expect(hote.querySelector("form")).toBeNull();
    domaine.user = null;
    await nextTick();
    expect(hote.querySelector("#login-identifiant")).not.toBeNull();
  });

  it("le changement de mot de passe imposé ne dépend pas de l'attente", () => {
    const { hote } = monter({ sessionPending: false, mustChangePassword: true });
    expect(hote.querySelector("#force-nouveau")).not.toBeNull();
    expect(hote.querySelector("#login-identifiant")).toBeNull();
  });
});

describe("changement de mot de passe imposé", () => {
  it("deux saisies différentes : rien n'est envoyé, l'erreur est annoncée sur la confirmation", async () => {
    const { domaine, hote } = monter({ mustChangePassword: true });
    saisir(hote.querySelector<HTMLInputElement>("#force-nouveau")!, "Un-secret-1");
    saisir(hote.querySelector<HTMLInputElement>("#force-confirmer")!, "Un-secret-2");
    hote.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await nextTick();
    await nextTick();
    expect(domaine.submitForcePasswordChange).not.toHaveBeenCalled();
    expect(hote.querySelector('[role="alert"]')?.textContent).toContain("Les deux saisies diffèrent.");
    expect(document.activeElement?.id).toBe("force-confirmer");
  });

  it("deux saisies identiques : le changement est envoyé", async () => {
    const { domaine, hote } = monter({ mustChangePassword: true });
    saisir(hote.querySelector<HTMLInputElement>("#force-nouveau")!, "Un-secret-1");
    saisir(hote.querySelector<HTMLInputElement>("#force-confirmer")!, "Un-secret-1");
    hote.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await nextTick();
    expect(domaine.submitForcePasswordChange).toHaveBeenCalledTimes(1);
  });
});
