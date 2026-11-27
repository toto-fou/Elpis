// SPDX-License-Identifier: MIT
/** apps/core/test/llm/characterization-engine-probes.test.ts — what the core reads from the replies of the engines (llama.cpp /props, /slots, /v1/models, /models/sse; vLLM; SGLang): each field with its forms and the outcome today. */
import "./environnement-fournisseurs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FauxServeur } from "./faux-serveur";
import { moteurFrais, urlLlama } from "./moteur-frais";
import type { Moteur } from "./moteur-frais";

type Row = [unknown, unknown];
type Cols = [unknown, unknown[]];

const SLOTS_HINT =
  "/slots non accessible — en mode router, vérifie que le modèle par défaut est chargeable, et que " +
  "llama-server n'a pas été lancé avec --no-slots.";

// prettier-ignore
const NCTX_COUNT_FORMS: Cols[] = [
  [4096, [4096, 4096, 4096, 4096]],
  [8192.9, [8192, 8192, 8192, 8192]],
  ["1024", [1024, 1024, 1024, 1024]],
  [" 2048 ", [2048, 2048, 2048, 2048]],
  ["1_024", [1024, 1024, 1024, 1024]],
  ["١٢٣", [123, 123, 123, 123]],
  ["12.5", [0, 0, 0, 0]],
  ["1e3", [0, 0, 0, 0]],
  ["abc", [0, 0, 0, 0]],
  ["", [0, 0, 99, 333]],
  [true, [1, 1, 1, 1]],
  [false, [0, 0, 99, 333]],
  [null, [0, 0, 99, 333]],
  [0, [0, 0, 99, 333]],
  [-5, [-5, -5, -5, -5]],
  [NaN, [0, 0, 0, 0]],
  [Infinity, [{ throws: "OverflowError" }, { throws: "OverflowError" }, { throws: "OverflowError" }, { throws: "OverflowError" }]],
  [1e+300, [1e+300, 1e+300, 1e+300, 1e+300]],
  [2147483648, [2147483648, 2147483648, 2147483648, 2147483648]],
  [1099511627776, [1099511627776, 1099511627776, 1099511627776, 1099511627776]],
  [[1], [0, 0, 0, 0]],
  [{}, [0, 0, 99, 333]],
  [[], [0, 0, 99, 333]],
  [{ a: 1 }, [0, 0, 0, 0]],
];

// prettier-ignore
const NCTX_ROOT_SHAPES: Row[] = [
  [null, 0],
  [undefined, 0],
  [[], 0],
  ["x", 0],
  [5, 0],
  [true, 0],
];

// prettier-ignore
const NCTX_GENERATION_SHAPES: Row[] = [
  [{ default_generation_settings: null, n_ctx: 512 }, 512],
  [{ default_generation_settings: false, n_ctx: 512 }, 512],
  [{ default_generation_settings: 0, n_ctx: 512 }, 512],
  [{ default_generation_settings: "", n_ctx: 512 }, 512],
  [{ default_generation_settings: [], n_ctx: 512 }, 512],
  [{ default_generation_settings: {}, n_ctx: 512 }, 512],
  [{ default_generation_settings: "x", n_ctx: 512 }, 0],
  [{ default_generation_settings: [1], n_ctx: 512 }, 0],
  [{ default_generation_settings: 5, n_ctx: 512 }, 0],
  [{ default_generation_settings: true, n_ctx: 512 }, 0],
  [{ default_generation_settings: { params: null }, n_ctx: 512 }, 512],
  [{ default_generation_settings: { params: "x" }, n_ctx: 512 }, 512],
  [{ default_generation_settings: { params: [] }, n_ctx: 512 }, 512],
  [{ default_generation_settings: { params: 7 }, n_ctx: 512 }, 512],
  [{ default_generation_settings: { params: { n_ctx: 7 } }, n_ctx: 512 }, 7],
];

// prettier-ignore
const NCTX_PROTO: Row[] = [
  [{ default_generation_settings: { ["__proto__"]: { n_ctx: 7 } } }, 0],
  [{ ["__proto__"]: { n_ctx: 7 } }, 0],
  [{ default_generation_settings: { n_ctx: 5, ["__proto__"]: { n_ctx: 7 } } }, 5],
  [{ constructor: { n_ctx: 7 }, n_ctx: 6 }, 6],
];

// prettier-ignore
const SLOTS_COUNT_FORMS: Cols[] = [
  [4096, [4096, 4096, 4096]],
  [8192.9, [8192, 8192, 8192]],
  ["1024", [1024, 1024, 1024]],
  [" 2048 ", [2048, 2048, 2048]],
  ["1_024", [1024, 1024, 1024]],
  ["١٢٣", [123, 123, 123]],
  ["12.5", [0, 6, 0]],
  ["1e3", [0, 6, 0]],
  ["abc", [0, 6, 0]],
  ["", [0, 6, 0]],
  [true, [1, 1, 1]],
  [false, [0, 6, 0]],
  [null, [0, 6, 0]],
  [0, [0, 6, 0]],
  [-5, [0, 6, 0]],
  [NaN, [0, 6, 0]],
  [Infinity, [{ throws: "OverflowError" }, { throws: "OverflowError" }, { throws: "OverflowError" }]],
  [1e+300, [1e+300, 1e+300, 1e+300]],
  [2147483648, [2147483648, 2147483648, 2147483648]],
  [1099511627776, [1099511627776, 1099511627776, 1099511627776]],
  [[1], [0, 6, 0]],
  [{}, [0, 6, 0]],
  [[], [0, 6, 0]],
  [{ a: 1 }, [0, 6, 0]],
];

// prettier-ignore
const SLOTS_ROOT_SHAPES: Row[] = [
  [null, 0],
  [undefined, 0],
  [[], 0],
  ["x", 0],
  [5, 0],
  [{}, 0],
  [{ role: "router", max_instances: 3 }, 3],
];

