// SPDX-License-Identifier: MIT
/** apps/core/src/cli/base.ts — `./elpis db` : état de la base active, test d'une cible, copie vers une base vide, choix du moteur dans config.json. */
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

import {
  bestEffort,
  ecrireSecret,
  intPy,
  modePartage,
  nomTypePy,
  pyJsonDumps,
  versFlottantPy,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  config,
  DB_BACKENDS_RETIRED,
  lireConfigDisque,
  pyJoin,
  pyParent,
  readConfigJson,
  retiredBackendMessage,
  sousVerrouConfigJson,
  writeConfigJson,
} from "@elpis/config";
import { infoBase, ouvrirBase, reglagesBase } from "@elpis/db";

import { cibleActive } from "../ops/bascule";
import { classeErreurPy, texteErreurPy } from "../ops/erreurs-os";
import { checkTarget, describe, ErreurTransfert, parseTarget, transferer } from "../ops/transfert";
import type { Cible, CibleServeur } from "../ops/transfert";
import { helpExit, parseCommandLine, usageExit } from "./arguments";
import type { CommandText, Exit } from "./arguments";
import { sortieArguments, sortiesProcessus } from "./commun";
import type { Sorties } from "./commun";
import type { RetenirAudit } from "./journal-cli";

const USAGE_DB =
  "./elpis db [-h] [--password-env PASSWORD_ENV]\n                  {info,check,transfer,use} ...";
const USAGE_TRANSFER =
  "./elpis db transfer [-h] --to TO [--from SOURCE] [--dry-run]\n                           [--report REPORT]";
const AIDE_COURTE = "options:\n  -h, --help  show this help message and exit\n";

export const TEXTE_BASE: CommandText = {
  prog: "./elpis db",
  usage: USAGE_DB,
  help:
    `usage: ${USAGE_DB}\n\nBase de données de l'instance : état, test, copie et choix du moteur.\n\n` +
    "positional arguments:\n  {info,check,transfer,use}\n" +
    "    info                moteur actif, version, taille, schéma\n" +
    "    check               tester une cible\n" +
    "    transfer            copier les données vers une base vide\n" +
    "    use                 choisir la base de l'application\n\noptions:\n" +
    "  -h, --help            show this help message and exit\n  --password-env PASSWORD_ENV\n" +
    "                        variable d'environnement qui porte le mot de passe\n",
};

/** Texts, accepted options and positional arguments (`target`: one, required) of each sub-command. */
const SOUS_COMMANDES: Readonly<
  Record<string, { text: CommandText; options: readonly string[]; target: boolean }>
> = {
  info: {
    text: {
      prog: "./elpis db info",
      usage: "./elpis db info [-h]",
      help: `usage: ./elpis db info [-h]\n\n${AIDE_COURTE}`,
    },
    options: [],
    target: false,
  },
  check: {
    text: {
      prog: "./elpis db check",
      usage: "./elpis db check [-h] target",
      help: `usage: ./elpis db check [-h] target\n\npositional arguments:\n  target\n\n${AIDE_COURTE}`,
    },
    options: [],
    target: true,
  },
  transfer: {
    text: {
      prog: "./elpis db transfer",
      usage: USAGE_TRANSFER,
      help:
        `usage: ${USAGE_TRANSFER}\n\noptions:\n  -h, --help       show this help message and exit\n` +
        "  --to TO\n  --from SOURCE    défaut : la base active\n  --dry-run\n" +
        "  --report REPORT  écrire le rapport JSON dans ce fichier\n",
    },
    options: ["to", "from", "dry-run", "report"],
    target: false,
  },
  use: {
    text: {
      prog: "./elpis db use",
      usage: "./elpis db use [-h] [--force] target",
      help:
        "usage: ./elpis db use [-h] [--force] target\n\npositional arguments:\n" +
        "  target      sqlite ou une CIBLE serveur\n\noptions:\n" +
        "  -h, --help  show this help message and exit\n" +
        "  --force     quitter un moteur retiré sans transfert\n",
    },
    options: ["force"],
    target: true,
  },
};

