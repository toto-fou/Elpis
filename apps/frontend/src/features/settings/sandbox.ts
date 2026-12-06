// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/sandbox.ts — Settings › Sandbox: state of the account's sandbox, transitions with a progress bar, network profile, disk space and snapshots, polled while the sandbox gets ready. */
import {
  schemaReponseBacMoi,
  schemaReponseChoixBac,
  schemaReponseInstantanes,
  schemaReponseQuotaFichiers,
} from "@elpis/contracts";
import type { Instantane } from "@elpis/contracts";
import type { Ref } from "vue";
import { z } from "zod";

import { journal } from "../../platform/journal";
import { messageEchec } from "../../platform/http/resultat";
import { networkAccess } from "./network-access";
import type { CtxReglages, VueReglages } from "./types";

const FAILURE_TEXT = "Échec. Réessayez, ou demandez à votre administrateur.";

interface ConteneurSandbox {
  pending?: string;
  running?: boolean;
  exists?: boolean;
  container_name?: string;
  error?: string;
  [cle: string]: unknown;
}
interface ImageSandbox {
  status?: string;
  progress_msg?: string;
  elapsed_s?: number;
  error?: string;
  [cle: string]: unknown;
}
export interface ProfilReseau {
  id: string;
  name: string;
  mode: string;
  description?: string;
  ips?: string[];
  domains?: string[];
  ports?: unknown[];
  block_lan?: boolean;
  block_host?: boolean;
  git_access?: string;
  git_servers?: string[];
  [cle: string]: unknown;
}
interface EtatSandbox {
  user_mode: string;
  effective_mode: string;
  force_admin: boolean;
  daemon_ok: boolean;
  daemon_info: string;
  image: string;
  limits: {
    cpu_quota_pct?: number;
    memory_mb?: number;
    pids_max?: number;
    timeout_s?: number;
    [cle: string]: unknown;
  };
  idle_kill_hours: number;
  container: ConteneurSandbox | null;
  stats: { cpu?: unknown; mem?: unknown; pids?: unknown; [cle: string]: unknown } | null;
  image_status: ImageSandbox | null;
  network_profile_id?: string;
  network_profiles?: ProfilReseau[];
  network_profile_locked?: boolean;
}
type SandboxSpace = z.infer<typeof schemaReponseQuotaFichiers>;

interface EtapeTransition {
  label: string;
  target: number;
}
interface EtatTransition {
  active: boolean;
  progress: number;
  label: string;
  error: string | null;
}

type TonSandbox = "ok" | "idle" | "busy" | "danger";
interface StatutSandbox {
  tone: TonSandbox;
  label: string;
  detail: string;
  action: "start" | "create" | null;
}

const STATUS_DOTS: Readonly<Record<TonSandbox, string>> = {
  ok: "bg-emerald-500",
  idle: "bg-slate-300",
  busy: "bg-blue-500",
  danger: "bg-red-500",
};
const UNAVAILABLE: StatutSandbox = {
  tone: "danger",
  label: "Indisponible",
  detail: "Demandez à votre administrateur.",
  action: null,
};

const attendre = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const etatInitial = (): EtatSandbox => ({
  user_mode: "folder",
  effective_mode: "folder",
  force_admin: false,
  daemon_ok: true,
  daemon_info: "",
  image: "",
  limits: {},
  idle_kill_hours: 24,
  container: null,
  stats: null,
  image_status: null,
});