// prettier-ignore
const BUSY_FLAG_FORMS: Cols[] = [
  [true, [[1], [1]]],
  [false, [[], []]],
  [1, [[1], [1]]],
  [0, [[], []]],
  [2, [[1], [1]]],
  ["oui", [[1], [1]]],
  ["", [[], []]],
  ["x", [[1], [1]]],
  ["0", [[1], [1]]],
  ["false", [[1], [1]]],
  [null, [[], [1]]],
  [[], [[], []]],
  [[1], [[1], [1]]],
  [{}, [[], []]],
  [{ a: 1 }, [[1], [1]]],
  [NaN, [[1], [1]]],
];

// prettier-ignore
const BUSY_STATE_FORMS: Cols[] = [
  [1, [[1], [1]]],
  [0, [[], []]],
  [2, [[], []]],
  [true, [[1], [1]]],
  [false, [[], []]],
  ["processing", [[1], [1]]],
  ["PROCESSING", [[1], [1]]],
  ["Processing", [[], []]],
  ["idle", [[], []]],
  [null, [[], []]],
  [[1], [[], []]],
];

// prettier-ignore
const BUSY_IDS: Row[] = [
  [0, [0]],
  [1, [1]],
  ["6", [6]],
  [" 7 ", [7]],
  ["1_0", [10]],
  ["x", []],
  ["", []],
  [7.9, [7]],
  [-1, [-1]],
  [true, [1]],
  [false, [0]],
  [null, []],
  [NaN, []],
  [Infinity, { throws: "OverflowError" }],
  [1e+300, [1e+300]],
  [[1], []],
  [{}, []],
  ["12.5", []],
  [9007199254740992, [9007199254740992]],
];

// prettier-ignore
const BUSY_ENTRIES: Row[] = [
  [[], []],
  [[null], []],
  [["x"], []],
  [[5], []],
  [[[1]], []],
  [[{}], []],
  [[{ is_processing: true }], []],
  [[{ id: 0, is_processing: true }, "x", { id: 2, state: "processing" }, { id: 3 }], [0, 2]],
  [[{ id: 4, is_processing: true, ["__proto__"]: { id: 9 } }], [4]],
];

// prettier-ignore
const INFOS_LLAMA_BUILD: Row[] = [
  [{ build_info: "b10545-abc" }, { version: "b10545" }],
  [{ build_info: "b1" }, { version: "b1" }],
  [{ build_info: "custom" }, { version: "custom" }],
  [{ build_info: "  b99  " }, { version: "b99" }],
  [{ build_info: "" }, {}],
  [{ build_info: "   " }, {}],
  [{ build_info: 5 }, {}],
  [{ build_info: true }, {}],
  [{ build_info: null }, {}],
  [{ build_info: ["b10545"] }, { version: "b10545" }],
  [{ build_info: { v: 1 } }, {}],
];

// prettier-ignore
const INFOS_LLAMA_BODY: Row[] = [
  [null, {}],
  [[], {}],
  ["x", {}],
  [5, {}],
  [{}, {}],
  [{ total_slots: 4, default_generation_settings: { n_ctx: 8192 } }, { contexte: 8192, maxRequetes: 4 }],
  [{ total_slots: "x", n_ctx: "512" }, { contexte: 512 }],
  [{ max_instances: 2 }, { maxRequetes: 2 }],
];

// prettier-ignore
const INFOS_VLLM_VERSION: Row[] = [
  [{ version: "b10545-abc" }, { version: "b10545-abc" }],
  [{ version: "b1" }, { version: "b1" }],
  [{ version: "custom" }, { version: "custom" }],
  [{ version: "  b99  " }, { version: "b99" }],
  [{ version: "" }, {}],
  [{ version: "   " }, {}],
  [{ version: 5 }, {}],
  [{ version: true }, {}],
  [{ version: null }, {}],
  [{ version: ["b10545"] }, {}],
  [{ version: { v: 1 } }, {}],
  [{ version: 0.31 }, {}],
];

// prettier-ignore
const INFOS_SGLANG_COUNT_FORMS: Cols[] = [
  [4096, [4096, 4096, 4096]],
  [8192.9, [8192, 8192, 8192]],
  ["1024", [null, null, null]],
  [" 2048 ", [null, null, null]],
  ["1_024", [null, null, null]],
  ["١٢٣", [null, null, null]],
  ["12.5", [null, null, null]],
  ["1e3", [null, null, null]],
  ["abc", [null, null, null]],
  ["", [null, null, null]],
  [true, [null, null, null]],
  [false, [null, null, null]],
  [null, [null, null, null]],
  [0, [null, null, null]],
  [-5, [null, null, null]],
  [NaN, [null, null, null]],
  [Infinity, [null, null, null]],
  [1e+300, [1e+300, 1e+300, 1e+300]],
  [2147483648, [2147483648, 2147483648, 2147483648]],
  [1099511627776, [1099511627776, 1099511627776, 1099511627776]],
  [[1], [null, null, null]],
  [{}, [null, null, null]],
  [[], [null, null, null]],
  [{ a: 1 }, [null, null, null]],
  [undefined, [null, null, null]],
];

// prettier-ignore
const INFOS_SGLANG_FLAG_FORMS: Cols[] = [
  [true, [true, true]],
  [false, [false, false]],
  [1, [null, null]],
  [0, [null, null]],
  ["true", [null, null]],
  ["false", [null, null]],
  ["", [null, null]],
  [null, [null, null]],
  [[], [null, null]],
  [{}, [null, null]],
  [undefined, [null, null]],
];

