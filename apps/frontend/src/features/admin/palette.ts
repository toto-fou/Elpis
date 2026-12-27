// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/palette.ts — console Ctrl+K search: pages, settings (index generated from the templates) and actions, ranked by sub-word then compact fuzzy match, field reveal. */
import type { Ref } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";
import { reducedMotion } from "../../platform/motion";
import { skinLabel } from "../../utils/look-names";
import { fuzzyMatch } from "../../utils/pure-utils";
import { ADMIN_FIELDS, fieldControl, fieldHint, fieldLabel } from "./field-index";
import type { SurfaceNavigation } from "./navigation";
import type { BaseAdmin } from "./state";

type ElementKind = "page" | "field" | "action";

interface ElementPalette {
  kind: ElementKind;
  label: string;
  meta?: string;
  icon: string;
  page?: string;
  tab?: string;
  field?: string;
  keywords: string;
  run?: () => unknown;
}

interface Segment {
  t: string;
  hit: boolean;
}

export interface PaletteResult extends ElementPalette {
  key: string;
  kindLabel: string;
  segs: Segment[];
}

interface Ranking {
  score: number;
  idx: number[];
}

const KIND_LABELS = {
  page: "admin:palette.kind.page",
  field: "admin:palette.kind.field",
  action: "admin:palette.kind.action",
} as const satisfies Record<ElementKind, TextKey>;
const KIND_ORDER: Readonly<Record<ElementKind, number>> = { page: 0, action: 1, field: 2 };
const SEPARATOR = /[\s'’›&(/._:-]/;

const normalize = (value: unknown): string =>
  String(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const range = (start: number, length: number): number[] => Array.from({ length }, (_, k) => start + k);

function segments(text: string, indices: readonly number[]): Segment[] {
  const touches = new Set(indices);
  const output: Segment[] = [];
  for (let i = 0; i < text.length; i++) {
    const hit = touches.has(i);
    const last = output[output.length - 1];
    if (last && last.hit === hit) last.t += text.charAt(i);
    else output.push({ t: text.charAt(i), hit });
  }
  return output;
}

/** Compact fuzzy match: letters close together only (initials, typos). */
function compactBlur(q: string, text: string, n: string): Ranking | null {
  const m = fuzzyMatch(q, text);
  if (!m || n.length < 2 || !m.idx.length) return null;
  const first = m.idx[0] ?? 0;
  const last = m.idx[m.idx.length - 1] ?? 0;
  const extent = last - first + 1;
  return extent <= Math.max(2 * n.length, n.length + 3) ? { score: 50 + m.score, idx: m.idx } : null;
}

/** Contiguous sub-word first (word start first), then all the words typed, then compact fuzzy match. */
function classer(q: string, text: string, blurAllowed: boolean): Ranking | null {
  const hay = normalize(text);
  const n = normalize(q).trim();
  if (!n) return null;
  const pos = hay.indexOf(n);
  if (pos >= 0) {
    const start = pos === 0 || SEPARATOR.test(hay.charAt(pos - 1));
    return { score: (start ? 400 : 300) - pos * 0.5 - hay.length * 0.05, idx: range(pos, n.length) };
  }
  const mots = n.split(/\s+/).filter(Boolean);
  if (mots.length > 1) {
    let score = 200 - hay.length * 0.05;
    const idx: number[] = [];
    for (const w of mots) {
      const p = hay.indexOf(w);
      if (p < 0) return blurAllowed ? compactBlur(q, text, n) : null;
      if (!(p === 0 || SEPARATOR.test(hay.charAt(p - 1)))) score -= 10;
      idx.push(...range(p, w.length));
    }
    return { score, idx };
  }
  return blurAllowed ? compactBlur(q, text, n) : null;
}

export function createPalette(b: BaseAdmin, navigation: SurfaceNavigation) {
  const { vue, ctx, e, nav, links, refs } = b;
  const { computed, ref, watch } = vue;
  const paletteOpen = ref(false);
  const paletteQuery = ref("");
  const paletteIndex = ref(0);
  const paletteInput: Ref<HTMLInputElement | null> = ref(null);
  let returnTarget: Element | null = null;

  function actions(): ElementPalette[] {
    const output: ElementPalette[] = [];
    const add = (
      label: string,
      icon: string,
      run: () => unknown,
      keywords?: string,
      admin?: boolean,
    ): void => {
      if (admin && !b.isAdmin()) return;
      output.push({ kind: "action", label, icon, run, keywords: keywords ?? "" });
    };
    add(
      t("admin:palette.actions.test_all.label"),
      "ph-arrows-clockwise",
      async () => {
        if (await links.goAdminPage("overview")) await links.loadOverview(true);
      },
      t("admin:palette.actions.test_all.keywords"),
      true,
    );
    add(
      t("admin:palette.actions.restart.label"),
      "ph-power",
      () => links.restartServer(),
      t("admin:palette.actions.restart.keywords"),
      true,
    );
    add(
      t("admin:palette.actions.backup.label"),
      "ph-download-simple",
      () => links.downloadBackup("full"),
      t("admin:palette.actions.backup.keywords"),
      true,
    );
    add(
      t("admin:palette.actions.revoke.label"),
      "ph-sign-out",
      () => links.revokeAllSessions(),
      t("admin:palette.actions.revoke.keywords"),
      true,
    );
    add(
      t("admin:palette.actions.create_account.label"),
      "ph-user-plus",
      () => links.overviewShortcut("account"),
      t("admin:palette.actions.create_account.keywords"),
      true,
    );
    add(
      t("admin:palette.actions.add_engine.label"),
      "ph-plugs",
      () => links.overviewShortcut("engine"),
      t("admin:palette.actions.add_engine.keywords"),
      true,
    );
    const theme = ctx.themeApi;
    if (theme?.toggleThemeMode) {
      add(
        t("admin:palette.actions.toggle_dark.label"),
        "ph-moon",
        () => theme.toggleThemeMode(),
        t("admin:palette.actions.toggle_dark.keywords"),
      );
      for (const sk of theme.skins.length > 1 ? theme.skins : []) {
        add(
          t("admin:palette.actions.skin", { name: skinLabel(sk) }),
          "ph-palette",
          () => theme.setAppSkin(sk.id),
          t("admin:palette.actions.skin_keywords"),
        );
      }
    }
    return output;
  }

  const corpus = computed<ElementPalette[]>(() => {
    const items: ElementPalette[] = [];
    for (const entry of navigation.adminNav.value) {
      for (const p of entry.pages) {
        if (!navigation.adminCanOpen(p.id)) continue;
        const pageLabel = t(p.labelKey);
        const groupLabel = t(entry.labelKey);
        const keywordsKey = nav.pages[p.id]?.keywordsKey;
        items.push({
          kind: "page",
          label: pageLabel,
          meta: groupLabel !== pageLabel ? groupLabel : "",
          icon: entry.icon,
          page: p.id,
          keywords: keywordsKey ? t(keywordsKey) : "",
        });
        const def = nav.pages[p.id];
        for (const o of def?.tabs ?? []) {
          if (!navigation.adminCanOpen(p.id, o.id)) continue;
          items.push({
            kind: "page",
            label: pageLabel + " › " + t(o.labelKey),
            meta: groupLabel,
            icon: entry.icon,
            page: p.id,
            tab: o.id,
            keywords: "",
          });
        }
      }
    }
    const seen = new Set<string>();
    for (const f of ADMIN_FIELDS) {
      const page = nav.pages[f.page];
      if (!navigation.adminCanOpen(f.page) || !page) continue;
      const fieldName = fieldLabel(f);
      const control = fieldControl(f);
      const label = control && control !== fieldName ? fieldName + " › " + control : fieldName;
      const key = f.page + "|" + label;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        kind: "field",
        label,
        meta: t(page.labelKey),
        icon: "ph-sliders-horizontal",
        page: f.page,
        field: f.store + ":" + f.path,
        keywords: fieldHint(f) + " " + f.path,
      });
    }
    return items.concat(actions());
  });

  const paletteResults = computed<PaletteResult[]>(() => {
    const q = paletteQuery.value.trim();
    const notes: { it: ElementPalette; score: number; idx: number[] }[] = [];
    for (const it of corpus.value) {
      let score = 0;
      let idx: number[] = [];
      if (q) {
        const m = classer(q, it.label, true);
        if (m) {
          score = m.score;
          idx = m.idx;
        } else {
          const alt = classer(q, (it.meta || "") + " " + it.keywords, false);
          if (!alt) continue;
          score = alt.score * 0.3;
        }
      } else if (it.kind === "field") continue;
      notes.push({ it, score, idx });
    }
    notes.sort((x, y) => y.score - x.score || KIND_ORDER[x.it.kind] - KIND_ORDER[y.it.kind]);
    return notes.slice(0, 40).map((r, i) => ({
      ...r.it,
      key: r.it.kind + ":" + (r.it.field || r.it.page || r.it.label) + ":" + i,
      kindLabel: t(KIND_LABELS[r.it.kind]),
      segs: segments(r.it.label, r.idx),
    }));
  });
  watch(paletteQuery, () => {
    paletteIndex.value = 0;
  });

  function openPalette(): void {
    if (paletteOpen.value) return;
    returnTarget = document.activeElement;
    paletteQuery.value = "";
    paletteIndex.value = 0;
    paletteOpen.value = true;
    e.adminMeOpen.value = false;
    e.dashMenu.value = null;
    void ctx.nextTick().then(() => paletteInput.value?.focus());
  }
  function closePalette(keepFocus?: unknown): void {
    if (!paletteOpen.value) return;
    paletteOpen.value = false;
    if (keepFocus !== true && returnTarget instanceof HTMLElement) {
      try {
        returnTarget.focus({ preventScroll: true });
      } catch (err) {
        log.debug("[admin-palette] focus failed", err);
      }
    }
    returnTarget = null;
  }

  /** Waits for the field (the page loaders are asynchronous), expands its "Advanced" section, centres it and makes it blink. */
  async function revealField(field: string): Promise<boolean> {
    const findField = (): HTMLElement | null =>
      [...document.querySelectorAll<HTMLElement>("[data-field]")].find(
        (x) => x.getAttribute("data-field") === field,
      ) ?? null;
    let el: HTMLElement | null = null;
    for (let i = 0; i < 40 && !el; i++) {
      el = findField();
      if (!el) await new Promise((r) => setTimeout(r, 50));
    }
    if (!el) return false;
    for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
    el.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    try {
      el.focus({ preventScroll: true });
    } catch (err) {
      log.debug("[admin-palette] focus failed", err);
    }
    const row = el.closest(".adm-row") ?? el;
    row.classList.add("adm-flash");
    setTimeout(() => row.classList.remove("adm-flash"), 1600);
    return true;
  }

  async function runPaletteItem(r: PaletteResult | undefined): Promise<void> {
    if (!r) return;
    if (r.kind === "action") {
      closePalette();
      await r.run?.();
      return;
    }
    closePalette(r.kind === "field");
    if (!(await links.goAdminPage(r.page ?? "", r.tab))) return;
    if (r.kind === "field") await revealField(r.field ?? "");
    else navigation.focusAdminTitle();
  }

  function onPaletteKey(ev: KeyboardEvent): void {
    const n = paletteResults.value.length;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (n) paletteIndex.value = (paletteIndex.value + 1) % n;
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      if (n) paletteIndex.value = (paletteIndex.value - 1 + n) % n;
    } else if (ev.key === "Home" && ev.ctrlKey) {
      ev.preventDefault();
      paletteIndex.value = 0;
    } else if (ev.key === "End" && ev.ctrlKey) {
      ev.preventDefault();
      paletteIndex.value = Math.max(0, n - 1);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      void runPaletteItem(paletteResults.value[paletteIndex.value]);
    } else if (ev.key === "Tab") ev.preventDefault();
    else return;
    void ctx.nextTick().then(() => {
      document.getElementById("adm-pal-" + paletteIndex.value)?.scrollIntoView({ block: "nearest" });
    });
  }

  function shortcut(ev: KeyboardEvent): void {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey || String(ev.key).toLowerCase() !== "k")
      return;
    if (refs.isAdminView && !refs.isAdminView.value) return;
    ev.preventDefault();
    if (paletteOpen.value) closePalette();
    else openPalette();
  }
  document.addEventListener("keydown", shortcut);
  const release = (): void => document.removeEventListener("keydown", shortcut);

  return {
    paletteOpen,
    paletteQuery,
    paletteIndex,
    paletteInput,
    paletteResults,
    openPalette,
    closePalette,
    runPaletteItem,
    onPaletteKey,
    release,
  };
}
