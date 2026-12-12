/**
 * Developed by: Thaer Hendawi
 * Date: 2026-11-28
 * SQLite storage (node-sqlite3-wasm: pure WASM, no native build needed).
 *
 * searches : one row per scrape run
 * listings : the items found in that run
 */
const path = require('path');
const { Database } = require('node-sqlite3-wasm');
const { normalizeEbayUrl } = require('./scraper');

const db = new Database(process.env.DB_PATH || path.join(__dirname, 'ebay.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS searches (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    keyword    TEXT,
    url        TEXT NOT NULL,
    pages      INTEGER NOT NULL DEFAULT 1,
    item_count INTEGER NOT NULL DEFAULT 0,
    scraped_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS listings (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    search_id   INTEGER NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    price       TEXT,
    price_value REAL,
    watchers    INTEGER NOT NULL DEFAULT 0,
    url         TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_listings_search ON listings(search_id);
`);
db.exec('PRAGMA foreign_keys = ON');

// Search keyword, or "seller: <name>" for seller pages (links with _ssn and no _nkw)
function keywordFromUrl(url) {
  const params = new URL(url).searchParams;
  const keyword = (params.get('_nkw') || '').trim();
  const seller = (params.get('_ssn') || '').trim();
  if (keyword) return seller ? `${keyword} (seller: ${seller})` : keyword;
  return seller ? `seller: ${seller}` : '';
}

/** Save one scrape run; returns the new search id. */
function saveSearch(rawUrl, pages, listings) {
  const url = normalizeEbayUrl(rawUrl);
  db.exec('BEGIN');
  try {
    const { lastInsertRowid } = db.run(
      'INSERT INTO searches (keyword, url, pages, item_count) VALUES (?, ?, ?, ?)',
      [keywordFromUrl(url), url, pages, listings.length]
    );
    const stmt = db.prepare(
      'INSERT INTO listings (search_id, title, price, price_value, watchers, url) VALUES (?, ?, ?, ?, ?, ?)'
    );
    try {
      for (const l of listings) {
        stmt.run([lastInsertRowid, l.title, l.price, l.priceValue, l.watchers, l.url]);
      }
    } finally {
      stmt.finalize();
    }
    db.exec('COMMIT');
    return Number(lastInsertRowid);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function listSearches() {
  return db.all('SELECT * FROM searches ORDER BY id DESC');
}

function getSearch(id) {
  return db.get('SELECT * FROM searches WHERE id = ?', [id]);
}

function getLatestSearchId() {
  const row = db.get('SELECT MAX(id) AS id FROM searches');
  return row ? row.id : null;
}

function getListings(searchId) {
  return db.all(
    `SELECT id, title, price, price_value AS priceValue, watchers, url
       FROM listings WHERE search_id = ? ORDER BY id`,
    [searchId]
  );
}

function deleteSearch(id) {
  db.run('DELETE FROM listings WHERE search_id = ?', [id]);
  db.run('DELETE FROM searches WHERE id = ?', [id]);
}

module.exports = { saveSearch, listSearches, getSearch, getLatestSearchId, getListings, deleteSearch };