// prettier-ignore
const INFOS_SGLANG_PARSER_FORMS: Cols[] = [
  ["qwen3", ["qwen3", "qwen3"]],
  ["  glm45 ", ["glm45", "glm45"]],
  ["", [null, null]],
  ["  ", [null, null]],
  [5, [null, null]],
  [true, [null, null]],
  [null, [null, null]],
  [[], [null, null]],
  [["x"], [null, null]],
  [{}, [null, null]],
  [undefined, [null, null]],
];

// prettier-ignore
const INFOS_SGLANG_BODY: Row[] = [
  [null, {}],
  [[], {}],
  ["x", {}],
  [5, {}],
  [{}, { parseurReflexion: null, parseurOutils: null }],
];

// prettier-ignore
const INFOS_GENERIC: Row[] = [
  [{ version: "1" }, {}],
  [null, {}],
];

// prettier-ignore
const INVENTORY_STATUS: Row[] = [
  [{ id: "a", status: "loaded" }, [["a", "loaded"]]],
  [{ id: "a", status: { value: "loaded" } }, [["a", "loaded"]]],
  [{ id: "a", status: { value: "unloaded", failed: true } }, [["a", "failed"]]],
  [{ id: "a", status: { value: "unloaded", failed: 0 } }, [["a", "unloaded"]]],
  [{ id: "a", status: { value: "unloaded", failed: 1 } }, [["a", "failed"]]],
  [{ id: "a", status: { value: "unloaded", failed: "yes" } }, [["a", "failed"]]],
  [{ id: "a", status: { value: "unloaded", failed: [1] } }, [["a", "failed"]]],
  [{ id: "a", status: { value: "loading", failed: true } }, [["a", "loading"]]],
  [{ id: "a", status: { value: 5 } }, [["a", "5"]]],
  [{ id: "a", status: { value: true } }, [["a", "True"]]],
  [{ id: "a", status: { value: ["x"] } }, [["a", "['x']"]]],
  [{ id: "a", status: { value: null } }, [["a", "unknown"]]],
  [{ id: "a", status: { value: "" } }, [["a", "unknown"]]],
  [{ id: "a", status: 5 }, [["a", "5"]]],
  [{ id: "a", status: true }, [["a", "True"]]],
  [{ id: "a", status: [] }, [["a", "unknown"]]],
  [{ id: "a", status: ["loaded"] }, [["a", "['loaded']"]]],
  [{ id: "a", status: {} }, [["a", "unknown"]]],
  [{ id: "a", status: null }, [["a", "unknown"]]],
  [{ id: "a" }, [["a", "unknown"]]],
  [{ id: "a", status: "" }, [["a", "unknown"]]],
];

// prettier-ignore
const INVENTORY_IDS: Row[] = [
  ["a", [["a", "loaded"]]],
  ["", []],
  [" ", [[" ", "loaded"]]],
  [0, []],
  [7, [["7", "loaded"]]],
  [7.5, [["7.5", "loaded"]]],
  [-1, [["-1", "loaded"]]],
  [NaN, [["nan", "loaded"]]],
  [Infinity, [["inf", "loaded"]]],
  [true, [["True", "loaded"]]],
  [false, []],
  [null, []],
  [[], []],
  [["a"], [["['a']", "loaded"]]],
  [{}, []],
  [{ a: 1 }, [["{'a': 1}", "loaded"]]],
  [undefined, []],
];

// prettier-ignore
const INVENTORY_BODY: Row[] = [
  [null, []],
  [undefined, []],
  [[], []],
  [[1], { throws: "AttributeError" }],
  ["x", { throws: "AttributeError" }],
  [5, { throws: "AttributeError" }],
  [true, { throws: "AttributeError" }],
  [{}, []],
  [{ data: null }, []],
  [{ data: "chaine" }, []],
  [{ data: 5 }, { throws: "TypeError" }],
  [{ data: {} }, []],
  [{ data: { a: 1 } }, []],
  [{ data: [] }, []],
  [{ data: [null, "z", 5, [1], { id: "ok", status: "loaded" }] }, [["ok", "loaded"]]],
  [{ data: [{ id: "p", ["__proto__"]: { status: "loaded" } }] }, [["p", "unknown"]]],
];

// prettier-ignore
const ANNOUNCED_LEN: Row[] = [
  [{ data: [{ id: "m", max_model_len: 4096 }] }, 4096],
  [{ data: [{ id: "m", max_model_len: 4096.7 }] }, 4096],
  [{ data: [{ id: "m", max_model_len: "4096" }] }, 0],
  [{ data: [{ id: "m", max_model_len: 0 }] }, 0],
  [{ data: [{ id: "m", max_model_len: -1 }] }, 0],
  [{ data: [{ id: "m", max_model_len: NaN }] }, 0],
  [{ data: [{ id: "m", max_model_len: Infinity }] }, 0],
  [{ data: [{ id: "m", max_model_len: 1e+300 }] }, 1e+300],
  [{ data: [{ id: "m", max_model_len: 2147483648 }] }, 2147483648],
  [{ data: [{ id: "m", max_model_len: true }] }, 0],
  [{ data: [{ id: "m", max_model_len: null }] }, 0],
  [{ data: [{ id: "m", max_model_len: [1] }] }, 0],
  [{ data: [{ id: "m" }] }, 0],
];

// prettier-ignore
const ANNOUNCED_BODY: Row[] = [
  [null, [0, 0]],
  [[], [0, 0]],
  ["x", [0, 0]],
  [{}, [0, 0]],
  [{ data: null }, [0, 0]],
  [{ data: "x" }, [0, 0]],
  [{ data: [] }, [0, 0]],
  [{ data: [null, "x", 5] }, [0, 0]],
  [{ data: [{ id: "a", max_model_len: 10 }, { id: "b", max_model_len: 20 }] }, [10, 10]],
  [{ data: [{ id: "a" }, { id: "b", max_model_len: 20 }] }, [20, 20]],
  [{ data: [{ id: "a", max_model_len: 10 }, { id: "b", root: "m", max_model_len: 20 }] }, [20, 10]],
  [{ data: [{ id: "m" }, { id: "b", max_model_len: 20 }] }, [20, 20]],
  [{ data: [{ id: 7, max_model_len: 10 }, { id: "b", max_model_len: 20 }] }, [10, 10]],
];

