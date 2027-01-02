// SPDX-License-Identifier: MIT
/** apps/core/src/llm/engine-probe.ts — an engine tried at the address being typed in the console: what it is, read on it rather than asked, the models it serves and what it can do. */
import { trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { ReponseSondeMoteur } from "@elpis/contracts";

import { journal } from "../journal";
import { exactHttpOrigin } from "../secrets";
import { PROVIDER_PRESETS } from "./connecteurs";
import { parseModelList } from "./engine-replies-schema";
import { getAdminClient } from "./llama-http";
import { BUILTIN_KEY, baseRoot, EngineRef, engineForTarget } from "./moteurs";
import { PROFILS } from "./profils";
import type { TypeMoteur } from "./profils";
import { connectionVerdict, fetchModels } from "./providers/decouverte";
import { lireInfos, sonderMoteur } from "./sonde-moteur";

const log = journal("engine-probe");
/** Engines that say what they are; the others only speak the common dialect. */
const RECOGNIZED = ["llamacpp", "sglang", "vllm"] as const satisfies readonly TypeMoteur[];
const READ_TIMEOUT_S = 4;

export interface TypedEngine {
  /** Main engine, connector by its id, or `null` for an engine not saved yet. */
  readonly saved: typeof BUILTIN_KEY | number | null;
  readonly address: string;
  readonly apiKey: string;
  readonly model: string;
  /** Type it goes by until it says another. */
  readonly type: string;
}

/** The provider this public address belongs to. */
function providerAt(address: string): string | undefined {
  const origin = exactHttpOrigin(address);
  const known = Object.entries(PROVIDER_PRESETS).find(
    ([, preset]) => preset.base_url && exactHttpOrigin(preset.base_url) === origin,
  );
  return known?.[0];
}

function engineOf({ saved, address, apiKey }: TypedEngine, type: string): EngineRef {
  const engine = engineForTarget({
    isDefault: false,
    apiKey,
    connectorId: typeof saved === "number" ? saved : null,
    baseUrl: address,
    providerType: type,
  });
  return saved === BUILTIN_KEY
    ? new EngineRef({
        key: BUILTIN_KEY,
        baseRoot: baseRoot(address),
        providerType: type,
        headers: engine.headers,
      })
    : engine;
}

/** What an engine says it is: the owner of its models, else the address it alone answers. */
async function ownType(engine: EngineRef): Promise<TypeMoteur | undefined> {
  const read = async (path: string | null): Promise<unknown> => {
    if (path === null) return null;
    try {
      const r = await getAdminClient().get(engine.url(path), {
        timeout: READ_TIMEOUT_S,
        headers: engine.headerDict(),
      });
      return r.statusCode === 200 ? r.json() : null;
    } catch (e) {
      log.debug(`${path} unreadable: ${String(e).slice(0, 120)}`);
      return null;
    }
  };
  const [first] = parseModelList(await read(PROFILS.generic.chemins.modeles)) ?? [];
  const owner = RECOGNIZED.find((type) => type === first?.owned_by);
  if (owner) return owner;
  const versions = await Promise.all(
    RECOGNIZED.map(async (type) => lireInfos(type, await read(PROFILS[type].chemins.version)).version),
  );
  return RECOGNIZED.find((_, i) => versions[i]);
}

/** The models listed at the address of this connector, or under the `/v1` it was typed without. */
async function modelsAt(row: Dict, typed: string): Promise<[listed: Dict, address: string]> {
  const listed = await fetchModels({ ...row, base_url: typed });
  if (listed["status"] !== 404) return [listed, typed];
  const completed = `${trimEndChars(typed, "/")}/v1`;
  const found = await fetchModels({ ...row, base_url: completed });
  return found["status"] === 404 ? [listed, typed] : [found, completed];
}

/** Tries an engine that may not be saved; `full` also asks it for one token, which tells whether it reports the tokens read from its cache. */
export async function probeEngine(typed: TypedEngine, full: boolean): Promise<ReponseSondeMoteur> {
  const { apiKey, model } = typed;
  const found = providerAt(typed.address) ?? (await ownType(engineOf(typed, "generic")));
  const type = found ?? (Object.hasOwn(PROVIDER_PRESETS, typed.type) ? typed.type : "generic");
  const { wire, label } = PROVIDER_PRESETS[type]!;
  const row = { provider_type: type, wire, api_key: apiKey, default_model: model };
  const [[listed, address], report] = await Promise.all([
    modelsAt(row, typed.address),
    wire === "openai" ? sonderMoteur(engineOf(typed, type), { generation: full, modele: model }) : undefined,
  ]);
  return {
    ...connectionVerdict(listed),
    address,
    type,
    label: report && type in PROFILS ? report.libelle : label,
    recognized: found !== undefined,
    models: listed["models"] as string[],
    report: report ?? null,
  };
}
