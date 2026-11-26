// SPDX-License-Identifier: MIT
/** packages/security/test/fernet-key-pins.test.ts — the Fernet key derived from key texts that start or end with a character that `strip()` of the old core removed. */
import { describe, expect, it } from "vitest";

import { coerceToFernetKey } from "../src/chiffrement";
import { keyTexts } from "./pin-fernet-cases";

const DERIVED: Record<string, string> = {
  "valid key with U+0009 at the start": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+0009 at the end": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+0009 at both ends": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+000A at the start": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+000A at the end": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+000A at both ends": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+0020 at the start": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+0020 at the end": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+0020 at both ends": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+001C at the start": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+001C at the end": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+001C at both ends": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+001F at the start": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+001F at the end": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+001F at both ends": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+0085 at the start": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+0085 at the end": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+0085 at both ends": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+00A0 at the start": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+00A0 at the end": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+00A0 at both ends": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "valid key with U+FEFF at the start": "0XR7W-0Tv204jToFZuhVqYh7VFBlWtLxBnJJubwX81k=",
  "valid key with U+FEFF at the end": "Hw6jK3f8yPUamb-AGqqZ1I73yFGCfjqNTBhxQuk5jic=",
  "valid key with U+FEFF at both ends": "qiqzpGg8NJU9pqygSW4gFZ7F_29cvWL_yhuH2zDQu_4=",
  "passphrase with U+0009 at the start": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+0009 at the end": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+0009 at both ends": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+000A at the start": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+000A at the end": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+000A at both ends": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+0020 at the start": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+0020 at the end": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+0020 at both ends": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+001C at the start": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+001C at the end": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+001C at both ends": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+001F at the start": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+001F at the end": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+001F at both ends": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+0085 at the start": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+0085 at the end": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+0085 at both ends": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+00A0 at the start": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+00A0 at the end": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+00A0 at both ends": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
  "passphrase with U+FEFF at the start": "_CJUKFG_rcFFYLKA_WS_1Tn-yibqkNDZ0ainKoLS2zI=",
  "passphrase with U+FEFF at the end": "VzDKRbbwn-0JJJmSjTOfGs_Ipum4LalGVEj4jSbl-vs=",
  "passphrase with U+FEFF at both ends": "4k9xi3LYjEdwJJxLRODvv0ZUH60Iqrx8UtvHwByUMRU=",
  "valid key, plain": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  "passphrase, plain": "xLvLH77JnWW_WdhcjLYu4tuWPw_hBvSD2a-nO9Tjmoo=",
};

describe("coerceToFernetKey", () => {
  for (const { label, text } of keyTexts()) {
    it(label, () => {
      expect(coerceToFernetKey(text)).toBe(DERIVED[label]);
    });
  }
});
