// SPDX-License-Identifier: MIT
/** services/browser/src/motif.ts — regular expression given by the caller (url-matches, pw_mock is_regex): compiled and tried apart, under a time limit, so that a costly pattern never stops the service. */
import vm from "node:vm";

import { isErrno } from "./best-effort.ts";

/** Length of a pattern, and time given to its compilation and to each try (ms). */
const LONGUEUR_MAX = 2000;
const DELAI_MS = 100;

/** Compiled pattern: `test` is false when the try exceeds its time (endless backtracking). */
export interface Motif {
  test(texte: string): boolean;
}

const COMPILER = new vm.Script("re = new RegExp(source, drapeaux)");
const ESSAYER = new vm.Script("re.test(texte)");

/** Pattern of the caller; throws the syntax error of an invalid or too long one. */
export function compilerMotif(source: string, drapeaux = ""): Motif {
  if (source.length > LONGUEUR_MAX)
    throw new SyntaxError(`the pattern is longer than ${LONGUEUR_MAX} characters`);
  const bac = vm.createContext({ source, drapeaux, re: null, texte: "" });
  COMPILER.runInContext(bac, { timeout: DELAI_MS });
  return {
    test(texte: string): boolean {
      bac["texte"] = texte;
      try {
        return ESSAYER.runInContext(bac, { timeout: DELAI_MS }) === true;
      } catch (e) {
        if (!isErrno(e, "ERR_SCRIPT_EXECUTION_TIMEOUT")) throw e;
        return false;
      }
    },
  };
}
