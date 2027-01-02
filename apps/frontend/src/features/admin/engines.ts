// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/engines.ts — the LLM engines as the console edits them: the main one, kept in the settings, and those shared with the accounts; each is tried where its address is typed, says what it is, and is saved with its page. */
import {
  ADDRESS_ROLES,
  schemaReponseConnecteurCree,
  schemaReponseConnecteursPartages,
  schemaReponseSondeMoteur,
} from "@elpis/contracts";
import type {
  ConnecteurLlm,
  RapportMoteur,
  ReponseConnecteursPartages,
  ReponseSondeMoteur,
} from "@elpis/contracts";
import type { Ref } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { asString } from "../../utils/json-read";
import { failureText } from "./failure";
import { glued, tokens } from "./figures";
import { createFormList, NEW_ROW } from "./form-list";
import { pageReader } from "./load-tracking";
import type { Field } from "./settings";
import type { Settings } from "./settings/values";
import { KEPT_KEY, probed, splitField } from "./state";
import type { BaseAdmin, EngineForm, Names, Probe } from "./state";

const CONNECTORS = "/api/admin/llm/connectors";
export const MAIN_ENGINE = "main";

/** Where the values of an engine are edited. */
interface EngineFields {
  readonly address: Field;
  readonly model: Field;
  readonly key?: Field;
  readonly type?: Field;
  readonly name?: Field;
  readonly context?: Field;
  readonly models?: Field;
}
const MAIN: EngineFields = {
  address: "config:llama.url",
  model: "config:llama.model",
  key: "config:llama.api_key",
  type: "config:llama.engine",
};
/** Types of a server of one's own; the main engine has no other. */
export const LOCAL_TYPES: readonly string[] = ["llamacpp", "vllm", "sglang", "generic"];
/** The one compaction may have of its own: a model at an address, nothing more. */
const COMPACTION: EngineFields = {
  address: "compression:endpoint_url",
  model: "compression:endpoint_model",
};
const sharedFields = (id: string): EngineFields => ({
  address: `engines:${id}.base_url`,
  model: `engines:${id}.default_model`,
  key: `engines:${id}.api_key`,
  type: `engines:${id}.provider_type`,
  name: `engines:${id}.label`,
  context: `engines:${id}.context_window`,
  models: `engines:${id}.models_json`,
});
export const fieldsOf = (id: string): EngineFields => (id === MAIN_ENGINE ? MAIN : sharedFields(id));
/** The engine this field describes. */
function engineAt(field: Field): EngineFields | undefined {
  const [store, path] = splitField(field);
  if (store === "engines") return sharedFields(path.slice(0, path.indexOf(".")));
  return [MAIN, COMPACTION].find((f) => Object.values(f).includes(field));
}

const KEY_REASONS: Readonly<Record<NonNullable<ConnecteurLlm["key_error"]>, TextKey>> = {
  vault_unavailable: "admin:engines.key.vault_unavailable",
  undecryptable: "admin:engines.key.undecryptable",
  missing: "admin:engines.key.missing",
  legacy_unreadable: "admin:engines.key.legacy_unreadable",
  legacy_pending: "admin:engines.key.legacy_pending",
};

const formOf = (c: ConnecteurLlm): EngineForm => ({
  provider_type: c.provider_type,
  base_url: c.base_url,
  label: c.label,
  api_key: c.has_key ? KEPT_KEY : "",
  default_model: c.default_model,
  models_json: c.models_json,
  context_window: c.context_window,
});

/** A llama.cpp server with a single model answers whatever the name asked for. */
const servesOne = ({ type, models }: ReponseSondeMoteur): boolean =>
  type === "llamacpp" && models.length === 1;

/** What was found at an address, for the model the form asks for. */
function foundAt(reply: ReponseSondeMoteur, model: string): Probe {
  if (!reply.ok) return probed("down", reply.hint ?? reply.error ?? "");
  const { label, models, report } = reply;
  const [only, ...others] = models;
  const several = models.includes(model) ? model : t("admin:engines.models_served", { count: models.length });
  const served = others.length ? several : only;
  const context = report?.contexte && t("admin:engines.context", { value: glued(tokens(report.contexte)) });
  return probed(
    "ok",
    [label, served, context].filter(Boolean).join(" · "),
    report?.conseils.map((advice) => advice.message),
  );
}