// prettier-ignore
const ANNOUNCED_MODEL_NAME: Row[] = [
  [{ b: { data: [{ id: "x", max_model_len: 1 }, { id: "m", max_model_len: 5, root: "r" }] }, n: "m" }, 5],
  [{ b: { data: [{ id: "x", max_model_len: 1 }, { id: "m", max_model_len: 5, root: "r" }] }, n: "r" }, 5],
  [{ b: { data: [{ id: "x", max_model_len: 1 }, { id: "m", max_model_len: 5, root: "r" }] }, n: "x" }, 1],
  [{ b: { data: [{ id: "x", max_model_len: 1 }, { id: "m", max_model_len: 5, root: "r" }] }, n: "" }, 1],
  [{ b: { data: [{ id: "x", max_model_len: 1 }, { id: "m", max_model_len: 5, root: "r" }] }, n: "other" }, 1],
];

// prettier-ignore
const DOWNLOAD_PARTS: Row[] = [
  [{ u: { done: 5, total: 10 } }, 0.5],
  [{ u: { done: "5", total: "10" } }, 0.5],
  [{ u: { done: 5.5, total: 10 } }, 0.5],
  [{ u: { done: null, total: 8 } }, 0],
  [{ u: { done: 1 } }, null],
  [{ u: { total: 4 } }, 0],
  [{ u: { done: true, total: 2 } }, 0.5],
  [{ u: { done: NaN, total: 4 } }, { throws: "ValueError" }],
  [{ u: { done: 1, total: Infinity } }, { throws: "OverflowError" }],
  [{ u: { done: "x", total: 4 } }, { throws: "ValueError" }],
  [{ u: { done: [1], total: 4 } }, { throws: "TypeError" }],
  [{ u: { done: -5, total: 10 } }, 0],
  [{ u: { done: 5, total: -10 } }, null],
  [{ u: "x" }, null],
  [{ u: 5 }, null],
  [{ u: null }, null],
  [{ u: [] }, null],
  [{ u: [1] }, null],
];

// prettier-ignore
const DOWNLOAD_BODY: Row[] = [
  [null, null],
  [undefined, null],
  [[], null],
  ["x", null],
  [5, null],
  [{}, null],
  [{ u: { done: 1, total: 2 }, v: "x", w: { done: 1, total: 2 } }, 0.5],
  [{ u: { done: 1, total: 4 }, v: { done: 3, total: 4 } }, 0.5],
];

// prettier-ignore
const DETECT_PROPS_BODY: Row[] = [
  [{}, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [[], { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  ["x", { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: null, max_instances: null, probe_error: "/props: 'str' object has no attribute 'get'", recommended_mode: "classic" }],
  [null, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [5, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: null, max_instances: null, probe_error: "/props: 'int' object has no attribute 'get'", recommended_mode: "classic" }],
  [true, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: null, max_instances: null, probe_error: "/props: 'bool' object has no attribute 'get'", recommended_mode: "classic" }],
  [[1], { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: null, max_instances: null, probe_error: "/props: 'list' object has no attribute 'get'", recommended_mode: "classic" }],
  [{ role: "router" }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  [{ role: "single-model", total_slots: 2 }, { probed: true, slots_endpoint: false, total_slots: 2, loaded_model: null, role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
];

// prettier-ignore
const DETECT_FIELD_FORMS: Cols[] = [
  [4, [4, 4, 4, 4]],
  ["4", ["4", "4", "4", "4"]],
  [4.5, [4.5, 4.5, 4.5, 4.5]],
  ["x", ["x", "x", "x", "x"]],
  [true, [true, true, true, true]],
  [false, [false, false, "single-model", null]],
  [null, [null, null, "single-model", null]],
  [0, [0, 0, "single-model", null]],
  [-1, [-1, -1, -1, -1]],
  ["", ["", "", "single-model", null]],
  [[1], [[1], [1], [1], [1]]],
  [{}, [{}, {}, "single-model", null]],
  [NaN, [null, null, "single-model", null]],
  [Infinity, [null, null, "single-model", null]],
  [1e+300, [1e+300, 1e+300, 1e+300, 1e+300]],
];

// prettier-ignore
const DETECT_MODEL_FORMS: Cols[] = [
  ["a", ["a", "a", "a"]],
  ["", [null, "", null]],
  [" ", [" ", " ", " "]],
  [5, [5, 5, "5"]],
  [true, [true, true, "True"]],
  [false, [null, false, null]],
  [null, [null, null, null]],
  [["x"], [["x"], ["x"], "['x']"]],
  [{}, [null, {}, null]],
  ["/m/n.gguf", ["/m/n.gguf", "/m/n.gguf", "n"]],
];

// prettier-ignore
const DETECT_MODEL_ORDER: Row[] = [
  [{ model_alias: "a", model: "b", default_generation_settings: { model: "c" }, model_path: "/d.gguf" }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "a", role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ model: "b", default_generation_settings: { model: "c" }, model_path: "/d.gguf" }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "b", role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ default_generation_settings: { model: "c" }, model_path: "/d.gguf" }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "c", role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ model_path: "/d.gguf" }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "d", role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ default_generation_settings: null }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "single-model", max_instances: null, probe_error: "/props: 'NoneType' object has no attribute 'get'", recommended_mode: "optimized" }],
  [{ default_generation_settings: "x", model: "b" }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "b", role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ default_generation_settings: [], model: "b" }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "b", role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ default_generation_settings: 0 }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "single-model", max_instances: null, probe_error: "/props: 'int' object has no attribute 'get'", recommended_mode: "optimized" }],
  [{ default_generation_settings: {} }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "single-model", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
];

