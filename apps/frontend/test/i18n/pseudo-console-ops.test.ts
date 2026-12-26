// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-console-ops.test.ts — console shell and operations pages shown in the en-XA pseudo-language: sidebar, header, navigation tree, shared widgets and the security log parts have no text written in the code. */
import { createApp, defineComponent, h, nextTick } from "vue";
import type { App, Component } from "vue";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import ConsoleHeader from "../../src/components/admin/ConsoleHeader.vue";
import ConsoleSidebar from "../../src/components/admin/ConsoleSidebar.vue";
import ExpandedConsoleNav from "../../src/components/admin/ExpandedConsoleNav.vue";
import ListFooter from "../../src/components/admin/ListFooter.vue";
import LoadError from "../../src/components/admin/LoadError.vue";
import LogExportModal from "../../src/components/admin/LogExportModal.vue";
import PeriodPicker from "../../src/components/admin/PeriodPicker.vue";
import RefreshStatus from "../../src/components/admin/RefreshStatus.vue";
import SortHeader from "../../src/components/admin/SortHeader.vue";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import { NAV_ADMIN } from "../../src/features/admin/registry";
import { actionLabel, anomaliesOf, bannerCells } from "../../src/features/admin/security-log-display";
import { PSEUDO_CLOSE, PSEUDO_OPEN } from "@elpis/i18n";

import { changeLanguage } from "../../src/platform/i18n";
import { unmarked } from "./pseudo";

const PSEUDO = new RegExp(`^\\${PSEUDO_OPEN}.*\\${PSEUDO_CLOSE}$`, "u");
let app: App | null = null;

beforeEach(async () => {
  await changeLanguage("en-XA");
});
afterEach(async () => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  await changeLanguage("fr");
});

function mount(
  component: Component,
  adm: Record<string, unknown> = {},
  props: Record<string, unknown> = {},
): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp(defineComponent({ setup: () => () => h(component, props) }));
  app.provide(ADMIN_KEY, adm as unknown as AdminDomain);
  app.mount(host);
  return host;
}

const domain = (page: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  showSidebar: true,
  adminNav: NAV_ADMIN.entries,
  adminPage: NAV_ADMIN.pages[page],
  adminTab: page,
  adminIsAdmin: true,
  adminIsAdminView: true,
  overviewAttention: 2,
  settings: { assistant_name: "Elpis" },
  user: { username: "alice", role: "admin" },
  APP_SKINS: [
    {
      id: "veilleuse",
      label: "Night light",
      desc: "Evening work",
      builtin: true,
      sw: ["#111", "#222", "#333"],
    },
  ],
  mainAppUrl: "/",
  adminMeOpen: true,
  severalLanguages: false,
  filteredSortedUsers: [],
  usersSearch: "",
  groupsList: [],
  ...extra,
});

describe("pseudo-language, console shell and operations", () => {
  it("sidebar with its account menu open", async () => {
    const host = mount(ConsoleSidebar, domain("overview"));
    await nextTick();
    expect(unmarked(host, ["Elpis", "alice", "AL", "Ctrl K"])).toEqual([]);
  });

  it("page header, on the accounts and the overview pages", async () => {
    for (const page of ["accounts", "overview", "upkeep"]) {
      const host = mount(ConsoleHeader, domain(page, { overviewAge: "", overviewLoading: false }));
      await nextTick();
      expect(unmarked(host, []), page).toEqual([]);
      app?.unmount();
      app = null;
    }
  });

  it("expanded navigation: group names, page names and the empty search", async () => {
    const host = mount(ExpandedConsoleNav, domain("overview"));
    await nextTick();
    expect(unmarked(host, ["Ctrl K"])).toEqual([]);
    const input = host.querySelector<HTMLInputElement>("input[type=search]")!;
    input.value = "zzzzzz";
    input.dispatchEvent(new Event("input"));
    await nextTick();
    expect(unmarked(host, ["Ctrl K"])).toEqual([]);
  });

  it("shared widgets: refresh state, period, paging, sort header, load error", async () => {
    for (const [component, props] of [
      [RefreshStatus, { loading: false, lastUpdated: 1_700_000_000_000, auto: true, cadence: "15 s" }],
      [RefreshStatus, { loading: true, lastUpdated: null, auto: false }],
      [PeriodPicker, { period: 24 }],
      [ListFooter, { page: 2, perPage: 50, total: 120, rowCount: 50, unit: "x" }],
      [SortHeader, { col: "a", label: "x", sort: { col: "a", dir: "asc" } }],
      [LoadError, {}],
    ] as [Component, Record<string, unknown>][]) {
      const host = mount(component, domain("overview"), props);
      await nextTick();
      expect(unmarked(host, ["15 s", "x"])).toEqual([]);
      app?.unmount();
      app = null;
    }
  });

  it("security log export form", async () => {
    const host = mount(
      LogExportModal,
      domain("logs", {
        securityExportOpen: true,
        securityExportFrom: "2026-12-01",
        securityExportTo: "2026-12-02",
        securityExportFormat: "jsonl",
        securityExportError: "",
        securityFilters: {
          category: "",
          action: "auth.login",
          account: "alice",
          ip: "",
          service: "",
          outcome: "",
          text: "",
        },
      }),
    );
    await nextTick();
    expect(unmarked(host, ["JSONL", "CSV", "alice", "auth.login", "audit"])).toEqual([]);
  });

  it("texts built by the security log helpers come from the catalogue", () => {
    const cells = bannerCells({
      retention: {
        invalid: false,
        out_of_bounds: false,
        from_witness: false,
        retention_days: 365,
        hold: false,
        hold_reason: "",
      },
      forwarding: { expected: false, agent: null, active: null, rule: null, certificates: [] },
      clock_synchronized: true,
      disk: null,
      daily_avg_bytes: null,
      oldest: "2026-12-01",
      bytes: 10,
    } as unknown as Parameters<typeof bannerCells>[0]);
    for (const c of cells) for (const text of [c.label, c.value, c.detail]) expect(text).toMatch(PSEUDO);
    expect(actionLabel("auth.login")).toMatch(PSEUDO);
    expect(
      anomaliesOf({
        invalid_signatures: [{ file: "f", line: 1 }],
        gaps: [],
        unreadable: [],
        out_of_order: [],
        unverified: [],
        inconsistent: [],
        misplaced: [],
        duplicates: [],
        uncertain_ends: [],
      } as unknown as Parameters<typeof anomaliesOf>[0]).map((a) => a.type),
    ).toEqual([expect.stringMatching(PSEUDO)]);
  });
});
