/**
 * Developed by: Thaer Hendawi
 * Date: 2026-11-28
 * eBay scraping logic (Puppeteer + real Chrome/Edge).
 * Exposes scrape(url, { pages, headless }) -> [{ title, price, priceValue, watchers, url }]
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

// Result cards: new layouts are <li data-listingid> (classes s-card / su-item-card); legacy is li.s-item.
const LISTING_SELECTOR = 'li[data-listingid], ul.srp-results > li.s-item';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Pause between page requests (random within this range, in ms) to be gentle on eBay.
// Override with PAGE_DELAY_MIN_MS / PAGE_DELAY_MAX_MS environment variables.
const PAGE_DELAY_MIN = Number(process.env.PAGE_DELAY_MIN_MS) || 5000;
const PAGE_DELAY_MAX = Math.max(PAGE_DELAY_MIN, Number(process.env.PAGE_DELAY_MAX_MS) || 10000);
const randomDelay = () => PAGE_DELAY_MIN + Math.floor(Math.random() * (PAGE_DELAY_MAX - PAGE_DELAY_MIN + 1));

// eBay blocks Puppeteer's bundled Chromium, so we drive an installed Chrome/Edge.
function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

function validateEbayUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error('Invalid URL');
  }
  if (!/^https?:$/.test(u.protocol) || !/(^|\.)ebay\.[a-z.]+$/i.test(u.hostname)) {
    throw new Error('URL must be an eBay search link or a seller page link (e.g. https://www.ebay.com/sch/i.html?_nkw=batman)');
  }
  return u;
}

// Accepts a search link, a seller's items link (...sch/i.html?..._ssn=seller) or a seller
// profile link (ebay.com/usr/<seller>) and returns a search URL we can page through.
function normalizeEbayUrl(url) {
  const u = validateEbayUrl(url);
  const usr = u.pathname.match(/^\/usr\/([^/]+)/i);
  if (usr) {
    return `${u.origin}/sch/i.html?_ssn=${encodeURIComponent(decodeURIComponent(usr[1]))}&_sacat=0`;
  }
  return u.toString();
}

// eBay silently ignores _pgn (always returns page 1) when the URL carries _odkw / _osacat
// ("original keyword/category" - added when eBay suggests or corrects a search). _trksid is
// just tracking. eBay's own pagination links drop all three, so we do the same.
const STRIP_PARAMS = ['_trksid', '_odkw', '_osacat'];

function buildPageUrl(url, pageNumber) {
  const u = new URL(url);
  STRIP_PARAMS.forEach((k) => u.searchParams.delete(k));
  u.searchParams.set('_pgn', String(pageNumber));
  return u.toString();
}

// If the pasted link already has _pgn=4, start scraping from page 4.
function getStartPage(url) {
  const n = parseInt(new URL(url).searchParams.get('_pgn'), 10);
  return n > 0 ? n : 1;
}

// "$1,299.00" -> 1299; ranges like "$10.00 to $20.00" -> 10 (lowest)
function parsePrice(text) {
  const m = String(text).replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

async function extractListings(page) {
  const rows = await page.evaluate((selector) => {
    const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
    return [...document.querySelectorAll(selector)].map((card) => {
      // eBay serves several layouts (s-card, su-item-card, legacy s-item); try each, newest first,
      // then fall back to loose "*title" / "*price" class matches in case classes get renamed again.
      const titleEl =
        card.querySelector('.su-item-card__title .su-styled-text') ||
        card.querySelector('.su-item-card__title') ||
        card.querySelector('.s-card__title .su-styled-text.primary') ||
        card.querySelector('.s-card__title') ||
        card.querySelector('.s-item__title span[role="heading"], .s-item__title') ||
        card.querySelector('[class*="__title"] .su-styled-text, [class*="__title"]');
      const priceEl = card.querySelector(
        '.su-item-card__price, .s-card__price, .s-item__price, [class*="__price"]'
      );
      const linkEl = card.querySelector(
        'a.su-item-card__title, a.s-card__link, a.s-item__link, a[href*="/itm/"]'
      );

      // "20 watchers" / "1 watcher" / "5 watching" - any small text node in the card
      let watchers = 0;
      const candidates = card.querySelectorAll(
        'span, .s-item__dynamic span, .s-item__hotness, .s-item__watchCountTotal'
      );
      for (const el of candidates) {
        const m = text(el).match(/^(\d[\d,]*)\s+(watchers?|watching)\b/i);
        if (m) {
          watchers = parseInt(m[1].replace(/,/g, ''), 10);
          break;
        }
      }

      // A sale price can render as "$35.97$59.95" (price + crossed-out price run together).
      // Keep only the leading amount (or a "$1.98 to $139.99" range).
      const rawPrice = text(priceEl);
      const money = '[A-Z]{0,3}\\s?[$€£¥][\\d,]+(?:\\.\\d+)?';
      const pm = rawPrice.match(new RegExp(`^${money}(?:\\s+to\\s+${money})?`));
      const href = linkEl ? linkEl.href : '';
      return {
        title: text(titleEl)
          .replace(/Opens in a new window or tab$/i, '')
          .replace(/^Find more like this\s*/i, '')
          .trim(),
        price: pm ? pm[0] : rawPrice,
        watchers,
        url: href ? href.split('?')[0] : '',
      };
    });
  }, LISTING_SELECTOR);

  return rows
    .filter((r) => r.title && !/^shop on ebay$/i.test(r.title) && r.price)
    .map((r) => ({ ...r, priceValue: parsePrice(r.price) }));
}

