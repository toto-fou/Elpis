// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/transferts.ts — modale de transfert de la console (sauvegarde suivie sur le serveur, restauration, exports) avec progression réelle, et sauvegarde distante (SFTP, dossier monté, rsync). */
import {
  schemaReponseAnnulationSauvegarde,
  schemaReponseCleSauvegarde,
  schemaReponseDebutSauvegarde,
  schemaReponseMotDePasseSauvegarde,
  schemaReponseSauvegardeDistante,
  schemaReponseTacheSauvegarde,
} from "@elpis/contracts";
import type { z } from "zod";
import type { Ref } from "vue";

import { nombre, objet, texte } from "../../utils/lecture-json";
import { declarerBrouillon } from "./brouillons";
import { schemaObjet, signalerEchec, signalerLecture, texteEchec } from "./echec";
import type { BaseAdmin } from "./etat";
import { formateurDate } from "./horodatage";
import { fmtBytes } from "./prompts";
import { journal } from "../../platform/journal";
import { messageEchec, messageErreur } from "../../platform/http/resultat";
import type { ApiResult } from "../../platform/http/resultat";

const jourHeure = formateurDate({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

interface EtatTransfert {
  active: boolean;
  mode: string;
  title: string;
  filename: string;
  loaded: number;
  total: number;
  percent: number;
  indeterminate: boolean;
  error: string | null;
  done: boolean;
  waiting: boolean;
  waitLabel: string;
  elapsed: number;
}

interface ConfigSauvegardeDistante {
  enabled: boolean;
  connector: string;
  scope: string;
  host: string;
  port: number;
  user: string;
  remote_path: string;
  dest_path: string;
  strict_host_key_checking: boolean;
  key_present: boolean;
  last_send: { at?: number; filename?: string; [cle: string]: unknown } | null;
  password_present: boolean;
  schedule_enabled: boolean;
  schedule_every: number;
  schedule_unit: string;
  next_run_at: number | null;
  [cle: string]: unknown;
}

const LIBELLES_PORTEE: Readonly<Record<string, string>> = Object.freeze({
  full: "complète",
  db: "de la base",
  sandboxes: "des sandboxes",
  mcp: "des serveurs MCP",
});

const transfertVide = (): EtatTransfert => ({
  active: false,
  mode: "download",
  title: "",
  filename: "",
  loaded: 0,
  total: 0,
  percent: 0,
  indeterminate: false,
  error: null,
  done: false,
  waiting: false,
  waitLabel: "",
  elapsed: 0,
});

export interface OptionsTelechargement {
  methode?: "GET" | "POST";
  /** Message affiché à la place du détail du serveur pour un statut d'erreur donné. */
  erreurs?: Readonly<Record<number, string>>;
}

/** Text of the modal for a failed download: the status's own text, the server's detail, else the referral to the administrator; `null` when the session guard has said it all. */
function messageTelechargement(
  r: ApiResult<Response>,
  erreurs: OptionsTelechargement["erreurs"],
): string | null {
  if ("statut" in r && erreurs?.[r.statut]) return erreurs[r.statut] as string;
  if (r.type === "serveur") return messageErreur(r);
  return messageEchec(
    r,
    "Le serveur a refusé le téléchargement. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    { detail: true },
  );
}

interface ReponseEnvoi {
  status: number;
  data: Record<string, unknown>;
}

type TacheSauvegarde = NonNullable<z.infer<typeof schemaReponseTacheSauvegarde>["job"]>;

/** Wait line of a backup being built: part, members written, bytes read. */
export function libelleProgresSauvegarde(t: TacheSauvegarde): string {
  if (t.cancelling) return "Annulation en cours…";
  const n = t.files.toLocaleString("fr-FR");
  return `Compression : ${t.step || "préparation"} · ${n} fichier${t.files > 1 ? "s" : ""} · ${fmtBytes(t.bytes)} lus`;
}

/** Durée d'attente lisible : « 8 s », « 1 min 05 s ». */
export function fmtElapsed(sec: unknown): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (s < 60) return s + " s";
  return Math.floor(s / 60) + " min " + String(s % 60).padStart(2, "0") + " s";
}

export function creerTransferts(b: BaseAdmin) {
  const { vue, ctx, http } = b;
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  const transferModal: Ref<EtatTransfert> = ref(transfertVide());
  let annulation: (() => void) | null = null;
  let minuterie: ReturnType<typeof setInterval> | null = null;

  /** Le serveur travaille et aucun octet ne circule : roue, libellé et temps écoulé plutôt qu'un « 0 o » figé. */
  function attendre(libelle: string): void {
    const t = transferModal.value;
    t.waiting = true;
    t.waitLabel = libelle;
    t.indeterminate = true;
    t.elapsed = 0;
    const t0 = Date.now();
    if (minuterie) clearInterval(minuterie);
    minuterie = setInterval(() => {
      transferModal.value.elapsed = Math.floor((Date.now() - t0) / 1000);
    }, 1000);
  }
  function finirAttente(): void {
    if (minuterie) {
      clearInterval(minuterie);
      minuterie = null;
    }
    transferModal.value.waiting = false;
  }
  function closeTransferModal(): void {
    if (annulation) {
      try {
        annulation();
      } catch (err) {
        journal.debug("[admin-transferts] cancel failed, already cancelled", err);
      }
      annulation = null;
    }
    finirAttente();
    transferModal.value.active = false;
  }
  function ouvrirTransfert(mode: string, titre: string, fichier: string): void {
    finirAttente();
    transferModal.value = { ...transfertVide(), active: true, mode, title: titre, filename: fichier || "" };
  }
  function progression(charge: number, total: number): void {
    const t = transferModal.value;
    t.loaded = charge;
    if (total > 0) {
      t.total = total;
      t.indeterminate = false;
      t.percent = Math.min(100, (charge / total) * 100);
    } else t.indeterminate = true;
  }
  function echec(err: unknown): void {
    finirAttente();
    if (!transferModal.value.active) return;
    const abandon = err instanceof Error && err.name === "AbortError";
    transferModal.value.error = abandon
      ? "Annulé."
      : "Échec : " + (err instanceof Error ? err.message : String(err));
  }

  /** Téléchargement en flux avec progression (corps lu par morceaux sur la réponse du client typé) ; `options` : méthode POST et messages propres à certains statuts. */
  async function downloadWithModal(
    url: string,
    titre: string,
    repli: string,
    libelleAttente = "Préparation…",
    options: OptionsTelechargement = {},
  ): Promise<void> {
    ouvrirTransfert("download", titre, repli);
    attendre(libelleAttente);
    const ac = new AbortController();
    annulation = () => ac.abort();
    try {
      const r = await http.reponse(url, {
        // Les lectures tracées de la console exigent cet en-tête (inoffensif ailleurs, fetch de même origine).
        headers: { "X-Elpis-Console": "1" },
        signal: ac.signal,
        ...(options.methode ? { method: options.methode } : {}),
      });
      finirAttente();
      if (r.type === "annulation") throw new DOMException("Annulé", "AbortError");
      if (r.type !== "ok") {
        const message = messageTelechargement(r, options.erreurs);
        if (message === null) {
          transferModal.value.active = false;
          return;
        }
        throw new Error(message);
      }
      const res = r.valeur;
      const m = /filename="?([^";]+)"?/i.exec(res.headers.get("content-disposition") || "");
      if (m?.[1]) transferModal.value.filename = m[1];
      const total = Number(res.headers.get("content-length") || 0);
      let blob: Blob;
      if (res.body?.getReader) {
        const lecteur = res.body.getReader();
        const morceaux: BlobPart[] = [];
        let charge = 0;
        for (;;) {
          const { done, value } = await lecteur.read();
          if (done) break;
          morceaux.push(value);
          charge += value.byteLength;
          progression(charge, total);
        }
        blob = new Blob(morceaux);
      } else {
        transferModal.value.indeterminate = true;
        blob = await res.blob();
      }
      progression(blob.size, blob.size);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = transferModal.value.filename || repli || "export.bin";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      transferModal.value.done = true;
    } catch (err) {
      echec(err);
    } finally {
      annulation = null;
      finirAttente();
    }
  }

  /** Envoi par XMLHttpRequest (fetch ne rapporte pas la progression d'envoi) ; `null` si annulé ou en erreur réseau. */
  function uploadWithModal(
    url: string,
    formData: FormData,
    titre: string,
    fichier: string,
    libelleAttente = "Traitement côté serveur…",
  ): Promise<ReponseEnvoi | null> {
    ouvrirTransfert("upload", titre, fichier);
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      annulation = () => xhr.abort();
      xhr.open("POST", url);
      xhr.responseType = "json";
      xhr.upload.onprogress = (ev) => progression(ev.loaded, ev.lengthComputable ? ev.total : 0);
      xhr.upload.onload = () => {
        if (transferModal.value.active) attendre(libelleAttente);
      };
      xhr.onload = () => {
        annulation = null;
        finirAttente();
        if (xhr.status === 401) {
          transferModal.value.active = false;
          ctx.handleSessionExpired?.();
          resolve(null);
          return;
        }
        resolve({ status: xhr.status, data: objet(xhr.response) });
      };
      xhr.onerror = () => {
        annulation = null;
        echec(new Error("Erreur réseau"));
        resolve(null);
      };
      xhr.onabort = () => {
        annulation = null;
        finirAttente();
        resolve(null);
      };
      xhr.send(formData);
    });
  }

  const exportMetrics = (jours = 7): Promise<void> =>
    downloadWithModal(
      `/api/admin/export-metrics?days=${jours}`,
      "Export des métriques",
      `metrics-${jours}j.csv`,
    );

  /** Backup built by the server and followed every second (part, files, bytes read), then downloaded; « Annuler » stops it there; one already running is followed, and said so if it was cancelled elsewhere. */
  async function downloadBackup(portee = "full"): Promise<void> {
    const titre = `Sauvegarde ${LIBELLES_PORTEE[portee] || portee}`;
    const fichier = `backup-${portee}.zip`;
    ouvrirTransfert("download", titre, fichier);
    attendre("Préparation…");
    let arretee = false;
    annulation = () => {
      arretee = true;
      void http.requete(
        "/api/admin/backup/job/cancel",
        { method: "POST" },
        { json: {}, schema: schemaReponseAnnulationSauvegarde },
      );
    };
    const debut = await http.requete(
      "/api/admin/backup/job",
      { method: "POST" },
      { json: { scope: portee }, schema: schemaReponseDebutSauvegarde },
    );
    if (debut.type !== "ok" && !("statut" in debut && debut.statut === 409)) {
      annulation = null;
      const message = texteEchec(debut);
      if (message === null) transferModal.value.active = false;
      else echec(new Error(message));
      return;
    }
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      if (arretee || !transferModal.value.active) return;
      const r = await http.requete("/api/admin/backup/job", {}, { schema: schemaReponseTacheSauvegarde });
      if (arretee) return;
      if (r.type !== "ok") {
        annulation = null;
        const message = texteEchec(r);
        if (message === null) transferModal.value.active = false;
        else echec(new Error(message));
        return;
      }
      const tache = r.valeur.job;
      if (tache?.state === "running" && !tache.cancelling) {
        transferModal.value.waitLabel = libelleProgresSauvegarde(tache);
        continue;
      }
      annulation = null;
      if (tache?.state === "done") break;
      const annulee = tache?.state === "cancelled" || tache?.cancelling;
      echec(
        new Error(
          annulee
            ? "Sauvegarde annulée : relancez-la dans un instant."
            : tache?.error || "Sauvegarde interrompue : relancez-la.",
        ),
      );
      return;
    }
    await downloadWithModal("/api/admin/backup/job/archive", titre, fichier);
  }

  // ── Restauration ─────────────────────────────────────────────────────────
  const restoreScope = ref("full");
  async function triggerRestore(portee: string): Promise<void> {
    const entree = document.getElementById("restore-file-input");
    if (!(entree instanceof HTMLInputElement)) return;
    entree.value = "";
    const libelle = LIBELLES_PORTEE[portee] || portee;
    const base = portee === "db" || portee === "full";
    const avertissement =
      "Les données existantes seront remplacées par celles de l'archive. Sans retour arrière." +
      (base
        ? " Les suspensions, révocations de jetons et changements de mot de passe faits depuis la sauvegarde " +
          "seront annulés : refaites-les ensuite. Les comptes SSO sont revérifiés à leur prochaine connexion."
        : "");
    const confirme = ctx.openTypedConfirm
      ? await ctx.openTypedConfirm(`Restauration ${libelle}`, avertissement, "RESTAURER", "Choisir l'archive")
      : await openConfirm(`Restauration ${libelle}`, avertissement, true, "Choisir l'archive");
    if (!confirme) return;
    entree.onchange = async (ev: Event) => {
      const fichier = ev.target instanceof HTMLInputElement ? ev.target.files?.[0] : undefined;
      if (!fichier) return;
      entree.onchange = null;
      const formData = new FormData();
      formData.append("file", fichier);
      formData.append("scope", portee);
      const r = await uploadWithModal(
        "/api/admin/restore",
        formData,
        `Restauration ${libelle}`,
        fichier.name,
        "Restauration en cours…",
      );
      if (!r) return;
      if (r.status >= 200 && r.status < 300) {
        const data = r.data;
        transferModal.value.done = true;
        const erreurs = Array.isArray(data["errors"]) ? data["errors"].length : 0;
        // Base remplacée : toutes les sessions sont coupées, la page rechargée (ou l'action suivante) mène à la connexion.
        const reconnexion =
          data["sessions_closed"] === true
            ? " Sessions fermées : reconnectez-vous, puis refaites les suspensions et révocations faites depuis la sauvegarde."
            : "";
        if (erreurs > 0) {
          showToast(
            `${nombre(data["restored"])} fichiers restaurés, ${erreurs} erreur(s).${reconnexion}`,
            "error",
          );
        } else {
          showToast(
            data["restart_required"]
              ? `${nombre(data["restored"])} fichiers restaurés. Redémarrage conseillé.${reconnexion}`
              : `${nombre(data["restored"])} fichiers restaurés avec succès`,
          );
          if (portee === "db" || portee === "full") setTimeout(() => window.location.reload(), 1500);
        }
      } else {
        transferModal.value.error =
          r.status >= 500
            ? "Restauration non confirmée : rechargez la page ou demandez à votre administrateur."
            : texte(r.data["detail"]) || "Erreur lors de la restauration";
      }
    };
    entree.click();
  }

  // ── Sauvegarde distante ──────────────────────────────────────────────────
  const remoteBackup: Ref<ConfigSauvegardeDistante> = ref({
    enabled: false,
    connector: "sftp",
    scope: "full",
    host: "",
    port: 22,
    user: "",
    remote_path: "",
    dest_path: "",
    strict_host_key_checking: true,
    key_present: false,
    last_send: null,
    password_present: false,
    schedule_enabled: false,
    schedule_every: 1,
    schedule_unit: "days",
    next_run_at: null,
  });
  const remoteKeyFp = ref("");
  const remoteBackupBusy = ref(false);
  const remoteRsyncPassword = ref("");

  function remoteDateLabel(ts: unknown): string {
    if (!ts) return "";
    try {
      return jourHeure(Number(ts) * 1000);
    } catch (err) {
      journal.debug("[admin-transferts] date label failed", err);
      return "";
    }
  }
  const remoteNextRunLabel = computed(() => {
    const r = remoteBackup.value;
    if (!r.schedule_enabled) return "Envoi automatique désactivé.";
    if (!r.enabled) return "Activez la sauvegarde distante pour planifier.";
    if (!r.next_run_at) return "Enregistrez pour planifier.";
    if (r.next_run_at * 1000 <= Date.now() + 60000) return "Prochain envoi : dans la minute.";
    return "Prochain envoi : " + remoteDateLabel(r.next_run_at) + ".";
  });

  let sauvegardeDistantePropre = "";
  async function loadRemoteBackup(): Promise<void> {
    const r = await http.requete("/api/admin/backup/remote", {}, { schema: schemaReponseSauvegardeDistante });
    if (r.type !== "ok") {
      signalerLecture(ctx, r, "Sauvegarde distante indisponible : demandez à votre administrateur.");
      return;
    }
    remoteBackup.value = r.valeur as unknown as ConfigSauvegardeDistante;
    remoteKeyFp.value = remoteBackup.value.key_present ? "Clé installée" : "";
    sauvegardeDistantePropre = JSON.stringify(remoteBackup.value);
  }
  declarerBrouillon({
    id: "sauvegarde-distante",
    page: "data",
    label: "Sauvegarde distante",
    enCours: () =>
      !!remoteRsyncPassword.value ||
      (sauvegardeDistantePropre !== "" && JSON.stringify(remoteBackup.value) !== sauvegardeDistantePropre),
    enregistrer: async () => {
      await saveRemoteBackup();
      return !remoteRsyncPassword.value && JSON.stringify(remoteBackup.value) === sauvegardeDistantePropre;
    },
    abandonner: () => {
      remoteRsyncPassword.value = "";
      if (sauvegardeDistantePropre)
        remoteBackup.value = JSON.parse(sauvegardeDistantePropre) as typeof remoteBackup.value;
    },
  });
  async function stockerMotDePasseRsync(motDePasse: string): Promise<boolean> {
    const r = await http.requete(
      "/api/admin/backup/remote/password",
      { method: "POST" },
      { json: { password: motDePasse }, schema: schemaReponseMotDePasseSauvegarde },
    );
    if (r.type === "ok") {
      remoteBackup.value.password_present = !!r.valeur.password_present;
      return true;
    }
    signalerEchec(ctx, r, "Mot de passe refusé : demandez à votre administrateur.", { detail: true });
    return false;
  }
  async function saveRemoteBackup(): Promise<void> {
    remoteBackupBusy.value = true;
    try {
      const r = await http.requete(
        "/api/admin/backup/remote",
        { method: "POST" },
        { json: remoteBackup.value },
      );
      if (r.type === "ok") {
        if (remoteBackup.value.connector === "rsync" && remoteRsyncPassword.value) {
          if (!(await stockerMotDePasseRsync(remoteRsyncPassword.value))) return;
          remoteRsyncPassword.value = "";
        }
        showToast("Configuration enregistrée", "success");
        await loadRemoteBackup();
      } else
        signalerEchec(ctx, r, "Enregistrement impossible : demandez à votre administrateur.", {
          detail: true,
          ambigu:
            "Enregistrement non confirmé : relisez la configuration ou demandez à votre administrateur.",
        });
    } finally {
      remoteBackupBusy.value = false;
    }
  }
  async function clearRsyncPassword(): Promise<void> {
    remoteBackupBusy.value = true;
    try {
      if (await stockerMotDePasseRsync("")) showToast("Mot de passe retiré", "success");
    } finally {
      remoteBackupBusy.value = false;
    }
  }
  async function uploadBackupKey(ev: Event): Promise<void> {
    const cible = ev.target instanceof HTMLInputElement ? ev.target : null;
    const fichier = cible?.files?.[0];
    if (!cible || !fichier) return;
    cible.value = "";
    const cle = await fichier.text();
    remoteBackupBusy.value = true;
    try {
      const r = await http.requete(
        "/api/admin/backup/remote/key",
        { method: "POST" },
        { json: { key: cle }, schema: schemaReponseCleSauvegarde },
      );
      if (r.type === "ok") {
        const d = r.valeur;
        remoteKeyFp.value =
          typeof d.fingerprint === "string" && d.fingerprint ? d.fingerprint : "Clé installée";
        remoteBackup.value.key_present = true;
        showToast("Clé SSH installée", "success");
      } else signalerEchec(ctx, r, "Clé refusée : demandez à votre administrateur.", { detail: true });
    } finally {
      remoteBackupBusy.value = false;
    }
  }
  async function testRemoteBackup(): Promise<void> {
    remoteBackupBusy.value = true;
    try {
      await saveRemoteBackup();
      const r = await http.requete(
        "/api/admin/backup/remote/test",
        { method: "POST" },
        { schema: schemaObjet },
      );
      if (r.type !== "ok") {
        const failure = texteEchec(r, "demandez à votre administrateur.");
        if (failure !== null) showToast("Échec : " + failure, "error");
        return;
      }
      const d = r.valeur;
      showToast(d["ok"] ? "Connexion OK" : "Échec : " + texte(d["error"]), d["ok"] ? "success" : "error");
    } finally {
      remoteBackupBusy.value = false;
    }
  }
  async function sendRemoteBackup(): Promise<void> {
    remoteBackupBusy.value = true;
    try {
      await saveRemoteBackup();
      showToast("Envoi en cours…", "info");
      const r = await http.requete(
        "/api/admin/backup/remote/send",
        { method: "POST" },
        { json: { scope: remoteBackup.value.scope }, schema: schemaObjet },
      );
      if (r.type !== "ok") {
        const failure = texteEchec(r, "demandez à votre administrateur.");
        if (failure === null) return;
        showToast("Échec : " + failure, "error");
      } else {
        const d = r.valeur;
        showToast(
          d["ok"] ? "Sauvegarde envoyée : " + texte(d["filename"]) : "Échec : " + texte(d["error"]),
          d["ok"] ? "success" : "error",
        );
      }
      await loadRemoteBackup();
    } finally {
      remoteBackupBusy.value = false;
    }
  }

  return {
    transferModal,
    closeTransferModal,
    fmtElapsed,
    downloadWithModal,
    uploadWithModal,
    exportMetrics,
    downloadBackup,
    restoreScope,
    triggerRestore,
    remoteBackup,
    remoteKeyFp,
    remoteBackupBusy,
    remoteRsyncPassword,
    clearRsyncPassword,
    remoteNextRunLabel,
    remoteDateLabel,
    loadRemoteBackup,
    saveRemoteBackup,
    uploadBackupKey,
    testRemoteBackup,
    sendRemoteBackup,
  };
}
