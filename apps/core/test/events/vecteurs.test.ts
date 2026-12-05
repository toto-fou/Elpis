// SPDX-License-Identifier: MIT
/** apps/core/test/events/vecteurs.test.ts — cron, journal staff, trames SSE, diffusion et redémarrage rejouent le Python. */
import { readFileSync } from "node:fs";

import { comparePointsDeCode, pyJsonDumps } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { cronMatches } from "../../src/events/cron";
import { FileAttente } from "../../src/events/file";
import { logRecordToEvent } from "../../src/events/journal-staff";
import {
  digest,
  digests,
  EXTRA_BOOT_PATHS,
  getChemin,
  MISSING,
  pending,
  restartPaths,
} from "../../src/events/redemarrage";
import { encoderDonneeSse, tramePing } from "../../src/events/sse";
import { CLIENT_CLOSED, SystemEvents } from "../../src/events/systeme";
import type { ElementSysteme, Message } from "../../src/events/systeme";
import { jsonInOneSpelling } from "../vecteurs-moteur";

type Dict = Record<string, unknown>;

const V = JSON.parse(readFileSync(new URL("../vecteurs/evenements.json", import.meta.url), "utf-8")) as {
  cron: { expr: string; date: [number, number, number, number, number]; attendu: boolean }[];
  redemarrage: {
    missing: string;
    extra_boot_paths: string[];
    prefixes_chauds: string[];
    chemins_chauds: string[];
    digest: { valeur: unknown; attendu: string }[];
    get: { cfg: Dict; chemin: string; attendu: unknown }[];
    restart_paths: { lectures: string[]; attendu: string[] }[];
    pending: {
      nom: string;
      boot: Dict;
      empreinte: Record<string, string> | null;
      courant: Dict;
      chemins: string[];
      attendu: string[];
    }[];
  };
  journal: { rec: Message; attendu: Message | null }[];
  sse: { donnees: { donnees: string; trames: string[] }[]; pings: { ms: number; trame: string }[] };
  diffusion: {
    nom: string;
    abonnes: [boolean, number | null, number][];
    messages: Message[];
    files: { inscrit: boolean; elements: string[] }[];
  }[];
};

function rendu(element: ElementSysteme): string {
  if (element === CLIENT_CLOSED) return "<FERME>";
  return typeof element === "string" ? element : pyJsonDumps(element);
}

describe("_cron_matches", () => {
  it(`${V.cron.length} cas (expressions × dates locales)`, () => {
    // Retired rows: a field written with non-ASCII digits or an underscore (`٥`, `1_0`) read as a number by Python's int(); fields separated by U+001C to U+001F, white space for Python alone; no scheduler writes them.
    const retirees = /_|(?![0-9])\p{Nd}/u;
    const pythonSeparator = (text: string): boolean =>
      [...text].some((c) => (c.codePointAt(0) ?? 0) >= 0x1c && (c.codePointAt(0) ?? 0) <= 0x1f);
    const ecarts = V.cron.filter(({ expr, date: [a, mo, j, h, mi], attendu }) => {
      return (
        !retirees.test(expr) &&
        !pythonSeparator(expr) &&
        cronMatches(expr, new Date(a, mo - 1, j, h, mi)) !== attendu
      );
    });
    expect(ecarts).toEqual([]);
  });
});

