// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/network-profile.ts — name and description of the built-in network profile, read in the interface's language and saved as shipped; a text the administrator wrote stays as it is. */
import { t } from "../platform/i18n";

interface ProfileTexts {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
}

/** The shipped texts, then those a config.json saved before 0.4.19 holds. */
const NAMES: readonly string[] = ["Fully isolated", "Isolé total"];
const DESCRIPTIONS: readonly string[] = [
  "No network access. Highest security.",
  "Aucun accès réseau. Sécurité maximale.",
];

export function profileName(p: ProfileTexts): string {
  return p.id === "isolated" && NAMES.includes(p.name) ? t("settings:sandbox.isolated.name") : p.name;
}

/** An edited profile, with the translated texts it was opened with: the language may change while the form is open. */
type Edited<P> = P & { _shown?: { name?: string; description?: string } };

/** The profile as an editor shows it. */
export function readableProfile<P extends ProfileTexts>(p: P): Edited<P> {
  if (p.id !== "isolated") return p;
  const _shown: { name?: string; description?: string } = {};
  if (NAMES.includes(p.name)) _shown.name = profileName(p);
  if (DESCRIPTIONS.includes(p.description ?? ""))
    _shown.description = t("settings:sandbox.isolated.description");
  return Object.keys(_shown).length ? { ...p, ..._shown, _shown } : p;
}

/** The texts to save for an edited profile: the shipped ones when they were left as shown. */
export function storedTexts(p: Edited<ProfileTexts>): { name: string; description?: string | undefined } {
  return {
    name: p.name === p._shown?.name ? (NAMES[0] ?? p.name) : p.name,
    description:
      p._shown?.description !== undefined && p.description === p._shown.description
        ? DESCRIPTIONS[0]
        : p.description,
  };
}
