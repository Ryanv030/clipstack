// Builds ClipStack.app and installs it into ~/Applications.
//   npm run build            build and install
//   npm run build -- --no-install
import { packager } from '@electron/packager';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist');
const install = !process.argv.includes('--no-install');

// ---- app icon: a white clipboard on a blue tile, drawn here so there is no image file to keep
function drawIcon(size) {
  const px = Buffer.alloc(size * (size * 4 + 1));
  const box = (x, y, cx, cy, hw, hh, r) => {
    const qx = Math.abs(x - cx) - hw + r;
    const qy = Math.abs(y - cy) - hh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  const u = size / 1024;
  const cover = (d) => Math.max(0, Math.min(1, 0.5 - d / u));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    for (let x = 0; x < size; x++) {
      const X = (x + 0.5) / u;
      const Y = (y + 0.5) / u;
      const tile = cover(box(X, Y, 512, 512, 412, 412, 185) * u);
      const glyph = cover(
        Math.min(
          Math.abs(box(X, Y, 512, 540, 190, 240, 62)) - 24,
          box(X, Y, 512, 300, 104, 62, 40),
          box(X, Y, 512, 480, 104, 20, 20),
          box(X, Y, 512, 570, 104, 20, 20),
          box(X, Y, 472, 660, 64, 20, 20)
        ) * u
      );
      const t = Y / 1024;
      const bg = [Math.round(40 - 30 * t), Math.round(132 - 40 * t), Math.round(255 - 25 * t)];
      const i = row + 1 + x * 4;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(bg[c] + (255 - bg[c]) * glyph);
      px[i + 3] = Math.round(tile * 255);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0))]);
}

function makeIcns() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clipstack-icon-'));
  const set = path.join(work, 'ClipStack.iconset');
  fs.mkdirSync(set);
  for (const [name, size] of [['16x16', 16], ['16x16@2x', 32], ['32x32', 32], ['32x32@2x', 64], ['128x128', 128], ['128x128@2x', 256], ['256x256', 256], ['256x256@2x', 512], ['512x512', 512], ['512x512@2x', 1024]]) {
    fs.writeFileSync(path.join(set, `icon_${name}.png`), drawIcon(size));
  }
  const icns = path.join(work, 'ClipStack.icns');
  const res = spawnSync('/usr/bin/iconutil', ['-c', 'icns', set, '-o', icns]);
  return res.status === 0 && fs.existsSync(icns) ? icns : null;
}

const icon = makeIcns();
if (!icon) console.warn('Could not make the app icon; using the default one.');

const [appDir] = await packager({
  dir: root,
  out,
  name: 'ClipStack',
  platform: 'darwin',
  arch: process.arch,
  appBundleId: 'local.clipstack.app',
  appCategoryType: 'public.app-category.productivity',
  icon: icon || undefined,
  overwrite: true,
  asar: false, // the clipboard helper script is run from disk by osascript
  ignore: [/^\/(test|scripts|dist|node_modules|mcp)($|\/)/, /^\/\.git/, /^\/README\.md$/, /^\/src\/debug\.js$/, /^\/package-lock\.json$/],
  extendInfo: { LSUIElement: true }, // menu bar app: no Dock icon
});
const built = path.join(appDir, 'ClipStack.app');

// Sign the app so macOS will run it (no developer account needed).
// With the identity from `npm run setup-signing`, every build counts as the same
// app, so permissions granted to it survive rebuilds. Without it the app is
// signed ad hoc, and each build looks like a new app to macOS.
const signingDir = path.join(os.homedir(), 'Library', 'Application Support', 'ClipStack Signing');
const keychain = path.join(signingDir, 'signing.keychain-db');
let identity = '-';
let keychainArgs = [];
if (fs.existsSync(keychain)) {
  const password = fs.readFileSync(path.join(signingDir, 'password'), 'utf8').trim();
  execFileSync('/usr/bin/security', ['unlock-keychain', '-p', password, keychain]);
  const found = execFileSync('/usr/bin/security', ['find-identity', '-p', 'codesigning', keychain], { encoding: 'utf8' }).match(/\b[0-9A-F]{40}\b/);
  if (found) {
    identity = found[0];
    keychainArgs = ['--keychain', keychain];
  }
}
execFileSync('/usr/bin/codesign', ['--force', '--deep', '--timestamp=none', '--sign', identity, ...keychainArgs, built], { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`Built ${built} (${identity === '-' ? 'ad hoc signature: run "npm run setup-signing" once to keep permissions across rebuilds' : 'signed with the ClipStack Local Signing identity'})`);

if (install) {
  const dest = path.join(os.homedir(), 'Applications', 'ClipStack.app');
  spawnSync('/usr/bin/pkill', ['-f', `${dest}/Contents/MacOS/ClipStack`]);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  execFileSync('/usr/bin/ditto', [built, dest]);
  console.log(`Installed ${dest}`);
}
