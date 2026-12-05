// SPDX-License-Identifier: MIT
/** apps/frontend/test/index.ts — the `@elpis/web/test` entry: the console network view and the vendor table, for the core tests that check them against the server. */
export {
  PLAGES_METADONNEES,
  PLAGES_LOCALES,
  DIFFUSIONS_HOTE,
  RESEAU_BACS,
  DNS_DE_GARDE,
  PORTS_PAR_REGLE,
  IPV4,
  VERDICTS,
  LIBELLES_VERDICT,
  ICONES_VERDICT,
  protectionsVues,
  profilFiltre,
  profilDurci,
  ipv4Canonique,
  domainesSansAdresse,
  resolveursConteneur,
  hotesEpingles,
  plagesRefusees,
  reglesPosees,
  texteRegles,
  jugerAdresse,
  destinationsVues,
  sourceVue,
} from "../src/features/admin/reseau-vue";
export type {
  CleProtection,
  Verdict,
  EtatServeur,
  ProfilVu,
  MachineVue,
  ContexteVue,
  ReglesVues,
  LigneVue,
} from "../src/features/admin/reseau-vue";
export { VENDOR_NPM } from "../vendor.config.mjs";