// prettier-ignore
const DETECT_ROUTER_MODELS: Row[] = [
  [{ data: [{ id: "a", status: { value: "unloaded" } }, { id: "b", status: { value: "loaded" } }] }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "b", role: "router", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ data: [{ id: "a", status: "loaded" }] }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "a", role: "router", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ data: [{ status: { value: "loaded" } }, { id: "", status: { value: "loaded" } }, { id: 5, status: { value: "loaded" } }] }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "5", role: "router", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ data: [{ id: "a", status: { value: "loaded", failed: true } }] }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "a", role: "router", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ data: [{ id: "a", status: { value: ["loaded"] } }] }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  [{ data: [null, "x", [1], { id: "z", status: { value: "loaded" } }] }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: "z", role: "router", max_instances: null, probe_error: SLOTS_HINT, recommended_mode: "optimized" }],
  [{ data: "x" }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  [{ data: null }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  [{ data: {} }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  [{ data: 5 }, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  [{}, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  [[], { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  [null, { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
  ["x", { probed: true, slots_endpoint: false, total_slots: null, loaded_model: null, role: "router", max_instances: null, probe_error: null, recommended_mode: "optimized", slots_pending: true }],
];

// prettier-ignore
const ENGINE_CAPS_BODY: Row[] = [
  [{}, { known: false, build: 0, isRouter: false }],
  [[], { known: false, build: 0, isRouter: false }],
  ["x", { known: false, build: 0, isRouter: false }],
  [null, { known: false, build: 0, isRouter: false }],
  [5, { known: false, build: 0, isRouter: false }],
  [[1], { known: false, build: 0, isRouter: false }],
  [{ build_info: "b10545-abc" }, { known: true, build: 10545, isRouter: false }],
  [{ build_info: "b10545-abc", role: "router" }, { known: true, build: 10545, isRouter: true }],
  [{ build_info: "b10545-abc", role: "single-model" }, { known: true, build: 10545, isRouter: false }],
  [{ build_info: "b10545-abc", role: "Router" }, { known: true, build: 10545, isRouter: false }],
  [{ build_info: "b10545-abc", role: ["router"] }, { known: true, build: 10545, isRouter: false }],
  [{ build_info: "b10545-abc", role: 5 }, { known: true, build: 10545, isRouter: false }],
  [{ build_info: "b10545-abc", role: null }, { known: true, build: 10545, isRouter: false }],
  [{ build_info: "b10545-abc", role: "" }, { known: true, build: 10545, isRouter: false }],
  [{ build_info: "b0" }, { known: false, build: 0, isRouter: false }],
  [{ role: "router" }, { known: false, build: 0, isRouter: false }],
];

// prettier-ignore
const PROBE_MODEL_BODY: Row[] = [
  [null, { modeles: [], modele_servi: null }],
  [[], { modeles: [], modele_servi: null }],
  ["x", { modeles: [], modele_servi: null }],
  [5, { modeles: [], modele_servi: null }],
  [{}, { modeles: [], modele_servi: null }],
  [{ data: null }, { modeles: [], modele_servi: null }],
  [{ data: "x" }, { modeles: [], modele_servi: null }],
  [{ data: {} }, { modeles: [], modele_servi: null }],
  [{ data: [] }, { modeles: [], modele_servi: null }],
  [{ data: [null, "x", 5, [1], {}, { id: "a" }, { id: "b", max_model_len: 4096 }] }, { modeles: [{ id: "a", max_model_len: null }, { id: "b", max_model_len: 4096 }], modele_servi: "a" }],
  [{ data: [{ id: "", max_model_len: 5 }, { id: 0 }, { id: 7, max_model_len: 5 }, { id: true }, { id: ["a"] }, { id: " " }] }, { modeles: [{ id: "7", max_model_len: 5 }, { id: "True", max_model_len: null }, { id: "['a']", max_model_len: null }, { id: " ", max_model_len: null }], modele_servi: "7" }],
  [{ data: [{ id: "a", max_model_len: "4096" }, { id: "b", max_model_len: 4096.7 }, { id: "c", max_model_len: NaN }, { id: "d", max_model_len: 1e+300 }, { id: "e", max_model_len: -1 }, { id: "f", max_model_len: true }] }, { modeles: [{ id: "a", max_model_len: null }, { id: "b", max_model_len: 4096 }, { id: "c", max_model_len: null }, { id: "d", max_model_len: 1e+300 }, { id: "e", max_model_len: null }, { id: "f", max_model_len: null }], modele_servi: "a" }],
];

// prettier-ignore
const FETCH_MODELS_BODY: Row[] = [
  [null, { ok: true, status: 200, models: [], free: [] }],
  [[], { ok: true, status: 200, models: [], free: [] }],
  ["x", { ok: true, status: 200, models: [], free: [] }],
  [5, { ok: true, status: 200, models: [], free: [] }],
  [{}, { ok: true, status: 200, models: [], free: [] }],
  [{ data: null }, { ok: true, status: 200, models: [], free: [] }],
  [{ data: "x" }, { ok: true, status: 200, models: [], free: [] }],
  [{ data: {} }, { ok: true, status: 200, models: [], free: [] }],
  [{ data: [] }, { ok: true, status: 200, models: [], free: [] }],
  [{ data: [null, "x", 5, [1], {}, { id: "a" }, { id: "" }, { name: "n" }] }, { ok: true, status: 200, models: ["a"], free: [] }],
  [{ data: [{ id: 7 }, { id: 0 }, { id: true }, { id: ["a"] }, { id: { k: 1 } }, { id: 7.5 }] }, { ok: true, status: 200, models: [7, true, ["a"], { k: 1 }, 7.5], free: [] }],
  [{ data: { a: 1, b: 2 } }, { ok: true, status: 200, models: [], free: [] }],
];

// prettier-ignore
const WATCH_PROGRESS_VALUE: Row[] = [
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0.5 } } }, { result: true, progress: [["", 50, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 1 } } }, { result: true, progress: [["", 100, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0 } } }, { result: true, progress: [["", 0, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: true } } }, { result: true, progress: [["", 100, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: false } } }, { result: true, progress: [["", 0, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: "0.5" } } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: "50" } } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: null } } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: NaN } } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 2 } } }, { result: true, progress: [["", 200, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: -1 } } }, { result: true, progress: [["", -100, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: [1] } } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: {} } } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { stages: ["a"] } } }, { result: true, progress: [["", null, ["a"]]] }],
];

