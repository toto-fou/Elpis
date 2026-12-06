// SPDX-License-Identifier: MIT
/** apps/core/test/turn/goldens-flux-route.test.ts — replays the `flux_route_outils_*` goldens (chat route, tools path): model state, loop and title simulated, real database. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeUserSettings } from "@elpis/auth";
import { CancelledError, estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { brancherGardeUrl } from "@elpis/mcp";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { deleteChat, getChat, upsertChat } from "../../src/chat/stockage";
import { creerFamilleChat, ouvrirTour } from "../../src/chat/routes";
import { viderAdmissionPourTests } from "../../src/turn/admission";
import { getActiveChatTask, markChatCancelled, verrousChat, viderEtatPourTests } from "../../src/turn/etat";
import { reglerExecutionPourTests, runTurn } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { appTest } from "../aides";

const DOSSIER = new URL("../../../../tests/goldens/", import.meta.url);
const NOMS = readdirSync(DOSSIER)
  .filter((n) => n.startsWith("flux_route_outils") && n.endsWith(".json"))
  .map((n) => n.slice(0, -5))
  .sort();

const JETONS = ["content_token", "thinking_token"];
const MESSAGE_VALEURS = ["role", "content", "thinking", "isTruncated", "toolLoopTruncated", "cancelled"];
const FINAL_VALEURS = [
  "assistant",
  "chat_id",
  "thinking",
  "title",
  "truncated",
  "truncated_in_think",
  "tool_limit_reached",
  "cancelled",
  "persisted",
  "persist_error",
  "plan_mode_done",
];

const trie = (d: Dict): string[] => Object.keys(d).sort();

function normMessages(messages: unknown): Dict[] {
  return (Array.isArray(messages) ? messages : []).map((m: Dict) => {
    const n: Dict = { cles: trie(m) };
    for (const k of MESSAGE_VALEURS) if (k in m) n[k] = m[k];
    return n;
  });
}

/** Sans `ping`, jetons consécutifs d'un même type fusionnés, `final` réduit à sa forme, sans `n` ni `ts`. */
function norm(events: Dict[]): Dict[] {
  const out: Dict[] = [];
  for (const e of events) {
    const t = e["type"] as string;
    if (t === "ping") continue;
    const dernier = out.at(-1);
    if (JETONS.includes(t) && dernier && dernier["type"] === t) {
      dernier["text"] = (dernier["text"] as string) + String(e["text"] ?? "");
      continue;
    }
    if (t === "final") {
      const f: Dict = { type: t, cles: trie(e) };
      for (const k of FINAL_VALEURS) if (k in e) f[k] = e[k];
      f["run_ids"] = Array.isArray(e["run_ids"]) ? e["run_ids"].length : 0;
      f["metrics"] = estDict(e["metrics"]) ? trie(e["metrics"]) : (e["metrics"] ?? null);
      out.push(f);
    } else if (JETONS.includes(t)) out.push({ type: t, text: e["text"] ?? "" });
    else out.push(Object.fromEntries(Object.entries(e).filter(([k]) => k !== "n" && k !== "ts")));
  }
  return out;
}

let t: BaseDeTest;
let app: FastifyInstance;
let dossier = "";

beforeAll(async () => {
  brancherGardeUrl(async () => null);
});

afterAll(() => {
  brancherGardeUrl(null);
});

