// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/assistants.ts — descripteurs des assistants de création (skill, routine, apparence, agent) : cadrage, outils à cocher, skill épinglé et message d'amorce ; un nouvel assistant = un descripteur ici. */

export interface ChampAssistant {
  cle: string;
  libelle: string;
  type: "input" | "textarea" | "choix";
  requis?: boolean;
  placeholder?: string;
  options?: string[];
  /** Deux champs « demi » consécutifs partagent une rangée. */
  demi?: boolean;
}

/** Préfixe d'une clé `manquantes` qui désigne un réglage du compte coupé plutôt qu'une catégorie d'outils. */
export const PREFIXE_REGLAGE = "reglage:";
/** Préfixe d'une clé `manquantes` qui désigne une fonction de l'instance coupée par l'administrateur (`features`). */
export const PREFIXE_FONCTION = "fonction:";

export interface DescripteurAssistant {
  id: string;
  titre: string;
  intro: string;
  champs: ChampAssistant[];
  bouton: string;
  /** Catégories d'outils cochées dans le chat neuf. */
  categories: string[];
  /** Toasts d'un prérequis absent : clé = catégorie d'outils manquante, `reglage:<clé>` d'un réglage du compte coupé ou `fonction:<clé>` d'une fonction coupée par l'administrateur. */
  manquantes?: Record<string, string>;
  skill: { name: string; description: string };
  amorce: string;
  consigne: string;
}

export interface EtatAssistant {
  open: boolean;
  id: string;
  valeurs: Record<string, string>;
}

