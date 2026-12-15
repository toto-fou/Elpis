// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/field-index.ts — texts of the Ctrl+K field index in the interface language: the literal read in the template, or its catalogue key. */
import { ADMIN_FIELDS } from "virtual:admin-fields";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

export type IndexedField = (typeof ADMIN_FIELDS)[number];

const text = (literal: string, key: TextKey | null): string => (key ? t(key) : literal);

export const fieldLabel = (f: IndexedField): string => text(f.label, f.labelKey);
export const fieldHint = (f: IndexedField): string => text(f.hint, f.hintKey);
export const fieldControl = (f: IndexedField): string => text(f.control, f.controlKey);
export { ADMIN_FIELDS };