// prettier-ignore
const WATCH_STAGES: Row[] = [
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0.5, stages: ["a", "b"], current: "a" } } }, { result: true, progress: [["a", 50, ["a", "b"]]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0.5, stages: "ab", current: "a" } } }, { result: true, progress: [["a", 50, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0.5, stages: ["a", 1, null, true, ["z"]], current: "a" } } }, { result: true, progress: [["a", 50, ["a", "1", "None", "True", "['z']"]]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0.5, stages: null, current: "a" } } }, { result: true, progress: [["a", 50, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0.5, stages: {}, current: "a" } } }, { result: true, progress: [["a", 50, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0.5, stages: [], current: "a" } } }, { result: true, progress: [["a", 50, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: { value: 0.5, stages: 5, current: "a" } } }, { result: true, progress: [["a", 50, []]] }],
];

// prettier-ignore
const WATCH_STEP: Cols[] = [
  ["b", [{ result: true, progress: [["b", 10, []]] }, { result: true, progress: [["b", 10, []]] }]],
  ["", [{ result: true, progress: [["", 10, []]] }, { result: true, progress: [["", 10, []]] }]],
  [null, [{ result: true, progress: [["", 10, []]] }, { result: true, progress: [["", 10, []]] }]],
  [5, [{ result: true, progress: [["5", 10, []]] }, { result: true, progress: [["5", 10, []]] }]],
  [true, [{ result: true, progress: [["True", 10, []]] }, { result: true, progress: [["True", 10, []]] }]],
  [["x"], [{ result: true, progress: [["['x']", 10, []]] }, { result: true, progress: [["['x']", 10, []]] }]],
  [undefined, [{ result: true, progress: [["", 10, []]] }, { result: true, progress: [["", 10, []]] }]],
];

// prettier-ignore
const WATCH_PROGRESS_SHAPES: Row[] = [
  [{ model: "q", event: "status_change", data: { status: "loading", progress: null } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: "x" } }, { result: null, progress: [] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: [] } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: [1] } }, { result: null, progress: [] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: 5 } }, { result: null, progress: [] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: true } }, { result: null, progress: [] }],
  [{ model: "q", event: "status_change", data: { status: "loading", progress: {} } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "status_change", data: { status: "loading" } }, { result: true, progress: [["", null, []]] }],
];

// prettier-ignore
const WATCH_STATUS: Row[] = [
  [{ model: "q", event: "model_status", data: { status: "loaded" } }, { result: true, progress: [] }],
  [{ model: "q", event: "model_status", data: { status: "unloaded" } }, { result: false, progress: [] }],
  [{ model: "q", event: "model_status", data: { status: "failed" } }, { result: false, progress: [] }],
  [{ model: "q", event: "model_status", data: { status: "loading" } }, { result: true, progress: [["", null, []]] }],
  [{ model: "q", event: "model_status", data: { status: "" } }, { result: true, progress: [] }],
  [{ model: "q", event: "model_status", data: { status: "Loaded" } }, { result: true, progress: [] }],
  [{ model: "q", event: "model_status", data: { status: 5 } }, { result: true, progress: [] }],
  [{ model: "q", event: "model_status", data: { status: true } }, { result: true, progress: [] }],
  [{ model: "q", event: "model_status", data: { status: null } }, { result: true, progress: [] }],
  [{ model: "q", event: "model_status", data: { status: ["loaded"] } }, { result: true, progress: [] }],
];

// prettier-ignore
const WATCH_EVENT_SHAPES: Row[] = [
  [{ model: "q", event: "status_change", data: null }, { result: true, progress: [] }],
  [{ model: "q", event: "status_change", data: "x" }, { result: null, progress: [] }],
  [{ model: "q", event: "status_change", data: [] }, { result: true, progress: [] }],
  [{ model: "q", event: "status_change", data: [1] }, { result: null, progress: [] }],
  [{ model: "q", event: "status_change" }, { result: true, progress: [] }],
  [{ model: "q", data: { status: "failed" } }, { result: true, progress: [] }],
  [{ model: "q", event: "other", data: { status: "failed" } }, { result: true, progress: [] }],
  [{ model: "q", event: 5, data: { status: "failed" } }, { result: true, progress: [] }],
  [{ model: "other", event: "status_change", data: { status: "failed" } }, { result: true, progress: [] }],
  [{ model: 5, event: "status_change", data: { status: "failed" } }, { result: true, progress: [] }],
  [{ event: "status_change", data: { status: "failed" } }, { result: true, progress: [] }],
  [[], { result: true, progress: [] }],
  ["x", { result: true, progress: [] }],
  [5, { result: true, progress: [] }],
  [null, { result: true, progress: [] }],
  [{ model: "q", event: "download_progress", data: { progress: { u: { done: 1, total: 4 } } } }, { result: true, progress: [["download", 25, ["download"]]] }],
  [{ model: "q", event: "download_progress", data: { progress: "x" } }, { result: true, progress: [["download", null, ["download"]]] }],
  [{ model: "q", event: "download_progress", data: { progress: { u: { done: "x", total: 4 } } } }, { result: null, progress: [] }],
  [{ model: "q", event: "download_progress", data: null }, { result: true, progress: [["download", null, ["download"]]] }],
  [{ model: "q", event: "download_progress", data: [1] }, { result: null, progress: [] }],
];

