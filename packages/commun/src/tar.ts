// SPDX-License-Identifier: MIT
/** packages/commun/src/tar.ts — briques communes des écrivains tar (ustar et pax) : bloc, bourrage, record pax, somme de contrôle, fin d'archive. */

export const BLOC_TAR = 512;
const ENREGISTREMENT = 20 * BLOC_TAR;

/** Octets de bourrage qui complètent un contenu à un multiple de bloc. */
export function bourrageTar(taille: number): Buffer {
  return Buffer.alloc((BLOC_TAR - (taille % BLOC_TAR)) % BLOC_TAR);
}

/** Enregistrement pax `<longueur> clé=valeur\n`, la longueur se comptant elle-même. */
export function recordPax(cle: string, valeur: Buffer): Buffer {
  const corps = Buffer.concat([Buffer.from(` ${cle}=`, "utf8"), valeur, Buffer.from("\n")]);
  let longueur = corps.length + 1;
  while (String(longueur).length + corps.length !== longueur)
    longueur = String(longueur).length + corps.length;
  return Buffer.concat([Buffer.from(String(longueur)), corps]);
}

/** Écrit la somme de contrôle d'un en-tête ustar dont le champ est déjà rempli d'espaces. */
export function signerEnteteTar(b: Buffer): void {
  let somme = 0;
  for (const octet of b) somme += octet;
  b.write(somme.toString(8).padStart(6, "0") + "\0 ", 148, 8, "latin1");
}

/** Deux blocs vides, puis bourrage à l'enregistrement de 10 Kio comme `tarfile`. */
export function terminerArchiveTar(parties: Buffer[]): Buffer {
  const archive = Buffer.concat([...parties, Buffer.alloc(2 * BLOC_TAR)]);
  return Buffer.concat([
    archive,
    Buffer.alloc((ENREGISTREMENT - (archive.length % ENREGISTREMENT)) % ENREGISTREMENT),
  ]);
}
