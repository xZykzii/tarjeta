import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");

test("los IDs del documento son únicos", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test("las referencias getElementById apuntan a elementos existentes", () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const refs = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
  const ausentes = [...new Set(refs.filter((id) => !ids.has(id)))];
  assert.deepEqual(ausentes, []);
});

test("todos los recursos locales precargados existen", () => {
  const rutas = [...sw.matchAll(/"\.\/([^"?]+)(?:\?[^"]*)?"/g)].map((match) => match[1] || "index.html");
  const ausentes = rutas
    .filter((ruta) => ruta && ruta !== "")
    .filter((ruta) => !existsSync(new URL(`../${ruta}`, import.meta.url)));
  assert.deepEqual(ausentes, []);
});

test("la publicación social y el formato de backup se conservan", () => {
  assert.match(html, /property="og:image" content="https:\/\/xzykzii\.github\.io\/tarjeta\/og\.png"/);
  assert.ok(existsSync(new URL("../og.png", import.meta.url)));
  assert.match(html, /crearBackup\(\{ items, tarjetas, personas, tarjetaActiva, saldos, historial \}\)/);
});

test("la exportación ofrece PDF personal, PDF general y conserva el backup", () => {
  assert.match(html, /id="export-persona-btn"/);
  assert.match(html, /id="export-general-btn"/);
  assert.match(html, /id="export-backup-btn"/);
  assert.match(html, /crearReportePersona\(items, persona, estadoPago, pagadoDe\)/);
  assert.match(html, /crearReporteGeneral\(items, estadoPago, pagadoDe\)/);
  const version = sw.match(/const CACHE_NAME = "cuotas-v(\d+)"/)?.[1];
  assert.ok(version);
  assert.ok(html.includes(`from "./logic.mjs?v=${version}"`));
  assert.ok(sw.includes(`"./logic.mjs?v=${version}"`));
});
