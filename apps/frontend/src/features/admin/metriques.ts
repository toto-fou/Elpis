// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/metriques.ts — console › Supervision › Métriques : tableau de bord dynamique (widgets, graphes Chart.js), cadences d'actualisation, visibilité des widgets, purge et export. */
import type { Chart as ChartJs, ChartOptions } from "chart.js";
import { shallowRef } from "vue";
import type { Ref } from "vue";

import type { ApiResult } from "../../platform/http/resultat";
import { ensureVendor } from "../../platform/vendor";
import { mouvementReduit } from "../../utils/dom";
import { estObjet, listeObjets, objet } from "../../utils/lecture-json";
import { schemaObjet, signalerEchec, signalerLecture } from "./echec";
import type { BaseAdmin } from "./etat";
import { ecrirePeriode, lirePeriode, periodeValide } from "./periode";
import { chargementEchoue, chargementReussi } from "./suivi-chargement";
import { journal } from "../../platform/journal";

declare global {
  interface Window {
    Chart?: typeof ChartJs;
  }
}

interface WidgetMetrique {
  id: string;
  title: string;
  type: string;
  category?: string;
  default?: boolean;
  width?: number | string;
  purge?: { target?: string; event_types?: string[]; destructive?: boolean };
  [cle: string]: unknown;
}

interface DonneesWidget {
  labels?: unknown[];
  datasets?: { label?: string; data?: unknown[]; [cle: string]: unknown }[];
  error?: unknown;
  state?: string;
  value?: unknown;
  rows?: Record<string, unknown>[];
  columns?: { key: string; label: string; align?: string }[];
  detail?: string;
  unit?: string;
  icon?: string;
  html?: string;
  meta?: { timezone?: string; granularity?: string; horizontal?: boolean; [cle: string]: unknown };
  [cle: string]: unknown;
}

interface DonneesTableauBord {
  layout: WidgetMetrique[];
  data: Record<string, DonneesWidget>;
  [cle: string]: unknown;
}

interface CategorieKpi {
  id: string;
  label: string;
  icon: string;
  color: string;
}

const CLE_PRISES_AUTO = "elpis_admin_auto_open";
const CLE_SONDAGE = "elpis_dashboard_poll_ms";
const CLE_SONDAGE_LIVE = "elpis_live_poll_ms";
const CLE_AUTO = "elpis_dashboard_auto";
// Le serveur garde un résultat 10 s au moins et échantillonne le système toutes les 2 s : plus vite ne montre rien de neuf.
const PAS_SONDAGE: readonly number[] = [5000, 10000, 15000, 30000, 60000];
const PAS_LIVE: readonly number[] = [2000, 3000, 5000, 10000];
const CLE_PREFS_WIDGETS = "elpis_widget_prefs";
const CLE_MASQUES = "elpis_hidden_widgets";
const WIDGETS_LIVE: readonly string[] = ["system_load", "disk_io", "proc_live"];

const KPI_CATEGORIES: readonly CategorieKpi[] = Object.freeze([
  { id: "activity", label: "Activité", icon: "ph-users-three", color: "blue" },
  { id: "volume", label: "Volume", icon: "ph-stack", color: "emerald" },
  { id: "performance", label: "Performance", icon: "ph-gauge", color: "rose" },
  { id: "system", label: "Système", icon: "ph-cpu", color: "amber" },
  { id: "general", label: "Autres", icon: "ph-circle", color: "slate" },
]);

const LIBELLES_PURGE: Readonly<Record<string, string>> = Object.freeze({
  usage_events: "registre de consommation",
  metric_events: "compteurs",
  tool_call_metrics: "appels d'outils",
  daily_usage_reports: "rapports quotidiens",
  editor_routine_runs: "journal des runs de routines",
});

function lireStockage(cle: string): string | null {
  try {
    return localStorage.getItem(cle);
  } catch (err) {
    journal.debug("[admin-metriques] storage unreadable", err);
    return null;
  }
}
function ecrireStockage(cle: string, valeur: string): void {
  try {
    localStorage.setItem(cle, valeur);
  } catch (err) {
    journal.debug("[admin-metriques] storage not written", err);
  }
}

