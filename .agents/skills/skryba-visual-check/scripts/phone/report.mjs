#!/usr/bin/env node
// Zestawienie tego, co zmierzyły crawl.mjs albo scenes.mjs, według rodzaju usterki i elementu:
//   node report.mjs <katalog wyników> [--kind=wzorzec] [--skip=wzorzec] [--full]
import { readFileSync } from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const only = opt("kind") ? new RegExp(opt("kind")) : null;
const skip = opt("skip") ? new RegExp(opt("skip")) : null;
const full = args.includes("--full");
const rows = readFileSync(path.join(dir, "states.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const states = rows.filter((r) => r.id);
console.log(`${states.length} stanów, ${rows.filter((r) => r.blocked).length} zablokowanych dotknięć, ${rows.filter((r) => r.crash).length} awarii, błędy konsoli w ${states.filter((r) => r.errors?.length).length} stanach`);
for (const r of rows.filter((r) => r.crash)) console.log("  AWARIA", r.label, r.crash);
for (const r of states.filter((r) => r.errors?.length).slice(0, 12)) console.log("  KONSOLA", r.id, r.label, "|", r.errors.slice(0, 2).join(" | "));
const norm = (el) => el.replace(/#radix-[^\[{ ]+/g, "#radix").replace(/#_r_[^\[{ ]+/g, "#r").replace(/\d{1,2}:\d{2}/g, "GG:MM");
const groups = new Map();
for (const r of rows) {
  const all = [...(r.found ?? []).map((f) => ({ ...f, at: "" })), ...(r.foundAtEnd ?? []).map((f) => ({ ...f, at: " (koniec przewijania)" }))];
  for (const f of all) {
    const kind = f.kind + f.at;
    if (only && !only.test(kind)) continue;
    if (skip && skip.test(kind)) continue;
    const key = `${kind}\u0000${norm(f.el)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { kind, el: norm(f.el), count: 0, states: [], sample: f }));
    g.count++;
    if (g.states.length < 3 && !g.states.includes(`${r.id ?? "—"} ${r.label}`)) g.states.push(`${r.id ?? "—"} ${r.label}`);
  }
}
const byKind = new Map();
for (const g of groups.values()) {
  if (!byKind.has(g.kind)) byKind.set(g.kind, []);
  byKind.get(g.kind).push(g);
}
for (const [kind, list] of [...byKind].sort((a, b) => a[0].localeCompare(b[0]))) {
  list.sort((a, b) => b.count - a.count);
  console.log(`\n=== ${kind}: ${list.length} różnych elementów, ${list.reduce((n, g) => n + g.count, 0)} wystąpień`);
  for (const g of list.slice(0, full ? 400 : 12)) {
    const { kind: _k, el: _e, at: _a, ...rest } = g.sample;
    console.log(`  [${g.count}×] ${g.el.slice(0, 110)}`);
    console.log(`        ${JSON.stringify(rest).slice(0, 260)}`);
    console.log(`        np. ${g.states.slice(0, 2).join("  ||  ").slice(0, 230)}`);
  }
  if (!full && list.length > 12) console.log(`  … i ${list.length - 12} innych (--full)`);
}
