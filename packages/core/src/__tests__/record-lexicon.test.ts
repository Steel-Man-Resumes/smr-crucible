/** Spanish record words (recordLexicon.ts): seen with and without accents, never in ordinary work text. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasSpanishFacilityWords, hasSpanishRecordWords } from "../recordLexicon";

test("Spanish record, custody, court and supervision words are seen", () => {
  for (const s of [
    "Estuve en la cárcel dos años", "estuve en la carcel", "Salí de la prisión en 2019", "Trabajé en la penitenciaría estatal",
    "Cumplí condena por cinco años", "Mi sentencia fue corta", "Estoy en libertad condicional", "libertad bajo palabra",
    "Tengo antecedentes penales", "antecedentes criminales", "Fui condenado en 2015", "Era un preso en Nuevo México",
    "Trabajé en el reclusorio", "Centro de Detención del condado", "Llevo tobillera electrónica", "mi oficial de libertad vigilada",
    "Un delito grave de hace diez años", "Me arrestaron", "fui arrestado", "programa de reinserción", "casa de transición", "Me condenaron en 2015", "Me detuvieron en casa", "me encarcelaron",
  ]) assert.equal(hasSpanishRecordWords(s), true, s);
});

test("ordinary Spanish work text is not a record", () => {
  for (const s of [
    "Operé un montacargas en un almacén", "Atendí a clientes y cerré la caja", "Soy soldador con cinco años de experiencia",
    "Entrenamiento de seguridad en el trabajo", "Antecedentes de trabajo: cocina y limpieza", "Maneje un camión de reparto", "La producción fue detenida por mantenimiento", "Construí una presa en el río", "Llegué a medio camino del proyecto",
  ]) assert.equal(hasSpanishRecordWords(s), false, s);
});

test("a place of confinement is named, an offense word alone is not", () => {
  assert.equal(hasSpanishFacilityWords("Cocinero en la Penitenciaría Estatal"), true);
  assert.equal(hasSpanishFacilityWords("Instructor en el Centro de Detención del Condado"), true);
  assert.equal(hasSpanishFacilityWords("Fui condenado en 2015"), false);
  assert.equal(hasSpanishFacilityWords("Cocinero en un restaurante"), false);
});

test("English and empty input are not Spanish record words", () => {
  for (const s of ["", null, undefined, "I worked in a kitchen"]) assert.equal(hasSpanishRecordWords(s as string), false);
});

// Review X3 (2026-12-17): "presidio" is also the name of English companies. It stops counting ONLY when a company word
// follows it and no Spanish word is on the line. Everything else still counts, so a custody place is never printed.
test("an English company named Presidio is not a record word", () => {
  for (const s of ["Help Desk Technician | Presidio Inc., 2021 - 2024", "Presidio, Inc.", "Presidio Trust, San Francisco", "Presidio Bank, teller", "Presidio LLC", "Presidio Corp"]) {
    assert.equal(hasSpanishRecordWords(s), false, s);
    assert.equal(hasSpanishFacilityWords(s), false, s);
  }
});

test("every other presidio still counts: Spanish lines, custody phrases, bare and unclear uses", () => {
  for (const s of [
    "Served time at the presidio federal, 2019 - 2021", "Cocinero | kitchen duty at Presidio Estatal, 2019 - 2021",
    "Cumplí pena de presidio capital durante cinco inviernos.", "Cocinero | Presidio | 2019 - 2021", "presidio federal",
    "Estuve en el presidio por tres años", "Trabajé en el Presidio Inc. por dos años", "Network engineer at Presidio",
    "Presidio, Los Angeles", "presidio",
  ]) {
    assert.equal(hasSpanishRecordWords(s), true, s);
    assert.equal(hasSpanishFacilityWords(s), true, s);
  }
});

test("the list from before the fix is kept unchanged for older receipts", async () => {
  const { ES_RECORD_SOURCE_BEFORE_PRESIDIO_FIX } = await import("../recordLexicon");
  assert.match(ES_RECORD_SOURCE_BEFORE_PRESIDIO_FIX, /\|presidio\|/);
  assert.ok(new RegExp(String.raw`\b(?:${ES_RECORD_SOURCE_BEFORE_PRESIDIO_FIX})\b`, "i").test("Help Desk Technician | Presidio Inc., 2021 - 2024"));
});

test("the company word must be on the same line (review X4: LF and CRLF)", async () => {
  for (const s of ["presidio\nBank teller", "presidio\r\nBank teller", "Presidio,\nInc.", "Served at the presidio\n  Trust officer"]) {
    assert.equal(hasSpanishRecordWords(s), true, JSON.stringify(s));
    assert.equal(hasSpanishFacilityWords(s), true, JSON.stringify(s));
  }
  const { hasSpanishFacilityWordsBeforePresidioFix } = await import("../recordLexicon");
  assert.equal(hasSpanishFacilityWordsBeforePresidioFix("Help Desk Technician | Presidio Inc., 2019 - 2021"), true);
  assert.equal(hasSpanishFacilityWordsBeforePresidioFix("Kitchen Worker | Stateville Correctional Center"), false);
});
