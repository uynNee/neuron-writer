import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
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


// Release files: the unpacked app, the portable ZIP and the Setup .exe.
const releaseRoot = path.join(rootDir, 'release');
const releaseDir = path.join(releaseRoot, 'Neuron Writer');
const buildDir = path.join(releaseRoot, '.build');
const zipName = `Neuron-Writer-${appVersion}-windows-x64.zip`;
const setupName = `Neuron-Writer-Setup-${appVersion}-windows-x64.exe`;
const zipPath = path.join(releaseRoot, zipName);
const setupPath = path.join(releaseRoot, setupName);
const copyright = 'Copyright © 2026 uynNee. All rights reserved.';

for (const p of [releaseDir, buildDir, zipPath, setupPath]) fs.rmSync(p, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });

console.log('Copying Electron runtime...');
copyDirSync(electronDist, releaseDir);

// Rename electron.exe -> Neuron Writer.exe
const targetExe = path.join(releaseDir, 'Neuron Writer.exe');
fs.renameSync(path.join(releaseDir, 'electron.exe'), targetExe);

// Electron's own MIT license stays with the build, under a name that can't be mistaken for ours.
fs.renameSync(path.join(releaseDir, 'LICENSE'), path.join(releaseDir, 'LICENSE.electron.txt'));
fs.copyFileSync(path.join(rootDir, 'LICENSE'), path.join(releaseDir, 'LICENSE.txt'));

// The interface is Vietnamese or English, so Chromium only needs those two locale packs.
const localesDir = path.join(releaseDir, 'locales');
for (const file of fs.readdirSync(localesDir)) {
  if (!['en-US.pak', 'vi.pak'].includes(file)) fs.rmSync(path.join(localesDir, file));
}

// --- 3. Pack the app into resources/app.asar ---------------------------------------------
const resourcesDir = path.join(releaseDir, 'resources');
fs.rmSync(path.join(resourcesDir, 'default_app.asar'), { force: true });

const stageDir = path.join(buildDir, 'app');
fs.mkdirSync(stageDir, { recursive: true });
fs.writeFileSync(
  path.join(stageDir, 'package.json'),
  JSON.stringify({ name: 'neuron-writer', productName: 'Neuron Writer', version: appVersion, main: 'electron/main.cjs' }, null, 2),
  'utf8'
);
fs.mkdirSync(path.join(stageDir, 'electron'));
for (const file of fs.readdirSync(path.join(rootDir, 'electron'))) {
  if (file.endsWith('.cjs')) fs.copyFileSync(path.join(rootDir, 'electron', file), path.join(stageDir, 'electron', file));
}
copyDirSync(path.join(rootDir, 'dist'), path.join(stageDir, 'dist'));
copyDirSync(assetsDir, path.join(stageDir, 'assets'));

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Writes an Electron asar archive (the format @electron/asar produces): a Chromium pickle
 * holding the JSON file tree, then every file's bytes back to back.
 */
function createAsar(srcDir, outFile) {
  const blobs = [];
  let offset = 0;
  const walk = (dir) => {
    const node = { files: {} };
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        node.files[entry.name] = walk(abs);
        continue;
      }
      const data = fs.readFileSync(abs);
      const blockSize = 4 * 1024 * 1024;
      const blocks = [];
      for (let i = 0; i < Math.max(1, data.length); i += blockSize) blocks.push(sha256(data.subarray(i, i + blockSize)));
      node.files[entry.name] = {
        size: data.length,
        offset: String(offset),
        integrity: { algorithm: 'SHA256', hash: sha256(data), blockSize, blocks }
      };
      blobs.push(data);
      offset += data.length;
    }
    return node;
  };
  const json = Buffer.from(JSON.stringify(walk(srcDir)), 'utf8');
  const padded = Math.ceil(json.length / 4) * 4;
  const headerPickle = Buffer.alloc(8 + padded);
  headerPickle.writeUInt32LE(4 + padded, 0);
  headerPickle.writeInt32LE(json.length, 4);
  json.copy(headerPickle, 8);
  const sizePickle = Buffer.alloc(8);
  sizePickle.writeUInt32LE(4, 0);
  sizePickle.writeUInt32LE(headerPickle.length, 4);
  fs.writeFileSync(outFile, Buffer.concat([sizePickle, headerPickle, ...blobs]));
}

