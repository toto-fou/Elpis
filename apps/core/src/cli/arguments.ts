// SPDX-License-Identifier: MIT
/** apps/core/src/cli/arguments.ts — lecture des lignes de commande d'exploitation comme argparse (Python 3.13) : abréviations, `--`, sous-commandes, mêmes messages et codes de sortie. */
import { reprPy } from "@elpis/common";

export interface Positionnel {
  readonly dest: string;
  readonly nargs?: "?" | "*";
  readonly choix?: readonly string[];
  readonly defaut?: unknown;
  /** `metavar` : nom montré dans les erreurs à la place de `dest`. */
  readonly metavar?: string;
}

export interface OptionCli {
  readonly drapeaux: readonly string[];
  readonly dest: string;
  /** Vrai : prend une valeur (`store`) ; faux : drapeau (`store_true`). */
  readonly valeur: boolean;
  readonly requis?: boolean;
}

export interface Commande {
  readonly prog: string;
  /** Texte qui suit « usage: » (retours à la ligne compris, 80 colonnes). */
  readonly usage: string;
  /** Aide complète (`-h`), ligne d'usage comprise. */
  readonly aide: string;
  readonly positionnels?: readonly Positionnel[];
  readonly options?: readonly OptionCli[];
  readonly sous?: { readonly dest: string; readonly commandes: Readonly<Record<string, Commande>> };
}

export type Valeurs = Record<string, unknown>;

/** Valeurs retenues, ou sortie d'argparse (aide : code 0, erreur : code 2). */
export type Lecture =
  { readonly valeurs: Valeurs } | { readonly code: number; readonly stdout: string; readonly stderr: string };

type Genre = "aide" | "valeur" | "drapeau" | "positionnel" | "sous";

interface Action {
  readonly genre: Genre;
  readonly dest: string;
  readonly drapeaux: readonly string[];
  readonly nargs: "1" | "?" | "*" | "0" | "A...";
  readonly choix: readonly string[] | null;
  readonly defaut: unknown;
  readonly requis: boolean;
  readonly nom: string;
}

type Tuple = readonly [Action | null, string, string | null, string | null];

class ErreurArguments extends Error {
  readonly commande: Commande;

  constructor(commande: Commande, message: string) {
    super(message);
    this.commande = commande;
  }
}

class AideDemandee extends Error {
  readonly commande: Commande;

  constructor(commande: Commande) {
    super("aide");
    this.commande = commande;
  }
}

function erreurAction(c: Commande, a: Action | null, message: string): ErreurArguments {
  return new ErreurArguments(c, a ? `argument ${a.nom}: ${message}` : message);
}

function actions(c: Commande): Action[] {
  const out: Action[] = [
    {
      genre: "aide",
      dest: "help",
      drapeaux: ["-h", "--help"],
      nargs: "0",
      choix: null,
      defaut: undefined,
      requis: false,
      nom: "-h/--help",
    },
  ];
  for (const o of c.options ?? [])
    out.push({
      genre: o.valeur ? "valeur" : "drapeau",
      dest: o.dest,
      drapeaux: o.drapeaux,
      nargs: o.valeur ? "1" : "0",
      choix: null,
      defaut: o.valeur ? null : false,
      requis: o.requis ?? false,
      nom: o.drapeaux.join("/"),
    });
  for (const p of c.positionnels ?? [])
    out.push({
      genre: "positionnel",
      dest: p.dest,
      drapeaux: [],
      nargs: p.nargs ?? "1",
      choix: p.choix ?? null,
      defaut: p.defaut ?? null,
      requis: p.nargs === undefined,
      nom: p.metavar ?? p.dest,
    });
  if (c.sous)
    out.push({
      genre: "sous",
      dest: c.sous.dest,
      drapeaux: [],
      nargs: "A...",
      choix: Object.keys(c.sous.commandes),
      defaut: null,
      requis: true,
      nom: c.sous.dest,
    });
  return out;
}

const NEGATIF = /^-\d+$|^-\d*\.\d+$/u;

