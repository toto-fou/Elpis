// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/defaults.ts — value each setting has when nobody has chosen it, block by block as the server applies it. */
import { DEFAUTS_REGLAGES_AGENTS } from "@elpis/contracts";

import { ENGINE_DEFAULTS, FORM_DEFAULTS, welcomeScene } from "../config";
import { defaultRoutinesSettings } from "../routines";
import { DEFAULT_RIGHTS, defaultExecConfig, readPath, splitField } from "../state";
import type { BlockId } from "../state";
import type { Field } from "./setting";

const DEFAULTS: Readonly<Record<BlockId, unknown>> = {
  config: {
    ...FORM_DEFAULTS,
    welcome: { ...FORM_DEFAULTS.welcome, scene: welcomeScene({}) },
    llama: ENGINE_DEFAULTS,
  },
  compression: {
    enabled: true,
    threshold_pct: 0,
    threshold_tokens: 0,
    max_per_chat: 12,
    endpoint_url: "",
    endpoint_model: "",
    endpoint_timeout_sec: 120,
  },
  exec: defaultExecConfig(),
  agents: DEFAUTS_REGLAGES_AGENTS,
  routines: defaultRoutinesSettings(),
  audit: { retention_days: 365, forwarding_expected: false },
  rights: { everyone: DEFAULT_RIGHTS },
  accounts: {},
  prompts: {},
  engines: {},
  servers: {},
};

export function defaultOf(field: Field): unknown {
  const [store, path] = splitField(field);
  return readPath(DEFAULTS[store], path).value;
}
