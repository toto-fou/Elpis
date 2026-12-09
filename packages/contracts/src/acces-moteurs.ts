// SPDX-License-Identifier: MIT
/** packages/contracts/src/acces-moteurs.ts — serveurs d'inférence et gestion des modèles d'un compte, résolus de sa règle et de celles de ses groupes : même calcul au core (contrôle) et à la console (aperçu). */

/** Clé d'une règle qui vaut « tous les serveurs », y compris ceux ajoutés plus tard. */
export const CLE_TOUS_MOTEURS = "*";

/** Règle d'un compte ou d'un groupe ; `null` = sans règle. */
export interface PolitiqueAcces {
  engine_keys: string[] | null;
  can_manage_models: boolean | null;
}

/** Accès résolu ; `engine_keys` à `null` = tous les serveurs ; sources : admin, user, groups, default. */
export interface AccesResolu {
  engine_keys: ReadonlySet<string> | null;
  engine_source: string;
  can_manage_models: boolean;
  manage_source: string;
}

/** Résolution pure : admin = tout ; liste propre, sinon union des groupes, sinon tout ; `"*"` = tout. */
export function resolveAccess(
  userPolicy: Partial<PolitiqueAcces> | null | undefined,
  groupPolicies: readonly (Partial<PolitiqueAcces> | null | undefined)[] | null | undefined,
  options: { isAdmin: boolean },
): AccesResolu {
  const groupes = (groupPolicies ?? []).filter(
    (g): g is Partial<PolitiqueAcces> => g !== null && g !== undefined && Object.keys(g).length > 0,
  );
  if (options.isAdmin)
    return { engine_keys: null, engine_source: "admin", can_manage_models: true, manage_source: "admin" };
  const up = userPolicy ?? {};
  let keys: Set<string> | null;
  let source: string;
  if (up.engine_keys !== null && up.engine_keys !== undefined) {
    keys = new Set(up.engine_keys);
    source = "user";
  } else {
    const listes = groupes
      .map((g) => g.engine_keys)
      .filter((l): l is string[] => l !== null && l !== undefined);
    if (listes.length > 0) {
      keys = new Set(listes.flat());
      source = "groups";
    } else {
      keys = null;
      source = "default";
    }
  }
  if (keys !== null && keys.has(CLE_TOUS_MOTEURS)) keys = null;
  let gestion: boolean;
  let sourceGestion: string;
  if (up.can_manage_models !== null && up.can_manage_models !== undefined) {
    gestion = up.can_manage_models;
    sourceGestion = "user";
  } else {
    const vals = groupes
      .filter((g) => g.can_manage_models !== null && g.can_manage_models !== undefined)
      .map((g) => g.can_manage_models === true);
    if (vals.length > 0) {
      gestion = vals.some((v) => v);
      sourceGestion = "groups";
    } else {
      gestion = true;
      sourceGestion = "default";
    }
  }
  return {
    engine_keys: keys,
    engine_source: source,
    can_manage_models: gestion,
    manage_source: sourceGestion,
  };
}
