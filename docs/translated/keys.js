// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The letter that a key event of a shortcut is for, in lower case, or ''. It is
// the one that the user's layout has on the key, be that Dvorak or AZERTY. The
// place of the key counts only for layouts without Latin letters, and `keyCode`
// is for when Option or Control changes the character.
export function letterOf({ key, keyCode, code }) {
  if (/^[a-z]$/i.test(key)) return key.toLowerCase();
  if (keyCode >= 65 && keyCode <= 90) return String.fromCharCode(keyCode + 32);
  return /^Key[A-Z]$/.test(code) ? code[3].toLowerCase() : '';
}