console.log('Packing app into resources/app.asar...');
createAsar(stageDir, path.join(resourcesDir, 'app.asar'));

// --- 4. Icon and file properties for Neuron Writer.exe ------------------------------------
const rceditExe = [
  path.join(rootDir, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
  path.join(rootDir, 'node_modules', 'rcedit', 'bin', 'rcedit.exe')
].find((p) => fs.existsSync(p));
if (!rceditExe) throw new Error('rcedit not found. Run npm.cmd ci first.');
console.log('Embedding pink icon & Windows Start Menu metadata into Neuron Writer.exe...');
execFileSync(rceditExe, [
  targetExe,
  '--set-icon', iconPath,
  '--set-version-string', 'ProductName', 'Neuron Writer',
  // Task Manager and "Open with" show FileDescription as the app's name.
  '--set-version-string', 'FileDescription', 'Neuron Writer',
  '--set-version-string', 'CompanyName', 'uynNee',
  '--set-version-string', 'LegalCopyright', copyright,
  '--set-file-version', appVersion,
  '--set-product-version', appVersion,
  '--set-version-string', 'InternalName', 'Neuron Writer',
  '--set-version-string', 'OriginalFilename', 'Neuron Writer.exe'
]);

// --- 5. Optional self-signed Authenticode signature ----------------------------------------
// Signs with a code-signing certificate in CurrentUser\My whose friendly name is
// "Neuron Writer code signing" (override with NW_SIGN_THUMBPRINT). Without one, the build
// is unsigned. A self-signed signature proves the files are unchanged since signing, but
// Windows SmartScreen still warns because no public certificate authority vouches for it.
function findSigningCert() {
  const filter = process.env.NW_SIGN_THUMBPRINT
    ? `$_.Thumbprint -eq '${process.env.NW_SIGN_THUMBPRINT.replace(/[^0-9a-fA-F]/g, '')}'`
    : `$_.FriendlyName -eq 'Neuron Writer code signing'`;
  try {
    const out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert | Where-Object { ${filter} -and $_.NotAfter -gt (Get-Date) -and $_.HasPrivateKey } | Sort-Object NotAfter -Descending | Select-Object -First 1 -ExpandProperty Thumbprint`
    ], { encoding: 'utf8' }).trim();
    return /^[0-9A-F]{40}$/i.test(out) ? out : null;
  } catch {
    return null;
  }
}

const signingThumbprint = findSigningCert();
function sign(file) {
  if (!signingThumbprint) return;
  const status = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `$c = Get-Item 'Cert:\\CurrentUser\\My\\${signingThumbprint}'; ` +
      `$s = Set-AuthenticodeSignature -LiteralPath $env:NW_SIGN_FILE -Certificate $c -HashAlgorithm SHA256; ` +
      `if (-not $s.SignerCertificate) { throw 'not signed' }; $s.Status`
  ], { encoding: 'utf8', env: { ...process.env, NW_SIGN_FILE: file } }).trim();
  console.log(`Signed ${path.basename(file)} (${status === 'Valid' ? 'valid' : 'self-signed, not publicly trusted'}).`);
}
if (!signingThumbprint) console.log('Note: no "Neuron Writer code signing" certificate found; files stay unsigned.');
sign(targetExe);

// --- 6. Portable ZIP ------------------------------------------------------------------------
function dosDateTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/** Zips srcDir as "<topName>/..." with UTF-8 names. Streams to disk one file at a time. */
function writeZip(srcDir, topName, outFile) {
  const files = [];
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const abs = path.join(dir, entry.name);
      const name = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(abs, name);
      else files.push({ abs, name });
    }
  };
  walk(srcDir, topName);

  const fd = fs.openSync(outFile, 'w');
  let offset = 0;
  const central = [];
  const write = (buf) => {
    fs.writeSync(fd, buf);
    offset += buf.length;
  };
  for (const file of files) {
    const data = fs.readFileSync(file.abs);
    const crc = zlib.crc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const method = stored ? 0 : 8;
    const { time, day } = dosDateTime(fs.statSync(file.abs).mtime);
    const name = Buffer.from(file.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const localOffset = offset;
    write(local);
    write(name);
    write(body);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(day, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(localOffset, 42);
    central.push(entry, name);
  }
  const centralStart = offset;
  for (const buf of central) write(buf);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(offset - centralStart, 12);
  end.writeUInt32LE(centralStart, 16);
  write(end);
  fs.closeSync(fd);
}

console.log(`Compressing ${zipName}...`);
writeZip(releaseDir, 'Neuron Writer', zipPath);

// --- 7. Setup .exe and uninstaller, compiled with the C# compiler that ships with Windows ---
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (!fs.existsSync(csc)) throw new Error(`C# compiler not found at ${csc}`);
const frameworkDir = path.dirname(csc);
const installerSrc = path.join(rootDir, 'scripts', 'installer');
const numericVersion = `${appVersion.split(/[-+]/)[0]}.0`;

function buildInfo(title) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return [
    'using System.Reflection;',
    `[assembly: AssemblyTitle("${esc(title)}")]`,
    `[assembly: AssemblyProduct("Neuron Writer")]`,
    `[assembly: AssemblyCompany("uynNee")]`,
    `[assembly: AssemblyCopyright("${esc(copyright)}")]`,
    `[assembly: AssemblyVersion("${numericVersion}")]`,
    `[assembly: AssemblyFileVersion("${numericVersion}")]`,
    `[assembly: AssemblyInformationalVersion("${esc(appVersion)}")]`,
    `namespace NeuronWriterSetup { static class BuildInfo { public const string Version = "${esc(appVersion)}"; } }`,
    ''
  ].join('\r\n');
}

function compile(out, title, extraArgs) {
  const infoFile = path.join(buildDir, `${path.basename(out, '.exe')}.BuildInfo.cs`);
  fs.writeFileSync(infoFile, buildInfo(title), 'utf8');
  execFileSync(csc, [
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    `/win32icon:${iconPath}`,
    `/win32manifest:${path.join(installerSrc, 'setup.manifest')}`,
    `/r:${path.join(frameworkDir, 'System.IO.Compression.dll')}`,
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Core.dll',
    ...extraArgs,
    `/out:${out}`,
    path.join(installerSrc, 'Setup.cs'),
    infoFile
  ], { stdio: 'inherit' });
}

console.log('Compiling uninstaller...');
const uninstaller = path.join(buildDir, 'unins000.exe');
compile(uninstaller, 'Neuron Writer Uninstaller', ['/define:UNINSTALLER']);
sign(uninstaller);

console.log(`Compiling ${setupName}...`);
const logoPng = path.join(buildDir, 'logo.png');
fs.writeFileSync(logoPng, encodePng(renderIconRgba(96), 96));
compile(setupPath, 'Neuron Writer Setup', [
  `/resource:${zipPath},payload.zip`,
  `/resource:${uninstaller},unins000.exe`,
  `/resource:${path.join(rootDir, 'LICENSE')},LICENSE.txt`,
  `/resource:${logoPng},logo.png`
]);
sign(setupPath);

fs.rmSync(buildDir, { recursive: true, force: true });

const mb = (p) => `${(fs.statSync(p).size / 1024 / 1024).toFixed(1)} MB`;
console.log('\nRelease files:');
console.log(`  ${targetExe}`);
console.log(`  ${zipPath} (${mb(zipPath)})`);
console.log(`  ${setupPath} (${mb(setupPath)})`);
