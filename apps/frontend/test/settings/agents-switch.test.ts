// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/agents-switch.test.ts — sub-agents turned on or off before Settings was ever opened: a cancel or a failure gives the previous state back. */
import * as Vue from "vue";
import { expect, it } from "vitest";

import { createPersistence } from "../../src/features/settings/persistence";
import { createPreferences } from "../../src/features/settings/preferences";
import type { AppSettings, SettingsContext, VueApi } from "../../src/features/settings/types";
import { clientSurFetch, json, vider } from "../aides";

function mount(isUp: boolean) {
  const settings = Vue.ref({ agents_enabled: false } as unknown as AppSettings);
  const puts: unknown[] = [];
  let cancel: (() => void) | undefined;
  const ctx = {
    showToast: (_message: string, _type?: string, o?: { onAction?: () => void }) =>
      void (cancel = o?.onAction),
    http: clientSurFetch((_url, init) => {
      puts.push(JSON.parse(String(init?.body)));
      return Promise.resolve(isUp ? json({ ok: true }) : json({}, 500));
    }),
  } as unknown as SettingsContext;
  const vue = Vue as unknown as VueApi;
  const { persistAgentsEnabled } = createPreferences(
    vue,
    settings,
    ctx,
    createPersistence(vue, settings, ctx),
  );
  return { settings, puts, persistAgentsEnabled, cancel: () => cancel?.() };
}

it.each([true, false])("gives the state back (server up: %s)", async (isUp) => {
  const m = mount(isUp);
  m.settings.value.agents_enabled = true;
  await m.persistAgentsEnabled();
  if (isUp) m.cancel();
  await vider();
  expect(m.settings.value.agents_enabled).toBe(false);
  expect(m.puts.at(-1)).toEqual({ agents_enabled: !isUp });
});
