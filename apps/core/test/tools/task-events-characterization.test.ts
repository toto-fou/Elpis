// SPDX-License-Identifier: MIT
/** apps/core/test/tools/task-events-characterization.test.ts — pins what the events of a sub-agent run do to its record and to the interface. A `*_CHANGED` table holds the rows the typed readers read differently from the recorded form, each under the reason. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { SuiviOutils } from "../../src/tools/builtin/task/bilan";
import type { RunEnfant } from "../../src/tools/builtin/task/enfant";
import { consoFinale, preview, surEvenementEnfant } from "../../src/tools/builtin/task/evenements";

type Dict = Record<string, unknown>;
type Row = [string, unknown, unknown];

function outcome(f: () => unknown): unknown {
  try {
    return { v: f() };
  } catch (e) {
    return { e: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 120) : String(e) };
  }
}

function jsonable(v: unknown): unknown {
  return JSON.parse(
    JSON.stringify(v, (_k, x: unknown) =>
      typeof x === "number" && !Number.isFinite(x) ? { $num: String(x) } : x,
    ),
  );
}

/** A run with the fields the event handlers touch; the events it relays are collected. */
function stubRun(readOnly: boolean): { r: Dict; sent: Dict[] } {
  const sent: Dict[] = [];
  const r: Dict = {
    childId: "c1",
    agentType: "general",
    callId: "k1",
    pas: 0,
    appelsVus: 0,
    iters: { n: 0, max: 9 },
    tok: { v: 0, reel: false },
    conso: { entree: 0, sortie: 0, cache: 0, reflexion: 0, aJour: false },
    suivi: new SuiviOutils(),
    transcript: [],
    recents: [],
    chat: [],
    tampon: "",
    dernierTexte: "",
    debutsAppels: new Map(),
    navigateurUtilise: false,
    boite: [],
    t0: 0,
    points: { resultats: 0, dernierMs: 0, minuterie: null, enAttente: null, clos: true },
    sa: { read_only: readOnly },
    t: { compte: { enCours: new Map<string, number>() } },
    relais: async (e: Dict) => {
      sent.push(e);
    },
  };
  return { r, sent };
}

function snapshot(r: Dict): Dict {
  const suivi = r["suivi"] as { appels: number; erreurs: number };
  const enCours = ((r["t"] as Dict)["compte"] as Dict)["enCours"] as Map<string, number>;
  return {
    pas: r["pas"],
    appelsVus: r["appelsVus"],
    iters: r["iters"],
    tok: r["tok"],
    conso: r["conso"],
    tampon: r["tampon"],
    transcript: r["transcript"],
    recents: r["recents"],
    chat: r["chat"],
    debuts: [...(r["debutsAppels"] as Map<string, string>)],
    pw: r["navigateurUtilise"],
    enCours: [...enCours],
    suiviAppels: suivi.appels,
    suiviErreurs: suivi.erreurs,
  };
}