function lirePrefsWidgets(): Record<string, boolean> {
  let prefs: Record<string, boolean>;
  try {
    const brut = objet(JSON.parse(lireStockage(CLE_PREFS_WIDGETS) || "{}"));
    prefs = Object.fromEntries(Object.entries(brut).map(([k, v]) => [k, !!v]));
  } catch {
    prefs = {};
  }
  try {
    // L'ancienne liste de widgets masqués devient autant de « non » explicites, migrée une seule fois.
    const ancien: unknown = JSON.parse(lireStockage(CLE_MASQUES) || "null");
    if (Array.isArray(ancien)) {
      for (const id of ancien) if (typeof id === "string" && prefs[id] === undefined) prefs[id] = false;
      ecrireStockage(CLE_PREFS_WIDGETS, JSON.stringify(prefs));
      localStorage.removeItem(CLE_MASQUES);
    }
  } catch (err) {
    journal.avertir("[admin-metriques] widget prefs migration failed", err);
  }
  return prefs;
}

/** Durée en ms d'un jeton de mouvement de style.css (`260ms`, `0.2s`), le repli s'il manque. */
function dureeJeton(nom: string, repli: number): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue(nom).trim();
  const n = parseFloat(v);
  return Number.isFinite(n) ? (v.endsWith("ms") ? n : n * 1000) : repli;
}

/** Ce que les graphes lisent des données d'un widget : celles du tableau de bord comme celles stockées par le rapport. */
type DonneesGraphe = Pick<DonneesWidget, "error" | "labels" | "datasets"> & {
  meta?: { timezone?: string; granularity?: string; horizontal?: unknown };
};

/** Résumé texte d'un graphe pour les lecteurs d'écran (un canvas est muet). */
export function resumeGraphique(titre: string, d: DonneesGraphe | undefined): string {
  if (!d || d.error || !(d.labels && d.labels.length)) return titre + " : aucune donnée";
  const fmt = (v: unknown): string => {
    const n = Number(v);
    return Number.isFinite(n) ? (Math.round(n * 100) / 100).toLocaleString("fr-FR") : String(v);
  };
  const series = (d.datasets ?? []).slice(0, 4);
  let parts: string[];
  if (d.labels.length <= 8) {
    parts = series.map(
      (ds) =>
        (ds.label && series.length > 1 ? ds.label + " : " : "") +
        d.labels!.map((l, i) => String(l) + " " + fmt((ds.data ?? [])[i])).join(", "),
    );
  } else {
    parts = series
      .map((ds) => {
        const vals = (ds.data ?? []).map(Number).filter(Number.isFinite);
        if (!vals.length) return "";
        return (
          (ds.label ? ds.label + " : " : "") +
          "dernier " +
          fmt(vals[vals.length - 1]) +
          ", maximum " +
          fmt(Math.max(...vals))
        );
      })
      .filter(Boolean);
    parts.unshift(d.labels.length + " points");
  }
  return titre + ". " + parts.join(" ; ");
}

/** Libellés courts d'un axe daté : `MM-JJ` par jour ; par heure, `MM-JJ HH:MM` au premier point et à chaque nouveau jour, sinon `HH:MM` ; sans granularité, tels quels. */
export function libellesCourts(labels: readonly string[], granularite: string | undefined): string[] {
  if (!granularite) return [...labels];
  return labels.map((l, i) => {
    if (granularite === "day") return l.slice(5);
    const jour = l.slice(0, 10);
    const heure = l.slice(11, 16);
    const veille = i > 0 ? (labels[i - 1] ?? "").slice(0, 10) : null;
    return i === 0 || jour !== veille ? jour.slice(5) + " " + heure : heure;
  });
}

