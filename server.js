/**
 * Developed by: Thaer Hendawi
 * Date: 2026-11-28
 * Web UI + JSON API.   npm start   ->   http://localhost:3000
 */
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { scrape, validateEbayUrl } = require('./scraper');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
// By default the app is PRIVATE: it only listens on 127.0.0.1, so only this computer can open it.
// To let other devices on your network use it, opt in with either:
//   npm run network          (or:  node server.js --network)
//   EXPOSE_NETWORK=1         (environment variable)
//   HOST=0.0.0.0             (explicit bind address; wins over the options above)
const EXPOSE_NETWORK = process.argv.includes('--network') || /^(1|true|yes)$/i.test(process.env.EXPOSE_NETWORK || '');
const HOST = process.env.HOST || (EXPOSE_NETWORK ? '0.0.0.0' : '127.0.0.1');

// Password protection (HTTP login; username can be anything). You choose:
//   set one :  --password=secret   (or  --password secret)   or   APP_PASSWORD=secret
//   disable :  --no-password       (wins even if APP_PASSWORD is set in your environment)
//   default :  no password
// With npm, put "--" before the flags:   npm run network -- --password=secret
function getArg(name) {
  const i = process.argv.findIndex((a) => a === name || a.startsWith(`${name}=`));
  if (i === -1) return undefined;
  const a = process.argv[i];
  return a.includes('=') ? a.slice(name.length + 1) : process.argv[i + 1];
}
const NO_PASSWORD = process.argv.includes('--no-password');
if (NO_PASSWORD && getArg('--password') !== undefined) {
  console.error('Use either --password or --no-password, not both.');
  process.exit(1);
}
const APP_PASSWORD = NO_PASSWORD ? '' : (getArg('--password') ?? process.env.APP_PASSWORD ?? '');
if (process.argv.includes('--password') && !APP_PASSWORD) {
  console.error('--password needs a value, e.g. --password=secret (or use --no-password).');
  process.exit(1);
}
const MAX_PAGES = 10;

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

if (APP_PASSWORD) {
  app.use((req, res, next) => {
    const header = req.headers.authorization || '';
    const decoded = header.startsWith('Basic ') ? Buffer.from(header.slice(6), 'base64').toString() : '';
    const password = decoded.slice(decoded.indexOf(':') + 1);
    if (decoded.includes(':') && safeEqual(password, APP_PASSWORD)) return next();
    res.set('WWW-Authenticate', 'Basic realm="eBay Scraper"').status(401).send('Authentication required');
  });
}

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Only one browser session at a time (they share one Chrome profile folder).
let busy = false;

app.post('/api/scrape', async (req, res) => {
  const { url } = req.body || {};
  const pages = Math.min(MAX_PAGES, Math.max(1, parseInt(req.body?.pages, 10) || 1));

  try {
    validateEbayUrl(url);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  if (busy) return res.status(409).json({ error: 'A scrape is already running. Please wait.' });

  busy = true;
  try {
    const listings = await scrape(url, {
      pages,
      onProgress: (m) => console.log(`[${new Date().toISOString()}] ${m}`), // shows up in the log file
    });
    const searchId = db.saveSearch(url, pages, listings);
    res.json({ searchId, count: listings.length });
  } catch (err) {
    console.error('Scrape failed:', err.message);
    res.status(500).json({ error: err.message });
  } finally {
    busy = false;
  }
});

app.get('/api/searches', (req, res) => res.json(db.listSearches()));

app.get('/api/searches/:id', (req, res) => {
  const id = req.params.id === 'latest' ? db.getLatestSearchId() : parseInt(req.params.id, 10);
  const search = id ? db.getSearch(id) : null;
  if (!search) return res.json({ search: null, listings: [] });
  res.json({ search, listings: db.getListings(id) });
});

app.delete('/api/searches/:id', (req, res) => {
  db.deleteSearch(parseInt(req.params.id, 10));
  res.json({ ok: true });
});

app.listen(PORT, HOST, () => {
  console.log(`eBay scraper running at http://localhost:${PORT}`);
  if (HOST === '0.0.0.0' || HOST === '::') {
    console.log('Network access: ON');
    const lan = Object.values(os.networkInterfaces())
      .flat()
      .filter((i) => i && i.family === 'IPv4' && !i.internal)
      .map((i) => `http://${i.address}:${PORT}`);
    console.log('Open from other devices on your network:');
    lan.forEach((u) => console.log(`  ${u}`));
    if (!APP_PASSWORD) {
      console.log('WARNING: no password - anyone on your network can scrape and delete data.');
      if (!NO_PASSWORD) console.log('         Set one with:  npm run network -- --password=your-password');
    }
  } else {
    console.log('Network access: OFF (only this computer can open it). To share on your network: npm run network');
  }
  console.log(`Password: ${APP_PASSWORD ? 'ON (login required)' : 'OFF'}`);
});