beforeEach(async () => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-flux-route-"));
  chmodSync(dossier, 0o700);
  reglerJournalPourTests({ dossier: join(dossier, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice', 's', 'h', 0, 0)",
  );
  app = await appTest({
    familles: [creerFamilleChat({ base: t.base })],
    gardes: {
      session: async (req) => {
        req.utilisateur = { id: 1, username: "alice" };
      },
    },
  });
});

afterEach(async () => {
  await app.close();
  await t.fermer();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  rmSync(dossier, { recursive: true, force: true });
});

const base = async (chatId: string): Promise<Dict[] | null> => {
  const chat = await getChat(t.base, 1, chatId);
  return chat === null ? null : normMessages(chat["messages"]);
};

interface Rejeu {
  evenements: Dict[];
  sorties: Dict;
}

/** Database, account settings, model state, window, loop and title simulated; the model load is not watched. */
async function preparer(entrees: Dict, pendant: () => Promise<void>): Promise<void> {
  if (entrees["reglages_compte"])
    await mergeUserSettings(t.base, 1, (r) => void Object.assign(r, entrees["reglages_compte"]));
  for (const c of entrees["base"] as Dict[])
    await upsertChat(
      t.base,
      1,
      c["chat_id"] as string,
      c["titre"] as string,
      c["messages"],
      c["horodatage"] as number,
    );
  const m = entrees["moteur"] as Dict;
  reglerExecutionPourTests({
    etatFile: async () => ({ ...(entrees["file"] as Dict) }),
    loadWatch: () => undefined,
    contexteModele: async () => entrees["n_ctx"] as number,
    boucle: async (o) => {
      let attendre = true;
      for (const ev of m["evenements"] as Dict[]) {
        await o.onEvent!(structuredClone(ev));
        if (attendre && ev["type"] === "content_token") {
          attendre = false;
          await Promise.race([
            pendant(),
            new Promise<never>((_, ko) => {
              const s = o.signal!;
              if (s.aborted) ko(s.reason);
              s.addEventListener("abort", () => ko(s.reason), { once: true });
            }),
          ]);
        }
      }
      if ("panne" in m) throw new Error(m["panne"] as string);
      return [m["final"] as string, [], structuredClone(m["metrics"] as Dict)];
    },
    titre: async () => ("titre" in m ? (m["titre"] as string) : null),
  });
}

async function finDuRun(chatId: string): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (getActiveChatTask(1, chatId) === null && !verrousChat.isHeld("gen", 1, chatId)) return;
    await new Promise((ok) => setTimeout(ok, 10));
  }
  throw new Error("le run ne s'est pas terminé");
}

/** Stop or browser departure after the first answer token. */
async function piloter(entrees: Dict): Promise<Rejeu> {
  let feuVert: () => void = () => undefined;
  const feu = new Promise<void>((ok) => (feuVert = ok));
  await preparer(entrees, () => feu);
  const requete = entrees["requete"] as Dict;
  const chatId = requete["chat_id"] as string;
  const tour = await ouvrirTour({ base: t.base }, 1, structuredClone(requete));
  const client = new AbortController();
  const it = runTurn({ base: t.base }, tour.plan, tour.res, tour.base, client.signal)[Symbol.asyncIterator]();
  const events: Dict[] = [];
  const lireJusqua = async (arret: (e: Dict) => boolean): Promise<void> => {
    for (;;) {
      const r = await it.next();
      if (r.done) throw new Error(`flux fini trop tôt : ${JSON.stringify(events)}`);
      events.push(JSON.parse(JSON.stringify(r.value)) as Dict);
      if (arret(r.value)) return;
    }
  };
  const lireTout = async (): Promise<void> => {
    for (;;) {
      const r = await it.next();
      if (r.done) return;
      events.push(JSON.parse(JSON.stringify(r.value)) as Dict);
    }
  };
  await lireJusqua((e) => e["type"] === "content_token");
  const tache = getActiveChatTask(1, chatId);
  expect(tache).not.toBeNull();
  if (entrees["pendant"] === "stop") {
    markChatCancelled(1, chatId);
    tache!.abort(new CancelledError("chat cancelled"));
    await lireTout();
    await finDuRun(chatId);
    return { evenements: events, sorties: { evenements: norm(events), base_apres: await base(chatId) } };
  }
  client.abort();
  await it.return!(undefined);
  expect(getActiveChatTask(1, chatId), "run arrêté au lieu d'être détaché").not.toBeNull();
  feuVert();
  await finDuRun(chatId);
  return {
    evenements: events,
    sorties: { evenements_avant_depart: norm(events), base_apres: await base(chatId) },
  };
}

async function rejouer(entrees: Dict): Promise<Rejeu> {
  const pendant = entrees["pendant"];
  if (pendant === "stop" || pendant === "deconnexion") return piloter(entrees);
  const requete = entrees["requete"] as Dict;
  const chatId = requete["chat_id"] as string;
  const sorties: Dict = {};
  await preparer(entrees, async () => {
    if (pendant === "releve_base") {
      if (!("base_pendant_generation" in sorties)) sorties["base_pendant_generation"] = await base(chatId);
    } else if (estDict(pendant)) {
      const c = pendant["ecriture_concurrente"] as Dict;
      await upsertChat(
        t.base,
        1,
        c["chat_id"] as string,
        c["titre"] as string,
        c["messages"],
        Date.now() / 1000 + (c["decalage_s"] as number),
      );
    }
  });
  const r = await app.inject({
    method: "POST",
    url: "/api/chat-saved-stream3",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify(requete),
  });
  expect(r.statusCode, r.body).toBe(200);
  expect(r.headers["content-type"]).toBe("application/x-ndjson; charset=utf-8");
  const events = r.body
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Dict);
  Object.assign(sorties, { evenements: norm(events), base_apres: await base(chatId) });
  return { evenements: events, sorties };
}

