const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');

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
    const entries = await fs.readdir(cfg.vaultPath, { withFileTypes: true });
    const notes = [];
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const fullPath = path.join(cfg.vaultPath, entry.name);
        const [content, stat] = await Promise.all([
          fs.readFile(fullPath, 'utf8'),
          fs.stat(fullPath)
        ]);
        notes.push({
          filename: entry.name,
          title: entry.name.replace(/\.md$/i, ''),
          content,
          updatedAt: stat.mtimeMs || Date.now()
        });
      }
    }
    notes.sort((a, b) => b.updatedAt - a.updatedAt);
    return notes;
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
    const fullPath = path.join(cfg.vaultPath, safeName);
    await fs.writeFile(fullPath, payload.content, 'utf8');
    return true;
  });

  ipcMain.handle('vault:deleteNote', async (_event, filename) => {
    const cfg = readConfig();
    const safeName = path.basename(filename);
    const fullPath = path.join(cfg.vaultPath, safeName);
    if (fsSync.existsSync(fullPath)) {
      await fs.unlink(fullPath);
    }
    return true;
  });

  // Deleting a note from the app moves the file to the Recycle Bin, so it can be restored.
  ipcMain.handle('vault:trashNote', async (_event, filename) => {
    const cfg = readConfig();
    const fullPath = path.join(cfg.vaultPath, path.basename(filename));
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

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
