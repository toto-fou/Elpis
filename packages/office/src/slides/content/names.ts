// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/names.ts — the names a slide and its fields go by: the first is ours, the others those a model may write. */
import type { Aliases, Named } from "../../input/fields";

const words = (list: string): readonly string[] => list.split(" ");

export const LAYOUTS = {
  title: words("cover titre title_slide couverture page_de_titre intro opening accueil first"),
  section: words("divider separator section_header intercalaire chapitre chapter partie transition"),
  agenda: words("toc sommaire plan outline programme ordre_du_jour summary"),
  bullets: words(
    "content text list bullet bullet_points puces liste texte points contenu title_and_content bulleted body blank",
  ),
  two_content: words("two_column two_columns split deux_colonnes columns side_by_side colonnes"),
  kpi: words("metrics dashboard chiffres_cles indicateurs key_figures stats numbers kpis chiffres figures"),
  chart: words("graph graphique diagram diagramme chart_slide plot courbe"),
  table: words("tableau grid data_table tabular"),
  comparison: words(
    "versus vs pros_cons comparaison compare avantages_inconvenients before_after avant_apres",
  ),
  timeline: words("roadmap feuille_de_route jalons milestones chronologie planning calendrier"),
  process: words("steps etapes processus workflow flow demarche procedure"),
  image: words("picture visual photo illustration img"),
  quote: words("statement citation quotation message verbatim"),
  closing: words("end thanks merci fin questions q_a contact closing_slide"),
} satisfies Aliases;
export type SlideKind = keyof typeof LAYOUTS;
export const LAYOUT_KEYS = words("layout type kind template mise_en_page slide_type style");

export const SLIDE_FIELDS = {
  title: words("titre heading headline slide_title titre_diapo"),
  header: words("headers columns colonnes"),
  subtitle: words("sous_titre subheading tagline baseline sub_title"),
  bullets: words("points puces bullet_points lines list liste key_points contenu_liste content"),
  text: words("paragraph prose texte body_text description body paragraphs"),
  notes: words("speaker_notes notes_orateur commentaire presenter_notes script remarks"),
  takeaway: words("key_message conclusion a_retenir so_what insight message_cle key_takeaway"),
  chart: words("graph graphique figure chart_ref ref chart_id visual_ref"),
  items: words("kpis metrics indicators indicateurs chiffres values agenda entries elements"),
  milestones: words("jalons events evenements dates phases_dates"),
  steps: words("etapes stages phases"),
  table: words("tableau rows data donnees grid"),
  left: words("gauche col1 column1 left_column before avant option_a pros avantages"),
  right: words("droite col2 column2 right_column after apres option_b cons inconvenients"),
  left_title: words("titre_gauche"),
  right_title: words("titre_droite"),
  image: words("picture photo img src image_path illustration"),
  author: words("auteur by speaker orateur presenter"),
  role: words("fonction position job_title"),
  contact: words("contacts email emails coordonnees"),
  date: words("le when"),
  caption: words("legende source"),
} satisfies Aliases;
export type SlideField = keyof typeof SLIDE_FIELDS;
export type SlideFields = Named<SlideField>;
export const POINT_FIELDS = {
  text: words("texte label content title titre point"),
  level: words("niveau indent depth"),
  bold: words("gras strong"),
  italic: words("italique"),
  items: words("children sub bullets points sub_bullets sub_points sous_points"),
} satisfies Aliases;
export const TILE_FIELDS = {
  value: words("valeur number nombre figure chiffre amount montant"),
  label: words("libelle name title titre indicateur metric nom"),
  delta: words("evolution change variation diff ecart progression"),
  trend: words("tendance direction sens"),
  note: words("caption legende period periode context sub"),
  good_is: words("better mieux"),
  unit: words("unite"),
} satisfies Aliases;
export const STEP_FIELDS = {
  date: words("when quand period periode label_date time mois trimestre"),
  title: words("titre label name event milestone jalon libelle step etape"),
  text: words("description detail details texte"),
  done: words("completed fait termine achieved past status statut"),
} satisfies Aliases;
export const SIDE_FIELDS = {
  title: words("titre heading label name"),
  items: words("bullets points puces list content lines"),
  text: words("texte description prose"),
} satisfies Aliases;
