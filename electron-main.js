import { app, BrowserWindow, shell, ipcMain, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import electronUpdater from 'electron-updater';
const { autoUpdater } = electronUpdater;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;

// Configure autoUpdater
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;

function setupAutoUpdater(win) {
  autoUpdater.on('checking-for-update', () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('checking-for-update');
    }
  });

  autoUpdater.on('update-available', (info) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('update-available', {
        version: info.version,
        releaseDate: info.releaseDate,
        releaseNotes: info.releaseNotes,
      });
    }
  });

  autoUpdater.on('update-not-available', (info) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('update-not-available', {
        version: info?.version,
      });
    }
  });

  autoUpdater.on('download-progress', (progressObj) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('download-progress', {
        percent: progressObj.percent,
        bytesPerSecond: progressObj.bytesPerSecond,
        transferred: progressObj.transferred,
        total: progressObj.total,
      });
    }
  });

  autoUpdater.on('update-downloaded', (info) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('update-downloaded', {
        version: info.version,
        releaseDate: info.releaseDate,
      });
    }
  });

  autoUpdater.on('error', (err) => {
    console.error('Error in autoUpdater:', err);
    if (win && !win.isDestroyed()) {
      let rawMsg = (err == null ? 'Error desconocido al actualizar' : (err.message || err)).toString();
      let friendly = rawMsg;
      if (rawMsg.includes('Please check update first')) {
        friendly = 'Por favor verifica primero las actualizaciones con el servidor antes de iniciar la descarga.';
      } else if (rawMsg.includes('latest.yml') || rawMsg.includes('404')) {
        friendly = 'No se encontró el manifiesto de actualización (latest.yml) en GitHub Releases. Utiliza el botón de descarga manual del instalador (.exe).';
      } else if (rawMsg.includes('dev-app-update.yml')) {
        friendly = 'El actualizador automático en 1 clic opera en la versión instalada (.exe). Puedes descargar el instalador directamente.';
      }
      win.webContents.send('update-error', {
        message: friendly,
      });
    }
  });
}

// IPC Handlers
ipcMain.handle('get-app-version', () => {
  return app.getVersion();
});

ipcMain.handle('check-for-updates', async () => {
  try {
    const result = await autoUpdater.checkForUpdates();
    return { success: true, updateInfo: result?.updateInfo };
  } catch (error) {
    console.error('Error checking for updates:', error);
    return { success: false, error: error?.message || 'Error al comprobar actualizaciones en GitHub' };
  }
});

ipcMain.handle('start-download-update', async () => {
  try {
    // electron-updater requiere que checkForUpdates() se haya ejecutado previamente para inicializar el contexto de descarga
    await autoUpdater.checkForUpdates();
    await autoUpdater.downloadUpdate();
    return { success: true };
  } catch (error) {
    console.error('Error downloading update:', error);
    return { success: false, error: error?.message || 'Error al descargar la actualización' };
  }
});

ipcMain.handle('quit-and-install', () => {
  // Silent is false, isForceRunAfter is true so the app starts immediately after update
  autoUpdater.quitAndInstall(false, true);
});

// =========================================================================
// LOCAL BACKUP & EXCEL AUTO-EXPORT IPC HANDLERS (4-Layer CR7.90 System)
// =========================================================================
function getDefaultAppDir() {
  const dir = path.join(app.getPath('documents'), 'ControlDePagos');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getDefaultBackupsDir() {
  const dir = path.join(getDefaultAppDir(), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function writeAndRotateInDir(targetDir, filename, content, keepCount, fileRegexSource) {
  await fs.promises.mkdir(targetDir, { recursive: true });
  const filePath = path.join(targetDir, filename);
  await fs.promises.writeFile(filePath, content, 'utf8');

  if (fileRegexSource && keepCount > 0) {
    const pattern = new RegExp(fileRegexSource);
    const entries = await fs.promises.readdir(targetDir, { withFileTypes: true });
    const matching = entries
      .filter((ent) => ent.isFile() && pattern.test(ent.name))
      .map((ent) => ent.name)
      .sort((a, b) => a.localeCompare(b));

    while (matching.length > keepCount) {
      const oldest = matching.shift();
      if (oldest) {
        try {
          await fs.promises.unlink(path.join(targetDir, oldest));
        } catch {
          // ignore deletion failure on locked file
        }
      }
    }
  }

  return filePath;
}

ipcMain.handle('backup-get-default-path', () => {
  try {
    return {
      mainFilePath: path.join(getDefaultAppDir(), 'control_pagos_datos.json'),
      defaultBackupsDir: getDefaultBackupsDir()
    };
  } catch (err) {
    return { mainFilePath: '', defaultBackupsDir: '' };
  }
});

ipcMain.handle('backup-choose-directory', async (_event, currentPath) => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: 'Elegir carpeta para copias de seguridad y Excel',
    defaultPath: currentPath && fs.existsSync(currentPath) ? currentPath : app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return { canceled: true, path: '' };
  }
  return { canceled: false, path: result.filePaths[0] };
});

ipcMain.handle('backup-write-main', async (_event, jsonContent) => {
  try {
    const mainDir = getDefaultAppDir();
    const mainFile = path.join(mainDir, 'control_pagos_datos.json');
    await fs.promises.writeFile(mainFile, jsonContent, 'utf8');
    return { success: true, filePath: mainFile };
  } catch (err) {
    return { success: false, error: err?.message || 'Error writing main backup file' };
  }
});

ipcMain.handle('backup-write-daily', async (_event, payload) => {
  const { filename, content, keepCount = 14, fileRegexSource, preferredDir = '' } = payload || {};
  const defaultDir = getDefaultBackupsDir();
  const cleanPreferred = (preferredDir || '').trim();

  if (cleanPreferred) {
    try {
      const filePath = await writeAndRotateInDir(
        cleanPreferred,
        filename,
        content,
        keepCount,
        fileRegexSource
      );
      return {
        success: true,
        usedDir: cleanPreferred,
        usedFallback: false,
        filePath
      };
    } catch (err) {
      console.warn('Preferred backup dir failed, falling back to Plan B:', err);
    }
  }

  try {
    const filePath = await writeAndRotateInDir(
      defaultDir,
      filename,
      content,
      keepCount,
      fileRegexSource
    );
    return {
      success: true,
      usedDir: defaultDir,
      usedFallback: Boolean(cleanPreferred),
      filePath
    };
  } catch (err) {
    return {
      success: false,
      usedDir: '',
      usedFallback: true,
      error: err?.message || 'Error writing daily backup'
    };
  }
});

ipcMain.handle('backup-save-manual', async (_event, payload) => {
  const { defaultFilename, content, filters } = payload || {};
  const result = await dialog.showSaveDialog(mainWindow || undefined, {
    title: 'Guardar copia de seguridad',
    defaultPath: path.join(app.getPath('documents'), defaultFilename || 'copia_seguridad.json'),
    filters: filters || [{ name: 'Archivo JSON', extensions: ['json'] }]
  });
  if (result.canceled || !result.filePath) {
    return { saved: false, canceled: true, filePath: '' };
  }
  await fs.promises.writeFile(result.filePath, content, 'utf8');
  return { saved: true, canceled: false, filePath: result.filePath };
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'Control de Cobranzas',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'electron-preload.cjs'),
    },
  });

  setupAutoUpdater(mainWindow);

  // Load the built index.html from dist
  mainWindow.loadFile(path.join(__dirname, 'dist/index.html'));

  // Open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // Hide default menu bar (can be toggled on with Alt)
  mainWindow.setMenuBarVisibility(false);
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
