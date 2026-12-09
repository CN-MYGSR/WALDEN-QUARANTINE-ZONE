'use strict';
// Fetch a binary GLB through the authenticated Bright Data browser session.
// The remote browser is already on huggingface.co, so a same-origin fetch()
// bypasses the local TLS/proxy restrictions that block page.request here.
const fs = require('fs');
const path = require('path');
const { chromium } = require(path.join(process.env.APPDATA, 'npm', 'node_modules', '@brightdata', 'cli', 'node_modules', 'playwright-core'));

const creds = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'brightdata-cli', 'credentials.json'), 'utf8'));
const key = creds.api_key;
const API = 'https://api.brightdata.com';
const HEADERS = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

async function api(p) {
  const r = await fetch(API + p, { headers: HEADERS });
  if (!r.ok) throw new Error(`${p} HTTP ${r.status}`);
  return r.json();
}

(async () => {
  const [url, out] = process.argv.slice(2);
  if (!url || !out) throw new Error('usage: node _tools/bd_get_glb.js <url> <out.glb>');
  const status = await api('/status');
  const { passwords } = await api('/zone/passwords?zone=cli_browser');
  const endpoint = `wss://brd-customer-${status.customer}-zone-cli_browser:${passwords[0]}@brd.superproxy.io:9222`;
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0] || await browser.newContext();
  const page = context.pages()[0] || await context.newPage();
  await page.goto('https://huggingface.co/datasets/codepawl/quaternius-glb', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const b64 = await page.evaluate(async (u) => {
    const r = await fetch(u, { credentials: 'omit' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    let s = '';
    const step = 0x8000;
    for (let i = 0; i < buf.length; i += step) s += String.fromCharCode.apply(null, buf.subarray(i, i + step));
    return btoa(s);
  }, url);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  console.log(`${out} ${fs.statSync(out).size} bytes`);
  await browser.close().catch(() => {});
})().catch(e => { console.error('ERR', e.stack || e.message); process.exit(1); });
