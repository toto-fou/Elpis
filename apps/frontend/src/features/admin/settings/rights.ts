// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/rights.ts — the rights as the console writes them: the icon and the words of each, what it can be given, its value in a few words. */
import { EVERY } from "@elpis/contracts";
import type { Right, RightsView } from "@elpis/contracts";

import { formatList } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { profileName } from "../../../utils/network-profile";

export type RightOptions = RightsView["options"];

interface Shown {
  readonly icon: string;
  readonly label: TextKey;
  readonly hint: TextKey;
  /** Where the name of what it is about goes without saying. */
  readonly short?: TextKey;
}
export const RIGHT_SHOWN: Readonly<Record<Right, Shown>> = {
  engines: { icon: "ph-cpu", label: "admin:rights.engines.name", hint: "admin:rights.engines.help" },
  manage_models: { icon: "ph-power", label: "admin:rights.loading.name", hint: "admin:rights.loading.help" },
  images: { icon: "ph-image", label: "admin:rights.images.name", hint: "admin:rights.images.help" },
  routines: {
    icon: "ph-clock-clockwise",
    label: "admin:rights.routines.name",
    hint: "admin:rights.routines.help",
  },
  network: {
    icon: "ph-share-network",
    label: "admin:rights.network.name",
    hint: "admin:rights.network.help",
    short: "admin:rights.network.short",
  },
  disk: {
    icon: "ph-hard-drive",
    label: "admin:rights.disk.name",
    hint: "admin:rights.disk.help",
    short: "admin:rights.disk.short",
  },
  machines: { icon: "ph-desktop", label: "admin:rights.machines.name", hint: "admin:rights.machines.help" },
  model_choice: {
    icon: "ph-list-dashes",
    label: "admin:rights.model_choice.name",
    hint: "admin:rights.model_choice.help",
  },
  own_keys: { icon: "ph-key", label: "admin:rights.own_keys.name", hint: "admin:rights.own_keys.help" },
  office: { icon: "ph-file-doc", label: "admin:rights.office.name", hint: "admin:rights.office.help" },
};

/** Where config.json holds what everyone gets; the database has the rest. */
export const RIGHT_KEYS: Partial<Record<Right, string>> = {
  images: "image.groups",
  routines: "routines.groups",
  disk: "app.sandbox_quota_mb",
  machines: "desktop.targets",
  own_keys: "llm.allowed_provider_types",
  office: "features.office_preview",
};

/** All and none of what a right names. */
const EXTREMES: Partial<Record<Right, readonly [all: TextKey, none: TextKey]>> = {
  engines: ["admin:rights.engines.all", "admin:rights.engines.none"],
  machines: ["admin:rights.machines.all", "admin:rights.machines.none"],
  own_keys: ["admin:rights.allowed", "admin:rights.refused"],
};
/** Usual sizes of a sandbox, in megabytes; 0: no limit. */
const DISKS: readonly number[] = [2048, 5120, 20_480, 0];

/** What a right can name, one by one. */
export function rightNames(right: Right, options: RightOptions): { value: string; text: string }[] {
  if (right === "engines") return options.engines.map(({ key, label }) => ({ value: key, text: label }));
  if (right === "machines") return options.machines.map((name) => ({ value: name, text: name }));
  if (right === "own_keys") return options.providers.map(({ type, label }) => ({ value: type, text: label }));
  return [];
}

/** Values a right is given whole; a size of its own is among them. */
export function rightValues(right: Right, options: RightOptions, present: unknown): readonly unknown[] {
  if (EXTREMES[right]) return [[EVERY], []];
  if (right === "network") return ["", ...options.networks.map(({ id }) => id)];
  if (right !== "disk") return [true, false];
  const sizes = DISKS.includes(present as number) ? DISKS : [...DISKS, present as number];
  return sizes.toSorted((a, b) => (a || Infinity) - (b || Infinity));
}

/** A value in a few words, that of a size aside; a network profile that is gone keeps its id. */
export function rightText(right: Right, value: unknown, options: RightOptions): string {
  if (typeof value === "boolean") return t(value ? "admin:rights.allowed" : "admin:rights.refused");
  if (!Array.isArray(value)) {
    const profile = options.networks.find(({ id }) => id === value);
    if (profile) return profileName(profile);
    return value ? t("admin:rights.network.gone", { id: String(value) }) : t("admin:rights.network.free");
  }
  const [all, none] = EXTREMES[right] ?? [];
  if (all && value.includes(EVERY)) return t(all);
  if (none && !value.length) return t(none);
  const names = new Map(rightNames(right, options).map((o) => [o.value, o.text]));
  return formatList(value.map((name: string) => names.get(name) ?? name));
}

/** Whether a value gives the right or takes it away; empty when it says something else. */
export function rightSign(right: Right, value: unknown): "ok" | "off" | "" {
  if (value === false || (Array.isArray(value) && !value.length)) return "off";
  return value === true || (right === "own_keys" && (value as string[]).includes(EVERY)) ? "ok" : "";
}