const BOT_CHECK_RE = /challenge|splashui|captcha|pardon our interruption|robot|verify (you|your)|checking your browser/i;

async function pageText(page) {
  return page
    .evaluate(() => (document.body ? document.body.innerText.replace(/\s+/g, ' ').slice(0, 300) : ''))
    .catch(() => '');
}

async function looksLikeBotCheck(page) {
  const text = `${page.url()} ${await page.title().catch(() => '')} ${await pageText(page)}`;
  return BOT_CHECK_RE.test(text);
}

// Build a message that says WHY nothing was found, and save a screenshot of what Chrome saw.
async function diagnose(page, response) {
  const status = response ? response.status() : 'n/a';
  const title = await page.title().catch(() => '');
  const finalUrl = page.url();
  const text = await pageText(page);

  let hint;
  if (BOT_CHECK_RE.test(`${finalUrl} ${title} ${text}`)) {
    hint =
      'eBay is showing a bot/verification check. Look at the Chrome window: if it asks you to verify, ' +
      'complete it and scrape again (the result is remembered in the .profile folder).';
  } else if (status === 403 || status === 429) {
    hint = `eBay refused the request (HTTP ${status}). This network/IP may be rate-limited or blocked; wait a while or try another network.`;
  } else if (
    await page
      .evaluate(() => /no exact matches|0 results|did not match any/i.test(document.body.innerText))
      .catch(() => false)
  ) {
    hint = 'The search returned no results.';
  } else {
    const itemLinks = await page.evaluate(() => document.querySelectorAll('a[href*="/itm/"]').length).catch(() => 0);
    hint = itemLinks > 0
      ? `The page has ${itemLinks} item links, but the scraper's selectors did not match them: eBay changed its page layout. Update extractListings() in scraper.js.`
      : 'The page loaded but no listings were found. The link may not be a search-results link.';
  }

  let shot = '';
  try {
    const dir = path.join(__dirname, 'debug');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'last-failure.png');
    await page.screenshot({ path: file });
    shot = ` Screenshot: ${file}`;
  } catch {
    /* screenshot is best-effort */
  }
  return `No listings found. ${hint} [HTTP ${status}, title "${title}", url ${finalUrl}]${shot}`;
}

async function scrape(url, { pages = 1, headless = false, onProgress = () => {} } = {}) {
  url = normalizeEbayUrl(url);
  const executablePath = findBrowser();
  if (!executablePath) {
    throw new Error('Could not find Chrome/Edge. Install Chrome or set CHROME_PATH to its executable.');
  }

  const browser = await puppeteer.launch({
    executablePath,
    headless,
    userDataDir: path.join(__dirname, '.profile'), // keeps eBay cookies between runs
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--disable-blink-features=AutomationControlled', '--window-size=1280,900'],
  });

  const all = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });

    const startPage = getStartPage(url);
    const seen = new Set(); // listing URLs already collected (guards against repeated pages)

    for (let i = 0; i < pages; i++) {
      const p = startPage + i; // eBay page number
      if (i > 0) {
        const wait = randomDelay();
        onProgress(`Waiting ${(wait / 1000).toFixed(1)}s before eBay page ${p}`);
        await sleep(wait);
      }
      const target = buildPageUrl(url, p);
      onProgress(`Loading eBay page ${p} (${i + 1}/${pages})`);
      const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 });
      onProgress(`eBay answered HTTP ${response ? response.status() : 'n/a'} for page ${p}`);

      // eBay may show a "Checking your browser" interstitial that redirects by itself.
      let found = true;
      await page.waitForSelector(LISTING_SELECTOR, { timeout: 30000 }).catch(() => { found = false; });

      // Still a verification page? Give a person time to complete it in the open Chrome window.
      if (!found && !headless && (await looksLikeBotCheck(page))) {
        onProgress('eBay is asking for verification - complete it in the Chrome window (waiting up to 90s)...');
        await page.waitForSelector(LISTING_SELECTOR, { timeout: 90000 }).catch(() => {});
      }

      // Scroll to trigger lazy rendering of lower cards
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 700) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 120));
        }
      });
      await sleep(500);

      const rows = await extractListings(page);
      if (rows.length === 0) {
        const why = await diagnose(page, response);
        if (i === 0) throw new Error(why);
        onProgress(`eBay page ${p}: ${why}`);
        break; // end of results (or blocked mid-way: keep what we already have)
      }

      const fresh = rows.filter((r) => {
        if (!r.url) return true;
        if (seen.has(r.url)) return false;
        seen.add(r.url);
        return true;
      });
      if (fresh.length === 0) {
        onProgress(`eBay page ${p} returned only listings already collected - stopping.`);
        break;
      }
      all.push(...fresh);
    }
  } finally {
    await browser.close();
  }
  return all;
}

module.exports = { scrape, validateEbayUrl, normalizeEbayUrl };
