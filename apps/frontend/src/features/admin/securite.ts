// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/securite.ts — console › Sessions et accès HTTPS : révocation globale ou par compte, bascule HTTPS (Caddy) et mode d'écoute. */
import { schemaReponseEtatHttps, schemaReponseSessionsConsole } from "@elpis/contracts";
import type { ReponseEtatHttps } from "@elpis/contracts";
import type { Ref } from "vue";

import { confirmerParMot } from "./confirmation";

import { objet } from "../../utils/lecture-json";
import { estUrlHttp } from "../../utils/url-sure";
import { schemaObjet, signalerEchec, signalerLecture } from "./echec";
import type { BaseAdmin } from "./etat";
import { poserChemin } from "./etat";

type VueSessions = typeof schemaReponseSessionsConsole._output;
export const REDEMARRAGE_MANUEL =
  "Réglage enregistré, mais le redémarrage automatique a échoué : redémarrez Elpis (./elpis restart)";

export function creerSecurite(b: BaseAdmin) {
  const { vue, ctx, e, lien, http } = b;
  const { ref } = vue;
  const { showToast, openConfirm } = ctx;
  const securityOverview: Ref<VueSessions | null> = ref(null);
  const securityBusy = ref(false);
  const httpsStatus: Ref<ReponseEtatHttps | null> = ref(null);
  const httpsBusy = ref(false);
  const httpsRedirectUrl = ref("");

  async function loadSecurityOverview(): Promise<void> {
    const r = await http.requete(
      "/api/admin/security/sessions",
      {},
      { schema: schemaReponseSessionsConsole },
    );
    if (r.type === "ok") securityOverview.value = r.valeur;
    else signalerLecture(ctx, r, "Sessions indisponibles : demandez à votre administrateur.");
  }

  /** Confirmation globale : tous les utilisateurs connectés (sauf l'opérateur) seront déconnectés à leur prochaine requête. */
  async function revokeAllSessions(): Promise<void> {
    const confirme = await confirmerParMot(
      ctx,
      "Révoquer toutes les sessions ?",
      "Tous les utilisateurs connectés (sauf vous) seront déconnectés " +
        "à leur prochaine requête. Action immédiate, irréversible — les " +
        "utilisateurs devront se reconnecter.",
      "REVOQUER",
      "Révoquer",
    );
    if (!confirme) return;
    securityBusy.value = true;
    try {
      const r = await http.requete("/api/admin/security/sessions/revoke-all", { method: "POST" });
      if (r.type === "ok") {
        showToast("Toutes les sessions ont été révoquées", "success");
        await loadSecurityOverview();
      } else
        signalerEchec(ctx, r, "Révocation impossible : demandez à votre administrateur.", {
          ambigu: "Révocation non confirmée : vérifiez les sessions ou demandez à votre administrateur.",
        });
    } finally {
      securityBusy.value = false;
    }
  }

  async function loadHttpsStatus(): Promise<void> {
    const r = await http.requete("/api/admin/security/https", {}, { schema: schemaReponseEtatHttps });
    if (r.type === "ok") httpsStatus.value = r.valeur;
    else signalerLecture(ctx, r, "État HTTPS indisponible : demandez à votre administrateur.");
  }

  /** Réaligne la copie locale du formulaire sur ce que la bascule vient d'écrire côté serveur. */
  function realignerFormulaireHttps(actif: boolean): void {
    const form = e.configForm.value;
    if (!form) return;
    const etaitPropre =
      e.adminPristine.value.config === null || e.adminPristine.value.config === lien.storeSnapshot("config");
    const s = form.security;
    s.https = { ...(s.https ?? {}), enabled: actif };
    s.session.https_only = actif;
    if (!actif && String(s.session.same_site || "").toLowerCase() === "none") s.session.same_site = "lax";
    poserChemin(e.configRaw, "security.https.enabled", actif);
    poserChemin(e.configRaw, "security.session.https_only", actif);
    if (etaitPropre) lien.markAdminStoreClean("config");
  }

  async function toggleHttps(): Promise<void> {
    if (!httpsStatus.value || httpsBusy.value) return;
    const activation = !httpsStatus.value.enabled;
    const confirme = await openConfirm(
      activation ? "Activer le HTTPS ?" : "Repasser en HTTP direct ?",
      activation
        ? "L'application redémarre : elle n'écoutera plus qu'en loopback " +
            "(Caddy devient le seul point d'entrée) et le cookie de session " +
            "devient Secure. Vous serez redirigé vers la nouvelle URL en https."
        : "L'application redémarre : l'accès direct http (ports 8001/8002) " +
            "est rétabli. Le cookie Secure n'étant plus envoyé en clair, " +
            "une reconnexion sera nécessaire.",
      true,
      activation ? "Activer" : "Repasser en HTTP",
    );
    if (!confirme) return;
    httpsBusy.value = true;
    try {
      const r = await http.requete(
        "/api/admin/security/https",
        { method: "POST" },
        { json: { enabled: activation }, schema: schemaObjet },
      );
      if (r.type === "ok") {
        const data = r.valeur;
        realignerFormulaireHttps(activation);
        if (data["ok"] === false) {
          showToast(REDEMARRAGE_MANUEL, "error");
          return;
        }
        showToast(
          activation ? "HTTPS activé — redémarrage en cours" : "Retour en HTTP direct — redémarrage en cours",
          "success",
        );
        const cible = objet(data["urls"])["admin"];
        if (typeof cible === "string" && estUrlHttp(cible)) {
          httpsRedirectUrl.value = cible;
          setTimeout(() => {
            window.location.href = cible;
          }, 8000);
        }
      } else if (r.type === "conflit") {
        showToast(r.erreur.detail ?? "Caddy non détecté — HTTPS non activé", "error");
        await loadHttpsStatus();
      } else
        signalerEchec(ctx, r, "Bascule HTTPS impossible : demandez à votre administrateur.", {
          ambigu: "Bascule HTTPS non confirmée : vérifiez l'état ou demandez à votre administrateur.",
        });
    } finally {
      httpsBusy.value = false;
    }
  }

  /** Écoute hors HTTPS (`security.listen`) : écrite côté serveur puis redémarrage ; le serveur refuse « local » depuis le réseau. */
  async function setListen(listen: string, ev?: Event): Promise<void> {
    const status = httpsStatus.value;
    if (!status || httpsBusy.value || listen === status.listen) return;
    const cible =
      ev?.target instanceof HTMLSelectElement || ev?.target instanceof HTMLInputElement ? ev.target : null;
    const local = listen === "local";
    const confirme = await openConfirm(
      local ? "Écouter sur ce serveur seulement ?" : "Ouvrir au réseau local ?",
      local
        ? "L'application redémarre et n'écoute plus qu'en 127.0.0.1 : " +
            "les autres machines perdent l'accès aux ports 8001/8002."
        : "L'application redémarre et écoute sur 0.0.0.0 : les ports " +
            "8001/8002 deviennent joignables en clair depuis le réseau.",
      true,
      local ? "Restreindre" : "Ouvrir",
    );
    if (!confirme) {
      if (cible) cible.value = status.listen;
      return;
    }
    httpsBusy.value = true;
    try {
      const r = await http.requete(
        "/api/admin/security/listen",
        { method: "POST" },
        { json: { listen }, schema: schemaObjet },
      );
      if (r.type === "ok" && httpsStatus.value) {
        httpsStatus.value = { ...httpsStatus.value, listen };
        if (r.valeur["ok"] === false) showToast(REDEMARRAGE_MANUEL, "error");
        else showToast("Écoute modifiée — redémarrage en cours", "success");
      } else if (r.type !== "ok") {
        signalerEchec(ctx, r, "Changement d'écoute impossible : demandez à votre administrateur.", {
          detail: true,
          ambigu: "Changement d'écoute non confirmé : vérifiez l'état ou demandez à votre administrateur.",
        });
        await loadHttpsStatus();
      }
    } finally {
      httpsBusy.value = false;
      if (cible && httpsStatus.value) cible.value = httpsStatus.value.listen;
    }
  }

  return {
    securityOverview,
    securityBusy,
    loadSecurityOverview,
    revokeAllSessions,
    httpsStatus,
    httpsBusy,
    httpsRedirectUrl,
    loadHttpsStatus,
    toggleHttps,
    setListen,
  };
}