/** `./elpis db [--password-env NAME] {info,check,transfer,use} ...`: the values the command reads, or the help / usage error to print. */
function lireLigneBase(argv: readonly string[]): { readonly v: Record<string, unknown> } | Exit {
  const lu = parseCommandLine(argv, {
    "password-env": { type: "string" },
    to: { type: "string" },
    from: { type: "string" },
    report: { type: "string" },
    "dry-run": { type: "boolean" },
    force: { type: "boolean" },
  });
  if ("error" in lu) return usageExit(TEXTE_BASE, lu.error);
  const [cmd, ...rest] = lu.positionals;
  const sous = cmd === undefined || !Object.hasOwn(SOUS_COMMANDES, cmd) ? undefined : SOUS_COMMANDES[cmd];
  if (lu.values["help"] === true) return helpExit(sous?.text ?? TEXTE_BASE);
  if (cmd === undefined) return usageExit(TEXTE_BASE, "the following arguments are required: cmd");
  if (sous === undefined)
    return usageExit(
      TEXTE_BASE,
      `argument cmd: invalid choice: '${cmd}' (choose from ${Object.keys(SOUS_COMMANDES).join(", ")})`,
    );
  const allowed = new Set(["help", "password-env", ...sous.options]);
  const refused = Object.keys(lu.values).filter((k) => !allowed.has(k));
  if (refused.length)
    return usageExit(sous.text, `unrecognized arguments: ${refused.map((k) => `--${k}`).join(" ")}`);
  const [target, ...extra] = sous.target ? rest : [undefined, ...rest];
  if (sous.target && target === undefined)
    return usageExit(sous.text, "the following arguments are required: target");
  if (extra.length) return usageExit(sous.text, `unrecognized arguments: ${extra.join(" ")}`);
  if (cmd === "transfer" && lu.values["to"] === undefined)
    return usageExit(sous.text, "the following arguments are required: --to");
  const v = {
    cmd,
    password_env: lu.values["password-env"] ?? null,
    target,
    to: lu.values["to"],
    source: lu.values["from"] ?? null,
    dry_run: lu.values["dry-run"] === true,
    report: lu.values["report"] ?? null,
    force: lu.values["force"] === true,
  };
  return { v };
}

export interface DependancesBase {
  readonly sorties?: Sorties;
  readonly env?: NodeJS.ProcessEnv;
  /** Terminal sur stdin (saisie masquée du mot de passe) et sur stderr (progression). */
  readonly entreeTerminal?: boolean;
  readonly erreurTerminal?: boolean;
  /** Saisie masquée (`getpass`). */
  readonly demanderMotDePasse?: (invite: string) => Promise<string>;
  /** Détails de la ligne du journal de sécurité (`cli.db.transfer`, `cli.db.use`). */
  readonly retenirAudit?: RetenirAudit;
}

/** Ctrl+C pendant la saisie du mot de passe (`KeyboardInterrupt`) : code 130, rien d'écrit. */
export class SaisieInterrompue extends Error {
  override name = "KeyboardInterrupt";
}

/** `getpass.getpass` : invite sur stderr, saisie sans écho ; Ctrl+C lève SaisieInterrompue, Ctrl+D une EOFError. */
export function saisieMasquee(invite: string): Promise<string> {
  const muet = new Writable({ write: (_b, _e, fin) => fin() });
  process.stderr.write(invite);
  const rl = createInterface({ input: process.stdin, output: muet, terminal: true });
  return new Promise((ok, ko) => {
    let fini = false;
    const finir = (): void => {
      fini = true;
      rl.close();
      process.stderr.write("\n");
    };
    rl.on("SIGINT", () => {
      finir();
      ko(new SaisieInterrompue());
    });
    rl.on("close", () => {
      if (!fini) ko(Object.assign(new Error(""), { name: "EOFError" }));
    });
    rl.question("", (r) => {
      finir();
      ok(r);
    });
  });
}