export function creerSandbox(vue: VueReglages, ctx: CtxReglages) {
  const { computed, nextTick, ref } = vue;
  const { showToast, openConfirm, http } = ctx;
  const sandboxState: Ref<EtatSandbox> = ref(etatInitial());
  const stateUnreadable = ref(false);
  const sandboxBusy = ref(false);
  const netMenuOpen = ref(false);
  const sandboxSpace: Ref<SandboxSpace | null> = ref(null);
  const sandboxSnapshots: Ref<Instantane[] | null> = ref(null);
  const sandboxSnapshotsMax = ref(0);
  const transitionState: Ref<EtatTransition> = ref({
    active: false,
    progress: 0,
    label: "",
    error: null,
  });

  const activeNetProfile = computed(
    () =>
      (sandboxState.value.network_profiles ?? []).find(
        (p) => p.id === sandboxState.value.network_profile_id,
      ) ?? null,
  );
  const activeNetAccess = computed(() =>
    activeNetProfile.value ? networkAccess(activeNetProfile.value) : null,
  );

  /** One status for the whole panel; every failure reads "Indisponible", the cause stays in the server log. */
  const sandboxStatus = computed<StatutSandbox>(() => {
    const s = sandboxState.value;
    const c = s.container;
    const img = s.image_status;
    if (stateUnreadable.value) return UNAVAILABLE;
    if (s.effective_mode !== "docker")
      return { tone: "busy", label: "Chargement…", detail: "", action: null };
    if (!s.daemon_ok || c?.error || img?.status === "not_found" || img?.status === "error")
      return UNAVAILABLE;
    if (img?.status === "loading" || c?.pending)
      return { tone: "busy", label: "Démarrage…", detail: "Jusqu'à une minute.", action: null };
    if (c?.running) return { tone: "ok", label: "Prête", detail: "", action: null };
    return {
      tone: "idle",
      label: "Arrêtée",
      detail: "Elle démarre au prochain usage.",
      action: c?.exists ? "start" : "create",
    };
  });
  const sandboxDot = computed(() => STATUS_DOTS[sandboxStatus.value.tone]);

  // ── Profil réseau : menu déroulant maison ────────────────────────────────
  function netProfileMode(prof: ProfilReseau | null | undefined): string {
    if (!prof) return "";
    return prof.mode === "none" ? "isolé" : prof.mode === "bridge" ? "ouvert" : "filtré";
  }
  const optionsMenuReseau = (): HTMLElement[] =>
    Array.from(
      document.querySelector("[data-net-menu]")?.querySelectorAll<HTMLElement>('[role="option"]') ?? [],
    );

  function toggleNetMenu(): void {
    if (sandboxBusy.value || sandboxState.value.network_profile_locked) return;
    netMenuOpen.value = !netMenuOpen.value;
    if (!netMenuOpen.value) return;
    void nextTick(() => {
      const opts = optionsMenuReseau();
      const cur = opts.find((el) => el.getAttribute("aria-selected") === "true");
      (cur ?? opts[0])?.focus();
    });
  }
  function pickNetProfile(id: string): void {
    netMenuOpen.value = false;
    if (id !== sandboxState.value.network_profile_id) void onChangeProfile(id);
  }
  /** Ferme le menu et rend le focus au déclencheur (appelée par la cascade Échap globale d'app.js). */
  function closeNetMenu(): void {
    netMenuOpen.value = false;
    document.querySelector<HTMLElement>("[data-net-menu] > div > button")?.focus();
  }
  function onNetMenuKeydown(e: KeyboardEvent): void {
    if (!netMenuOpen.value) return;
    const opts = optionsMenuReseau();
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeNetMenu();
      return;
    }
    if (!opts.length) return;
    const cur = opts.findIndex((el) => el === document.activeElement);
    const aller = (i: number): void => {
      e.preventDefault();
      opts[(i + opts.length) % opts.length]?.focus();
    };
    if (e.key === "ArrowDown") aller(cur + 1);
    else if (e.key === "ArrowUp") aller(cur - 1);
    else if (e.key === "Home") aller(0);
    else if (e.key === "End") aller(opts.length - 1);
  }

  // ── Transitions ──────────────────────────────────────────────────────────
  /** Runs a long action behind a step bar; `action` gets `avancer(i)` to jump to step i; a failure is logged and shown generically. */
  async function runTransition(
    etapes: readonly EtapeTransition[],
    action: (avancer: (idx: number) => void) => Promise<void>,
  ): Promise<void> {
    transitionState.value = { active: true, progress: 0, label: etapes[0]?.label || "", error: null };
    sandboxBusy.value = true;
    let progres = 0;
    let cible = etapes[0]?.target || 5;
    const minuterie = setInterval(() => {
      if (progres < cible - 0.5) {
        progres += Math.max(0.3, (cible - progres) * 0.08);
        transitionState.value.progress = Math.min(progres, cible);
      }
    }, 80);
    const avancer = (idx: number): void => {
      const s = etapes[Math.min(idx, etapes.length - 1)];
      if (!s) return;
      cible = s.target;
      transitionState.value.label = s.label;
    };
    try {
      await action(avancer);
      cible = 100;
      progres = 100;
      avancer(etapes.length - 1);
      transitionState.value.progress = 100;
      await attendre(600);
    } catch (e) {
      journal.avertir("[sandbox] transition failed:", e);
      transitionState.value.error = FAILURE_TEXT;
      await attendre(2500);
      throw e;
    } finally {
      clearInterval(minuterie);
      transitionState.value.active = false;
      sandboxBusy.value = false;
    }
  }

  /** Attend qu'une condition soit vraie en relisant l'état du sandbox. */
  async function waitFor(predicat: () => boolean, delaiMs = 30000, intervalleMs = 500): Promise<boolean> {
    const debut = Date.now();
    while (Date.now() - debut < delaiMs) {
      await loadSandboxState();
      if (predicat()) return true;
      await attendre(intervalleMs);
    }
    throw new Error("timed out waiting for the sandbox state");
  }

  /** Réponse de `POST /api/sandbox/me` validée par le contrat ; `null` (amorce ignorée) si elle n'y correspond pas. */
  function lireChoix(corps: unknown): z.infer<typeof schemaReponseChoixBac> | null {
    const lu = schemaReponseChoixBac.safeParse(corps);
    if (lu.success) return lu.data;
    journal.avertir("[sandbox] réponse hors contrat : POST /api/sandbox/me", lu.error.issues);
    return null;
  }

  /** A bootstrap that failed to start the container fails the transition. */
  function appliquerBootstrap(choix: z.infer<typeof schemaReponseChoixBac> | null): void {
    const erreur = choix?.bootstrap.container.error;
    if (erreur) throw new Error(erreur);
  }

  async function onChangeProfile(idProfil: string): Promise<void> {
    if (sandboxBusy.value) return;
    if (sandboxState.value.network_profile_locked) return;
    if (idProfil === sandboxState.value.network_profile_id) return;
    const nouveau = (sandboxState.value.network_profiles ?? []).find((p) => p.id === idProfil);
    const ok = await openConfirm(
      `Passer au réseau « ${nouveau?.name || idProfil} » ?`,
      "La sandbox redémarre avec ce réseau ; vos fichiers restent.",
      false,
      "Changer de réseau",
    );
    if (!ok) return;
    const etapes: EtapeTransition[] = [
      { label: "Enregistrement du réseau…", target: 12 },
      { label: "Arrêt de la sandbox…", target: 35 },
      { label: "Création de la sandbox…", target: 60 },
      { label: "Démarrage…", target: 82 },
      { label: "Configuration du réseau…", target: 95 },
      { label: "Sandbox prête", target: 100 },
    ];
    try {
      await runTransition(etapes, async (avancer) => {
        avancer(0);
        const r = await http.requete(
          "/api/sandbox/me",
          { method: "POST" },
          { json: { mode: "docker", network_profile_id: idProfil }, schema: z.unknown() },
        );
        if (r.type !== "ok") throw new Error("POST /api/sandbox/me: " + r.type);
        appliquerBootstrap(lireChoix(r.valeur));
        avancer(1);
        await attendre(200);
        avancer(2);
        await loadSandboxState();
        avancer(3);
        await waitFor(() => !!sandboxState.value.container?.running, 30000, 500);
        avancer(4);
        await attendre(200);
        avancer(5);
      });
      showToast(`Réseau : ${nouveau?.name}`, "success");
    } catch {
      showToast(FAILURE_TEXT, "error");
      await loadSandboxState();
    }
  }

  // ── Sondage tant que le container se prépare ─────────────────────────────
  let minuterieSondage: ReturnType<typeof setInterval> | null = null;
  let echecsSondage = 0;

  function doitSonder(): boolean {
    const s = sandboxState.value;
    if (s.effective_mode !== "docker") return false;
    if (!s.daemon_ok) return false;
    const imgStatus = s.image_status?.status;
    if (imgStatus === "loading") return true;
    const c = s.container;
    if (c?.pending) return true;
    if (c?.exists && !c.running) return false;
    if (!c || (!c.running && imgStatus === "loaded")) return true;
    return false;
  }

  function stopSandboxPolling(): void {
    if (minuterieSondage) {
      clearInterval(minuterieSondage);
      minuterieSondage = null;
    }
  }
  /** Cadence de 1,5 s, onglet visible seulement, abandon après 20 échecs consécutifs. */
  function demarrerSondage(): void {
    if (minuterieSondage) return;
    echecsSondage = 0;
    minuterieSondage = setInterval(() => {
      void (async () => {
        if (!doitSonder()) {
          stopSandboxPolling();
          return;
        }
        if (document.visibilityState !== "visible") return;
        const avant = sandboxState.value;
        await loadSandboxState({ silent: true });
        if (sandboxState.value === avant) {
          if (++echecsSondage >= 20) stopSandboxPolling();
        } else {
          echecsSondage = 0;
        }
      })();
    }, 1500);
  }

  async function loadSandboxState(opts: { silent?: boolean } = {}): Promise<void> {
    const r = await http.requete("/api/sandbox/me", {}, { schema: schemaReponseBacMoi });
    if (r.type !== "ok") {
      if (!opts.silent) stateUnreadable.value = true;
      return;
    }
    const d = r.valeur;
    stateUnreadable.value = false;
    sandboxState.value = { ...d, idle_kill_hours: d.idle_kill_hours || 24, stats: d.stats ?? null };
    if (doitSonder()) demarrerSondage();
    else stopSandboxPolling();
  }

  /** GET answer validated by its contract schema; `null`, logged, when it is missing or off contract. */
  async function readChecked<T>(url: string, schema: z.ZodType<T>): Promise<T | null> {
    const r = await http.requete(url, {}, { schema });
    return r.type === "ok" ? r.valeur : null;
  }

  /** Disk space and snapshot list of the tab; a row whose answer is missing stays hidden. */
  async function loadSpaceAndSnapshots(): Promise<void> {
    const [space, list] = await Promise.all([
      readChecked("/api/sandbox/quota", schemaReponseQuotaFichiers),
      readChecked("/api/sandbox/snapshots", schemaReponseInstantanes),
    ]);
    sandboxSpace.value = space;
    sandboxSnapshots.value = list ? list.items : null;
    sandboxSnapshotsMax.value = list ? list.max : 0;
  }

  async function loadSandboxTab(): Promise<void> {
    await Promise.all([loadSandboxState(), loadSpaceAndSnapshots()]);
  }

  async function deleteSandboxSnapshot(snap: Instantane): Promise<void> {
    const ok = await openConfirm(
      `Supprimer « ${snap.name || "ce snapshot"} » ?`,
      "Ce snapshot ne pourra plus être restauré.",
      true,
      "Supprimer",
    );
    if (!ok) return;
    const r = await http.requete("/api/sandbox/snapshots/" + encodeURIComponent(snap.id), {
      method: "DELETE",
    });
    if (r.type === "ok") showToast("Snapshot supprimé.", "success");
    else {
      const message = messageEchec(r, FAILURE_TEXT);
      if (message !== null) showToast(message, "error");
    }
    await loadSpaceAndSnapshots();
  }

  async function changeSandboxMode(_mode?: string): Promise<void> {
    if (sandboxBusy.value) return;
    const mode = "docker";
    const etapes: EtapeTransition[] = [
      { label: "Enregistrement…", target: 12 },
      { label: "Préparation de la sandbox…", target: 35 },
      { label: "Création de la sandbox…", target: 60 },
      { label: "Démarrage…", target: 80 },
      { label: "Configuration du réseau…", target: 92 },
      { label: "Sandbox prête", target: 100 },
    ];
    try {
      await runTransition(etapes, async (avancer) => {
        avancer(0);
        const r = await http.requete(
          "/api/sandbox/me",
          { method: "POST" },
          { json: { mode }, schema: z.unknown() },
        );
        if (r.type !== "ok") throw new Error("POST /api/sandbox/me: " + r.type);
        const choix = lireChoix(r.valeur);
        appliquerBootstrap(choix);
        sandboxState.value.user_mode = mode;
        sandboxState.value.effective_mode = "docker";
        if (choix?.bootstrap.image_status?.status === "loading") {
          avancer(1);
          await waitFor(() => sandboxState.value.image_status?.status === "loaded", 60000, 1000);
        }
        avancer(2);
        await loadSandboxState();
        avancer(3);
        await waitFor(() => !!sandboxState.value.container?.running, 30000, 500);
        avancer(4);
        await attendre(200);
        avancer(5);
      });
      showToast("Sandbox prête.", "success");
    } catch {
      showToast(FAILURE_TEXT, "error");
      await loadSandboxState();
    }
  }

  /** Restarting recreates the sandbox from scratch: running programs stop, the working folder stays. */
  async function restartSandboxContainer(intent = "restart"): Promise<void> {
    const redemarrage = intent !== "start";
    const ok = await openConfirm(
      redemarrage ? "Redémarrer la sandbox ?" : "Démarrer la sandbox ?",
      redemarrage
        ? "Ce qui tourne s'arrête ; vos fichiers restent."
        : "Elle est prête en moins d'une minute.",
      false,
      redemarrage ? "Redémarrer" : "Démarrer",
    );
    if (!ok) return;
    const etapes: EtapeTransition[] = redemarrage
      ? [
          { label: "Arrêt de la sandbox…", target: 35 },
          { label: "Redémarrage…", target: 80 },
          { label: "Sandbox prête", target: 100 },
        ]
      : [
          { label: "Démarrage…", target: 45 },
          { label: "Configuration du réseau…", target: 85 },
          { label: "Sandbox prête", target: 100 },
        ];
    try {
      await runTransition(etapes, async (avancer) => {
        avancer(0);
        const r = await http.requete("/api/sandbox/me/restart", { method: "POST" });
        if (r.type !== "ok") throw new Error("POST /api/sandbox/me/restart: " + r.type);
        avancer(etapes.length - 2);
        await loadSandboxState();
      });
      showToast(redemarrage ? "Sandbox redémarrée." : "Sandbox démarrée.", "success");
    } catch {
      showToast(FAILURE_TEXT, "error");
    }
  }

  return {
    sandboxState,
    sandboxBusy,
    sandboxStatus,
    sandboxDot,
    sandboxSpace,
    sandboxSnapshots,
    sandboxSnapshotsMax,
    transitionState,
    activeNetProfile,
    activeNetAccess,
    netMenuOpen,
    toggleNetMenu,
    pickNetProfile,
    onNetMenuKeydown,
    closeNetMenu,
    netProfileMode,
    onChangeProfile,
    loadSandboxState,
    loadSandboxTab,
    loadSpaceAndSnapshots,
    deleteSandboxSnapshot,
    changeSandboxMode,
    restartSandboxContainer,
    stopSandboxPolling,
  };
}
