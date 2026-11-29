import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// --- 1. Generate a crisp 256x256 Blush Pink Minimal Icon (.ico with embedded PNG) ---
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Draws the app icon at `size` px: a rounded rose square with three linked white nodes.
 * Geometry is relative to the size and drawn at 4× then averaged down, so every size is
 * smooth; strokes get thicker at small sizes so the nodes stay visible in the taskbar.
 */
function renderIconRgba(size) {
  const SS = 4;
  const S = size * SS;
  const big = new Float32Array(S * S * 4);
  const radius = S * 0.24;
  const inset = S * 0.03;
  const nodes = [
    { x: 0.5, y: 0.34, r: 0.085 },
    { x: 0.33, y: 0.64, r: 0.068 },
    { x: 0.68, y: 0.62, r: 0.068 }
  ].map((n) => ({ x: n.x * S, y: n.y * S, r: Math.max(n.r * S, 1.4 * SS) }));
  const edges = [
    [nodes[0], nodes[1]],
    [nodes[0], nodes[2]],
    [nodes[1], nodes[2]]
  ];
  // About 2% of the size, but never thinner than ~1 px at the target size.
  const stroke = Math.max(S * 0.022, 1.0 * SS);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const cx = Math.abs(x + 0.5 - S / 2) - (S / 2 - radius - inset);
      const cy = Math.abs(y + 0.5 - S / 2) - (S / 2 - radius - inset);
      const outside = Math.hypot(Math.max(cx, 0), Math.max(cy, 0)) + Math.min(Math.max(cx, cy), 0) - radius;
      const i = (y * S + x) * 4;
      if (outside > 0) continue;

      const t = (x * 0.35 + y * 0.65) / S;
      let r = 244 + (214 - 244) * t;
      let g = 146 + (74 - 146) * t;
      let b = 184 + (130 - 184) * t;

      let white = 0;
      for (const [a, c] of edges) {
        if (distToSegment(x, y, a.x, a.y, c.x, c.y) <= stroke / 2) white = Math.max(white, 0.85);
      }
      for (const n of nodes) {
        if (Math.hypot(x - n.x, y - n.y) <= n.r) white = 1;
      }
      r = r * (1 - white) + 255 * white;
      g = g * (1 - white) + 251 * white;
      b = b * (1 - white) + 253 * white;
      big[i] = r;
      big[i + 1] = g;
      big[i + 2] = b;
      big[i + 3] = 255;
    }
  }

  // Box-filter down to the target size (premultiplied, so edges blend cleanly).
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * S + (x * SS + sx)) * 4;
          const alpha = big[i + 3] / 255;
          r += big[i] * alpha;
          g += big[i + 1] * alpha;
          b += big[i + 2] * alpha;
          a += alpha;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  return out;
}

function encodePng(rgba, size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter type 0
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/** Every size Windows asks for (title bar, taskbar, Explorer views, high-DPI). */
const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

function buildIco(sizes) {
  const images = sizes.map((size) => ({ size, png: encodePng(renderIconRgba(size), size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size; // 0 means 256
    entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// --- 2. Build Icon & Package Standalone Neuron Writer.exe ---
const assetsDir = path.join(rootDir, 'assets');
fs.mkdirSync(assetsDir, { recursive: true });
const iconPath = path.join(assetsDir, 'icon.ico');
fs.writeFileSync(iconPath, buildIco(ICON_SIZES));
console.log(`Generated app icon (${ICON_SIZES.join(', ')} px):`, iconPath);

// One version for the app, the runtime package.json and the .exe file properties.
const appPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const appVersion = appPkg.version;

const electronDist = path.join(rootDir, 'node_modules', 'electron', 'dist');
if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) {
  throw new Error('Electron binary not found in node_modules/electron/dist');
}

const releaseDir = path.join(rootDir, 'release', 'Neuron Writer');
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });

console.log('Copying Electron runtime...');
copyDirSync(electronDist, releaseDir);

// Rename electron.exe -> Neuron Writer.exe
const oldExe = path.join(releaseDir, 'electron.exe');
const targetExe = path.join(releaseDir, 'Neuron Writer.exe');
fs.renameSync(oldExe, targetExe);

// Remove Electron's default demo app and place our app in resources/app
const resourcesDir = path.join(releaseDir, 'resources');
const defaultAsar = path.join(resourcesDir, 'default_app.asar');
if (fs.existsSync(defaultAsar)) {
  fs.rmSync(defaultAsar, { force: true });
}

const appDir = path.join(resourcesDir, 'app');
fs.mkdirSync(appDir, { recursive: true });

// Minimal runtime package.json for packaged app
const runtimePkg = {
  name: 'neuron-writer',
  productName: 'Neuron Writer',
  version: appVersion,
  main: 'electron/main.cjs'
};
fs.writeFileSync(
  path.join(appDir, 'package.json'),
  JSON.stringify(runtimePkg, null, 2),
  'utf8'
);

copyDirSync(path.join(rootDir, 'electron'), path.join(appDir, 'electron'));
copyDirSync(path.join(rootDir, 'dist'), path.join(appDir, 'dist'));
copyDirSync(assetsDir, path.join(appDir, 'assets'));

// Try stamping the icon & Start Menu metadata directly into Neuron Writer.exe via rcedit if available
const rceditCandidates = [
  path.join(rootDir, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
  path.join(rootDir, 'node_modules', 'rcedit', 'bin', 'rcedit.exe')
];
const rceditExe = rceditCandidates.find((p) => fs.existsSync(p));
if (rceditExe) {
  console.log('Embedding pink icon & Windows Start Menu metadata into Neuron Writer.exe...');
  execFileSync(rceditExe, [
    targetExe,
    '--set-icon',
    iconPath,
    '--set-version-string',
    'ProductName',
    'Neuron Writer',
    '--set-version-string',
    'FileDescription',
    // Task Manager and "Open with" show FileDescription as the app's name.
    'Neuron Writer',
    '--set-version-string',
    'CompanyName',
    'Neuron Writer',
    '--set-version-string',
    'LegalCopyright',
    `© ${new Date().getFullYear()} Neuron Writer`,
    '--set-file-version',
    appVersion,
    '--set-product-version',
    appVersion,
    '--set-version-string',
    'InternalName',
    'Neuron Writer',
    '--set-version-string',
    'OriginalFilename',
    'Neuron Writer.exe'
  ]);
  console.log('Icon and metadata embedded successfully!');
} else {
  console.log('Note: rcedit not found; window icon will still show via BrowserWindow.');
}

console.log('\nPackaged standalone executable ready at:');
console.log(targetExe);