/** `_parse_optional` : `null` pour un positionnel, sinon les interprétations possibles (plusieurs : ambiguë). */
function optionnel(table: ReadonlyMap<string, Action>, arg: string): Tuple[] | null {
  if (!arg || arg[0] !== "-") return null;
  const exacte = table.get(arg);
  if (exacte) return [[exacte, arg, null, null]];
  if (arg.length === 1) return null;
  const egal = arg.indexOf("=");
  if (egal >= 0) {
    const a = table.get(arg.slice(0, egal));
    if (a) return [[a, arg.slice(0, egal), "=", arg.slice(egal + 1)]];
  }
  const out: Tuple[] = [];
  const [prefixe, sep, explicite] =
    egal >= 0 ? [arg.slice(0, egal), "=", arg.slice(egal + 1)] : [arg, null, null];
  if (arg[1] === "-") {
    for (const [d, a] of table) if (d.startsWith(prefixe)) out.push([a, d, sep, explicite]);
  } else {
    const court = arg.slice(0, 2);
    for (const [d, a] of table) {
      if (d === court) out.push([a, d, "", arg.slice(2)]);
      else if (d.startsWith(prefixe)) out.push([a, d, sep, explicite]);
    }
  }
  if (out.length) return out;
  if (NEGATIF.test(arg)) return null;
  if (arg.includes(" ")) return null;
  return [[null, arg, null, null]];
}

function motifNargs(a: Action): string {
  const m = { "1": "(-*A-*)", "?": "(-*A?-*)", "*": "(-*[A-]*)", "0": "(-*-*)", "A...": "(-*A[-AO]*)" }[
    a.nargs
  ];
  return a.drapeaux.length ? m.replaceAll("-*", "").replaceAll("-", "") : m;
}

/** `_match_arguments_partial` : autant de positionnels que possible ; ceux qui ne prennent rien avant une option sont remis à plus tard. */
function associer(positionnels: readonly Action[], motif: string): number[] {
  for (let i = positionnels.length; i > 0; i--) {
    const m = new RegExp(`^${positionnels.slice(0, i).map(motifNargs).join("")}`, "u").exec(motif);
    if (m === null) continue;
    const r = m.slice(1).map((g) => (g ?? "").length);
    if (m[0].length < motif.length && motif[m[0].length] === "O") while (r.length && !r.at(-1)) r.pop();
    return r;
  }
  return [];
}

function verifierChoix(c: Commande, a: Action, v: string): void {
  if (a.choix && !a.choix.includes(v))
    throw erreurAction(c, a, `invalid choice: ${reprPy(v)} (choose from ${a.choix.join(", ")})`);
}

