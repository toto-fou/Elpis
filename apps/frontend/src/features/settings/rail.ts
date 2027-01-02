// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/rail.ts — the Settings rail: groups by intent, the sections of each entry, search by label or keyword; every text is a catalogue key. */
import type { BetaFeature } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { foldText } from "../../utils/pure-utils";

/** Part of a tab: a submenu item, with the title and help of its page. */
export interface RailSection {
  readonly id: string;
  readonly label: TextKey;
  readonly icon: string;
  readonly keywords: TextKey;
  readonly help: TextKey;
}

interface RailEntry {
  readonly id: string;
  readonly label: TextKey;
  readonly icon: string;
  readonly keywords: TextKey;
  readonly former?: TextKey;
  readonly sections?: readonly RailSection[];
  /** Feature in beta: shows the badge, and is hidden while the admin has not made it available. */
  readonly beta?: BetaFeature;
}

interface RailGroup {
  readonly title: TextKey;
  readonly entries: readonly RailEntry[];
}

export const RAIL_GROUPS: readonly RailGroup[] = [
  {
    title: "settings:rail.groups.account",
    entries: [
      {
        id: "profile",
        label: "settings:rail.profile.label",
        icon: "ph-user",
        keywords: "settings:rail.profile.keywords",
      },
      {
        id: "usage",
        label: "settings:rail.usage.label",
        icon: "ph-chart-line",
        keywords: "settings:rail.usage.keywords",
      },
    ],
  },
  {
    title: "settings:rail.groups.interface",
    entries: [
      {
        id: "appearance",
        label: "settings:rail.appearance.label",
        icon: "ph-palette",
        keywords: "settings:rail.appearance.keywords",
        sections: [
          {
            id: "theme",
            label: "settings:rail.appearance.sections.theme.label",
            icon: "ph-palette",
            keywords: "settings:rail.appearance.sections.theme.keywords",
            help: "settings:rail.appearance.sections.theme.help",
          },
          {
            id: "editeur",
            label: "settings:rail.appearance.sections.editeur.label",
            icon: "ph-code-block",
            keywords: "settings:rail.appearance.sections.editeur.keywords",
            help: "settings:rail.appearance.sections.editeur.help",
          },
          {
            id: "mascotte",
            label: "settings:rail.appearance.sections.mascotte.label",
            icon: "ph-smiley",
            keywords: "settings:rail.appearance.sections.mascotte.keywords",
            help: "settings:rail.appearance.sections.mascotte.help",
          },
        ],
      },
      {
        id: "language",
        label: "settings:rail.language.label",
        icon: "ph-translate",
        keywords: "settings:rail.language.keywords",
      },
      {
        id: "chat",
        label: "settings:rail.chat.label",
        icon: "ph-chat-circle",
        keywords: "settings:rail.chat.keywords",
        sections: [
          {
            id: "conversation",
            label: "settings:rail.chat.sections.conversation.label",
            icon: "ph-chat-circle",
            keywords: "settings:rail.chat.sections.conversation.keywords",
            help: "settings:rail.chat.sections.conversation.help",
          },
          {
            id: "affichage",
            label: "settings:rail.chat.sections.affichage.label",
            icon: "ph-rows",
            keywords: "settings:rail.chat.sections.affichage.keywords",
            help: "settings:rail.chat.sections.affichage.help",
          },
          {
            id: "voix",
            label: "settings:rail.chat.sections.voix.label",
            icon: "ph-microphone",
            keywords: "settings:rail.chat.sections.voix.keywords",
            help: "settings:rail.chat.sections.voix.help",
          },
        ],
      },
      {
        id: "features",
        label: "settings:rail.features.label",
        icon: "ph-toggle-right",
        keywords: "settings:rail.features.keywords",
        sections: [
          {
            id: "modules",
            label: "settings:rail.features.sections.modules.label",
            icon: "ph-plug",
            keywords: "settings:rail.features.sections.modules.keywords",
            help: "settings:rail.features.sections.modules.help",
          },
          {
            id: "images",
            label: "settings:rail.features.sections.images.label",
            icon: "ph-image",
            keywords: "settings:rail.features.sections.images.keywords",
            help: "settings:rail.features.sections.images.help",
          },
          {
            id: "editeur",
            label: "settings:rail.features.sections.editeur.label",
            icon: "ph-code-block",
            keywords: "settings:rail.features.sections.editeur.keywords",
            help: "settings:rail.features.sections.editeur.help",
          },
        ],
      },
    ],
  },
  {
    title: "settings:rail.groups.assistant",
    entries: [
      {
        id: "ai_models",
        label: "settings:rail.ai_models.label",
        icon: "ph-sparkle",
        keywords: "settings:rail.ai_models.keywords",
      },
      {
        id: "prompts",
        label: "settings:rail.prompts.label",
        icon: "ph-bookmarks-simple",
        keywords: "settings:rail.prompts.keywords",
      },
      {
        id: "skills",
        label: "settings:rail.skills.label",
        icon: "ph-graduation-cap",
        keywords: "settings:rail.skills.keywords",
        sections: [
          {
            id: "global",
            label: "settings:rail.skills.sections.global.label",
            icon: "ph-globe",
            keywords: "settings:rail.skills.sections.global.keywords",
            help: "settings:rail.skills.sections.global.help",
          },
          {
            id: "perso",
            label: "settings:rail.skills.sections.perso.label",
            icon: "ph-user",
            keywords: "settings:rail.skills.sections.perso.keywords",
            help: "settings:rail.skills.sections.perso.help",
          },
        ],
      },
      {
        id: "memory",
        label: "settings:rail.memory.label",
        icon: "ph-brain",
        keywords: "settings:rail.memory.keywords",
      },
      {
        id: "compaction",
        label: "settings:rail.compaction.label",
        icon: "ph-arrows-in-line-horizontal",
        keywords: "settings:rail.compaction.keywords",
      },
    ],
  },
  {
    title: "settings:rail.groups.tools",
    entries: [
      {
        id: "sandbox",
        label: "settings:rail.sandbox.label",
        icon: "ph-cube",
        keywords: "settings:rail.sandbox.keywords",
      },
      {
        id: "secrets",
        label: "settings:rail.secrets.label",
        icon: "ph-vault",
        keywords: "settings:rail.secrets.keywords",
        former: "settings:rail.secrets.former",
        sections: [
          {
            id: "web",
            label: "settings:rail.secrets.sections.web.label",
            icon: "ph-vault",
            keywords: "settings:rail.secrets.sections.web.keywords",
            help: "settings:rail.secrets.sections.web.help",
          },
          {
            id: "git",
            label: "settings:rail.secrets.sections.git.label",
            icon: "ph-git-fork",
            keywords: "settings:rail.secrets.sections.git.keywords",
            help: "settings:rail.secrets.sections.git.help",
          },
          {
            id: "jetons",
            label: "settings:rail.secrets.sections.jetons.label",
            icon: "ph-key",
            keywords: "settings:rail.secrets.sections.jetons.keywords",
            help: "settings:rail.secrets.sections.jetons.help",
          },
        ],
      },
      {
        id: "approvals",
        label: "settings:rail.approvals.label",
        icon: "ph-shield-check",
        keywords: "settings:rail.approvals.keywords",
        beta: "approvals",
      },
      {
        id: "archives",
        label: "settings:rail.archives.label",
        icon: "ph-archive",
        keywords: "settings:rail.archives.keywords",
      },
    ],
  },
];

/** Legacy tab ids, with the tab and section they now lead to. */
export const LEGACY_TABS: Readonly<Record<string, { tab: string; section: string }>> = {
  connexions: { tab: "secrets", section: "jetons" },
  connectors: { tab: "secrets", section: "git" },
};

/** Rail entry by its id. */
export function railEntry(id: string): RailEntry | undefined {
  return RAIL_GROUPS.flatMap((g) => g.entries).find((e) => e.id === id);
}

/** Groups cut down to the entries whose label, former name, keywords or a section hold the query, in the interface language. */
export function filterRail(query: string, available: (id: BetaFeature) => boolean = () => true): RailGroup[] {
  const q = foldText(query.trim());
  const matches = (e: RailEntry): boolean =>
    !q ||
    foldText(
      `${t(e.label)} ${e.former ? t(e.former) : ""} ${t(e.keywords)} ${(e.sections ?? []).map((s) => `${t(s.label)} ${t(s.keywords)}`).join(" ")}`,
    ).includes(q);
  const res: RailGroup[] = [];
  for (const g of RAIL_GROUPS) {
    const entries = g.entries.filter((e) => (!e.beta || available(e.beta)) && matches(e));
    if (entries.length) res.push({ ...g, entries });
  }
  return res;
}