/** Options Chart.js d'un graphe du tableau de bord (type, échelles, légende, fuseau) : page Métriques et rapport quotidien. */
function optionsGraphique(widget: Pick<WidgetMetrique, "id" | "type">, donnees: DonneesGraphe): ChartOptions {
  const meta = donnees.meta ?? {};
  const options: Record<string, unknown> = {
    responsive: true,
    maintainAspectRatio: false,
    animation: mouvementReduit() ? false : { duration: dureeJeton("--duree-longue", 260) },
    plugins: { legend: { display: widget.type !== "bar", position: "bottom" } },
  };
  const plugins = options["plugins"] as Record<string, unknown>;
  if (meta.granularity) {
    const labels = (donnees.labels ?? []).map(String);
    const court = libellesCourts(labels, meta.granularity);
    options["scales"] = {
      x: {
        ticks: { autoSkip: true, maxRotation: 0, callback: (_v: unknown, i: number) => court[i] ?? "" },
      },
      y: { beginAtZero: true },
    };
    plugins["tooltip"] = {
      callbacks: {
        title: (items: { dataIndex: number }[]) =>
          items && items[0] ? (labels[items[0].dataIndex] ?? "") : "",
      },
    };
    if (meta.timezone) {
      plugins["subtitle"] = {
        display: true,
        text: "Fuseau : " + meta.timezone,
        position: "bottom",
        font: { size: 10 },
      };
    }
  }
  if (widget.id === "system_load") {
    options["scales"] = { y: { min: 0, max: 100 } };
    options["animation"] = { duration: 0 };
  }
  if (widget.id === "disk_io") {
    options["scales"] = { y: { min: 0, beginAtZero: true } };
    options["animation"] = { duration: 0 };
  }
  if (widget.id === "models_usage") {
    options["scales"] = {
      y: { type: "linear", position: "left", beginAtZero: true, title: { display: true, text: "Appels" } },
      y1: {
        type: "linear",
        position: "right",
        beginAtZero: true,
        title: { display: true, text: "Tokens" },
        grid: { drawOnChartArea: false },
      },
    };
    plugins["legend"] = { display: true, position: "bottom" };
  }
  if (widget.type === "bar_stacked") {
    const xPrec = objet(objet(options["scales"])["x"]);
    options["scales"] = {
      x: { ticks: { autoSkip: false, maxRotation: 0, font: { size: 10 } }, ...xPrec, stacked: true },
      y: { stacked: true, beginAtZero: true },
    };
    plugins["legend"] = { display: true, position: "bottom" };
    if (meta.horizontal) {
      options["indexAxis"] = "y";
      options["scales"] = {
        x: { stacked: true, beginAtZero: true },
        y: { stacked: true, ticks: { autoSkip: false, font: { size: 10 } } },
      };
    }
  }
  return options as ChartOptions;
}

/** Graphe Chart.js d'un widget sur `canvas`, aux options de la page Métriques ; `null` tant que Chart.js n'est pas chargé (`ensureVendor("chart")`). */
export function nouveauGraphe(
  canvas: HTMLCanvasElement,
  widget: Pick<WidgetMetrique, "id" | "type">,
  donnees: DonneesGraphe,
): ChartJs | null {
  const Constructeur = window.Chart;
  if (!Constructeur) return null;
  return new Constructeur(canvas, {
    type: (widget.type === "bar_stacked" ? "bar" : widget.type) as "bar",
    data: donnees as unknown as { datasets: [] },
    options: optionsGraphique(widget, donnees) as ChartOptions<"bar">,
  });
}

