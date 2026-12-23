import assert from "node:assert/strict";
import { test } from "node:test";
import { excerpt } from "../src/index.ts";

test("początek tekstu na listę: nagłówek znika razem ze swoją linią, a pusty nie zabiera następnej", () => {
  assert.equal(excerpt("# Tytuł\n\nPierwszy akapit tekstu."), "Pierwszy akapit tekstu.");
  assert.equal(excerpt("##\tRozdział drugi\nTreść *wyróżniona*."), "Treść wyróżniona.");
  // sam znak nagłówka, z odstępem po nim albo bez: linia pod spodem jest już treścią
  assert.equal(excerpt("##\nPierwszy akapit tekstu.\n\nDrugi akapit."), "Pierwszy akapit tekstu. Drugi akapit.");
  assert.equal(excerpt("## \nPierwszy akapit tekstu."), "Pierwszy akapit tekstu.");
});
