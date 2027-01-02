// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/desktop.ts — the `desktop` family served by the host: the 12 tools of @elpis/bureau on the definitions of the Python goldens, the desktop ports wired on the host (pixels, error catalogue, calls back to the core). */
import type { Dict } from "@elpis/common";
import {
  installerAncres,
  installerComptesBureau,
  installerPrimitivesBureau,
  installerRechercheRegex,
  installerSocleBureau,
  outilDesktopExpose,
  outilsDesktopExposes,
  PRIMITIVES_AGENT,
} from "@elpis/bureau";
import type { AncreEpinglee, PortAncres } from "@elpis/bureau";
import { covers } from "@elpis/contracts";
import { py } from "@elpis/http/legacy";
import type { SchemaPy } from "@elpis/http/legacy";
import { dimensionsImage, recadrerCapture, reduireLargeur, signatureCapture } from "@elpis/images";
import { err, getUsername, Heartbeat, outilDuGolden } from "@elpis/mcp-tools";
import type { ContexteAppel, DefinitionOutil, Golden, ParametrePython } from "@elpis/mcp-tools";
import goldenBrut from "./desktop/desktop-raw.golden.json" with { type: "json" };
import goldenDesktop from "./desktop/desktop.golden.json" with { type: "json" };

import { avecFilCalcul } from "../files/calcul-execution";
import type { CallbackClient, SignedAccount } from "../callback";
import type { ModelPattern } from "./fs/pattern";
import type { FabriqueNative } from "./natives";

/** A RegExp built by bureau's Python port, as plain data for the calculation thread; removed with bureau's use of the Python port. */
function regExpData(re: RegExp): ModelPattern {
  return { source: re.source, flags: re.flags.replace(/[gyd]/gu, ""), groups: 0, names: [] };
}

export const AGENT_UTILISATEUR_HOTE = "elpis-toolhost";

const GOLDENS: readonly Golden[] = [goldenDesktop as Golden, goldenBrut as Golden];

/** Schema of a Python type annotation from the goldens (`str`, `int`, `bool`, `Optional[…]`, `List[…]`). */
function schemaPy(annotation: string): SchemaPy<unknown> {
  const optionnel = /^Optional\[(.*)\]$/u.exec(annotation);
  if (optionnel) return py.optional(schemaPy(optionnel[1] ?? ""));
  const liste = /^List\[(.*)\]$/u.exec(annotation);
  if (liste) return py.list(schemaPy(liste[1] ?? ""));
  if (annotation === "str") return py.str();
  if (annotation === "int") return py.int();
  if (annotation === "bool") return py.bool();
  throw new Error(`Python annotation not supported: ${annotation}`);
}

/** Signature validated as FastMCP does: parameters, types and defaults of the golden's Python function. */
function signatureDu(parametres: readonly ParametrePython[]): DefinitionOutil["signature"] {
  return Object.fromEntries(
    parametres.map((p) => [
      p.nom,
      p.requis ? schemaPy(p.annotation) : schemaPy(p.annotation).defaut(p.defaut ?? null),
    ]),
  );
}

/** The `nom::cible` of `obsKey`: account (sanitised, without `::`) and target. */
function decouperPortee(scope: string): [string, string] {
  const i = scope.indexOf("::");
  return i < 0 ? [scope, ""] : [scope.slice(0, i), scope.slice(i + 2)];
}

/** Anchor memory through calls back to the core, on behalf of the scope's account (identity resolved then signed). */
function ancresParRappel(rappel: CallbackClient): PortAncres {
  const compte = async (nom: string): Promise<SignedAccount | null> => {
    const id = await rappel.identityForUsername(nom);
    return id === null ? null : { user_id: id.user_id, username: id.username };
  };
  return {
    lookupActionAnchor: async (scope, requete) => {
      const [nom, cible] = decouperPortee(scope);
      const c = await compte(nom);
      return c === null ? null : ((await rappel.anchor(c, cible, requete)) as AncreEpinglee | null);
    },
    recordActionAnchor: async (scope, requete, autoId, o) => {
      const [nom, cible] = decouperPortee(scope);
      const c = await compte(nom);
      if (c !== null)
        await rappel.saveAnchor(c, cible, requete, { auto_id: autoId, role: o.role, center: o.center });
    },
  };
}

/** Ports of @elpis/bureau set for the host: pixels of @elpis/images, `err` of the MCP base, accounts and anchors by call back. */
function brancherBureau(rappel: CallbackClient): void {
  installerSocleBureau({
    images: {
      dimensions: dimensionsImage,
      signature: signatureCapture,
      recadrer: recadrerCapture,
      reduireLargeur,
    },
    err: (code, message, o = {}) => {
      const { nextAction, ...reste } = o;
      return err(code, message, { ...reste, ...(nextAction ? { next_action: nextAction } : {}) });
    },
    agentUtilisateur: AGENT_UTILISATEUR_HOTE,
  });
  installerPrimitivesBureau(PRIMITIVES_AGENT);
  installerRechercheRegex((motif, texte) => avecFilCalcul((fil) => fil.present(regExpData(motif.re), texte)));
  installerComptesBureau({
    async machines(username) {
      const open = (await rappel.identityForUsername(username))?.machines ?? [];
      return (machine) => covers(open, machine);
    },
  });
  installerAncres(ancresParRappel(rappel));
}

/** Calls an exposed tool for the account of the call; heartbeat during `desktop_wait`. */
function traiterDesktop(nom: string) {
  return async (args: Dict, ctx: ContexteAppel): Promise<Dict> => {
    const outil = outilDesktopExpose(nom);
    if (outil === null) throw new Error(`desktop tool not exposed: ${nom}`);
    const username = getUsername(ctx);
    return outil.battement
      ? await new Heartbeat(ctx).avec(() => outil.gerer(username, args))
      : await outil.gerer(username, args);
  };
}

/** The host's `desktop` family: tools exposed according to DESKTOP_DISABLE_SHELL and DESKTOP_EXPOSE_RAW_TOOLS, definitions and signatures from the goldens. */
export const familleDesktop: FabriqueNative = ({ rappel }) => {
  brancherBureau(rappel);
  const outils = outilsDesktopExposes().map((o) => {
    const golden = GOLDENS.find((g) => g.fonctions[o.nom] !== undefined);
    if (golden === undefined) throw new Error(`desktop tool missing from the goldens: ${o.nom}`);
    return outilDuGolden(golden, o.nom, {
      signature: signatureDu(golden.fonctions[o.nom]?.parametres ?? []),
      traiter: traiterDesktop(o.nom),
    });
  });
  return { famille: "desktop", outils };
};
