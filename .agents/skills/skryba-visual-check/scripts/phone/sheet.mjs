#!/usr/bin/env node
// Arkusz z wybranych zrzutów, żeby obejrzeć kilka stanów naraz:
//   node sheet.mjs <katalog wyników> <plik.png> <id[,id…]> [--cols=4] [--scale=1]
// Numer z literą „k” (0012k) bierze zrzut po przewinięciu do końca. Zamiast numeru może stać nazwa pliku
// w katalogu, więc arkusz da się złożyć także ze zrzutów shoot.mjs, które nie mają spisu stanów.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "./lib.mjs";
const args = process.argv.slice(2);
const [dir, out, list] = args.filter((a) => !a.startsWith("--"));
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback;
const cols = Number(opt("cols", 4));
const scale = Number(opt("scale", 1));
const states = path.join(dir, "states.jsonl");
const rows = existsSync(states) ? readFileSync(states, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.id) : [];
const byId = new Map(rows.map((r) => [r.id, r]));
const items = list.split(",").map((token) => {
  const end = token.endsWith("k");
  const id = end ? token.slice(0, -1) : token;
  const r = byId.get(id);
  if (!r) return { file: path.resolve(dir, token), caption: path.basename(token) };
  return { file: path.join(path.resolve(dir), end && r.shotEnd ? r.shotEnd : r.shot), caption: `${id}${end ? " (koniec)" : ""} ${r.label}` };
});
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const first = items[0] ? readFileSync(items[0].file) : null;
const w = first ? first.readUInt32BE(16) : 375;
const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#888;font:11px/1.25 system-ui,sans-serif"><div style="display:grid;grid-template-columns:repeat(${cols},${w * scale}px);gap:8px;padding:8px">${items
  .map((i) => `<figure style="margin:0"><figcaption style="height:28px;overflow:hidden;color:#fff;background:#222;padding:1px 3px;word-break:break-all">${esc(i.caption)}</figcaption><img src="data:image/png;base64,${readFileSync(i.file).toString("base64")}" style="display:block;width:${w * scale}px"></figure>`)
  .join("")}</div>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: cols * (w * scale + 8) + 8, height: 600 }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.waitForLoadState("load");
await page.screenshot({ path: out, fullPage: true });
await browser.close();
console.log(out, items.length, "zrzutów");
