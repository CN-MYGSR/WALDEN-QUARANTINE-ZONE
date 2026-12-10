'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require(path.join(process.env.APPDATA, 'npm', 'node_modules', '@brightdata', 'cli', 'node_modules', 'playwright-core'));
const creds = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'brightdata-cli', 'credentials.json'), 'utf8'));
const API = 'https://api.brightdata.com';
async function api(p) { const r = await fetch(API + p, { headers: { Authorization: `Bearer ${creds.api_key}`, 'Content-Type': 'application/json' } }); if (!r.ok) throw new Error(p + ' HTTP ' + r.status); return r.json(); }
(async () => {
  const status = await api('/status');
  const { passwords } = await api('/zone/passwords?zone=cli_browser');
  const browser = await chromium.connectOverCDP(`wss://brd-customer-${status.customer}-zone-cli_browser:${passwords[0]}@brd.superproxy.io:9222`);
  const context = browser.contexts()[0] || await browser.newContext();
  const page = context.pages()[0] || await context.newPage();
  await page.goto('https://huggingface.co/datasets/codepawl/quaternius-glb', { waitUntil: 'domcontentloaded', timeout: 90000 });
  const jobs = [
    ['Pistol', 'engine_pistol.glb'], ['SniperRifle', 'engine_sniperrifle.glb'],
    ['P90', 'engine_p90.glb'], ['Shotgun', 'engine_shotgun.glb'], ['Revolver', 'engine_revolver.glb'],
  ];
  for (const [id, out] of jobs) {
    const url = `https://huggingface.co/datasets/codepawl/quaternius-glb/resolve/main/engine/animatedguns__${id}/animatedguns__${id}.glb`;
    const b64 = await page.evaluate(async (u) => {
      const r = await fetch(u, { credentials: 'omit' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = new Uint8Array(await r.arrayBuffer());
      let s = ''; const step = 0x8000;
      for (let i = 0; i < buf.length; i += step) s += String.fromCharCode.apply(null, buf.subarray(i, i + step));
      return btoa(s);
    }, url);
    const dest = path.join('assets', 'models', 'guns', out);
    fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
    console.log(dest, fs.statSync(dest).size);
  }
  await browser.close().catch(() => {});
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
