'use strict';
// Download the replacement CC0 PBR set through the authenticated Bright Data
// Browser API (Playwright request context shares the proxied network).
const fs = require('fs');
const path = require('path');
const { chromium } = require(path.join(process.env.APPDATA, 'npm', 'node_modules', '@brightdata', 'cli', 'node_modules', 'playwright-core'));

const creds = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'brightdata-cli', 'credentials.json'), 'utf8'));
const key = creds.api_key;
const OUT = path.resolve(__dirname, '..', '_incoming_textures');
const API = 'https://api.brightdata.com';

const SET = {
  brick:       { id: 'worn_brick_wall',        diff: '2k', tile: 2.0 },
  plaster:     { id: 'worn_plaster_wall',      diff: '2k', tile: 1.8 },
  stone:       { id: 'large_sandstone_blocks', diff: '2k', tile: 3.0 },
  wood:        { id: 'wooden_planks',          diff: '2k', tile: 2.0 },
  rust:        { id: 'rusty_metal_sheet',      diff: '2k', tile: 2.0 },
  concrete:    { id: 'concrete_wall_008',      diff: '2k', tile: 2.71 },
  corrugated:  { id: 'worn_corrugated_iron',   diff: '2k', tile: 1.8 },
  asphalt:     { id: 'worn_asphalt',           diff: '2k', tile: 2.0 },
  leavesGround:{ id: 'winter_leaves',          diff: '2k', tile: 2.0 },
  grass:       { id: 'withered_grass',         diff: '2k', tile: 2.0 },
  snow:        { id: 'snow_02',                diff: '1k', tile: 2.0 },
  dirt:        { id: 'brown_mud',              diff: '1k', tile: 1.3 },
  sandbag:     { id: 'hessian_380',            diff: '1k', tile: 0.274 },
  metal:       { id: 'metal_plate_02',         diff: '1k', tile: 2.0 },
  bark:        { id: 'bark_brown_02',          diff: '1k', tile: 1.0 },
  roof:        { id: 'clay_roof_tiles_02',     diff: '2k', tile: 2.5 },
};

const HEADERS = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

async function api(pathname) {
  const r = await fetch(API + pathname, { headers: HEADERS });
  if (!r.ok) throw new Error(`${pathname} -> HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}

(async () => {
  const status = await api('/status');
  const customer = status.customer;
  const { passwords } = await api('/zone/passwords?zone=cli_browser');
  const password = passwords && passwords[0];
  if (!customer || !password) throw new Error('No browser zone credentials');
  const endpoint = `wss://brd-customer-${customer}-zone-cli_browser:${password}@brd.superproxy.io:9222`;
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0] || await browser.newContext();
  const page = context.pages()[0] || await context.newPage();
  fs.mkdirSync(OUT, { recursive: true });

  const manifest = {};
  for (const [keyName, def] of Object.entries(SET)) {
    const metaRes = await page.request.get(`https://api.polyhaven.com/files/${def.id}`, { timeout: 120000 });
    if (!metaRes.ok()) throw new Error(`files/${def.id} HTTP ${metaRes.status()}`);
    const meta = await metaRes.json();
    const pick = (mapName, res) => meta?.[mapName]?.[res]?.jpg?.url || meta?.[mapName]?.['1k']?.jpg?.url;
    const jobs = [
      ['diff', pick('Diffuse', def.diff)],
      ['nor', pick('nor_gl', '1k')],
      ['rough', pick('Rough', '1k')],
    ].filter(([, url]) => url);
    if (!jobs.length) throw new Error(`No file URLs for ${def.id}`);
    manifest[keyName] = { ...def, files: {} };
    for (const [suffix, url] of jobs) {
      const res = await page.request.get(url, { timeout: 180000 });
      if (!res.ok()) throw new Error(`${url} HTTP ${res.status()}`);
      const buf = await res.body();
      const ext = path.extname(new URL(url).pathname) || '.jpg';
      const file = path.join(OUT, `${keyName}_${suffix}${ext}`);
      fs.writeFileSync(file, buf);
      manifest[keyName].files[suffix] = path.basename(file);
      console.log(`${keyName}.${suffix} ${(buf.length / 1024).toFixed(0)} KB`);
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('DONE');
  await browser.close().catch(() => {});
})().catch(e => { console.error('ERR', e.stack || e.message); process.exit(1); });