export const ASSISTANTS: Readonly<Record<string, DescripteurAssistant>> = {
  skill: {
    id: "skill",
    titre: "Créer un skill avec l'assistant",
    intro:
      "Pose les bases ici — l'assistant complétera par des questionnaires interactifs dans le chat, puis rédigera et enregistrera le skill.",
    champs: [
      {
        cle: "sujet",
        libelle: "Sujet",
        type: "input",
        requis: true,
        placeholder: "Déployer l'app sur le serveur de staging",
      },
      {
        cle: "objectif",
        libelle: "Objectif / résultat attendu",
        type: "textarea",
        placeholder: "À la fin, l'app tourne sur staging et le smoke-test passe.",
      },
      { cle: "domaine", libelle: "Domaine", type: "input", placeholder: "jenkins, qdrant…", demi: true },
      {
        cle: "scripts",
        libelle: "Scripts à embarquer ?",
        type: "choix",
        options: ["oui", "non", "à voir"],
        demi: true,
      },
    ],
    bouton: "Commencer l'entretien",
    categories: ["skill", "fs"],
    manquantes: {
      skill:
        "Outils « Skills » indisponibles : l’assistant rédigera le skill sans pouvoir l’enregistrer lui-même",
    },
    skill: { name: "create-a-skill", description: "Entretien guidé de création de skill" },
    amorce: "Je veux créer un nouveau skill. Voici le cadrage initial :",
    consigne:
      "Mène l'entretien pour le reste en posant tes questions groupées et numérotées en texte (plusieurs à la fois), puis rédige, enregistre et vérifie le skill.",
  },
  routine: {
    id: "routine",
    titre: "Créer une routine avec l'assistant",
    intro:
      "Décris l'objectif ici — l'assistant précisera la fréquence et les outils par un questionnaire dans le chat, puis créera la routine en pause.",
    champs: [
      {
        cle: "objectif",
        libelle: "Objectif",
        type: "textarea",
        requis: true,
        placeholder: "Résumer chaque matin les nouveautés d'un dépôt.",
      },
      { cle: "quand", libelle: "Quand", type: "input", placeholder: "Chaque lundi à 8 h" },
      {
        cle: "resultat",
        libelle: "Résultat attendu",
        type: "textarea",
        placeholder: "Un résumé de dix lignes, notifié à chaque exécution.",
      },
    ],
    bouton: "Commencer l'entretien",
    categories: ["skill"],
    manquantes: {
      skill: "Outils « Skills » indisponibles : l’assistant ne pourra pas proposer les skills à attacher",
      [`${PREFIXE_REGLAGE}routine_tool_enabled`]:
        "Création de routines coupée (Paramètres › Fonctionnalités) : l’assistant rédigera la routine sans pouvoir l’enregistrer",
    },
    skill: { name: "create-a-routine", description: "Entretien guidé de création de routine" },
    amorce: "Je veux créer une nouvelle routine planifiée. Voici le cadrage initial :",
    consigne:
      "Mène l'entretien pour le reste avec ask_user (deux tours au plus), montre le brouillon complet, puis crée la routine (en pause) après mon accord.",
  },
  apparence: {
    id: "apparence",
    titre: "Créer un habillage avec l'assistant",
    intro:
      "Décris l'ambiance ici — l'assistant précisera par un questionnaire dans le chat, puis te proposera un habillage à prévisualiser et importer toi-même.",
    champs: [
      {
        cle: "ambiance",
        libelle: "Ambiance / inspiration",
        type: "textarea",
        requis: true,
        placeholder: "Papier chaud et calme, comme un carnet de notes.",
      },
      { cle: "couleurs", libelle: "Couleurs", type: "input", placeholder: "Terre cuite, crème…", demi: true },
      {
        cle: "base",
        libelle: "Base",
        type: "choix",
        options: ["claire", "sombre", "les deux"],
        demi: true,
      },
    ],
    bouton: "Commencer l'entretien",
    categories: ["skill"],
    manquantes: {
      skill:
        "Outils « Skills » indisponibles : l’assistant ne pourra pas lire les références du skill d’habillage",
    },
    skill: { name: "appearance", description: "Entretien guidé de création d'habillage personnel" },
    amorce: "Je veux créer un habillage personnel. Voici le cadrage initial :",
    consigne:
      "Mène l'entretien pour le reste avec ask_user (deux tours au plus), puis envoie UN bloc elpis-skin : je le prévisualiserai et l'importerai moi-même.",
  },
  agent: {
    id: "agent",
    titre: "Créer un agent avec l'assistant",
    intro:
      "Décris la mission ici — l'assistant précisera les outils et les droits par un questionnaire dans le chat, puis enregistrera l'agent désactivé.",
    champs: [
      { cle: "nom", libelle: "Nom", type: "input", requis: true, placeholder: "revue-sql" },
      {
        cle: "mission",
        libelle: "Mission",
        type: "textarea",
        requis: true,
        placeholder: "Relire les migrations SQL avant leur mise en production et signaler les risques.",
      },
      { cle: "outils", libelle: "Outils", type: "input", placeholder: "Fichiers, Git, serveur MCP Jira…" },
      {
        cle: "contraintes",
        libelle: "Contraintes",
        type: "textarea",
        placeholder: "Lecture seule ; ne jamais toucher au dossier deploy/.",
      },
    ],
    bouton: "Commencer l'entretien",
    categories: ["skill"],
    manquantes: {
      skill:
        "Outils « Skills » indisponibles : l’assistant ne pourra pas consulter vos skills pour rédiger l’agent",
      [`${PREFIXE_FONCTION}agents`]:
        "Sous-agents coupés par l’administrateur : l’assistant rédigera l’agent sans pouvoir l’enregistrer",
    },
    skill: { name: "create-an-agent", description: "Entretien guidé de création d'agent personnel" },
    amorce: "Je veux créer un nouvel agent personnel. Voici le cadrage initial :",
    consigne:
      "Mène l'entretien pour le reste avec ask_user (deux tours au plus), montre la fiche complète, puis enregistre l'agent (désactivé) après mon accord.",
  },
};

/** Lignes du message de cadrage : une ligne `**Libellé :** valeur` par champ renseigné (le « ? » final du libellé est retiré). */
export function lignesCadrage(d: DescripteurAssistant, valeurs: Record<string, string>): string[] {
  const lignes = [d.amorce];
  for (const c of d.champs) {
    const v = (valeurs[c.cle] || "").trim();
    if (v) lignes.push(`**${c.libelle.replace(/\s*\?$/, "")} :** ${v}`);
  }
  lignes.push("", d.consigne);
  return lignes;
}

/** Valeurs initiales vides d'un descripteur, éventuellement préremplies. */
export function valeursInitiales(
  d: DescripteurAssistant,
  pre: Record<string, string> = {},
): Record<string, string> {
  return Object.fromEntries(d.champs.map((c) => [c.cle, pre[c.cle] ?? ""]));
}
