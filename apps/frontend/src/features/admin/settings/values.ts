// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/values.ts — values of the settings: read and written in the edited blocks, compared with the saved ones and with the defaults. */
import type { Right } from "@elpis/contracts";
import { computed, shallowRef } from "vue";

import { documentOf, readPath, splitField, writePath } from "../state";
import type { BaseAdmin, BlockId, Probe } from "../state";
import { defaultOf } from "./defaults";
import { PAGE_OF, SETTINGS } from "./index";
import { rightOfAll } from "./users";
import { chosen, optionsOf, problemOf, valueText } from "./setting";
import type { Field, Lists, Option, Read, Setting } from "./setting";

export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Kinds whose row offers the way back to the default. */
const RESTORED: ReadonlySet<Setting["kind"]> = new Set(["number", "choice", "switch", "chips"]);

export function createSettings(b: BaseAdmin, lists: Lists) {
  const { e } = b;

  const readField: Read = (field) => {
    const [store, path] = splitField(field);
    return readPath(documentOf(e, store), path).value;
  };
  function writeField(field: Field, value: unknown): void {
    const [store, path] = splitField(field);
    const target = documentOf(e, store);
    if (target) writePath(target, path, value);
  }
  function writeSetting(s: Setting, value: unknown): void {
    writeField(s.field, value);
    for (const [field, follow] of Object.entries(s.along ?? {})) writeField(field as Field, follow?.(value));
  }

  interface Tried {
    readonly field: Field;
    readonly address: unknown;
    readonly probe: Probe | undefined;
  }
  const verdicts = shallowRef<readonly Tried[]>([]);
  /** What was found at the addresses of the form: typed over or cancelled, each shows the verdict it was given itself. */
  const probes = computed<Readonly<Record<string, Probe | undefined>>>(() =>
    Object.fromEntries(
      verdicts.value.filter((v) => v.address === readField(v.field)).map((v) => [v.field, v.probe]),
    ),
  );
  /** Tells what becomes of the address a field now holds, whatever is typed there since. */
  function probing(field: Field): (probe: Probe | undefined) => void {
    const address = readField(field);
    return (probe) => {
      const others = verdicts.value.filter((v) => v.field !== field || v.address !== address);
      verdicts.value = [...others, { field, address, probe }];
    };
  }

  /** The blocks as the server keeps them. */
  const saved = computed(
    () =>
      new Map(
        Object.entries(e.adminPristine.value).map(([id, text]) => [
          id as BlockId,
          text === null ? undefined : (JSON.parse(text) as unknown),
        ]),
      ),
  );
  const savedBlock = (id: BlockId): unknown => saved.value.get(id);
  function savedValue(field: Field): unknown {
    const [store, path] = splitField(field);
    return readPath(saved.value.get(store), path).value;
  }
  /** Kept at another value than its default: decided on what is saved, so that no row moves while it is edited. */
  function settingRaised(s: Setting): boolean {
    const kept = savedValue(s.field);
    return kept !== undefined && !same(kept, defaultOf(s.field));
  }

  const settingShown = (s: Setting): boolean => s.when?.(readField) ?? true;
  const settingText = (s: Setting, value: unknown): string => valueText(s, value, readField, lists);
  const rightSaid = (right: Right, value: unknown): string => settingText(rightOfAll(right), value);
  const settingUsual = (s: Setting): string => settingText(s, defaultOf(s.field));
  const settingEdited = (s: Setting): boolean => !same(readField(s.field), defaultOf(s.field));
  /** Text of the default a row offers to go back to, `""` when the value is already it. */
  const settingDefault = (s: Setting): string =>
    RESTORED.has(s.kind) && settingEdited(s) ? settingUsual(s) : "";
  const restoreSetting = (s: Setting): void => writeSetting(s, defaultOf(s.field));
  const settingProblem = (s: Setting): string => problemOf(s, readField);
  const settingOptions = (s: Setting): readonly Option[] => optionsOf(s, readField, lists);

  /** Turns one option of a setting on or off; the options keep the order of the list, so that a choice undone is no change. */
  function toggleOption(s: Setting & { kind: "chips" }, value: string | number): void {
    const kept = new Set(chosen(readField(s.field)));
    if (!kept.delete(value)) kept.add(value);
    if (s.least && !kept.size) return;
    const known = settingOptions(s).map((o) => o.value);
    const next = [...known.filter((v) => kept.has(v)), ...[...kept].filter((v) => !known.includes(v))];
    writeSetting(s, s.joined ? next.join(",") : next);
  }

  /** Changed settings of a page whose value cannot be saved as it is. */
  const refusedSettings = (page: string): Setting[] =>
    (SETTINGS[page] ?? []).filter(
      (s) => settingShown(s) && settingProblem(s) && !same(readField(s.field), savedValue(s.field)),
    );

  /** Settings kept at another value than their default, each with the page that shows it. */
  const changedSettings = computed(() =>
    [...PAGE_OF]
      .filter(([s]) => defaultOf(s.field) !== undefined && settingShown(s) && settingRaised(s))
      .map(([setting, page]) => ({ page, setting })),
  );

  return {
    lists,
    changedSettings,
    readField,
    writeField,
    writeSetting,
    probes,
    probing,
    savedBlock,
    savedValue,
    settingRaised,
    settingShown,
    settingText,
    rightSaid,
    settingUsual,
    settingEdited,
    settingDefault,
    restoreSetting,
    settingProblem,
    settingOptions,
    toggleOption,
    refusedSettings,
  };
}
export type Settings = ReturnType<typeof createSettings>;