async function rejouerGolden(nom: string): Promise<Rejeu> {
  const texte = readFileSync(new URL(`${nom}.json`, DOSSIER), "utf-8");
  const entrees = (JSON.parse(texte) as { entrees: Dict }).entrees;
  const rejeu = await rejouer(structuredClone(entrees));
  const attendu = JSON.parse(texte) as Dict;
  expect({ entrees, ...rejeu.sorties }, `dérive vs golden « ${nom} »`).toEqual(attendu);
  return rejeu;
}

const types = (events: Dict[]): string[] => norm(events).map((e) => e["type"] as string);

describe("goldens flux_route_outils_* (route de chat, chemin outils)", () => {
  it("nine goldens present (tools path)", () => {
    expect(NOMS).toHaveLength(9);
  });

  it.each(NOMS)("%s", async (nom) => {
    await rejouerGolden(nom);
  });

  it("tools: the model state before the tools, the tools before the final; the turn leaves clearing the state to the load watch", async () => {
    const tt = types((await rejouerGolden("flux_route_outils")).evenements);
    expect(tt.indexOf("queue_status")).toBeLessThan(tt.indexOf("tool_call"));
    expect(tt.indexOf("tool_call")).toBeLessThan(tt.indexOf("final"));
    expect(tt).not.toContain("queue_cleared");
  });

  it("chat neuf : le titre du modèle part dans le final", async () => {
    const f = (await rejouerGolden("flux_route_outils_titre")).sorties["evenements"] as Dict[];
    expect(f.at(-1)).toMatchObject({ type: "final", persisted: true, title: "Titre du modèle" });
  });

  it("reprenable : la question est en base pendant la génération, le final passe sans conflit", async () => {
    const r = await rejouerGolden("flux_route_outils_reprenable");
    expect((r.sorties["base_pendant_generation"] as Dict[]).at(-1)).toEqual({
      cles: ["content", "role"],
      role: "user",
      content: "q1",
    });
    const f = (r.sorties["evenements"] as Dict[]).at(-1)!;
    expect(f["persisted"]).toBe(true);
    expect("persist_error" in f).toBe(false);
  });

  it("panne : error puis final partiel", async () => {
    expect(types((await rejouerGolden("flux_route_outils_panne")).evenements).slice(-2)).toEqual([
      "error",
      "final",
    ]);
  });

  it("conflit : rien n'est écrasé, le final le signale", async () => {
    const r = await rejouerGolden("flux_route_outils_conflit");
    expect((r.sorties["evenements"] as Dict[]).at(-1)!["persisted"]).toBe(false);
    expect((r.sorties["base_apres"] as Dict[]).at(-1)!["content"]).toBe("autre réponse");
  });

  it.each(["flux_route_outils_detache", "flux_route_outils_detache_outil"])(
    "déconnexion (%s) : run détaché, réponse complète en base",
    async (nom) => {
      const apres = (await rejouerGolden(nom)).sorties["base_apres"] as Dict[];
      expect(apres.at(-1)!["content"]).toBe("Bonjour.");
      expect("isTruncated" in apres.at(-1)!).toBe(false);
    },
  );
});

describe("conversation supprimée pendant le tour", () => {
  it.each([false, true])("reprenable=%s : le tour fini ne recrée pas la conversation", async (resumable) => {
    const texte = readFileSync(new URL("flux_route_outils_reprenable.json", DOSSIER), "utf-8");
    const entrees = (JSON.parse(texte) as { entrees: Dict }).entrees;
    (entrees["requete"] as Dict)["resumable"] = resumable;
    await preparer(entrees, async () => void (await deleteChat(t.base, 1, "c2")));
    const r = await app.inject({
      method: "POST",
      url: "/api/chat-saved-stream3",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify(entrees["requete"]),
    });
    const fin = r.body
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Dict)
      .at(-1)!;
    expect(fin).toMatchObject({ type: "final", persisted: false });
    expect(await getChat(t.base, 1, "c2")).toBeNull();
  });
});
