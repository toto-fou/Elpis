// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/mascot/mascot.ts — the mascot of the "new chat" block: picks the state (working, greeting, waking, sleeping, wandering, resting), drives the animated scene and the perch on the input bar. */
import { computed, onUnmounted, ref, watch } from "vue";
import type { Ref } from "vue";

import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { readMotionChoice, reducedMotionFor } from "../../platform/motion";
import { SHIPPED_MASCOTS } from "../../utils/look-names";
import { showDrawn } from "./drawn";
import type { MascotScene } from "./drawn";
import type { showHome } from "./home";

interface CatalogueEntry {
  id: string;
  label: string;
}

export interface MascotSettings {
  mascottes_catalogue?: CatalogueEntry[];
  mascottes_actives?: string[];
  mascottes_on?: boolean;
  welcome_mascot?: string | null;
  welcome_mascot_on?: boolean;
  welcome_mascot_anime?: boolean;
  [key: string]: unknown;
}

interface MascotRefs {
  settings: Ref<MascotSettings>;
  messages: Ref<unknown[]>;
  isStreaming: Ref<boolean>;
  currentView: Ref<string>;
}

interface MascotCtx {
  welcomeConfig?: Ref<{ scene?: SceneStyle } | null> | null;
  currentSkin?: Ref<{ mascot?: string; label?: string } | null> | null;
}

interface SceneStyle {
  motif?: string;
  word_scale?: number;
  mascot_scale?: number;
}

type MascotStateName = "working" | "sleeping" | "wandering" | "resting" | "greeting" | "waking";
type PerchState = "entering" | "arrived" | "asleep" | "waking" | "leaving";
type Timer = ReturnType<typeof setTimeout>;

const SLEEP_DELAY_MS = 3 * 60 * 1000;
const WANDER_DELAY_MS = 45 * 1000;
const WANDERS = ["vol", "souffle", "ronde", "foudre", "pouvoir"];
const KIKI_WANDERS = ["fusillade", "coupe"];
/** The mascot drawn in one animated SVG, and what she does when nothing happens. */
const DRAWN = "olivia";
const DRAWN_WANDERS = ["danse"];

/** Scene id (see scenes.ts) played for each state. */
const SCENARIOS: Readonly<Record<MascotStateName, string>> = {
  greeting: "salut",
  waking: "reveil",
  sleeping: "sieste",
  working: "chantier",
  resting: "repos",
  wandering: "repos",
};

const KIKI_SCENES: Readonly<Record<MascotStateName, string>> = {
  greeting: "attente",
  waking: "attente",
  resting: "attente",
  working: "patrouille",
  sleeping: "dodo",
  wandering: "attente",
};

const PERCH_ANIM: Readonly<Record<PerchState, string>> = {
  entering: "run-right",
  arrived: "run-right",
  asleep: "sommeil",
  waking: "reveil",
  leaving: "run-right",
};
const PERCH_X: Readonly<Record<PerchState, string>> = {
  entering: "-14%",
  arrived: "31%",
  asleep: "31%",
  waking: "31%",
  leaving: "108%",
};
const PERCH_DURATION: Readonly<Record<PerchState, string>> = {
  entering: "0s",
  arrived: "2.6s",
  asleep: "0s",
  waking: "0s",
  leaving: "1.8s",
};

const BASE = "/static/assets/mascotte/";

