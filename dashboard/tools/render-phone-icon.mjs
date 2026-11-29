// Renders tools/phone-icon.svg to the phone PWA's PNG icons with a local headless Edge or Chrome (no npm deps).
// Run from dashboard/: node tools/render-phone-icon.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'
];
const browser = BROWSERS.find(existsSync);
if (!browser) throw new Error('No Edge or Chrome found to render the icon');

const svg = readFileSync('tools/phone-icon.svg', 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'hq-icon-'));
// 180: apple-touch-icon. 192 and 512: the web manifest.
for (const size of [180, 192, 512]) {
  const page = join(tmp, size + '.html');
  writeFileSync(page, '<!doctype html><html><body style="margin:0;overflow:hidden">' +
    svg.replace(/width="1024" height="1024"/, `width="${size}" height="${size}" style="display:block"`) + '</body></html>');
  const out = resolve(`public/phone-icon-${size}.png`);
  execFileSync(browser, ['--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    `--window-size=${size},${size}`, `--screenshot=${out}`, 'file:///' + page.replace(/\\/g, '/')], { stdio: 'ignore' });
  console.log('wrote', out);
}