/** The value, or `{ throws: name }`. */
async function outcome(fn: () => unknown): Promise<unknown> {
  try {
    return await fn();
  } catch (e) {
    return { throws: e instanceof Error ? e.name : String(e) };
  }
}

function label(input: unknown): string {
  return Number.isNaN(input) ? "NaN" : (JSON.stringify(input) ?? "undefined");
}

async function checkRows(rows: Row[], fn: (input: unknown) => unknown): Promise<void> {
  for (const [input, expected] of rows)
    expect(await outcome(() => fn(input)), label(input)).toEqual(expected);
}

async function checkCols(rows: Cols[], fns: ((input: unknown) => unknown)[]): Promise<void> {
  for (const [input, expected] of rows)
    for (const [i, fn] of fns.entries())
      expect(await outcome(() => fn(input)), `${label(input)} (column ${i})`).toEqual(expected[i]);
}

const EMPTY_INFOS = {
  version: null,
  contexte: null,
  capaciteKv: null,
  maxRequetes: null,
  metriquesActives: null,
  jetonsEnCacheActifs: null,
  parseurReflexion: undefined,
  parseurOutils: undefined,
};

/** The fields of an info report that differ from the empty report. */
function infosDiff(v: object): Record<string, unknown> {
  const reference: Record<string, unknown> = EMPTY_INFOS;
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== reference[k]));
}

let m: Moteur;
let s: FauxServeur;

beforeAll(async () => {
  s = await FauxServeur.demarrer();
  m = await moteurFrais(urlLlama(s.url));
});

afterAll(async () => {
  await m.fermer();
  await s.arreter();
});

describe("context size, slots and busy slots (llama.cpp /props and /slots)", () => {
  it("n_ctx: one column per place the value can sit", async () => {
    await checkCols(NCTX_COUNT_FORMS, [
      (v) => m.modeles.extractNCtx({ n_ctx: v }),
      (v) => m.modeles.extractNCtx({ default_generation_settings: { n_ctx: v } }),
      (v) => m.modeles.extractNCtx({ default_generation_settings: { params: { n_ctx: v } }, n_ctx: 99 }),
      (v) =>
        m.modeles.extractNCtx({
          default_generation_settings: { n_ctx: v, params: { n_ctx: 333 } },
          n_ctx: 99,
        }),
    ]);
  });

  it("n_ctx: shape of the reply and of default_generation_settings", async () => {
    const read = (p: unknown): number => m.modeles.extractNCtx(p);
    await checkRows(NCTX_ROOT_SHAPES, read);
    await checkRows(NCTX_GENERATION_SHAPES, read);
    await checkRows(NCTX_PROTO, read);
  });

  it("total_slots and max_instances", async () => {
    await checkCols(SLOTS_COUNT_FORMS, [
      (v) => m.modeles.extractSlots({ total_slots: v }),
      (v) => m.modeles.extractSlots({ total_slots: v, max_instances: 6 }),
      (v) => m.modeles.extractSlots({ max_instances: v }),
    ]);
    await checkRows(SLOTS_ROOT_SHAPES, (p) => m.modeles.extractSlots(p));
  });

  it("busy slots: is_processing, state, id and the entries of the list", async () => {
    const busy = (o: Record<string, unknown>): number[] => [...m.modeles.parseBusy([{ id: 1, ...o }])];
    await checkCols(BUSY_FLAG_FORMS, [
      (f) => busy({ is_processing: f }),
      (f) => busy({ is_processing: f, state: 1 }),
    ]);
    await checkCols(BUSY_STATE_FORMS, [
      (st) => busy({ state: st }),
      (st) => busy({ is_processing: null, state: st }),
    ]);
    await checkRows(BUSY_IDS, (id) => [...m.modeles.parseBusy([{ id, is_processing: true }])]);
    await checkRows(BUSY_ENTRIES, (l) => [...m.modeles.parseBusy(l as unknown[])]);
  });
});

describe("what an engine says about itself (lireInfos)", () => {
  it("llama.cpp, vLLM, SGLang and generic bodies", async () => {
    const sonde = await import("../../src/llm/sonde-moteur");
    const infos = (type: "llamacpp" | "vllm" | "sglang" | "generic") => (b: unknown) =>
      infosDiff(sonde.lireInfos(type, b));
    await checkRows(INFOS_LLAMA_BUILD, infos("llamacpp"));
    await checkRows(INFOS_LLAMA_BODY, infos("llamacpp"));
    await checkRows(INFOS_VLLM_VERSION, infos("vllm"));
    await checkRows(INFOS_SGLANG_BODY, infos("sglang"));
    await checkRows(INFOS_GENERIC, infos("generic"));
    const sglang = (key: string, pick: (r: ReturnType<typeof sonde.lireInfos>) => unknown) => (v: unknown) =>
      pick(sonde.lireInfos("sglang", v === undefined ? {} : { [key]: v }));
    await checkCols(INFOS_SGLANG_COUNT_FORMS, [
      sglang("context_length", (r) => r.contexte),
      sglang("max_total_num_tokens", (r) => r.capaciteKv),
      sglang("max_running_requests", (r) => r.maxRequetes),
    ]);
    await checkCols(INFOS_SGLANG_FLAG_FORMS, [
      sglang("enable_metrics", (r) => r.metriquesActives),
      sglang("enable_cache_report", (r) => r.jetonsEnCacheActifs),
    ]);
    await checkCols(INFOS_SGLANG_PARSER_FORMS, [
      sglang("reasoning_parser", (r) => r.parseurReflexion),
      sglang("tool_call_parser", (r) => r.parseurOutils),
    ]);
  });
});