/** Rapport en JSON indenté comme `json.dumps(…, ensure_ascii=False, indent=2)` ; durées en flottants Python. */
function json(d: Dict, indent?: number): string {
  const copie: Dict = { ...d };
  for (const k of ["connect_ms", "query_ms", "seconds"])
    if (typeof copie[k] === "number") copie[k] = versFlottantPy(copie[k]);
  return pyJsonDumps(copie, { ensureAscii: false, ...(indent === undefined ? {} : { indent }) });
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Point d'entrée de `./elpis db` ; erreur inattendue : message sur stderr et code 1 (le Python affichait sa pile). */
export async function commandeBase(argv: readonly string[], dep: DependancesBase = {}): Promise<number> {
  const s = dep.sorties ?? sortiesProcessus;
  const env = dep.env ?? process.env;
  const lu = lireLigneBase(argv);
  if ("code" in lu) return sortieArguments(lu, s);
  const { v } = lu;
  const terminalEntree = dep.entreeTerminal ?? Boolean(process.stdin.isTTY);
  const terminalErreur = dep.erreurTerminal ?? Boolean(process.stderr.isTTY);
  const demander = dep.demanderMotDePasse ?? saisieMasquee;

  /** `_target` : cible lue, mot de passe d'une variable d'environnement ou saisi (jamais de la ligne de commande). */
  const cible = async (texte: string): Promise<Cible> => {
    const t = parseTarget(texte);
    if (t.backend === "sqlite") return t;
    const serveur = t as CibleServeur;
    if (serveur.password) return t;
    if (typeof v["password_env"] === "string" && v["password_env"])
      serveur.password = env[v["password_env"]] ?? "";
    else if (terminalEntree)
      serveur.password = await demander(`Mot de passe de ${serveur.user}@${serveur.host} : `);
    return t;
  };

  try {
    switch (v["cmd"]) {
      case "info":
        return await info(s);
      case "check":
        try {
          s.sortie(`${json(await checkTarget(await cible(String(v["target"]))), 2)}\n`);
          return 0;
        } catch (e) {
          if (e instanceof SaisieInterrompue) throw e;
          s.sortie(`${json({ ok: false, error: message(e) })}\n`);
          return 1;
        }
      case "transfer":
        return await transfert(v, cible, s, terminalErreur, dep.retenirAudit);
      default:
        return await utiliser(v, cible, s, env, dep.retenirAudit);
    }
  } catch (e) {
    if (e instanceof SaisieInterrompue) return 130;
    s.erreur(`${classeErreurPy(e)}: ${texteErreurPy(e)}\n`);
    return 1;
  }
}

/** `cmd_info` : moteur actif, emplacement, génération, version, taille, migrations, pool. */
async function info(s: Sorties): Promise<number> {
  const reglages = reglagesBase();
  const base = ouvrirBase(reglages);
  try {
    const out = await infoBase(base, {
      location: describe(cibleActive()),
      ...(reglages.backend === "sqlite" ? { cheminSqlite: reglages.path } : {}),
      generation: intPy(config.DB_GENERATION || 0),
    });
    s.sortie(`${json({ ...out }, 2)}\n`);
    return 0;
  } finally {
    await base.fermer();
  }
}

/** Moteur d'une cible pour le journal (jamais l'adresse ni le mot de passe) ; `null` si elle est illisible. */
function moteurDe(texte: string): string | null {
  return bestEffort("[cli] parse database target", () => parseTarget(texte).backend) ?? null;
}

async function transfert(
  v: Record<string, unknown>,
  cible: (texte: string) => Promise<Cible>,
  s: Sorties,
  terminal: boolean,
  retenir?: RetenirAudit,
): Promise<number> {
  retenir?.({ to_backend: moteurDe(String(v["to"])), dry_run: v["dry_run"] === true }, "cli.db.transfer");
  const source = typeof v["source"] === "string" && v["source"] ? await cible(v["source"]) : cibleActive();
  const dest = await cible(String(v["to"]));
  let rapport: Dict;
  try {
    rapport = await transferer(source, dest, {
      dryRun: v["dry_run"] === true,
      progress: (table, faits, total) => {
        if (terminal) s.erreur(`\r${table.padEnd(32)} ${faits}/${total}`);
      },
    });
  } catch (e) {
    if (!(e instanceof ErreurTransfert)) throw e;
    s.erreur(`\nrefusé : ${e.message}\n`);
    return 2;
  }
  if (terminal) s.erreur("\n");
  const texte = json(rapport, 2);
  if (typeof v["report"] === "string" && v["report"]) writeFileSync(v["report"], texte, "utf-8");
  s.sortie(`${texte}\n`);
  return rapport["ok"] === true ? 0 : 1;
}

/** `cmd_use` : section `database` de config.json réécrite ; mot de passe d'une cible serveur dans `.db_password` (0600). */
async function utiliser(
  v: Record<string, unknown>,
  cible: (texte: string) => Promise<Cible>,
  s: Sorties,
  env: NodeJS.ProcessEnv,
  retenir?: RetenirAudit,
): Promise<number> {
  const texte = String(v["target"]);
  retenir?.({ backend: texte === "sqlite" ? "sqlite" : moteurDe(texte) }, "cli.db.use");
  const nouvelle = readConfigJson();
  if (texte === "sqlite" && DB_BACKENDS_RETIRED.includes(config.DB_BACKEND) && v["force"] !== true) {
    s.erreur(
      `refusé : ${retiredBackendMessage(config.DB_BACKEND)} (--force : repartir quand même sur le fichier SQLite)\n`,
    );
    return 2;
  }
  if (texte === "sqlite") {
    if (!Object.hasOwn(nouvelle, "database")) nouvelle["database"] = {};
    const db = nouvelle["database"];
    if (db === null || typeof db !== "object" || Array.isArray(db))
      throw new TypeError(`'${nomTypePy(db)}' object does not support item assignment`);
    (db as Dict)["backend"] = "sqlite";
  } else {
    const lue = await cible(texte);
    const info = await checkTarget(lue);
    if (info["empty"] === true) {
      s.erreur("refusé : la base cible est vide — faire d'abord « transfer ».\n");
      return 2;
    }
    if (lue.backend === "sqlite") throw Object.assign(new Error("'host'"), { name: "KeyError" });
    const t = lue as CibleServeur;
    nouvelle["database"] = {
      backend: t.backend,
      host: t.host,
      port: t.port,
      name: t.name,
      user: t.user,
      tls: t.tls,
    };
    if (t.password)
      ecrireSecret(
        pyJoin(pyParent(config.DB_PATH), ".db_password"),
        Buffer.from(t.password, "utf8"),
        modePartage(0o600, true),
      );
  }
  // Seule la section database change, relue sous le verrou : un réglage posé pendant la sonde (gel du journal…) reste.
  await sousVerrouConfigJson(() => {
    const disque = lireConfigDisque();
    if (disque === null) throw new Error("config.json illisible : rien n'a été écrit");
    disque["database"] = nouvelle["database"];
    writeConfigJson(disque);
  });
  s.sortie(
    `database.backend = ${String((nouvelle["database"] as Dict)["backend"])} — redémarrer l'application.\n`,
  );
  if (env["APP_DB_BACKEND"])
    s.sortie("attention : APP_DB_BACKEND est posé dans l'environnement et prime sur config.json.\n");
  return 0;
}
