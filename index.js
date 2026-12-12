#!/usr/bin/env node
/**
 * Developed by: Thaer Hendawi
 * Date: 2026-11-28
 * Command-line version (the web UI is `npm run web`).
 *
 *   node index.js "<ebay search url>" [--pages 1] [--headless] [--out results]
 *
 * Prints a table, writes <out>.json / <out>.csv and saves the run to ebay.db.
 */
const fs = require('fs');
const { scrape } = require('./scraper');
const db = require('./db');

function parseArgs(argv) {
  const args = { url: null, pages: 1, headless: false, out: 'results' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pages') args.pages = Math.max(1, parseInt(argv[++i], 10) || 1);
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--headless') args.headless = true;
    else if (!a.startsWith('--') && !args.url) args.url = a;
  }
  return args;
}

function toCsv(rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['title', 'price', 'watchers', 'url'];
  return [header.join(','), ...rows.map((r) => header.map((h) => esc(r[h])).join(','))].join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.url) {
    console.error('Usage: node index.js "<ebay search url>" [--pages N] [--headless] [--out results]');
    process.exit(1);
  }

  const rows = await scrape(args.url, {
    pages: args.pages,
    headless: args.headless,
    onProgress: (m) => console.error(m),
  });

  fs.writeFileSync(`${args.out}.json`, JSON.stringify(rows, null, 2));
  fs.writeFileSync(`${args.out}.csv`, toCsv(rows));
  const searchId = db.saveSearch(args.url, args.pages, rows);

  console.table(rows.map(({ title, price, watchers }) => ({ title: title.slice(0, 60), price, watchers })));
  console.error(`\n${rows.length} listings saved to ${args.out}.json, ${args.out}.csv and ebay.db (search #${searchId})`);
}

main().catch((err) => {
  console.error('Scrape failed:', err.message);
  process.exit(1);
});