describe("model lists (/v1/models) and downloads", () => {
  it("inventory of a router: id, status, failed flag", async () => {
    const statuses = (b: unknown): [string, string][] => [...m.inventaire.analyserInventaire(b)];
    await checkRows(INVENTORY_STATUS, (e) => statuses({ data: [e] }));
    await checkRows(INVENTORY_IDS, (id) =>
      statuses({ data: [id === undefined ? { status: "loaded" } : { id, status: "loaded" }] }),
    );
    await checkRows(INVENTORY_BODY, statuses);
  });

  it("announced context window (max_model_len)", async () => {
    await checkRows(ANNOUNCED_LEN, (b) => m.sante.contexteAnnonce(b, "m"));
    await checkRows(ANNOUNCED_BODY, (b) => [m.sante.contexteAnnonce(b, "m"), m.sante.contexteAnnonce(b)]);
    await checkRows(ANNOUNCED_MODEL_NAME, (i) => {
      const { b, n } = i as { b: unknown; n: string };
      return m.sante.contexteAnnonce(b, n);
    });
  });

  it("download progress", async () => {
    await checkRows(DOWNLOAD_PARTS, (p) => m.inventaire.downloadPct(p));
    await checkRows(DOWNLOAD_BODY, (p) => m.inventaire.downloadPct(p));
  });
});

describe("replies read over HTTP", () => {
  const json = (route: string, body: unknown): void => void s.json(route, body);

  function reset(): void {
    json("GET /health", { status: "ok" });
    json("GET /slots", []);
    s.route("GET /metrics", (_q, rep) => {
      rep.writeHead(404);
      rep.end();
    });
    json("GET /v1/models", { data: [] });
  }

  async function detect(props: unknown, models?: unknown): Promise<Record<string, unknown>> {
    reset();
    json("GET /props", props);
    if (models !== undefined) json("GET /v1/models", models);
    return m.capacites.detectLlamaCapabilities(2.0);
  }

  it("capabilities of the built-in server (detectLlamaCapabilities)", async () => {
    await checkRows(DETECT_PROPS_BODY, (p) => detect(p));
    await checkCols(DETECT_FIELD_FORMS, [
      async (v) => (await detect({ total_slots: v }))["total_slots"],
      async (v) => (await detect({ max_instances: v }))["max_instances"],
      async (v) => (await detect({ role: v }))["role"],
      async (v) => (await detect({ model_alias: v }))["loaded_model"],
    ]);
    await checkCols(DETECT_MODEL_FORMS, [
      async (v) => (await detect({ model: v }))["loaded_model"],
      async (v) => (await detect({ default_generation_settings: { model: v } }))["loaded_model"],
      async (v) => (await detect({ model_path: v }))["loaded_model"],
    ]);
    await checkRows(DETECT_MODEL_ORDER, (p) => detect(p));
    await checkRows(DETECT_ROUTER_MODELS, (b) => detect({ role: "router" }, b));
  });

  it("build and role of the engine (engineCaps)", async () => {
    await checkRows(ENGINE_CAPS_BODY, async (props) => {
      json("GET /props", props);
      const c = await m.caps.engineCaps("", { force: true });
      return { known: c.known, build: c.build, isRouter: c.isRouter };
    });
  });

  it("models listed by a probe report (sonderMoteur)", async () => {
    const sonde = await import("../../src/llm/sonde-moteur");
    await checkRows(PROBE_MODEL_BODY, async (models) => {
      reset();
      json("GET /props", {});
      json("GET /v1/models", models);
      m.caps.invalidate();
      sonde.oublierSondes();
      const r = await sonde.sonderMoteur(m.moteurs.builtinEngine());
      return { modeles: r.modeles, modele_servi: r.modele_servi };
    });
  });

  it("models of a connector (fetchModels)", async () => {
    await checkRows(FETCH_MODELS_BODY, async (body) => {
      json("GET /v1/models", body);
      const row = { id: 1, wire: "openai", provider_type: "generic", base_url: `${s.url}/v1`, api_key: "k" };
      return m.decouverte.fetchModels(row, { timeout: 2 });
    });
  });

  it("model loading events (watchLoad)", async () => {
    const watch = async (event: unknown): Promise<unknown> => {
      json("GET /props", { build_info: "b10545-abc", role: "router" });
      json("GET /v1/models", { data: [{ id: "q", status: { value: "unloaded" } }] });
      m.caps.invalidate();
      m.inventaire.invalidateStatuses();
      s.sse("GET /models/sse", [
        `data: ${JSON.stringify(event)}`,
        'data: {"model": "q", "event": "model_status", "data": {"status": "loaded"}}',
      ]);
      const progress: unknown[] = [];
      const result = await m.inventaire.watchLoad("q", "", (e, p, l) => void progress.push([e, p, l]), {
        timeoutS: 5,
      });
      return { result, progress };
    };
    const loading = (progress: unknown): unknown => ({
      model: "q",
      event: "status_change",
      data: { status: "loading", progress },
    });
    await checkRows(WATCH_PROGRESS_VALUE, watch);
    await checkRows(WATCH_STAGES, watch);
    await checkRows(WATCH_PROGRESS_SHAPES, watch);
    await checkRows(WATCH_STATUS, watch);
    await checkRows(WATCH_EVENT_SHAPES, watch);
    await checkCols(WATCH_STEP, [
      (v) => watch(loading(v === undefined ? { value: 0.1 } : { value: 0.1, current: v })),
      (v) => watch(loading(v === undefined ? { value: 0.1 } : { value: 0.1, stage: v })),
    ]);
  });
});
