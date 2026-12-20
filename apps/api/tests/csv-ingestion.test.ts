import assert from "node:assert/strict";
import { test } from "node:test";

import { normaliseGuestValue, parseGuestCsv } from "../src/csv-ingestion.js";

test("CSV parser handles quoted commas, escaped quotes and CRLF rows", () => {
  const rows = parseGuestCsv(
    'Full name,Notes\r\n"Sharma, Meera","Said ""hello"""\r\nRohan,Child\r\n',
  );
  assert.deepEqual(rows, [
    ["Full name", "Notes"],
    ["Sharma, Meera", 'Said "hello"'],
    ["Rohan", "Child"],
  ]);
});

test("CSV parser preserves blank rows so ingestion can report them", () => {
  const rows = parseGuestCsv("Name,Age group\nAarav,adult\n,\nMeera,elderly\n");
  assert.deepEqual(rows, [
    ["Name", "Age group"],
    ["Aarav", "adult"],
    ["", ""],
    ["Meera", "elderly"],
  ]);
});

test("CSV parser supports embedded newlines in quoted cells", () => {
  const rows = parseGuestCsv('Name,Notes\nAarav,"Line one\nLine two"\n');
  assert.deepEqual(rows, [
    ["Name", "Notes"],
    ["Aarav", "Line one\nLine two"],
  ]);
});

test("CSV parser rejects malformed quotes and junk after a closing quote", () => {
  assert.throws(() => parseGuestCsv('Name,Notes\nAarav,"missing end\n'), /MALFORMED_CSV/);
  assert.throws(() => parseGuestCsv('Name,Notes\nAarav,"valid"junk\n'), /MALFORMED_CSV/);
});


test("guest matching normalization preserves Indian-language names and combining marks", () => {
  assert.equal(normaliseGuestValue("मीरा शर्मा"), "मीरा शर्मा");
  assert.equal(normaliseGuestValue("કાવ્યા પટેલ"), "કાવ્યા પટેલ");
  assert.equal(normaliseGuestValue("  AARAV   SHARMA  "), "aarav sharma");
  assert.equal(normaliseGuestValue("Cafe" + String.fromCharCode(0x301)), "café");
});