export function createMascot(refs: MascotRefs, ctx: MascotCtx) {
  const { settings, messages, isStreaming, currentView } = refs;

  const adminStyle = (): SceneStyle => ctx.welcomeConfig?.value?.scene ?? {};

  const allMascots = computed<CatalogueEntry[]>(() => {
    const c = (settings.value || {}).mascottes_catalogue;
    return (Array.isArray(c) && c.length ? c : SHIPPED_MASCOTS).map(({ id, label }) => ({ id, label }));
  });

  const IDS = computed<string[]>(() => {
    const s = settings.value || {};
    if (s.mascottes_on === false) return [];
    const a = s.mascottes_actives;
    return Array.isArray(a) && a.length ? a : allMascots.value.map((m) => m.id).filter(Boolean);
  });
  const mascotsOffered = computed(() => (settings.value || {}).mascottes_on !== false);

  const mascotPhase = ref<"" | "greeting" | "waking">("");
  const mascotAsleep = ref(false);
  const mascotWander = ref("");
  let sleepTimer: Timer | undefined;
  let wanderTimer: Timer | undefined;
  let wanderCount = 0;

  /** The skin's mascot waits for the account's settings (`mascottes_on` comes with them): the account may have turned it off. */
  const mascotPending = computed(
    () => (settings.value || {}).mascottes_on === undefined && !!ctx.currentSkin?.value?.mascot,
  );

  /** Mascot the account wants: off by default, except a skin that brings its own while the account has not turned it off. */
  const mascotActive = computed(() => {
    const s = settings.value || {};
    if (s.mascottes_on === false || mascotPending.value) return false;
    return s.welcome_mascot_on ?? !!ctx.currentSkin?.value?.mascot;
  });

  const skinMascot = computed(() => {
    const sk = ctx.currentSkin?.value ?? null;
    return sk && sk.mascot && mascotActive.value ? String(sk.mascot) : "";
  });
  const skinKiki = computed(() => skinMascot.value === "kiki");

  const mascotId = computed(() => {
    if (!mascotActive.value) return "";
    if (skinMascot.value) return skinMascot.value;
    const v = String((settings.value || {}).welcome_mascot ?? "");
    return IDS.value.includes(v) ? v : "";
  });

  /** List of the Mascot menu: the logo first, then the skin's mascot, otherwise the catalogue with the last one or the one the administrator put forward first. */
  const homeChoices = computed<CatalogueEntry[]>(() => {
    const logo = { id: "", label: t("shell:mascot.logo") };
    const sk = ctx.currentSkin?.value ?? null;
    if (sk?.mascot) return [logo, { id: String(sk.mascot), label: String(sk.label ?? sk.mascot) }];
    const proposed = (settings.value || {}).welcome_mascot;
    const offered = allMascots.value.filter((m) => IDS.value.includes(m.id));
    return [logo, ...offered.filter((m) => m.id === proposed), ...offered.filter((m) => m.id !== proposed)];
  });

  /** Choice in the Mascot menu: the logo turns the mascot off, a character turns it on. */
  function chooseHome(id: string): void {
    const s = settings.value;
    s.welcome_mascot_on = !!id;
    if (id && !ctx.currentSkin?.value?.mascot) s.welcome_mascot = id;
  }

  const mascotVisible = computed(
    () => !!mascotId.value && currentView.value === "chat" && (messages.value || []).length === 0,
  );

  const perchState = ref<PerchState | "">("");
  let perchTimer: Timer | undefined;

  const perchPossible = computed(
    () =>
      !!mascotId.value &&
      (settings.value || {}).welcome_mascot_anime !== false &&
      currentView.value === "chat" &&
      (messages.value || []).length > 0,
  );
  const isPerched = computed(() => perchPossible.value && !!perchState.value);
  const perchAsleep = computed(() => perchState.value === "asleep");
  const perchAnim = computed(() => (perchState.value ? PERCH_ANIM[perchState.value] : "repos"));
  const perchX = computed(() => (perchState.value ? PERCH_X[perchState.value] : "-14%"));
  const perchDuration = computed(() => (perchState.value ? PERCH_DURATION[perchState.value] : "0s"));

  function perch(): void {
    clearTimeout(perchTimer);
    perchState.value = "entering";
    // Two rAFs: the element must be placed off-field before it is given its destination.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (perchState.value === "entering") perchState.value = "arrived";
      }),
    );
    perchTimer = setTimeout(() => {
      if (perchState.value === "arrived") perchState.value = "asleep";
    }, 2600);
  }

  function unperch(): void {
    if (!perchState.value || perchState.value === "leaving") return;
    clearTimeout(perchTimer);
    perchState.value = "waking";
    perchTimer = setTimeout(() => {
      perchState.value = "leaving";
      perchTimer = setTimeout(() => {
        perchState.value = "";
      }, 1800);
    }, 900);
  }

  const mascotState = computed<MascotStateName>(() => {
    if (isStreaming.value) return "working";
    if (mascotPhase.value) return mascotPhase.value;
    if (mascotAsleep.value) return "sleeping";
    if (mascotWander.value) return "wandering";
    return "resting";
  });

  function armSleep(): void {
    clearTimeout(sleepTimer);
    sleepTimer = setTimeout(() => {
      if (perchPossible.value) perch();
      else mascotAsleep.value = true;
    }, SLEEP_DELAY_MS);
  }

  function armWander(): void {
    clearTimeout(wanderTimer);
    wanderTimer = setTimeout(() => {
      const list = skinKiki.value ? KIKI_WANDERS : mascotId.value === DRAWN ? DRAWN_WANDERS : WANDERS;
      mascotWander.value = list[wanderCount++ % list.length] ?? "";
    }, WANDER_DELAY_MS);
  }

  function onActivity(): void {
    if (mascotAsleep.value) {
      mascotAsleep.value = false;
      mascotPhase.value = "waking";
    }
    unperch();
    armSleep();
    if (mascotState.value === "resting") armWander();
  }

  function disarmAll(): void {
    clearTimeout(sleepTimer);
    clearTimeout(wanderTimer);
    clearTimeout(perchTimer);
    mascotPhase.value = "";
    mascotAsleep.value = false;
    mascotWander.value = "";
    perchState.value = "";
  }

  const watched = computed(() => mascotVisible.value || perchPossible.value);

  watch(
    watched,
    (active) => {
      disarmAll();
      if (!active) {
        document.removeEventListener("pointerdown", onActivity, true);
        document.removeEventListener("keydown", onActivity, true);
        return;
      }
      if (mascotVisible.value) mascotPhase.value = "greeting";
      armSleep();
      document.addEventListener("pointerdown", onActivity, true);
      document.addEventListener("keydown", onActivity, true);
    },
    { immediate: true },
  );

  watch(isStreaming, (on) => {
    if (!on && mascotVisible.value) armSleep();
  });

  function scenarioFor(state: MascotStateName): string {
    if (skinKiki.value) {
      return state === "wandering" ? mascotWander.value || "fusillade" : (KIKI_SCENES[state] ?? "attente");
    }
    return state === "wandering" ? mascotWander.value || "vol" : (SCENARIOS[state] ?? "repos");
  }

  /** The scene finished playing an event: it is removed, and the state drops one notch. */
  function onSceneDone(name: string): void {
    if (skinKiki.value) {
      if (name === "arrivee") mascotPhase.value = "";
      if (KIKI_WANDERS.includes(name)) mascotWander.value = "";
      return;
    }
    const phase = mascotPhase.value;
    if (phase && SCENARIOS[phase] === name) mascotPhase.value = "";
    else if (mascotWander.value === name) mascotWander.value = "";
  }

  const homeHost = ref<HTMLElement | null>(null);
  let scene: MascotScene | null = null;
  let mounting = 0;

  const animatedHome = computed(() => (settings.value || {}).welcome_mascot_anime !== false);
  const motionReduced = computed(() => reducedMotionFor(readMotionChoice((settings.value || {}).ui_motion)));

  function unmountScene(): void {
    scene?.destroy();
    scene = null;
  }

  async function mountScene(first: boolean): Promise<void> {
    const host = homeHost.value;
    if (!host || !mascotVisible.value) return;
    const token = ++mounting;
    if (mascotId.value === DRAWN) {
      unmountScene();
      scene = showDrawn(host, {
        character: DRAWN,
        scenario: scenarioFor(mascotState.value),
        animated: animatedHome.value,
        intro: first && !motionReduced.value,
        onDone: onSceneDone,
      });
      return;
    }
    let mod: { showHome: typeof showHome };
    try {
      mod = await import("./home");
    } catch (e) {
      log.error("[mascot] home scene unreadable:", e);
      return;
    }
    if (token !== mounting || !mascotVisible.value) return;
    unmountScene();
    const animated = animatedHome.value;
    const style = adminStyle();
    const home = mod.showHome(host, {
      base: BASE,
      character: mascotId.value,
      word: skinKiki.value ? "kiki" : "elpis",
      suffix: skinKiki.value ? "teams" : "",
      scenario: scenarioFor(mascotState.value),
      intro: first,
      motion: animated ? "always" : "system",
      onDone: onSceneDone,
      typeface: style.motif,
      wordScale: style.word_scale,
      characterScale: style.mascot_scale,
    });
    scene = home;
    log.info(
      "[mascot] home scene mounted:",
      home.choice,
      "· animated:",
      animated,
      "· reduced motion:",
      motionReduced.value,
    );
  }

  watch(
    homeHost,
    (host) => {
      if (host) void mountScene(true);
      else unmountScene();
    },
    { immediate: true },
  );

  watch(mascotId, (id) => {
    if (!homeHost.value) return;
    if (id) mascotPhase.value = "greeting";
    void mountScene(true);
  });

  watch(mascotState, (state) => {
    clearTimeout(wanderTimer);
    if (state !== "wandering" && mascotWander.value) mascotWander.value = "";
    if (state === "resting" && mascotVisible.value) armWander();
    const name = scenarioFor(state);
    if (scene && !(skinKiki.value && scene.scenario === name)) scene.play(name);
    if (skinKiki.value && (state === "greeting" || state === "waking")) {
      setTimeout(() => {
        if (mascotPhase.value === state) mascotPhase.value = "";
      }, 0);
    }
  });

  watch([animatedHome, motionReduced], () => {
    if (homeHost.value) void mountScene(false);
  });

  watch(
    () => {
      const s = adminStyle();
      return `${s.motif}|${s.word_scale}|${s.mascot_scale}`;
    },
    () => {
      if (homeHost.value && mascotId.value !== DRAWN) void mountScene(false);
    },
  );

  onUnmounted(() => {
    clearTimeout(sleepTimer);
    clearTimeout(wanderTimer);
    clearTimeout(perchTimer);
    unmountScene();
    document.removeEventListener("pointerdown", onActivity, true);
    document.removeEventListener("keydown", onActivity, true);
  });

  return {
    homeChoices,
    chooseHome,
    mascotsOffered,
    mascotId,
    isPerched,
    perchAsleep,
    perchAnim,
    perchX,
    perchDuration,
    mascotVisible,
    mascotPending,
    mascotState,
    homeHost,
    motionReduced,
  };
}

export type MascotSurface = ReturnType<typeof createMascot>;
