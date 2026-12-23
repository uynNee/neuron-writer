const { app, BrowserWindow, Menu, ipcMain, dialog, shell, net } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { RELEASES_API, RELEASES_PAGE, isGitHubUrl, readLatestRelease } = require('./updateCheck.cjs');

let mainWindow = null;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'neuron-writer-config.json');
}

function getDefaultVaultPath() {
  if (fsSync.existsSync('D:\\')) {
    return 'D:\\NeuronWriterVault';
  }
  return path.join(app.getPath('documents'), 'NeuronWriterVault');
}

function readConfig() {
  try {
    const p = getConfigPath();
    if (fsSync.existsSync(p)) {
      const data = JSON.parse(fsSync.readFileSync(p, 'utf8'));
      if (data && typeof data.vaultPath === 'string') {
        return data;
      }
    }
  } catch {
    // ignore
  }
  return {
    vaultPath: getDefaultVaultPath(),
    hasCompletedOnboarding: false
  };
}

function writeConfig(nextConfig) {
  try {
    const p = getConfigPath();
    fsSync.mkdirSync(path.dirname(p), { recursive: true });
    fsSync.writeFileSync(p, JSON.stringify(nextConfig, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

const FONT_EXTENSIONS = /\.(ttf|otf|woff2?)$/i;
const WEIGHT_WORDS = [
  ['extralight', 200], ['ultralight', 200], ['semibold', 600], ['demibold', 600],
  ['extrabold', 800], ['ultrabold', 800], ['thin', 100], ['light', 300],
  ['regular', 400], ['book', 400], ['medium', 500], ['bold', 700], ['black', 900], ['heavy', 900]
];

/**
 * Reads family, weight and style from a font file name such as "Quicksand-SemiBold.ttf"
 * or "GoogleSans-Italic-VariableFont_GRAD,opsz,wght.ttf".
 */
function describeFontFile(fileName) {
  const base = fileName.replace(FONT_EXTENSIONS, '');
  const [rawFamily, ...rest] = base.split('-');
  const tail = rest.join('-').toLowerCase();
  const variable = /variable|\[|vf\b/i.test(base);
  const italic = /italic|oblique/i.test(tail);
  let weight = 400;
  for (const [word, value] of WEIGHT_WORDS) {
    if (tail.replace(/[^a-z]/g, '').includes(word)) {
      weight = value;
      break;
    }
  }
  const family = rawFamily
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  return { family, weight, italic, variable };
}

function isSameFolder(a, b) {
  const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32'
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b);
}

async function ensureDirectory(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

const ATTACHMENTS_DIR = 'attachments';
const MAX_FOLDER_DEPTH = 8;

/**
 * A path inside the notes folder from a relative one ("Công việc/Tuxi.md"). Refuses
 * anything that would leave the folder ("..", absolute paths) or that Windows cannot name.
 */
function resolveInVault(vaultPath, rel) {
  const parts = String(rel ?? '').split(/[\\/]+/).filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..' || /[<>:"|?*\u0000-\u001f]/.test(p))) {
    throw new Error('badPath');
  }
  const root = path.resolve(vaultPath);
  const full = path.resolve(root, ...parts);
  if (full !== root && !full.toLowerCase().startsWith(root.toLowerCase() + path.sep)) throw new Error('badPath');
  return full;
}

/** Folders that hold notes: everything except attachments/ and hidden folders. */
function isNoteFolder(name, depth) {
  return !name.startsWith('.') && !(depth === 0 && name.toLowerCase() === ATTACHMENTS_DIR);
}

/** Every note in the notes folder and its subfolders, and every subfolder (as "a/b"). */
async function readVaultTree(vaultPath) {
  const notes = [];
  const folders = [];
  const walk = async (dir, rel, depth) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth >= MAX_FOLDER_DEPTH || !isNoteFolder(entry.name, depth)) continue;
        const sub = rel ? `${rel}/${entry.name}` : entry.name;
        folders.push(sub);
        await walk(full, sub, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const [content, stat] = await Promise.all([fs.readFile(full, 'utf8'), fs.stat(full)]);
        notes.push({
          filename: entry.name,
          title: entry.name.replace(/\.md$/i, ''),
          folder: rel,
          content,
          updatedAt: stat.mtimeMs || Date.now()
        });
      }
    }
  };
  await walk(vaultPath, '', 0);
  notes.sort((a, b) => b.updatedAt - a.updatedAt);
  return { notes, folders };
}
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp']);

// The app's name everywhere Windows shows it (taskbar grouping, notifications, jump lists),
// instead of "Electron" or the package name.
app.setName('Neuron Writer');
if (process.platform === 'win32') app.setAppUserModelId('NeuronWriter.App');

function createWindow() {
  const iconPath = path.join(__dirname, '../assets/icon.ico');
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 800,
    minWidth: 760,
    minHeight: 540,
    backgroundColor: '#FFFBFD',
    title: 'Neuron Writer',
    icon: fsSync.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#FAF0F5',
      symbolColor: '#7D616D',
      height: 38
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const distIndex = path.join(__dirname, '../dist/index.html');
  mainWindow.loadFile(distIndex);
}

app.whenReady().then(() => {
  // The window has no menu bar; dropping the default menu also frees Ctrl+W, Ctrl+R and
  // Ctrl+N for the app's own shortcuts (close tab, no accidental reload, new note).
  Menu.setApplicationMenu(null);

  ipcMain.handle('vault:getInfo', async () => {
    const cfg = readConfig();
    await ensureDirectory(cfg.vaultPath);
    return cfg;
  });

  ipcMain.handle('vault:completeOnboarding', async () => {
    const cfg = readConfig();
    const updated = { ...cfg, hasCompletedOnboarding: true };
    writeConfig(updated);
    return updated;
  });

  ipcMain.handle('vault:pickFolder', async (_event, title) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) {
      return null;
    }
    const chosen = result.filePaths[0];
    await ensureDirectory(chosen);
    const cfg = readConfig();
    const updated = { ...cfg, vaultPath: chosen };
    writeConfig(updated);
    return updated;
  });

  ipcMain.handle('vault:confirmDelete', async (_event, message, buttons) => {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      message,
      buttons,
      defaultId: 0,
      cancelId: 0
    });
    return response === 1;
  });

  ipcMain.handle('vault:setFolderPath', async (_event, rawPath) => {
    try {
      const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
      if (!trimmed) {
        return { ok: false, error: 'empty' };
      }
      if (!path.isAbsolute(trimmed)) {
        return {
          ok: false,
          error: 'absolute'
        };
      }
      const normalized = path.normalize(trimmed);
      await ensureDirectory(normalized);
      const cfg = readConfig();
      const updated = { ...cfg, vaultPath: normalized };
      writeConfig(updated);
      return { ok: true, vaultPath: normalized };
    } catch {
      return { ok: false, error: 'unavailable' };
    }
  });

  ipcMain.handle('vault:loadNotes', async () => {
    const cfg = readConfig();
    await ensureDirectory(cfg.vaultPath);
    return (await readVaultTree(cfg.vaultPath)).notes;
  });

  ipcMain.handle('vault:listFolders', async () => {
    const cfg = readConfig();
    await ensureDirectory(cfg.vaultPath);
    return (await readVaultTree(cfg.vaultPath)).folders;
  });

  ipcMain.handle('vault:createFolder', async (_event, rel) => {
    const cfg = readConfig();
    const full = resolveInVault(cfg.vaultPath, rel);
    if (full === path.resolve(cfg.vaultPath)) throw new Error('badPath');
    if (fsSync.existsSync(full)) return 'exists';
    await fs.mkdir(full, { recursive: true });
    return 'created';
  });

  // Moves a note file to another folder (or renames it). Never replaces a file.
  ipcMain.handle('vault:moveNote', async (_event, fromRel, toRel) => {
    const cfg = readConfig();
    const from = resolveInVault(cfg.vaultPath, fromRel);
    const to = resolveInVault(cfg.vaultPath, toRel);
    if (!/\.md$/i.test(from) || !/\.md$/i.test(to)) throw new Error('notANote');
    if (from.toLowerCase() !== to.toLowerCase() && fsSync.existsSync(to)) return 'exists';
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.rename(from, to);
    return 'moved';
  });

  ipcMain.handle('vault:saveNote', async (_event, payload) => {
    const cfg = readConfig();
    // A write queued for one notes folder must never land in another one
    // (e.g. retrying a failed save after the user switched folders).
    if (payload.vaultPath && !isSameFolder(payload.vaultPath, cfg.vaultPath)) {
      throw new Error('vaultChanged');
    }
    await ensureDirectory(cfg.vaultPath);
    const safeName = path.basename(payload.filename);
    const dir = resolveInVault(cfg.vaultPath, payload.folder);
    await ensureDirectory(dir);
    const fullPath = path.join(dir, safeName);
    // A new or restored note must never replace a file that is already there.
    try {
      await fs.writeFile(fullPath, payload.content, { encoding: 'utf8', flag: payload.exclusive ? 'wx' : 'w' });
    } catch (error) {
      if (error && error.code === 'EEXIST') throw new Error('exists');
      throw error;
    }
    return true;
  });

  ipcMain.handle('vault:deleteNote', async (_event, relPath) => {
    const cfg = readConfig();
    const fullPath = resolveInVault(cfg.vaultPath, relPath);
    if (!/\.md$/i.test(fullPath)) throw new Error('notANote');
    if (fsSync.existsSync(fullPath)) {
      await fs.unlink(fullPath);
    }
    return true;
  });

  // Deleting a note from the app moves the file to the Recycle Bin, so it can be restored.
  ipcMain.handle('vault:trashNote', async (_event, relPath) => {
    const cfg = readConfig();
    const fullPath = resolveInVault(cfg.vaultPath, relPath);
    if (!/\.md$/i.test(fullPath)) throw new Error('notANote');
    if (fsSync.existsSync(fullPath)) {
      await shell.trashItem(fullPath);
    }
    return true;
  });

  ipcMain.handle('vault:openFolder', async () => {
    const cfg = readConfig();
    await ensureDirectory(cfg.vaultPath);
    const error = await shell.openPath(cfg.vaultPath);
    return error === '';
  });

  // ---- Fonts from a user-chosen folder -------------------------------------------------
  ipcMain.handle('fonts:pickFolder', async (_event, title) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title,
      properties: ['openDirectory']
    });
    return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
  });

  ipcMain.handle('fonts:scan', async (_event, folder) => {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) return { ok: false, fonts: [] };
    const found = [];
    const walk = async (dir, depth) => {
      if (depth > 4 || found.length >= 400) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full, depth + 1);
        } else if (FONT_EXTENSIONS.test(entry.name)) {
          found.push({ file: full, ...describeFontFile(entry.name) });
        }
      }
    };
    if (!fsSync.existsSync(folder)) return { ok: false, fonts: [] };
    await walk(folder, 0);
    return { ok: true, fonts: found };
  });

  ipcMain.handle('fonts:read', async (_event, file) => {
    // Only font files can be read through this channel.
    if (typeof file !== 'string' || !path.isAbsolute(file) || !FONT_EXTENSIONS.test(file)) {
      throw new Error('notAFont');
    }
    const data = await fs.readFile(file);
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  });

  // ---- Images pasted or dropped into a note --------------------------------------------
  // Saved in "<notes folder>/attachments/" and referenced from Markdown as
  // ![](attachments/name.png), so notes stay plain files that other apps can open.
  ipcMain.handle('vault:saveAttachment', async (_event, rawName, data) => {
    const cfg = readConfig();
    const dir = path.join(cfg.vaultPath, ATTACHMENTS_DIR);
    await ensureDirectory(dir);
    const ext = path.extname(String(rawName)).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) throw new Error('notAnImage');
    const stem = path.basename(String(rawName), ext).replace(/[\\/:*?"<>|]/g, '-').slice(0, 80) || 'image';
    let name = `${stem}${ext}`;
    for (let n = 2; fsSync.existsSync(path.join(dir, name)); n++) name = `${stem}-${n}${ext}`;
    await fs.writeFile(path.join(dir, name), Buffer.from(data));
    return `${ATTACHMENTS_DIR}/${name}`;
  });

  ipcMain.handle('vault:readAttachment', async (_event, relPath) => {
    const cfg = readConfig();
    const full = path.resolve(cfg.vaultPath, String(relPath));
    // Only files inside the notes folder, and only images.
    const inside = full.toLowerCase().startsWith(path.resolve(cfg.vaultPath).toLowerCase() + path.sep);
    if (!inside || !IMAGE_EXTENSIONS.has(path.extname(full).toLowerCase())) throw new Error('notAllowed');
    const data = await fs.readFile(full);
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  });

  // ---- Window chrome ----------------------------------------------------------------------
  ipcMain.handle('window:setTitleBarColors', (_event, colors) => {
    if (mainWindow && typeof mainWindow.setTitleBarOverlay === 'function' && colors) {
      mainWindow.setTitleBarOverlay({
        color: String(colors.color),
        symbolColor: String(colors.symbolColor),
        height: 38
      });
    }
  });

  // Zoom of the whole window (Settings → Interface size). Ctrl +/- changes the writing
  // size instead, so the two never fight.
  ipcMain.handle('window:setZoom', (_event, factor) => {
    const f = Number(factor);
    if (mainWindow && f >= 0.5 && f <= 2) mainWindow.webContents.setZoomFactor(f);
  });

  registerUpdateHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// ---- About & updates (Settings) -----------------------------------------------------------
// Offline-first: nothing here runs until the user clicks "Check for updates". The renderer
// never passes URLs or paths in; main keeps the last checked release and only downloads,
// opens or runs files from it.

const UPDATE_TIMEOUT_MS = 20000;
let latestRelease = null;
let downloadedInstaller = null;
let activeDownload = null;

/** How this copy runs: 'installed' (has the uninstaller beside it), 'portable' or 'dev'. */
function getInstallKind() {
  if (!app.isPackaged) return 'dev';
  const dir = path.dirname(process.execPath);
  return fsSync.existsSync(path.join(dir, 'unins000.exe')) ? 'installed' : 'portable';
}

function fetchWithTimeout(url, options = {}, timeoutMs = UPDATE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const outer = options.signal;
  if (outer) outer.addEventListener('abort', () => controller.abort(), { once: true });
  return net
    .fetch(url, {
      ...options,
      signal: controller.signal,
      headers: { 'User-Agent': `NeuronWriter/${app.getVersion()}`, ...(options.headers || {}) }
    })
    .finally(() => clearTimeout(timer));
}

function updateDownloadDir() {
  return path.join(app.getPath('temp'), 'neuron-writer-update');
}

function registerUpdateHandlers() {
  // An installer downloaded by an earlier "Update now" is no longer needed once the app runs again.
  fs.rm(updateDownloadDir(), { recursive: true, force: true }).catch(() => {});

  ipcMain.handle('app:getInfo', () => ({
    version: app.getVersion(),
    installKind: getInstallKind()
  }));

  ipcMain.handle('update:check', async () => {
    latestRelease = null;
    try {
      const response = await fetchWithTimeout(RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        cache: 'no-store'
      });
      if (!response.ok) return { status: 'error', error: response.status === 404 ? 'notFound' : 'server' };
      const result = readLatestRelease(await response.json(), app.getVersion());
      if (result.status === 'available') latestRelease = result;
      return result;
    } catch {
      return { status: 'error', error: 'network' };
    }
  });

  ipcMain.handle('update:download', async (event) => {
    const asset = latestRelease?.setup;
    if (!asset) return { ok: false, error: 'notAvailable' };
    if (activeDownload) return { ok: false, error: 'busy' };
    const dir = updateDownloadDir();
    const target = path.join(dir, path.basename(asset.name));
    const partial = `${target}.part`;
    const controller = new AbortController();
    activeDownload = controller;
    downloadedInstaller = null;
    try {
      await fs.mkdir(dir, { recursive: true });
      // The whole download may take a while on a slow line; the timeout only guards the start.
      const response = await fetchWithTimeout(asset.url, { signal: controller.signal, cache: 'no-store' }, 60000);
      if (!response.ok || !response.body || !isGitHubUrl(response.url || asset.url)) {
        throw new Error('network');
      }
      const total = Number(response.headers.get('content-length')) || asset.size || 0;
      const hash = crypto.createHash('sha256');
      const out = fsSync.createWriteStream(partial);
      const reader = response.body.getReader();
      let received = 0;
      let lastSent = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          hash.update(chunk);
          if (!out.write(chunk)) await new Promise((resolve) => out.once('drain', resolve));
          received += chunk.length;
          const now = Date.now();
          if (now - lastSent > 120 && !event.sender.isDestroyed()) {
            lastSent = now;
            event.sender.send('update:progress', { received, total });
          }
        }
      } finally {
        await new Promise((resolve) => out.end(resolve));
      }
      if (!event.sender.isDestroyed()) event.sender.send('update:progress', { received, total: total || received });
      const digest = hash.digest('hex');
      const head = Buffer.alloc(2);
      const fd = await fs.open(partial, 'r');
      await fd.read(head, 0, 2, 0);
      await fd.close();
      const sizeMismatch = asset.size > 0 && received !== asset.size;
      if (head.toString('latin1') !== 'MZ' || sizeMismatch || (asset.sha256 && asset.sha256 !== digest)) {
        await fs.rm(partial, { force: true });
        return { ok: false, error: 'checksum' };
      }
      await fs.rm(target, { force: true });
      await fs.rename(partial, target);
      downloadedInstaller = target;
      return { ok: true };
    } catch {
      await fs.rm(partial, { force: true }).catch(() => {});
      return { ok: false, error: controller.signal.aborted ? 'cancelled' : 'network' };
    } finally {
      activeDownload = null;
    }
  });

  ipcMain.handle('update:cancel', () => {
    activeDownload?.abort();
  });

  // Starts the downloaded installer for this install folder, then quits so files can be replaced.
  // The installer waits for this process to exit before copying.
  ipcMain.handle('update:install', async (_event, locale) => {
    if (!downloadedInstaller || !fsSync.existsSync(downloadedInstaller)) return { ok: false, error: 'notAvailable' };
    if (getInstallKind() !== 'installed') return { ok: false, error: 'notInstalled' };
    try {
      const args = [`--dir=${path.dirname(process.execPath)}`, '--update', `--wait-pid=${process.pid}`];
      if (locale === 'vi' || locale === 'en') args.push(`--lang=${locale}`);
      // Reopen with the same profile folder if the app was started with one.
      const profileDir = app.commandLine.getSwitchValue('user-data-dir');
      if (profileDir) args.push(`--app-user-data-dir=${profileDir}`);
      const child = spawn(downloadedInstaller, args, { detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
    } catch {
      return { ok: false, error: 'launch' };
    }
    setTimeout(() => app.quit(), 150);
    return { ok: true };
  });

  ipcMain.handle('update:openPage', async (_event, which) => {
    const url =
      which === 'zip' && latestRelease?.zip ? latestRelease.zip.url : latestRelease?.pageUrl || RELEASES_PAGE;
    if (isGitHubUrl(url)) await shell.openExternal(url);
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
