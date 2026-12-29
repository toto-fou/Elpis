// SPDX-License-Identifier: MIT
/** packages/common/src/legacy/index.ts — entry of @elpis/common/legacy: the Python-shaped helpers only the frozen zones (desktop, OAuth desk, tool argument validator) and the old HTTP layer import. */
export { trimKeyText as stripPy } from "../code-points";
export { caseFold as casefoldPy } from "../unicode";
export {
  copieDict,
  exigerDict,
  getOu,
  getPy,
  iterExige,
  iterPy,
  lire,
  nomTypePy,
  ouPy,
  poserCle,
  texteOu,
} from "./dict";
export { decoderUtf8Py } from "./fichiers";
export { FlottantPy, pyJsonDumps, versFlottantPy } from "./json";
export {
  chargerJsonPy,
  ErreurJsonPy,
  ErreurLecturePy,
  pyJsonLoads,
  pyJsonLoadsOctets,
  texteJsonPy,
} from "./json-lecture";
export { arrondiEntierPy, arrondiPy } from "./nombres";
export { clesOrdonnees, noterOrdreDesCles } from "./ordre";
export {
  BLANC_PY,
  encoderUtf8Py,
  entierOuNulPy,
  ErreurPython,
  floatPy,
  intPy,
  longueurPy,
  lowerPy,
  lstripPy,
  maxPy,
  minPy,
  prefixePy,
  reprPy,
  rstripPy,
  splitPy,
  strPy,
  texteUtf8,
  veritePy,
} from "./python";
export { sansAccentsPy } from "./unicode";
export { quotePy } from "./url";
