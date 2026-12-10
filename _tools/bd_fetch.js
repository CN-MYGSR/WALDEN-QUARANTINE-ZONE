'use strict';
// Bright Data asset fetcher (uses the authenticated Browser API zone).
// Usage: node _tools/bd_fetch.js <url> <outfile>
// Requires `brightdata login` once; reads the CLI credentials from AppData.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require(path.join(process.env.APPDATA, 'npm', 'node_modules', '@brightdata', 'cli', 'node_modules', 'playwright-core'));

const API = 'https://api.brightdata.com';
const credPath = path.join(process.env.APPDATA, 'brightdata-cli', 'credentials.json');
const creds = JSON.parse(fs.readFileSync(credPath, 'utf8'));
const key = creds.api_key;
if (!key) throw new Error('No Bright Data API key stored. Run: brightdata login');

const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

async function api(pathname) {
  const r = await fetch(API + pathname, { headers });
  if (!r.ok) throw new Error(`${pathname} -> HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}

(async () => {
  const [url, out] = process.argv.slice(2);
  if (!url || !out) throw new Error('usage: node _tools/bd_fetch.js <url> <outfile>');
  const status = await api('/status');
  const customer = status.customer;
  const { passwords } = await api('/zone/passwords?zone=cli_browser');
  const password = passwords && passwords[0];
  if (!customer || !password) throw new Error('No browser zone credentials');
  const endpoint = `wss://brd-customer-${customer}-zone-cli_browser:${password}@brd.superproxy.io:9222`;
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0] || await browser.newContext();
  const page = context.pages()[0] || await context.newPage();
  // Playwright's request context shares the browser's proxied network, so CDN
  // downloads are not subject to page CORS.
  const res = await page.request.get(url, { timeout: 120000 });
  if (!res.ok()) throw new Error(`HTTP ${res.status()} for ${url}`);
  const body = await res.body();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, body);
  console.log(`${out} ${body.length} bytes`);
  await browser.close().catch(() => {});
})().catch(e => { console.error('ERR', e.stack || e.message); process.exit(1); });