/** What an engine announces besides its model. */
export function factsOf(r: RapportMoteur): string {
  const { max } = r.concurrence;
  return [
    r.version && t("admin:engines.facts.version", { value: r.version }),
    r.metriques && t("admin:engines.facts.metrics"),
    r.tokenisation && t("admin:engines.facts.exact_tokens"),
    r.jetons_en_cache && t("admin:engines.facts.cache"),
    max && t("admin:engines.facts.at_once", { count: max }),
    r.chargement && r.modeles.length > 1 && t("admin:engines.facts.on_demand"),
    r.parseur_reflexion && t("admin:engines.facts.thinking", { name: r.parseur_reflexion }),
    r.parseur_outils && t("admin:engines.facts.tools", { name: r.parseur_outils }),
  ]
    .filter(Boolean)
    .join(", ");
}
/** The addresses read on an engine and how each answered. */
export const addressesOf = (r: RapportMoteur): string =>
  r.adresses
    .map(({ role, chemin, statut }) => {
      const answer = statut
        ? t("admin:engines.http_status", { status: statut })
        : t("admin:engines.no_response");
      return `${t(ADDRESS_ROLES[role])} ${chemin} : ${answer}`;
    })
    .join("\n");

export function createEngines(
  b: BaseAdmin,
  { readField, writeField, savedValue, probes, probing }: Settings,
) {
  const { vue, ctx, e, http } = b;
  const { computed, ref } = vue;
  const { engineForms: forms } = e;

  const connectors: Ref<readonly ConnecteurLlm[]> = ref([]);
  const presets: Ref<ReponseConnecteursPartages["presets"]> = ref({});
  const text = (field: Field): string => asString(readField(field)).trim();

  /** In the order of the list: the main one, those shared, the one being added. */
  const engineIds = computed(() => [
    MAIN_ENGINE,
    ...connectors.value.map((c) => String(c.id)).filter((id) => forms.value[id]),
    ...(forms.value[NEW_ROW] ? [NEW_ROW] : []),
  ]);
  const connectorOf = (id: string): ConnecteurLlm | undefined =>
    connectors.value.find((c) => String(c.id) === id);
  const typeLabel = (type: string | undefined): string => presets.value[type ?? ""]?.label ?? type ?? "";
  function engineName(id: string): string {
    if (id === MAIN_ENGINE) return t("admin:engines.main");
    const form = forms.value[id];
    return form?.label?.trim() || typeLabel(form?.provider_type) || t("admin:engines.new");
  }
  const engineTypes = (id: string): { value: string; name: string }[] =>
    (id === MAIN_ENGINE ? LOCAL_TYPES : Object.keys(presets.value)).map((value) => ({
      value,
      name: typeLabel(value),
    }));
  /** Public providers, offered as an address is typed. */
  const knownProviders = computed(() =>
    Object.values(presets.value).flatMap((p) => (p.base_url ? [{ value: p.base_url, label: p.label }] : [])),
  );
  /** Why the key of an engine is unusable. */
  function engineKeyProblem(id: string): string {
    const reason = connectorOf(id)?.key_error;
    return reason && !forms.value[id]?.api_key ? t(KEY_REASONS[reason]) : "";
  }

  // ── Trying an engine ─────────────────────────────────────────────────────
  const engineReply = (id: string): ReponseSondeMoteur | undefined =>
    probes.value[fieldsOf(id).address]?.reply;

  /** The type an engine gives itself, among those its row can have. */
  const typeFound = (f: EngineFields, { recognized, type }: ReponseSondeMoteur): string | null =>
    !recognized ? null : f !== MAIN || LOCAL_TYPES.includes(type) ? type : "generic";
  /** Writes in the form what was found of an engine: the address it answers at, its type, and its model when it has a single one. */
  function adopt(f: EngineFields, reply: ReponseSondeMoteur): void {
    if (reply.address !== text(f.address)) writeField(f.address, reply.address);
    if (!f.type) return;
    const type = typeFound(f, reply);
    if (type) writeField(f.type, type);
    else if (reply.ok && text(f.address) !== savedValue(f.address) && text(f.type) === savedValue(f.type))
      // Another server, that does not say what it is: it is no longer taken for the one before it.
      writeField(f.type, "generic");
    const [only, ...others] = reply.models;
    if (only && !others.length && !servesOne(reply)) writeField(f.model, only);
  }

  /** `asked`: the administrator typed the address or pressed "Test"; a row that opens only reads. */
  async function ask(f: EngineFields, asked: boolean): Promise<void> {
    const address = text(f.address);
    if (!address) return;
    const tell = probing(f.address);
    tell({ ...probed("busy"), reply: probes.value[f.address]?.reply });
    const key = f.key && text(f.key);
    const [store, path] = splitField(f.address);
    const id = Number(path.slice(0, path.indexOf(".")));
    const body = {
      engine: f === MAIN ? "builtin" : store === "engines" && id ? `conn:${id}` : undefined,
      address,
      api_key: key === KEPT_KEY ? undefined : key,
      model: text(f.model),
      type: f.type && text(f.type),
      full: asked,
    };
    const r = await http.post("/api/admin/llm/probe", body, schemaReponseSondeMoteur);
    if (r.type !== "ok") {
      const refusal = failureText(r);
      tell(refusal === null ? undefined : probed("down", refusal));
      return;
    }
    // Typed on since: the address now there has its own attempt.
    const current = text(f.address) === address;
    if (asked && current) adopt(f, r.value);
    const found = foundAt(r.value, text(f.model));
    const type = typeFound(f, r.value);
    const notes =
      f.type && type && type !== text(f.type)
        ? [t("admin:engines.other_type", { name: typeLabel(text(f.type)) })]
        : [];
    const verdict = { ...found, notes: [...notes, ...found.notes], reply: r.value };
    tell(verdict);
    if (current) probing(f.address)(verdict);
  }

  const trying = new Set<Promise<void>>();
  function tryEngine(f: EngineFields, asked = true): Promise<void> {
    const attempt = ask(f, asked).finally(() => trying.delete(attempt));
    trying.add(attempt);
    return attempt;
  }
  const enginesTried = (): Promise<unknown> => Promise.all(trying);
  /** Tries every engine at once. */
  const testEngines = (): Promise<unknown> =>
    Promise.all(engineIds.value.map((id) => tryEngine(fieldsOf(id))));

  /** What tries the address of a field, when it is that of an engine. */
  function engineTest(field: Field): (() => Promise<unknown>) | undefined {
    const f = engineAt(field);
    return f?.address === field ? () => tryEngine(f) : undefined;
  }
  /** How the model of an engine is chosen. */
  function engineNames(field: Field) {
    const f = engineAt(field);
    if (f?.model !== field) return undefined;
    const probe = probes.value[f.address];
    const reply = probe?.reply;
    const source: Names = {
      busy: probe?.state === "busy",
      models: (reply?.models ?? []).map((id) => ({ id })),
      error: probe?.state === "down" ? probe.text : "",
    };
    return {
      source,
      fixed: !!reply && servesOne(reply),
      typed: false,
      placeholder: f === COMPACTION ? t("admin:settings.model_read") : "",
      reread: () => tryEngine(f, false),
    };
  }

  // ── List and rows ────────────────────────────────────────────────────────
  const list = createFormList(b, {
    block: "engines",
    forms,
    url: (id) => (id ? `${CONNECTORS}/${id}` : CONNECTORS),
    added: schemaReponseConnecteurCree.transform((reply) => String(reply.id)),
    body: (form) => ({
      ...form,
      provider_type: form.provider_type || "generic",
      api_key: form.api_key === KEPT_KEY ? undefined : form.api_key,
    }),
    lacking: (id) =>
      text(fieldsOf(id).address) ? "" : t("admin:engines.no_address", { name: engineName(id) }),
    load: () => loadEngines(),
    /** Tried the first time it is unfolded. */
    opening: (id) => {
      const f = fieldsOf(id);
      if (!probes.value[f.address]) void tryEngine(f, false);
    },
  });
  const loadEngines = pageReader(
    http,
    "loadEngines",
    CONNECTORS,
    schemaReponseConnecteursPartages,
    (reply) => {
      presets.value = reply.presets;
      connectors.value = reply.connectors;
      list.take(Object.fromEntries(reply.connectors.map((c) => [String(c.id), formOf(c)])));
    },
  );
  const removeEngine = (id: string): Promise<void> =>
    list.remove(
      id,
      () =>
        ctx.openConfirm(
          t("admin:engines.remove_title", { name: engineName(id) }),
          t("admin:engines.remove_body"),
          true,
          t("admin:engines.remove"),
        ),
      "admin:engines.remove_failed",
    );

  return {
    engineIds,
    openedEngine: list.opened,
    engineName,
    engineTypes,
    engineReply,
    engineKeyProblem,
    /** Turned off for every account. */
    engineOff: (id: string): boolean => connectorOf(id)?.enabled === false,
    knownProviders,
    engineTest,
    engineNames,
    testEngines,
    enginesTried,
    loadEngines,
    showEngine: list.show,
    addEngine: list.add,
    saveEngines: list.save,
    removeEngine,
    typeLabel,
  };
}
export type Engines = ReturnType<typeof createEngines>;
