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
  resultatBureauEnAnglais,
} from "@elpis/bureau";
import type { AncreEpinglee, PortAncres } from "@elpis/bureau";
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

/** Type pydantic d'une annotation Python des goldens (`str`, `int`, `bool`, `Optional[…]`, `List[…]`). */
function schemaPy(annotation: string): SchemaPy<unknown> {
  const optionnel = /^Optional\[(.*)\]$/u.exec(annotation);
  if (optionnel) return py.optional(schemaPy(optionnel[1] ?? ""));
  const liste = /^List\[(.*)\]$/u.exec(annotation);
  if (liste) return py.list(schemaPy(liste[1] ?? ""));
  if (annotation === "str") return py.str();
  if (annotation === "int") return py.int();
  if (annotation === "bool") return py.bool();
  throw new Error(`annotation Python non prise en charge : ${annotation}`);
}

/** Signature validée comme FastMCP : paramètres, types et défauts de la fonction Python du golden. */
function signatureDu(parametres: readonly ParametrePython[]): DefinitionOutil["signature"] {
  return Object.fromEntries(
    parametres.map((p) => [
      p.nom,
      p.requis ? schemaPy(p.annotation) : schemaPy(p.annotation).defaut(p.defaut ?? null),
    ]),
  );
}

/** `nom::cible` d'`obsKey` : compte (assaini, sans `::`) et cible. */
function decouperPortee(scope: string): [string, string] {
  const i = scope.indexOf("::");
  return i < 0 ? [scope, ""] : [scope.slice(0, i), scope.slice(i + 2)];
}

/** Mémoire des ancres par rappel au core, au nom du compte de la portée (identité résolue puis signée). */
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
    estAdmin: async (nom) => (await rappel.identityForUsername(nom))?.is_admin === true,
  });
  installerAncres(ancresParRappel(rappel));
}

/** Appel d'un outil exposé pour le compte de l'appel ; battement pendant `desktop_wait`. */
function traiterDesktop(nom: string) {
  return async (args: Dict, ctx: ContexteAppel): Promise<Dict> => {
    const outil = outilDesktopExpose(nom);
    if (outil === null) throw new Error(`desktop tool not exposed: ${nom}`);
    const username = getUsername(ctx);
    const res = outil.battement
      ? await new Heartbeat(ctx).avec(() => outil.gerer(username, args))
      : await outil.gerer(username, args);
    return resultatBureauEnAnglais(res);
  };
}

/** Famille `desktop` de l'hôte : outils exposés selon DESKTOP_DISABLE_SHELL et DESKTOP_EXPOSE_RAW_TOOLS, définitions et signatures des goldens. */
export const familleDesktop: FabriqueNative = ({ rappel }) => {
  brancherBureau(rappel);
  const outils = outilsDesktopExposes().map((o) => {
    const golden = GOLDENS.find((g) => g.fonctions[o.nom] !== undefined);
    if (golden === undefined) throw new Error(`outil desktop absent des goldens : ${o.nom}`);
    return outilDuGolden(golden, o.nom, {
      signature: signatureDu(golden.fonctions[o.nom]?.parametres ?? []),
      traiter: traiterDesktop(o.nom),
    });
  });
  return { famille: "desktop", outils };
};
