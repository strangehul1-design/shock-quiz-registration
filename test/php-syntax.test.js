import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import PhpParser from "php-parser";

const parser = new PhpParser({ parser: { php7: true } });
const phpFiles = [
  "regru-api/common.php",
  "regru-api/config.example.php",
  "regru-api/index.php",
  "regru-api/set-webhook.php"
];

test("Reg.ru PHP backend files parse successfully", () => {
  for (const file of phpFiles) {
    assert.doesNotThrow(() => parser.parseCode(readFileSync(file, "utf8"), file), file);
  }
});