export function creerMetriques(b: BaseAdmin) {
  const { vue, ctx, lien, http } = b;
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  // Données brutes : Chart.js les reçoit sans proxy de Vue ; chaque réponse remplace l'objet entier.
  const dashboardData: Ref<DonneesTableauBord> = shallowRef({ layout: [], data: {} });
  const instances: Record<string, ChartJs> = {};
  /** Données (JSON) remises à chaque graphe : une série inchangée n'est pas redessinée. */
  const signatures = new WeakMap<ChartJs, string>();
  // Créations et mises à jour de graphes, une par image : une actualisation ne fait pas une seule longue tâche.
  const travaux = new Map<string, () => void>();
  let image = 0;
  let minuterieSondage: ReturnType<typeof setInterval> | null = null;
  let minuterieLive: ReturnType<typeof setInterval> | null = null;
  let sondageVoulu = false;
  let sequenceStats = 0;
  /** Chargement du tableau en vol : le sondage attend sa réponse au lieu de l'annuler. */
  const dashboardLoading = ref(false);
  /** Heure (ms) de la dernière actualisation réussie, échec de la dernière, période en cours de changement. */
  const derniereMaj: Ref<number | null> = ref(null);
  const echecMaj = ref(false);
  const chargementPortee = ref(false);
  const actualisationAuto = ref(lireStockage(CLE_AUTO) !== "0");

  // ── Cadences ─────────────────────────────────────────────────────────────
  const nombreStocke = (cle: string, valides: readonly number[], defaut: number): number => {
    const v = parseInt(lireStockage(cle) ?? "", 10);
    return valides.includes(v) ? v : defaut;
  };
  const dashboardPollMs = ref(nombreStocke(CLE_SONDAGE, PAS_SONDAGE, 15000));
  const livePollMs = ref(nombreStocke(CLE_SONDAGE_LIVE, PAS_LIVE, 3000));

  const pollLabel = (): string =>
    dashboardPollMs.value >= 60000
      ? dashboardPollMs.value / 60000 + " min"
      : dashboardPollMs.value / 1000 + " s";
  const livePollLabel = (): string =>
    livePollMs.value < 1000 ? livePollMs.value + " ms" : livePollMs.value / 1000 + " s";
  function setPollInterval(ms: number): void {
    if (!PAS_SONDAGE.includes(ms)) return;
    dashboardPollMs.value = ms;
    ecrireStockage(CLE_SONDAGE, String(ms));
    if (minuterieSondage) {
      clearInterval(minuterieSondage);
      minuterieSondage = null;
      armerSondage();
    }
  }
  function setLiveInterval(ms: number): void {
    if (!PAS_LIVE.includes(ms)) return;
    livePollMs.value = ms;
    ecrireStockage(CLE_SONDAGE_LIVE, String(ms));
    if (minuterieLive) {
      stopLivePolling();
      startLivePolling();
    }
  }
  const decaler = (pas: readonly number[], courant: number, sens: -1 | 1): number | undefined => {
    const i = pas.indexOf(courant);
    if (sens < 0) return i > 0 ? pas[i - 1] : undefined;
    return i >= 0 && i < pas.length - 1 ? pas[i + 1] : undefined;
  };
  const pollFaster = (): void => {
    const v = decaler(PAS_SONDAGE, dashboardPollMs.value, -1);
    if (v !== undefined) setPollInterval(v);
  };
  const pollSlower = (): void => {
    const v = decaler(PAS_SONDAGE, dashboardPollMs.value, 1);
    if (v !== undefined) setPollInterval(v);
  };
  const liveFaster = (): void => {
    const v = decaler(PAS_LIVE, livePollMs.value, -1);
    if (v !== undefined) setLiveInterval(v);
  };
  const liveSlower = (): void => {
    const v = decaler(PAS_LIVE, livePollMs.value, 1);
    if (v !== undefined) setLiveInterval(v);
  };

  // ── Ouverture automatique de la console après connexion ──────────────────
  const adminAutoOpen = ref(
    !(lireStockage(CLE_PRISES_AUTO) === "0" || lireStockage(CLE_PRISES_AUTO) === "false"),
  );
  function toggleAdminAutoOpen(): void {
    adminAutoOpen.value = !adminAutoOpen.value;
    ecrireStockage(CLE_PRISES_AUTO, adminAutoOpen.value ? "1" : "0");
    showToast(
      adminAutoOpen.value ? "La console s'ouvrira à la connexion." : "Le chat s'ouvrira à la connexion.",
    );
  }

  // ── Portée et visibilité des widgets ─────────────────────────────────────
  const dashboardScope = ref(lirePeriode());
  function setDashboardScope(heures: number): void {
    if (periodeValide(heures) !== heures) return;
    dashboardScope.value = heures;
    ecrirePeriode(heures);
    chargementPortee.value = true;
    void loadAdminStats();
  }

  const widgetPrefs: Ref<Record<string, boolean>> = ref(lirePrefsWidgets());
  const defautWidget = (id: string): boolean => {
    const w = dashboardData.value.layout.find((l) => l.id === id);
    return w ? w.default !== false : false;
  };
  const isWidgetVisible = (id: string): boolean => {
    const pref = widgetPrefs.value[id];
    return pref === undefined ? defautWidget(id) : !!pref;
  };
  /** Un widget graphe masqué détruit son instance Chart.js ; réaffiché, il est recréé au tick suivant. */
  function toggleWidgetVisibility(id: string): void {
    const etaitVisible = isWidgetVisible(id);
    const suivant = !etaitVisible;
    if (suivant === defautWidget(id)) delete widgetPrefs.value[id];
    else widgetPrefs.value[id] = suivant;
    widgetPrefs.value = { ...widgetPrefs.value };
    ecrireStockage(CLE_PREFS_WIDGETS, JSON.stringify(widgetPrefs.value));
    if (etaitVisible) detruire(id);
    else void chargerWidgets([id]);
  }
  function resetWidgetPrefs(): void {
    const avant = new Set(dashboardData.value.layout.filter((w) => isWidgetVisible(w.id)).map((w) => w.id));
    widgetPrefs.value = {};
    try {
      localStorage.removeItem(CLE_PREFS_WIDGETS);
    } catch (err) {
      journal.debug("[admin-metriques] prefs not cleared", err);
    }
    destroyAllCharts();
    const manquants = dashboardData.value.layout
      .map((w) => w.id)
      .filter((id) => isWidgetVisible(id) && (!avant.has(id) || !(id in dashboardData.value.data)));
    if (manquants.length) void chargerWidgets(manquants);
    void ctx.nextTick().then(renderDynamicDashboard);
    showToast("Affichage revenu au set par défaut");
  }

  const kpisInCategory = (catId: string): WidgetMetrique[] =>
    dashboardData.value.layout.filter(
      (w) => w.type === "value" && isWidgetVisible(w.id) && (w.category || "general") === catId,
    );
  const chartsInCategory = (catId: string): WidgetMetrique[] =>
    dashboardData.value.layout.filter(
      (w) => w.type !== "value" && isWidgetVisible(w.id) && (w.category || "general") === catId,
    );
  const kpiGroups = computed(() =>
    KPI_CATEGORIES.map((c) => ({ id: c.id, label: c.label, items: kpisInCategory(c.id) })).filter(
      (g) => g.items.length,
    ),
  );
  const chartGroups = computed(() =>
    KPI_CATEGORIES.map((c) => ({ id: c.id, label: c.label, items: chartsInCategory(c.id) })).filter(
      (g) => g.items.length,
    ),
  );
  try {
    localStorage.removeItem("elpis_metrics_subtab");
  } catch (err) {
    journal.debug("[admin-metriques] subtab key not cleared", err);
  }

  /** État d'un indicateur : le serveur ne pose `state` que sur une valeur anormale. */
  function kpiState(id: string): "" | "warn" | "danger" {
    const s = dashboardData.value.data[id]?.state;
    return s === "danger" || s === "warn" ? s : "";
  }

  const chartSummary = (widget: WidgetMetrique): string =>
    resumeGraphique(widget.title, dashboardData.value.data[widget.id]);

  const allWidgetsList = (): {
    id: string;
    title: string;
    type: string;
    category: string;
    isDefault: boolean;
    visible: boolean;
  }[] =>
    dashboardData.value.layout.map((w) => ({
      id: w.id,
      title: w.title,
      type: w.type,
      category: w.category || "general",
      isDefault: w.default !== false,
      visible: isWidgetVisible(w.id),
    }));

  // ── Réinitialisation des métriques ───────────────────────────────────────
  /** Deux temps : le volume exact est annoncé (`dry_run`), puis la suppression est confirmée. */
  async function purger(
    corps: Record<string, unknown>,
    titre: string,
    avertissement: string,
    motTape?: string,
  ): Promise<boolean> {
    const sonde = await http.requete(
      "/api/admin/metrics/purge",
      { method: "POST" },
      { json: { ...corps, dry_run: true }, schema: schemaObjet },
    );
    if (sonde.type !== "ok") {
      signalerLecture(ctx, sonde, "Purge indisponible : demandez à votre administrateur.");
      return false;
    }
    const info = sonde.valeur;
    const comptes = objet(info["counted"]);
    const total = Object.values(comptes).reduce<number>((a, n) => a + (Number(n) || 0), 0);
    if (!total) {
      showToast("Rien à supprimer sur ce périmètre");
      return false;
    }
    const detail = Object.entries(comptes)
      .filter(([, n]) => Number(n) > 0)
      .map(([k, n]) => `${String(n)} ${LIBELLES_PURGE[k] || k}`)
      .join(" · ");
    const message = `${detail}. Suppression définitive.` + (avertissement ? " " + avertissement : "");
    const ok =
      motTape && ctx.openTypedConfirm
        ? await ctx.openTypedConfirm(titre, message, motTape, "Supprimer")
        : await openConfirm(titre, message, true, "Supprimer");
    if (!ok) return false;
    const res = await http.requete(
      "/api/admin/metrics/purge",
      { method: "POST" },
      { json: { ...corps, dry_run: false }, schema: schemaObjet },
    );
    if (res.type !== "ok") {
      signalerEchec(ctx, res, "La purge a échoué : demandez à votre administrateur.", {
        ambigu: "Purge non confirmée : vérifiez les métriques ou demandez à votre administrateur.",
      });
      return false;
    }
    const fait = objet(res.valeur["deleted"]);
    const n = Object.values(fait).reduce<number>((a, v) => a + (Number(v) || 0), 0);
    showToast(`${n} ligne(s) supprimée(s)`, "success");
    await loadAdminStats();
    return true;
  }
  async function resetWidget(widget: WidgetMetrique | null | undefined): Promise<void> {
    const spec = widget?.purge;
    if (!widget || !spec || !spec.target) return;
    await purger(
      { targets: [spec.target], event_types: spec.event_types || undefined },
      `Réinitialiser « ${widget.title} »`,
      spec.destructive ? "Ce périmètre contient le journal des runs, pas seulement des compteurs." : "",
    );
  }
  async function resetAllMetrics(): Promise<void> {
    await purger(
      { targets: ["usage_events", "metric_events", "tool_call_metrics"] },
      "Remettre toutes les métriques à zéro",
      "Le journal des runs de routines et les rapports quotidiens sont conservés.",
      "PURGER",
    );
  }
  /** Export du périmètre avant purge, proposé à côté de chaque action. */
  function exportUsage(jours?: number): void {
    void lien.downloadWithModal(
      "/api/admin/export-metrics?target=usage_events&days=" + (jours || 30),
      "Export du registre de consommation",
      "usage_events.csv",
    );
  }

  // ── Chargement et rendu ──────────────────────────────────────────────────
  const urlDonnees = (ids: readonly string[]): string =>
    `/api/admin/stats-dynamic?scope_hours=${dashboardScope.value || 24}&ids=${encodeURIComponent(ids.join(","))}`;
  const fusionnerDonnees = (json: Record<string, unknown>): void => {
    const recues = estObjet(json["data"]) ? (json["data"] as Record<string, DonneesWidget>) : {};
    dashboardData.value = { ...dashboardData.value, data: { ...dashboardData.value.data, ...recues } };
  };

  let graphiquesSignales = false;
  /** Bibliothèque de graphiques absente : tracée et montrée une seule fois par ouverture de la page. */
  function signalerGraphiques(err: unknown): void {
    if (graphiquesSignales) return;
    graphiquesSignales = true;
    journal.avertir("[admin-metriques] chart library failed to load", err);
    showToast("Graphiques indisponibles : demandez à votre administrateur.", "error");
  }

  /** Mise en page demandée une fois, puis les seuls widgets visibles (Chart.js chargé en parallèle) ; les graphes live suivent ensuite leur propre cadence. */
  async function loadAdminStats(): Promise<void> {
    const maSequence = ++sequenceStats;
    ensureVendor("chart").catch(signalerGraphiques);
    const echec = (r: ApiResult<unknown>): void => {
      echecMaj.value = true;
      chargementEchoue(
        "loadAdminStats",
        r.type === "reseau"
          ? "Erreur réseau."
          : "Le serveur n'a pas pu répondre : demandez à votre administrateur.",
        loadAdminStats,
      );
    };
    dashboardLoading.value = true;
    // Période choisie entre-temps sur une autre page de la Supervision.
    const commune = lirePeriode();
    if (commune !== dashboardScope.value) {
      dashboardScope.value = commune;
      chargementPortee.value = true;
    }
    try {
      if (!dashboardData.value.layout.length) {
        const res = await http.requete("/api/admin/stats-dynamic?layout=1", {}, { schema: schemaObjet });
        if (maSequence !== sequenceStats) return;
        if (res.type !== "ok") return echec(res);
        const json = res.valeur;
        dashboardData.value = { layout: listeObjets(json["layout"]) as WidgetMetrique[], data: {} };
        fusionnerDonnees(json);
      }
      const premier = derniereMaj.value === null;
      const ids = dashboardData.value.layout
        .map((w) => w.id)
        .filter((id) => isWidgetVisible(id) && (premier || !minuterieLive || !WIDGETS_LIVE.includes(id)));
      if (ids.length) {
        const res = await http.requete(urlDonnees(ids), {}, { schema: schemaObjet });
        if (maSequence !== sequenceStats) return;
        if (res.type !== "ok") return echec(res);
        const json = res.valeur;
        fusionnerDonnees(json);
      }
      chargementReussi("loadAdminStats");
      echecMaj.value = false;
      derniereMaj.value = Date.now();
      void ctx.nextTick().then(renderDynamicDashboard);
    } finally {
      if (maSequence === sequenceStats) {
        dashboardLoading.value = false;
        chargementPortee.value = false;
      }
    }
  }

  /** Données de widgets qu'on vient d'afficher, sans attendre le prochain sondage. */
  async function chargerWidgets(ids: readonly string[]): Promise<void> {
    const portee = dashboardScope.value;
    const res = await http.requete(urlDonnees(ids), {}, { schema: schemaObjet });
    // Période changée pendant l'attente : cette réponse est périmée.
    if (res.type === "ok" && portee === dashboardScope.value) fusionnerDonnees(res.valeur);
    void ctx.nextTick().then(renderDynamicDashboard);
  }

  /** Actualisation automatique suspendue ou reprise (mémorisée) ; le bouton Actualiser reste toujours disponible. */
  function basculerActualisationAuto(): void {
    actualisationAuto.value = !actualisationAuto.value;
    ecrireStockage(CLE_AUTO, actualisationAuto.value ? "1" : "0");
    if (!sondageVoulu) return;
    if (actualisationAuto.value) {
      startDashboardPolling();
      void loadAdminStats();
    } else {
      if (minuterieSondage) {
        clearInterval(minuterieSondage);
        minuterieSondage = null;
      }
      stopLivePolling();
    }
  }

  /** Traite le graphique suivant de la file, puis repasse à l'image suivante tant qu'il en reste. */
  function traiterSuivant(): void {
    image = 0;
    const [id, travail] = travaux.entries().next().value ?? [];
    if (!id || !travail) return;
    travaux.delete(id);
    travail();
    if (travaux.size) image = requestAnimationFrame(traiterSuivant);
  }

  function planifier(id: string, travail: () => void): void {
    travaux.set(id, travail);
    image ||= requestAnimationFrame(traiterSuivant);
  }

  /** Chart.js est demandé à la volée (une fois) ; sans lui, le rendu est reporté. */
  function renderDynamicDashboard(): void {
    const Constructeur = window.Chart;
    if (!Constructeur) {
      ensureVendor("chart").then(renderDynamicDashboard, signalerGraphiques);
      return;
    }
    for (const id of Object.keys(instances)) {
      const canvas = document.getElementById(`chart_${id}`);
      if (!dashboardData.value.layout.find((l) => l.id === id) || !canvas || !isWidgetVisible(id))
        detruire(id);
    }
    for (const widget of dashboardData.value.layout) {
      if (!isWidgetVisible(widget.id)) continue;
      const donnees = dashboardData.value.data[widget.id];
      if (widget.type === "value" || widget.type === "table") continue;
      if (!donnees || donnees.error) continue;
      const canvas = document.getElementById(`chart_${widget.id}`);
      if (!(canvas instanceof HTMLCanvasElement)) continue;
      const existante = instances[widget.id];
      if (existante && existante.canvas === canvas) {
        if ((existante.data as unknown) === donnees) continue;
        const signature = JSON.stringify(donnees);
        if (signatures.get(existante) === signature) continue;
        signatures.set(existante, signature);
        planifier(widget.id, () => {
          if (instances[widget.id] !== existante) return;
          existante.data = donnees as unknown as typeof existante.data;
          existante.update("none");
        });
      } else {
        detruire(widget.id);
        planifier(widget.id, () => {
          if (!canvas.isConnected || instances[widget.id]) return;
          const graphe = nouveauGraphe(canvas, widget, donnees);
          if (!graphe) return;
          signatures.set(graphe, JSON.stringify(donnees));
          instances[widget.id] = graphe;
        });
      }
    }
  }

  async function refreshLiveWidgets(): Promise<void> {
    const visibles = WIDGETS_LIVE.filter(isWidgetVisible);
    if (!visibles.length) return;
    const res = await http.requete(
      "/api/admin/stats-dynamic?ids=" + encodeURIComponent(visibles.join(",")),
      {},
      { schema: schemaObjet },
    );
    if (res.type !== "ok") return;
    const donnees = objet(res.valeur["data"]);
    const neufs = visibles.filter((id) => estObjet(donnees[id]) && !objet(donnees[id])["error"]);
    if (!neufs.length) return;
    fusionnerDonnees({ data: Object.fromEntries(neufs.map((id) => [id, donnees[id]])) });
    void ctx.nextTick().then(renderDynamicDashboard);
  }
  function startLivePolling(): void {
    if (minuterieLive || document.hidden) return;
    minuterieLive = setInterval(() => void refreshLiveWidgets(), livePollMs.value);
  }
  function stopLivePolling(): void {
    if (minuterieLive) {
      clearInterval(minuterieLive);
      minuterieLive = null;
    }
  }
  function startDashboardPolling(): void {
    sondageVoulu = true;
    if (!actualisationAuto.value) return;
    armerSondage();
    startLivePolling();
  }
  function armerSondage(): void {
    if (minuterieSondage || document.hidden) return;
    minuterieSondage = setInterval(() => {
      if (!dashboardLoading.value) void loadAdminStats();
    }, dashboardPollMs.value);
  }
  function stopDashboardPolling(): void {
    sondageVoulu = false;
    if (minuterieSondage) {
      clearInterval(minuterieSondage);
      minuterieSondage = null;
    }
    stopLivePolling();
    destroyAllCharts();
  }
  /** Détruit toutes les instances Chart.js vivantes : leur écouteur de redimensionnement global survivrait au canvas retiré. */
  function destroyAllCharts(): void {
    travaux.clear();
    if (image) cancelAnimationFrame(image);
    image = 0;
    for (const id of Object.keys(instances)) detruire(id);
  }
  function detruire(id: string): void {
    try {
      instances[id]?.destroy();
    } catch (err) {
      journal.debug("[admin-metriques] chart already destroyed", err);
    }
    delete instances[id];
  }

  /** Onglet en arrière-plan : les sondages se suspendent, l'intention est conservée. */
  function auChangementDeVisibilite(): void {
    if (document.hidden) {
      if (minuterieSondage) {
        clearInterval(minuterieSondage);
        minuterieSondage = null;
      }
      stopLivePolling();
    } else if (sondageVoulu) {
      startDashboardPolling();
    }
  }
  document.addEventListener("visibilitychange", auChangementDeVisibilite);
  const liberer = (): void => {
    destroyAllCharts();
    document.removeEventListener("visibilitychange", auChangementDeVisibilite);
    sondageVoulu = false;
  };

  return {
    dashboardData,
    dashboardLoading,
    derniereMaj,
    echecMaj,
    chargementPortee,
    actualisationAuto,
    basculerActualisationAuto,
    dashboardScope,
    setDashboardScope,
    widgetPrefs,
    isWidgetVisible,
    toggleWidgetVisibility,
    allWidgetsList,
    resetWidgetPrefs,
    resetWidget,
    resetAllMetrics,
    exportUsage,
    kpiCategories: KPI_CATEGORIES,
    kpisInCategory,
    chartsInCategory,
    kpiGroups,
    chartGroups,
    kpiState,
    chartSummary,
    loadAdminStats,
    renderDynamicDashboard,
    startDashboardPolling,
    stopDashboardPolling,
    destroyAllCharts,
    dashboardPollMs,
    pollLabel,
    pollFaster,
    pollSlower,
    livePollMs,
    livePollLabel,
    liveFaster,
    liveSlower,
    adminAutoOpen,
    toggleAdminAutoOpen,
    liberer,
  };
}