describe("restart_pending", () => {
  const R = V.redemarrage;

  it("constantes", () => {
    expect(MISSING).toBe(R.missing);
    expect([...EXTRA_BOOT_PATHS].sort(comparePointsDeCode)).toEqual(R.extra_boot_paths);
  });

  it("_digest et _get", () => {
    // The digest is compared with another digest of the same process only: the recorded Python spellings are retired, the equal and unequal pairs they record stay.
    for (const [i, a] of R.digest.entries())
      for (const b of R.digest.slice(i + 1))
        expect(
          digest(a.valeur) === digest(b.valeur),
          `${pyJsonDumps(a.valeur)} / ${pyJsonDumps(b.valeur)}`,
        ).toBe(a.attendu === b.attendu);
    for (const { cfg, chemin, attendu } of R.get) expect(getChemin(cfg, chemin), chemin).toEqual(attendu);
  });

  it("restart_paths (lectures réelles et synthétiques)", () => {
    for (const { lectures, attendu } of R.restart_paths) {
      expect(restartPaths(lectures, R.prefixes_chauds, R.chemins_chauds)).toEqual(attendu);
    }
  });

  it("pending, avec ou sans empreinte", () => {
    for (const c of R.pending) {
      // A recorded reference holds Python digests: it is rebuilt from the same boot values with the keys it recorded.
      const boot = digests(c.boot, c.chemins);
      const reference =
        c.empreinte === null
          ? boot
          : Object.fromEntries(Object.keys(c.empreinte).map((k) => [k, boot[k] ?? ""]));
      expect(pending(c.courant, c.chemins, reference), c.nom).toEqual(c.attendu);
    }
  });
});

describe("_log_record_to_event", () => {
  it("lignes du journal JSONL", () => {
    // Retired rows: a service, category or message that is not text, and a `live` that is not a flag, were read through Python's str() and truthiness; such a line is not relayed.
    const lisible = (rec: Message): boolean =>
      ["service", "category", "message"].every((k) => rec[k] == null || typeof rec[k] === "string") &&
      (rec["live"] === undefined ||
        rec["live"] === null ||
        typeof rec["live"] === "boolean" ||
        rec["live"] === 0 ||
        rec["live"] === 1);
    for (const { rec, attendu } of V.journal) {
      const ev = logRecordToEvent(rec);
      const voulu =
        !lisible(rec) || attendu === null
          ? null
          : rec["message"] === null
            ? { ...attendu, message: "[?/?] " }
            : attendu;
      expect(ev, JSON.stringify(rec)).toEqual(voulu);
      if (ev !== null && voulu !== null) expect(Object.keys(ev)).toEqual(Object.keys(voulu));
    }
  });
});

describe("trames de sse-starlette", () => {
  it("data après l'adaptateur de routes_events.py", () => {
    for (const { donnees, trames } of V.sse.donnees)
      expect(encoderDonneeSse(donnees), donnees).toBe(trames.join(""));
  });

  it("ping horodaté (str(datetime) en UTC)", () => {
    for (const { ms, trame } of V.sse.pings) expect(tramePing(new Date(ms)), String(ms)).toBe(trame);
  });
});

describe("SystemEvents._fanout", () => {
  for (const scenario of V.diffusion) {
    it(scenario.nom, () => {
      const bus = new SystemEvents({ peutVoirModeles: (uid) => uid !== 2 });
      const files = scenario.abonnes.map(([staff, uid, taille]) => {
        const file = new FileAttente<ElementSysteme>(taille);
        // Le Python relayait le journal à tout staff : ici, chaque staff du vecteur est abonné au journal.
        bus.clients.set(file, { staff, uid, journal: staff });
        return file;
      });
      // Retired rows: an account-scoped event whose `user_id` is a boolean, a fraction or text was read as an integer by Python's int(); every producer sends a whole number.
      const parCompte = new Set(["notification", "chat_job", "chat_wake", "rag_job"]);
      const retire = (m: Message): boolean => {
        const uid = (m["data"] as Message | undefined)?.["user_id"];
        return (
          parCompte.has(String(m["type"])) &&
          uid !== undefined &&
          !(typeof uid === "number" && Number.isSafeInteger(uid))
        );
      };
      const retires = new Set(scenario.messages.filter(retire).map((m) => rendu(m)));
      for (const m of scenario.messages) if (!retire(m)) bus.fanout(m);
      const obtenu = files.map((f) => ({
        inscrit: bus.clients.has(f),
        elements: f.contenu().map(rendu).map(jsonInOneSpelling),
      }));
      expect(obtenu).toEqual(
        scenario.files.map((f) => ({
          ...f,
          elements: f.elements.filter((e) => !retires.has(e)).map(jsonInOneSpelling),
        })),
      );
    });
  }
});