/** `parse_known_args` d'une commande : valeurs posées dans `ns`, arguments en trop rendus. */
function analyser(c: Commande, argv: readonly string[], ns: Valeurs): string[] {
  const tout = actions(c);
  const table = new Map<string, Action>();
  for (const a of tout) for (const d of a.drapeaux) table.set(d, a);
  for (const a of tout) if (a.genre !== "aide" && a.genre !== "sous") ns[a.dest] = a.defaut;
  const indices = new Map<number, Tuple[]>();
  const motif: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--") {
      motif.push("-");
      for (i++; i < argv.length; i++) motif.push("A");
      break;
    }
    const t = optionnel(table, arg);
    if (t === null) motif.push("A");
    else {
      indices.set(i, t);
      motif.push("O");
    }
  }
  const texteMotif = motif.join("");
  const vus = new Set<Action>();
  const extras: string[] = [];
  let positionnels = tout.filter((a) => a.genre === "positionnel" || a.genre === "sous");

  const agir = (a: Action, args: string[]): void => {
    vus.add(a);
    if (a.genre === "aide") throw new AideDemandee(c);
    if (a.genre === "drapeau") ns[a.dest] = true;
    else if (a.genre === "valeur") ns[a.dest] = args[0];
    else if (a.genre === "sous") {
      const nom = args[0] as string;
      verifierChoix(c, a, nom);
      ns[a.dest] = nom;
      const sous = c.sous?.commandes[nom] as Commande;
      const valeurs: Valeurs = {};
      extras.push(...analyser(sous, args.slice(1), valeurs));
      Object.assign(ns, valeurs);
    } else if (a.nargs === "*") {
      for (const v of args) verifierChoix(c, a, v);
      ns[a.dest] = args.length ? args : (a.defaut ?? []);
    } else if (args.length === 0) {
      if (typeof a.defaut === "string") verifierChoix(c, a, a.defaut);
      ns[a.dest] = a.defaut;
    } else {
      verifierChoix(c, a, args[0] as string);
      ns[a.dest] = args[0];
    }
  };

  const consommerPositionnels = (debut: number): number => {
    const comptes = associer(positionnels, texteMotif.slice(debut));
    for (const [k, n] of comptes.entries()) {
      const a = positionnels[k] as Action;
      const args = argv.slice(debut, debut + n);
      if (a.genre === "sous") {
        if (texteMotif[debut] === "-") args.splice(args.indexOf("--"), 1);
      } else if (texteMotif.slice(debut, debut + n).includes("-")) args.splice(args.indexOf("--"), 1);
      debut += n;
      agir(a, args);
    }
    positionnels = positionnels.slice(comptes.length);
    return debut;
  };

  const consommerOption = (debut: number): number => {
    const tuples = indices.get(debut) as Tuple[];
    if (tuples.length > 1)
      throw new ErreurArguments(
        c,
        `ambiguous option: ${argv[debut] as string} could match ${tuples.map((t) => t[1]).join(", ")}`,
      );
    const [a, drapeau, sep, explicite] = tuples[0] as Tuple;
    if (a === null) {
      extras.push(argv[debut] as string);
      return debut + 1;
    }
    if (explicite !== null) {
      if (a.nargs === "0") {
        if (drapeau[1] === "-" || explicite === "" || sep || explicite[0] === "-")
          throw erreurAction(c, a, `ignored explicit argument ${reprPy(explicite)}`);
        agir(a, []);
        extras.push(`-${explicite}`);
        return debut + 1;
      }
      agir(a, [explicite]);
      return debut + 1;
    }
    if (a.nargs === "0") {
      agir(a, []);
      return debut + 1;
    }
    if (texteMotif[debut + 1] !== "A") throw erreurAction(c, a, "expected one argument");
    agir(a, [argv[debut + 1] as string]);
    return debut + 2;
  };

  const maxOption = indices.size ? Math.max(...indices.keys()) : -1;
  let debut = 0;
  while (debut <= maxOption) {
    let prochaine = debut;
    while (prochaine <= maxOption && !indices.has(prochaine)) prochaine++;
    if (debut !== prochaine) {
      const fin = consommerPositionnels(debut);
      if (fin > debut) {
        debut = fin;
        continue;
      }
      debut = fin;
    }
    if (!indices.has(debut)) {
      extras.push(...argv.slice(debut, prochaine));
      debut = prochaine;
    }
    debut = consommerOption(debut);
  }
  extras.push(...argv.slice(consommerPositionnels(debut)));
  const manquants = tout.filter((a) => a.requis && !vus.has(a)).map((a) => a.nom);
  if (manquants.length)
    throw new ErreurArguments(c, `the following arguments are required: ${manquants.join(", ")}`);
  return extras;
}

/** `parse_args` : valeurs retenues, ou l'aide (code 0) ou l'erreur (code 2) qu'argparse afficherait. */
export function lireArguments(c: Commande, argv: readonly string[]): Lecture {
  const valeurs: Valeurs = {};
  try {
    const extras = analyser(c, argv, valeurs);
    if (extras.length) throw new ErreurArguments(c, `unrecognized arguments: ${extras.join(" ")}`);
    return { valeurs };
  } catch (e) {
    if (e instanceof AideDemandee) return { code: 0, stdout: e.commande.aide, stderr: "" };
    if (e instanceof ErreurArguments)
      return {
        code: 2,
        stdout: "",
        stderr: `usage: ${e.commande.usage}\n${e.commande.prog}: error: ${e.message}\n`,
      };
    throw e;
  }
}
