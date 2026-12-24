// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-settings.test.ts — Settings in the en-XA pseudo-language: every visible text, title and label of the main tabs comes from a catalogue. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import type { InjectionKey } from "vue";

import ArchivesTab from "../../src/components/settings/tabs/ArchivesTab.vue";
import CompactionTab from "../../src/components/settings/tabs/CompactionTab.vue";
import McpManagerModal from "../../src/components/settings/McpManagerModal.vue";
import ProfileTab from "../../src/components/settings/tabs/ProfileTab.vue";
import SettingsSubmenu from "../../src/components/settings/SettingsSubmenu.vue";
import UsageTab from "../../src/components/settings/tabs/UsageTab.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { changeLanguage } from "../../src/platform/i18n";
import { demonter, etat, monter } from "../chat/page/montage";
import { unmarked } from "./pseudo";

beforeEach(async () => {
  await changeLanguage("en-XA");
});
afterEach(async () => {
  demonter();
  await changeLanguage("fr");
});

const fournir = (rg: Record<string, unknown>): [InjectionKey<object>, object][] => [
  [SETTINGS_DOMAIN_KEY as InjectionKey<object>, etat(rg)],
];

describe("pseudo-language, Settings", () => {
  it("Profile tab", async () => {
    const h = monter(
      ProfileTab,
      fournir({
        user: { username: "alice", role: "moderator", avatar: "" },
        showPasswordChange: true,
        passwordForm: { old_password: "a", new_password: "b", confirm_password: "c" },
        passwordSaving: false,
      }),
    );
    await nextTick();
    expect(unmarked(h, ["alice", "AL"])).toEqual([]);
  });

  it("Compaction tab", async () => {
    const h = monter(
      CompactionTab,
      fournir({
        settings: { compression_enabled: true, compression_threshold_tokens: 0 },
        compactionUnit: "pct",
        compactionPct: 70,
        compactionTokensLabel: "—",
        compactionThresholdHint: "",
        compactionRoundsMode: "custom",
        compactionRoundsHint: "",
      }),
    );
    await nextTick();
    expect(unmarked(h, ["/compact", "—"])).toEqual([]);
  });

  it("Archives tab", async () => {
    const h = monter(
      ArchivesTab,
      fournir({
        archivesList: [{ id: "c1", title: "Plan de test", updated_at: 1_700_000_000 }],
        archiveSelectMode: false,
        archiveSelected: [],
      }),
    );
    await nextTick();
    expect(unmarked(h, ["Plan de test", "2023"])).toEqual([]);
  });

  it("Usage tab", async () => {
    const h = monter(
      UsageTab,
      fournir({
        usageDays: 7,
        usageLoading: false,
        usageError: "",
        usageData: {
          tokens: { total: 1200, by_source: [] },
          chats: { active: 2, archived: 1 },
          messages: { sent: 3, received: 4 },
          routines: { runs: 2, ok: 1, error: 1 },
        },
        usageBars: [],
        usageBarMax: 0,
        usageSourceMax: 0,
        usageFmt: (n: unknown) => String(n ?? 0),
        usageWidth: () => "0%",
      }),
    );
    await nextTick();
    expect(unmarked(h, [])).toEqual([]);
  });

  it("Settings sub-menu", async () => {
    const h = monter(
      SettingsSubmenu,
      fournir({ settingsTab: "appearance", settingsSections: {}, skillEditMode: false, settings: {} }),
    );
    await nextTick();
    expect(unmarked(h, [])).toEqual([]);
  });

  it("MCP servers dialog", async () => {
    const h = monter(
      McpManagerModal,
      fournir({
        showMcpManagerModal: true,
        settings: { mcp_servers: [] },
        sharedMcpServers: [],
        pinnedServers: [],
        user: { role: "admin" },
        mcpSel: "new",
        mcpSearch: "",
        mcpPersonalList: [],
        mcpSharedList: [],
        mcpForm: {
          scope: "personal",
          id: "",
          name: "",
          type: "http",
          url: "",
          command: "",
          auth_mode: "bearer",
          auth_user: "",
          auth_secret: "",
          has_auth: false,
          headers: [],
          env: [],
          enabled: true,
        },
        mcpErrors: {},
        mcpError: "",
        mcpTests: {},
        mcpBusy: false,
        mcpDirty: false,
        mcpGuard: null,
        mcpConfirming: false,
        mcpFlash: "",
        mcpAuto: { name: true, type: true },
        mcpPlaceholder: "",
      }),
    );
    await nextTick();
    expect(unmarked(h, ["HTTP", "SSE", "Jenkins", "Wiki.js", "MCP", "http://", "https://"])).toEqual([]);
  });
});