// events of a child run, in order: label, events, error, record and relayed events
// prettier-ignore
const EVENTS: Row[] = [
  ["kv_cache used", [{"type": "kv_cache", "used": 1234, "total": 4000, "pct": 30}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 1234, "reel": true}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "status": "tick", "tokens": 1234, "input_tokens": 0, "output_tokens": 0, "cache_tokens": 0, "think_tokens": 0}]}],
  ["kv_cache used zero", [{"type": "kv_cache", "used": 0}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["kv_cache used text",[{"type":"kv_cache","used":"77"}],{"err":null,"state":{"pas":0,"appelsVus":0,"iters":{"n":0,"max":9},"tok":{"v":0,"reel":false},"conso":{"entree":0,"sortie":0,"cache":0,"reflexion":0,"aJour":false},"tampon":"","transcript":[],"recents":[],"chat":[],"debuts":[],"pw":false,"enCours":[],"suiviAppels":0,"suiviErreurs":0},"sent":[]}],
  ["kv_cache used float", [{"type": "kv_cache", "used": 77.9}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 77, "reel": true}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "status": "tick", "tokens": 77, "input_tokens": 0, "output_tokens": 0, "cache_tokens": 0, "think_tokens": 0}]}],
  ["kv_cache used negative", [{"type": "kv_cache", "used": -5}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["iteration real", [{"type": "iteration", "n": 2, "max": 8, "tokens_used": 500, "context_tokens": 300}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 2, "max": 8}, "tok": {"v": 300, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [["c1", 500]], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "status": "tick", "tokens": 300, "input_tokens": 0, "output_tokens": 0, "cache_tokens": 0, "think_tokens": 0}]}],
  ["iteration text numbers",[{"type":"iteration","n":"3","max":"9","tokens_used":"40","context_tokens":"10"}],{"err":null,"state":{"pas":0,"appelsVus":0,"iters":{"n":0,"max":9},"tok":{"v":0,"reel":false},"conso":{"entree":0,"sortie":0,"cache":0,"reflexion":0,"aJour":false},"tampon":"","transcript":[],"recents":[],"chat":[],"debuts":[],"pw":false,"enCours":[],"suiviAppels":0,"suiviErreurs":0},"sent":[]}],
  ["iteration floats", [{"type": "iteration", "n": 2.9, "max": 8.2, "tokens_used": 500.5, "context_tokens": 300.7}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 2, "max": 8}, "tok": {"v": 300, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [["c1", 500]], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "status": "tick", "tokens": 300, "input_tokens": 0, "output_tokens": 0, "cache_tokens": 0, "think_tokens": 0}]}],
  ["iteration nulls", [{"type": "iteration", "n": null, "max": null, "tokens_used": null, "context_tokens": null}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["iteration absent", [{"type": "iteration"}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["iteration lower tokens", [{"type": "iteration", "tokens_used": 900}, {"type": "iteration", "tokens_used": 100}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [["c1", 900]], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["iteration context after real kv", [{"type": "kv_cache", "used": 10}, {"type": "iteration", "context_tokens": 55}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 10, "reel": true}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "status": "tick", "tokens": 10, "input_tokens": 0, "output_tokens": 0, "cache_tokens": 0, "think_tokens": 0}]}],
  ["content tokens", [{"type": "content_token", "text": "a"}, {"type": "content_token", "text": "b"}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "ab", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["content token null", [{"type": "content_token", "text": null}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["content token empty", [{"type": "content_token", "text": ""}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["call real", [{"type": "tool_call", "name": "read_file", "args": {"path": "a"}, "call_id": "id1"}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "read_file", "call_id": "id1", "args_preview": "{\"path\":\"a\"}", "status": "running"}], "recents": [{"tool": "read_file", "call_id": "id1", "args": "{\"path\":\"a\"}", "status": "running"}], "chat": [{"tool": "read_file", "call_id": "id1", "args_preview": "{\"path\":\"a\"}", "status": "running", "result_preview": ""}], "debuts": [["id1", "read_file"]], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "read_file", "args_preview": "{\"path\":\"a\"}", "tokens": 0, "status": "running"}]}],
  ["call args text", [{"type": "tool_call", "name": "execute_shell", "args": "{\"cmd\": \"ls\"}", "call_id": "id2"}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "execute_shell", "call_id": "id2", "args_preview": "{\"cmd\": \"ls\"}", "status": "running"}], "recents": [{"tool": "execute_shell", "call_id": "id2", "args": "{\"cmd\": \"ls\"}", "status": "running"}], "chat": [{"tool": "execute_shell", "call_id": "id2", "args_preview": "{\"cmd\": \"ls\"}", "status": "running", "result_preview": ""}], "debuts": [["id2", "execute_shell"]], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "execute_shell", "args_preview": "{\"cmd\": \"ls\"}", "tokens": 0, "status": "running"}]}],
  ["call no id", [{"type": "tool_call", "name": "x", "args": {}}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "x", "call_id": null, "args_preview": "{}", "status": "running"}], "recents": [{"tool": "x", "call_id": null, "args": "{}", "status": "running"}], "chat": [{"tool": "x", "call_id": null, "args_preview": "{}", "status": "running", "result_preview": ""}], "debuts": [["x", "x"]], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "args_preview": "{}", "tokens": 0, "status": "running"}]}],
  ["call id number", [{"type": "tool_call", "name": "x", "args": {}, "call_id": 7}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "x", "call_id": 7, "args_preview": "{}", "status": "running"}], "recents": [{"tool": "x", "call_id": 7, "args": "{}", "status": "running"}], "chat": [{"tool": "x", "call_id": 7, "args_preview": "{}", "status": "running", "result_preview": ""}], "debuts": [["7", "x"]], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "args_preview": "{}", "tokens": 0, "status": "running"}]}],
  ["call name pw", [{"type": "tool_call", "name": "pw_click", "args": {}, "call_id": "p"}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "pw_click", "call_id": "p", "args_preview": "{}", "status": "running"}], "recents": [{"tool": "pw_click", "call_id": "p", "args": "{}", "status": "running"}], "chat": [{"tool": "pw_click", "call_id": "p", "args_preview": "{}", "status": "running", "result_preview": ""}], "debuts": [["p", "pw_click"]], "pw": true, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "pw_click", "args_preview": "{}", "tokens": 0, "status": "running"}]}],
  ["call name missing", [{"type": "tool_call", "args": {}, "call_id": "q"}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": null, "call_id": "q", "args_preview": "{}", "status": "running"}], "recents": [{"tool": null, "call_id": "q", "args": "{}", "status": "running"}], "chat": [{"tool": null, "call_id": "q", "args_preview": "{}", "status": "running", "result_preview": ""}], "debuts": [["q", ""]], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": null, "args_preview": "{}", "tokens": 0, "status": "running"}]}],
  ["call secret args", [{"type": "tool_call", "name": "x", "args": {"token": "sk-abcdefghijklmnopqrstuvwxyz123456"}, "call_id": "s"}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "x", "call_id": "s", "args_preview": "{\"token\":\"****\"}", "status": "running"}], "recents": [{"tool": "x", "call_id": "s", "args": "{\"token\":\"****\"}", "status": "running"}], "chat": [{"tool": "x", "call_id": "s", "args_preview": "{\"token\":\"****\"}", "status": "running", "result_preview": ""}], "debuts": [["s", "x"]], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "args_preview": "{\"token\":\"****\"}", "tokens": 0, "status": "running"}]}],
  ["call then result done", [{"type": "tool_call", "name": "x", "args": {}, "call_id": "a"}, {"type": "tool_result", "name": "x", "call_id": "a", "result": "{\"ok\": true}"}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "x", "call_id": "a", "args_preview": "{}", "status": "done"}], "recents": [{"tool": "x", "call_id": "a", "args": "{}", "status": "ok"}], "chat": [{"tool": "x", "call_id": "a", "args_preview": "{}", "status": "done", "result_preview": "{\"ok\": true}"}], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "args_preview": "{}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "tokens": 0, "status": "done", "result_preview": "{\"ok\": true}"}]}],
  ["call then result error", [{"type": "tool_call", "name": "x", "args": {}, "call_id": "a"}, {"type": "tool_result", "name": "x", "call_id": "a", "result": "{\"ok\": false, \"error\": \"no\"}"}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "x", "call_id": "a", "args_preview": "{}", "status": "error"}], "recents": [{"tool": "x", "call_id": "a", "args": "{}", "status": "error"}], "chat": [{"tool": "x", "call_id": "a", "args_preview": "{}", "status": "error", "result_preview": "{\"ok\": false, \"error\": \"no\"}"}], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 1}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "args_preview": "{}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "tokens": 0, "status": "error", "result_preview": "{\"ok\": false, \"error\": \"no\"}"}]}],
  ["result files", [{"type": "tool_call", "name": "write_file", "args": {}, "call_id": "w"}, {"type": "tool_result", "name": "write_file", "call_id": "w", "result": "{}", "files": [{"path": "a"}]}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "write_file", "call_id": "w", "args_preview": "{}", "status": "done"}], "recents": [{"tool": "write_file", "call_id": "w", "args": "{}", "status": "ok"}], "chat": [{"tool": "write_file", "call_id": "w", "args_preview": "{}", "status": "done", "result_preview": "{}"}], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "write_file", "args_preview": "{}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "write_file", "tokens": 0, "status": "done", "result_preview": "{}", "files": [{"path": "a"}]}]}],
  ["result files (read-only)", [{"type": "tool_call", "name": "write_file", "args": {}, "call_id": "w"}, {"type": "tool_result", "name": "write_file", "call_id": "w", "result": "{}", "files": [{"path": "a"}]}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "write_file", "call_id": "w", "args_preview": "{}", "status": "done"}], "recents": [{"tool": "write_file", "call_id": "w", "args": "{}", "status": "ok"}], "chat": [{"tool": "write_file", "call_id": "w", "args_preview": "{}", "status": "done", "result_preview": "{}"}], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "write_file", "args_preview": "{}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "write_file", "tokens": 0, "status": "done", "result_preview": "{}", "files": [{"path": "a"}]}]}],
  ["result files not list", [{"type": "tool_result", "name": "write_file", "call_id": "w", "result": "{}", "files": "a"}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 0, "tool": "write_file", "tokens": 0, "status": "done", "result_preview": "{}"}]}],
  ["result files not list (read-only)", [{"type": "tool_result", "name": "write_file", "call_id": "w", "result": "{}", "files": "a"}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 0, "tool": "write_file", "tokens": 0, "status": "done", "result_preview": "{}"}]}],
  ["result no id match by name", [{"type": "tool_call", "name": "x", "args": {}}, {"type": "tool_result", "name": "x", "result": "ok"}], {"err": null, "state": {"pas": 1, "appelsVus": 1, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "x", "call_id": null, "args_preview": "{}", "status": "done"}], "recents": [{"tool": "x", "call_id": null, "args": "{}", "status": "ok"}], "chat": [{"tool": "x", "call_id": null, "args_preview": "{}", "status": "done", "result_preview": "ok"}], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 1, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "args_preview": "{}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "x", "tokens": 0, "status": "done", "result_preview": "ok"}]}],
  ["result result absent", [{"type": "tool_result", "name": "x", "call_id": "r"}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 0, "tool": "x", "tokens": 0, "status": "done", "result_preview": "null"}]}],
  ["result name missing", [{"type": "tool_result", "call_id": "r", "result": "x"}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 0, "tool": null, "tokens": 0, "status": "done", "result_preview": "x"}]}],
  ["unknown type", [{"type": "mode", "text": "x"}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["type missing", [{"text": "x"}], {"err": null, "state": {"pas": 0, "appelsVus": 0, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [], "recents": [], "chat": [], "debuts": [], "pw": false, "enCours": [], "suiviAppels": 0, "suiviErreurs": 0}, "sent": []}],
  ["many calls", [{"type": "tool_call", "name": "t0", "args": {"i": 0}, "call_id": "c0"}, {"type": "tool_call", "name": "t1", "args": {"i": 1}, "call_id": "c1"}, {"type": "tool_call", "name": "t2", "args": {"i": 2}, "call_id": "c2"}, {"type": "tool_call", "name": "t3", "args": {"i": 3}, "call_id": "c3"}, {"type": "tool_call", "name": "t4", "args": {"i": 4}, "call_id": "c4"}, {"type": "tool_call", "name": "t5", "args": {"i": 5}, "call_id": "c5"}, {"type": "tool_call", "name": "t6", "args": {"i": 6}, "call_id": "c6"}], {"err": null, "state": {"pas": 7, "appelsVus": 7, "iters": {"n": 0, "max": 9}, "tok": {"v": 0, "reel": false}, "conso": {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0, "aJour": false}, "tampon": "", "transcript": [{"tool": "t0", "call_id": "c0", "args_preview": "{\"i\":0}", "status": "running"}, {"tool": "t1", "call_id": "c1", "args_preview": "{\"i\":1}", "status": "running"}, {"tool": "t2", "call_id": "c2", "args_preview": "{\"i\":2}", "status": "running"}, {"tool": "t3", "call_id": "c3", "args_preview": "{\"i\":3}", "status": "running"}, {"tool": "t4", "call_id": "c4", "args_preview": "{\"i\":4}", "status": "running"}, {"tool": "t5", "call_id": "c5", "args_preview": "{\"i\":5}", "status": "running"}, {"tool": "t6", "call_id": "c6", "args_preview": "{\"i\":6}", "status": "running"}], "recents": [{"tool": "t2", "call_id": "c2", "args": "{\"i\":2}", "status": "running"}, {"tool": "t3", "call_id": "c3", "args": "{\"i\":3}", "status": "running"}, {"tool": "t4", "call_id": "c4", "args": "{\"i\":4}", "status": "running"}, {"tool": "t5", "call_id": "c5", "args": "{\"i\":5}", "status": "running"}, {"tool": "t6", "call_id": "c6", "args": "{\"i\":6}", "status": "running"}], "chat": [{"tool": "t0", "call_id": "c0", "args_preview": "{\"i\":0}", "status": "running", "result_preview": ""}, {"tool": "t1", "call_id": "c1", "args_preview": "{\"i\":1}", "status": "running", "result_preview": ""}, {"tool": "t2", "call_id": "c2", "args_preview": "{\"i\":2}", "status": "running", "result_preview": ""}, {"tool": "t3", "call_id": "c3", "args_preview": "{\"i\":3}", "status": "running", "result_preview": ""}, {"tool": "t4", "call_id": "c4", "args_preview": "{\"i\":4}", "status": "running", "result_preview": ""}, {"tool": "t5", "call_id": "c5", "args_preview": "{\"i\":5}", "status": "running", "result_preview": ""}, {"tool": "t6", "call_id": "c6", "args_preview": "{\"i\":6}", "status": "running", "result_preview": ""}], "debuts": [["c0", "t0"], ["c1", "t1"], ["c2", "t2"], ["c3", "t3"], ["c4", "t4"], ["c5", "t5"], ["c6", "t6"]], "pw": false, "enCours": [], "suiviAppels": 7, "suiviErreurs": 0}, "sent": [{"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 1, "tool": "t0", "args_preview": "{\"i\":0}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 2, "tool": "t1", "args_preview": "{\"i\":1}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 3, "tool": "t2", "args_preview": "{\"i\":2}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 4, "tool": "t3", "args_preview": "{\"i\":3}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 5, "tool": "t4", "args_preview": "{\"i\":4}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 6, "tool": "t5", "args_preview": "{\"i\":5}", "tokens": 0, "status": "running"}, {"type": "task_step", "child_id": "c1", "agent": "general", "call_id": "k1", "step": 1, "max_steps": 9, "calls": 7, "tool": "t6", "args_preview": "{\"i\":6}", "tokens": 0, "status": "running"}]}],
];

// final consumption: label, [metrics, usage], outcome
// prettier-ignore
const CONSO: Row[] = [
  ["real", [{"input_tokens": 100, "output_tokens": 50, "cache_read_input_tokens": 20, "thinking_tokens": 7}, {"entree": 10, "sortie": 5, "cache": 2, "reflexion": 1}], {"v": {"input_tokens": 100, "output_tokens": 50, "cache_tokens": 20, "think_tokens": 7}}],
  ["usage larger", [{"input_tokens": 1, "output_tokens": 1}, {"entree": 10, "sortie": 5, "cache": 2, "reflexion": 4}], {"v": {"input_tokens": 10, "output_tokens": 5, "cache_tokens": 2, "think_tokens": 4}}],
  ["thinking estimated", [{"thinking_tokens": 9, "thinking_tokens_estimated": true}, {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 3}], {"v": {"input_tokens": 0, "output_tokens": 0, "cache_tokens": 0, "think_tokens": 3}}],
  ["thinking estimated text",[{"thinking_tokens":9,"thinking_tokens_estimated":"no"},{"entree":0,"sortie":0,"cache":0,"reflexion":3}],{"v":{"input_tokens":0,"output_tokens":0,"cache_tokens":0,"think_tokens":9}}],
  ["floats", [{"input_tokens": 100.9, "output_tokens": 50.2}, {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0}], {"v": {"input_tokens": 100, "output_tokens": 50, "cache_tokens": 0, "think_tokens": 0}}],
  ["nulls", [{"input_tokens": null, "output_tokens": null, "cache_read_input_tokens": null, "thinking_tokens": null}, {"entree": 4, "sortie": 3, "cache": 2, "reflexion": 1}], {"v": {"input_tokens": 4, "output_tokens": 3, "cache_tokens": 2, "think_tokens": 1}}],
  ["junk text",[{"input_tokens":"abc"},{"entree":0,"sortie":0,"cache":0,"reflexion":0}],{"v":{"input_tokens":0,"output_tokens":0,"cache_tokens":0,"think_tokens":0}}],
  ["negative", [{"input_tokens": -5}, {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0}], {"v": {"input_tokens": 0, "output_tokens": 0, "cache_tokens": 0, "think_tokens": 0}}],
  ["empty", [{}, {"entree": 0, "sortie": 0, "cache": 0, "reflexion": 0}], {"v": {"input_tokens": 0, "output_tokens": 0, "cache_tokens": 0, "think_tokens": 0}}],
];

// preview of arguments or a result: label, value, outcome
// prettier-ignore
const PREVIEW: Row[] = [
  ["text", "hello", {"v": "hello"}],
  ["object", {"a": [1, 2]}, {"v": "{\"a\":[1,2]}"}],
  ["null", null, {"v": "null"}],
  ["number", 5, {"v": "5"}],
  ["long", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", {"v": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx…"}],
  ["spaces", "a \n\t b", {"v": "a b"}],
  ["list", [1, "é"], {"v": "[1,\"é\"]"}],
];

describe("events of a sub-agent run", () => {
  it("record and relayed events after each sequence", async () => {
    for (const [label, events, expected] of EVENTS) {
      const { r, sent } = stubRun(label.endsWith("(read-only)"));
      let err: unknown = null;
      try {
        for (const e of events as Dict[]) await surEvenementEnfant(r as unknown as RunEnfant, e);
      } catch (e) {
        err = e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 80) : String(e);
      }
      expect(jsonable({ err, state: snapshot(r), sent }), label).toEqual(expected);
    }
  });

  it("final consumption", () => {
    for (const [label, input, expected] of CONSO) {
      const [metrics, usage] = input as [Dict, Parameters<typeof consoFinale>[1]];
      expect(jsonable(outcome(() => consoFinale(metrics, usage))), label).toEqual(
        expected,
      );
    }
  });

  it("preview", () => {
    for (const [label, value, expected] of PREVIEW)
      expect(jsonable(outcome(() => preview(value))), label).toEqual(expected);
  });
});
