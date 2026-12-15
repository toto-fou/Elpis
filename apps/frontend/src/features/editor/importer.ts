// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/importer.ts — page importer, attached from the root: the tree and the editor drop files and folders into it. */

export interface Importer {
  files(files: FileList | readonly File[], folder: string): Promise<void>;
  entries(items: readonly FileSystemEntry[], folder: string): Promise<void>;
}

let current: Importer | null = null;

export function attachImporter(importer: Importer | null): void {
  current = importer;
}

/** The page importer, absent on the console. */
export function getImporter(): Importer | null {
  return current;
}
