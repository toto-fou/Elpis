// SPDX-License-Identifier: MIT
/** packages/sandbox/src/reseau.ts — réseau Docker des bacs en mode ouvert ou liste blanche : pont dédié, trafic entre conteneurs coupé ; les relais de l'hôte reconnaissent son pont à son nom (`br-`) ; plages refusées par les protections d'un profil ouvert. */
import { lookup } from "node:dns/promises";

import { adresseIpOuNul, comparePointsDeCode, dansReseau, parseNetwork, texteIp } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import { adresseCritique, hostAddresses, surLaMachine } from "@elpis/security";
import type { HoteMachine } from "@elpis/security";

/** Réseau Docker des bacs : un pont à part, sans trafic entre conteneurs (ICC). */
export const RESEAU_BACS = "elpis-sandbox";
/** Interface du pont sur l'hôte ; le préfixe `br-` la range parmi les ponts de conteneurs que le relais du navigateur exclut. */
export const PONT_BACS = "br-elpis-sb";
/** Option du pont lue à l'inspection : `false` attendu. */
export const OPTION_ICC = "com.docker.network.bridge.enable_icc";
/** Gabarit d'inspection du réseau : pilote, IPv6, coupure entre conteneurs, nom du pont. */
export const FORMAT_RESEAU = `{{.Driver}}|{{.EnableIPv6}}|{{index .Options "${OPTION_ICC}"}}|{{index .Options "com.docker.network.bridge.name"}}`;
/** Seule inspection acceptée : un pont, sans IPv6, sans trafic entre conteneurs, à son nom. */
export const RESEAU_CONFORME = `bridge|false|false|${PONT_BACS}`;
/** Résolveur de garde d'un bac filtré sans résolveur : adresse de documentation, jamais joignable, pour que le DNS interne de Docker ne relaie rien. */
export const DNS_DE_GARDE = "192.0.2.1";

/** argv de `docker network create` du réseau des bacs. */
export function argvCreationReseau(): string[] {
  return [
    "network",
    "create",
    "--driver",
    "bridge",
    "--ipv6=false",
    "--label",
    "elpis.role=sandbox",
    "-o",
    `${OPTION_ICC}=false`,
    "-o",
    `com.docker.network.bridge.name=${PONT_BACS}`,
    RESEAU_BACS,
  ];
}

/** Plages refusées par la protection « métadonnées » : lien local (services de métadonnées des clouds), ceux d'Alibaba Cloud et d'Azure (WireServer). */
export const PLAGES_METADONNEES: readonly string[] = [
  "169.254.0.0/16",
  "100.100.100.200/32",
  "168.63.129.16/32",
];
/** Plages refusées par la protection « réseau local » : adresses privées, partagées, lien local, multidiffusion et réservées. */
export const PLAGES_LOCALES: readonly string[] = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "240.0.0.0/4",
];
const RESEAUX_METADONNEES: readonly Reseau[] = PLAGES_METADONNEES.map((p) => parseNetwork(p)).filter(
  (r): r is Reseau => r !== null,
);

/** Sûre à épingler sans être listée : ni boucle, lien local, non spécifiée, multidiffusion ou métadonnées du cloud, ni la machine ou ses réseaux de conteneurs. */
function epinglableSansListe(a: AdresseIp, h: HoteMachine): boolean {
  const m = surLaMachine(a, h);
  return (
    !adresseCritique(a) && !RESEAUX_METADONNEES.some((r) => dansReseau(a, r)) && !m.adresse && !m.conteneurs
  );
}

/** Adresses d'un domaine de liste blanche que la sandbox épingle : celles que les adresses listées du profil couvrent déjà, et les autres si elles sont sûres (relevé de la machine `null` : écartées). */
export function adressesEpinglables(
  ips: readonly string[],
  listees: readonly unknown[],
  h: HoteMachine | null,
): { gardees: string[]; ecartees: string[] } {
  const couvertes = listees
    .map((x) => (typeof x === "string" ? parseNetwork(x) : null))
    .filter((r): r is Reseau => r !== null);
  const gardees: string[] = [];
  const ecartees: string[] = [];
  for (const texte of ips) {
    const ip = adresseIpOuNul(texte);
    const gardee =
      ip !== null && (couvertes.some((r) => dansReseau(ip, r)) || (h !== null && epinglableSansListe(ip, h)));
    (gardee ? gardees : ecartees).push(texte);
  }
  return { gardees, ecartees };
}

/** Ce que la protection « hôte » refuse en plus des adresses de la machine : diffusion générale et multidiffusion. */
const DIFFUSIONS: readonly string[] = ["255.255.255.255/32", "224.0.0.0/4"];

/** Ce que la protection « hôte » lit de la machine : ses adresses IPv4 et les diffusions IPv4 de ses sous-réseaux, boucle exclue, sans doublon, triées (la console en montre les règles). */
export function releveHote(h: HoteMachine): { adresses: string[]; diffusions: string[] } {
  const ipv4 = (l: readonly AdresseIp[]): string[] =>
    [...new Set(l.filter((a) => a.version === 4).map((a) => texteIp(a)))].sort(comparePointsDeCode);
  return {
    adresses: ipv4(h.adresses).filter((t) => !t.startsWith("127.")),
    diffusions: ipv4(h.diffusions ?? []).filter((t) => !t.startsWith("127.")),
  };
}

/** Réseaux IPv4 que refusent les protections cochées d'un profil ouvert ; « hôte » : le relevé de la machine fait à l'appel (`releveHote`, aucune adresse : erreur) ; vide sans protection. */
export async function plagesRefusees(
  protections: readonly string[],
  machine: () => Promise<HoteMachine> = hostAddresses,
): Promise<string[]> {
  const plages = new Set<string>();
  if (protections.includes("metadata")) for (const p of PLAGES_METADONNEES) plages.add(p);
  if (protections.includes("lan")) for (const p of PLAGES_LOCALES) plages.add(p);
  if (protections.includes("host")) {
    const { adresses, diffusions } = releveHote(await machine());
    if (adresses.length === 0) throw new Error("aucune adresse IPv4 de la machine relevée");
    for (const ip of [...adresses, ...diffusions]) plages.add(`${ip}/32`);
    for (const p of DIFFUSIONS) plages.add(p);
  }
  return [...plages].sort(comparePointsDeCode);
}

/** Adresses IPv4 d'un nom, sans doublon et triées (forme relevée à la création du conteneur). */
export async function resoudreIpv4(dom: string): Promise<string[]> {
  const adresses = await lookup(dom, { family: 4, all: true });
  return [...new Set(adresses.map((a) => a.address))].sort(comparePointsDeCode);
}
