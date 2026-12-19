import { app, BrowserWindow, shell, ipcMain, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import electronUpdaterPkg from 'electron-updater';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Single instance lock prevents duplicate windows and NSIS file lock conflicts during updates
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

function getAutoUpdater() {
  return electronUpdaterPkg?.autoUpdater || null;
}

const GITHUB_OWNER = 'ronnygiesbrecht75';
const GITHUB_REPO = 'Control-de-Facturas-Pendientes';
const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
const TEMP_UPDATES_FOLDER = 'control-de-cobranzas-updates';
const PROGRESS_THROTTLE_MS = 200;

let mainWindow = null;

// Hybrid updater state
let autoUpdaterConfigured = false;
let activeUpdaterMode = null; // 'differential' | 'direct' | null
let activeUpdaterCancellationToken = null;
let directAbortController = null;
let isDownloadingDifferential = false;
let differentialCanceled = false;
let downloadedViaAutoUpdater = false;
let downloadedInstallerPath = null;
let pendingUpdate = null;
let lastProgressEmitAt = 0;

// =========================================================================
// SECURITY & VERSION HELPERS (Hybrid 3-Path Auto-Updater)
// =========================================================================

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', payload);
  }
}

function isNewerSemver(latest, current) {
  const a = String(latest || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const b = String(current || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

// Guard 1: Only allow HTTPS requests/links to official GitHub domains
function isAllowedGitHubUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase();
    return h === 'github.com' || h === 'api.github.com' || h.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

// Guard 2: Strip directory traversal and restrict installer name to safe .exe
function sanitizeExeFileName(rawName, fallbackVersion = '') {
  const base = path.basename(String(rawName || '').trim());
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/-+/g, '-');
  if (cleaned && cleaned.toLowerCase().endsWith('.exe')) {
    return cleaned;
  }
  const safeVer = String(fallbackVersion || '').replace(/[^a-zA-Z0-9._-]/g, '');
  return safeVer ? `Control-de-Cobranzas-Setup-${safeVer}.exe` : 'Control-de-Cobranzas-Setup.exe';
}

// Guard 3: Verify Windows PE signature ('MZ' = 0x4D 0x5A) before executing any downloaded .exe
function hasWindowsPeHeader(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(2);
    const bytesRead = fs.readSync(fd, buf, 0, 2, 0);
    return bytesRead === 2 && buf[0] === 0x4d && buf[1] === 0x5a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

function formatReleaseNotesText(rawNotes) {
  if (!rawNotes) return '';
  let text = '';
  if (Array.isArray(rawNotes)) {
    text = rawNotes
      .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (entry && typeof entry === 'object' && entry.note) return String(entry.note);
        return '';
      })
      .filter(Boolean)
      .join('\n');
  } else {
    text = String(rawNotes);
  }

  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup failures
  }
}

function getTempUpdatesDir() {
  const dir = path.join(app.getPath('temp'), TEMP_UPDATES_FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// =========================================================================
// PATH A: DIFFERENTIAL AUTO-UPDATER (electron-updater + .blockmap)
// =========================================================================

function configureAutoUpdater() {
  const autoUpdater = getAutoUpdater();
  if (autoUpdaterConfigured || !autoUpdater) return autoUpdater;

  autoUpdaterConfigured = true;
  autoUpdater.autoDownload = false; // Always ask the user first
  autoUpdater.autoInstallOnAppQuit = false; // Never install unexpectedly on close
  autoUpdater.autoRunAppAfterInstall = true; // Reopen automatically after update
  autoUpdater.disableDifferentialDownload = false; // Enable .blockmap differential patches
  autoUpdater.disableWebInstaller = true; // Use full NSIS installer

  autoUpdater.on('download-progress', (p) => {
    if (!isDownloadingDifferential || !pendingUpdate) return;
    const now = Date.now();
    if (now - lastProgressEmitAt < PROGRESS_THROTTLE_MS && (p?.percent || 0) < 100) return;
    lastProgressEmitAt = now;

    sendUpdateStatus({
      status: 'downloading',
      version: pendingUpdate.version,
      fileName: pendingUpdate.fileName,
      percent: Math.min(99, Math.max(0, Math.round(Number(p?.percent) || 0))),
      transferred: Number(p?.transferred) || 0,
      total: Number(p?.total) || pendingUpdate.total || 0,
      bytesPerSecond: Math.round(Number(p?.bytesPerSecond) || 0),
    });
  });

  return autoUpdater;
}

// =========================================================================
// PATH B: DIRECT GITHUB RELEASES API CHECK & STREAMING DOWNLOAD
// =========================================================================

async function fetchLatestGitHubReleaseData() {
  if (!isAllowedGitHubUrl(GITHUB_RELEASES_API)) {
    throw new Error('URL de repositorio no autorizada.');
  }

  const response = await fetch(GITHUB_RELEASES_API, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ControlDeCobranzas-Updater',
    },
  });

  if (!response.ok) {
    throw new Error(`No se pudo consultar GitHub Releases (HTTP ${response.status}).`);
  }

  const data = await response.json();
  const latest = String(data?.tag_name || data?.name || '')
    .trim()
    .replace(/^v/i, '');
  const assets = Array.isArray(data?.assets) ? data.assets : [];
  const exeAsset = assets.find((a) => String(a?.name || '').toLowerCase().endsWith('.exe'));
  const rawDownloadUrl = exeAsset?.browser_download_url || '';
  const validDownloadUrl = rawDownloadUrl && isAllowedGitHubUrl(rawDownloadUrl) ? rawDownloadUrl : '';
  const htmlUrl = data?.html_url && isAllowedGitHubUrl(data.html_url) ? data.html_url : GITHUB_RELEASES_PAGE;

  return {
    latest,
    fileName: sanitizeExeFileName(exeAsset?.name, latest),
    total: Number(exeAsset?.size) || 0,
    downloadUrl: validDownloadUrl,
    releaseNotes: formatReleaseNotesText(data?.body || ''),
    htmlUrl,
  };
}

async function checkForDirectGitHubRelease({ silent = false } = {}) {
  try {
    const release = await fetchLatestGitHubReleaseData();
    if (!release.latest) {
      throw new Error('No se encontró una versión publicada válida en GitHub Releases.');
    }

    const currentVersion = app.getVersion();
    if (!isNewerSemver(release.latest, currentVersion)) {
      pendingUpdate = null;
      activeUpdaterMode = null;
      if (!silent) {
        sendUpdateStatus({ status: 'up-to-date', version: currentVersion });
      }
      return { ok: true, updateAvailable: false, version: currentVersion };
    }

    if (!release.downloadUrl) {
      const msg = 'Se encontró una nueva versión, pero aún no hay un instalador .exe disponible.';
      if (!silent) {
        sendUpdateStatus({ status: 'error', error: msg, htmlUrl: release.htmlUrl });
      }
      return { ok: false, error: msg, htmlUrl: release.htmlUrl };
    }

    activeUpdaterMode = 'direct';
    downloadedViaAutoUpdater = false;
    downloadedInstallerPath = null;
    pendingUpdate = {
      version: release.latest,
      fileName: release.fileName,
      total: release.total,
      releaseNotes: release.releaseNotes,
      htmlUrl: release.htmlUrl,
      downloadUrl: release.downloadUrl,
    };

    sendUpdateStatus({
      status: 'available',
      version: pendingUpdate.version,
      fileName: pendingUpdate.fileName,
      total: pendingUpdate.total,
      releaseNotes: pendingUpdate.releaseNotes,
      htmlUrl: pendingUpdate.htmlUrl,
    });
    return { ok: true, updateAvailable: true, version: release.latest };
  } catch (err) {
    const message = err?.message || 'Error al comprobar actualizaciones en GitHub.';
    if (!silent) {
      sendUpdateStatus({ status: 'error', error: message, htmlUrl: GITHUB_RELEASES_PAGE });
    }
    return { ok: false, error: message, htmlUrl: GITHUB_RELEASES_PAGE };
  }
}

async function checkForGitHubUpdate({ silent = false } = {}) {
  if (!silent) {
    sendUpdateStatus({ status: 'checking' });
  }

  if (app.isPackaged) {
    const autoUpdater = configureAutoUpdater();
    if (autoUpdater) {
      try {
        const result = await autoUpdater.checkForUpdates();
        const info = result?.updateInfo;
        if (info?.version) {
          const latest = String(info.version).trim().replace(/^v/i, '');
          const currentVersion = app.getVersion();
          if (!isNewerSemver(latest, currentVersion)) {
            pendingUpdate = null;
            activeUpdaterMode = null;
            if (!silent) {
              sendUpdateStatus({ status: 'up-to-date', version: currentVersion });
            }
            return { ok: true, updateAvailable: false, version: currentVersion };
          }

          const firstFile = Array.isArray(info.files) && info.files.length > 0 ? info.files[0] : null;
          const fileName = sanitizeExeFileName(firstFile?.url || info.path, latest);
          const total = Number(firstFile?.size) || 0;
          const releaseNotes = formatReleaseNotesText(info.releaseNotes);

          activeUpdaterMode = 'differential';
          activeUpdaterCancellationToken = result?.cancellationToken || null;
          downloadedViaAutoUpdater = false;
          downloadedInstallerPath = null;
          pendingUpdate = {
            version: latest,
            fileName,
            total,
            releaseNotes,
            htmlUrl: GITHUB_RELEASES_PAGE,
            downloadUrl: '',
          };

          sendUpdateStatus({
            status: 'available',
            version: pendingUpdate.version,
            fileName: pendingUpdate.fileName,
            total: pendingUpdate.total,
            releaseNotes: pendingUpdate.releaseNotes,
            htmlUrl: pendingUpdate.htmlUrl,
          });
          return { ok: true, updateAvailable: true, version: latest };
        }
      } catch (err) {
        console.warn('Fallo diferencial, usando API directa (Plan B):', err?.message || err);
      }
    }
  }

  // Plan B: direct GitHub Releases API check (dev mode or differential failure)
  return checkForDirectGitHubRelease({ silent });
}

async function downloadDirectExeUpdate(autoInstall = true) {
  let target = pendingUpdate;

  // Ensure direct download URL is available if we fell back from Path A
  if (!target?.downloadUrl) {
    try {
      const release = await fetchLatestGitHubReleaseData();
      if (!release.downloadUrl) {
        throw new Error('No se encontró un archivo instalador (.exe) en la última versión de GitHub.');
      }
      target = {
        version: release.latest || target?.version || '',
        fileName: release.fileName,
        total: release.total || target?.total || 0,
        releaseNotes: release.releaseNotes || target?.releaseNotes || '',
        htmlUrl: release.htmlUrl || target?.htmlUrl || GITHUB_RELEASES_PAGE,
        downloadUrl: release.downloadUrl,
      };
      pendingUpdate = target;
    } catch (err) {
      const message = err?.message || 'No se pudo obtener el enlace del instalador en GitHub.';
      sendUpdateStatus({ status: 'error', error: message, htmlUrl: target?.htmlUrl || GITHUB_RELEASES_PAGE });
      return { ok: false, error: message };
    }
  }

  if (!isAllowedGitHubUrl(target.downloadUrl)) {
    const message = 'La URL de descarga fue bloqueada por seguridad.';
    sendUpdateStatus({ status: 'error', error: message, htmlUrl: target.htmlUrl || GITHUB_RELEASES_PAGE });
    return { ok: false, error: message };
  }

  const updatesDir = getTempUpdatesDir();
  const safeName = sanitizeExeFileName(target.fileName, target.version);
  const finalPath = path.join(updatesDir, safeName);
  const partPath = `${finalPath}.part`;

  // Clean previous partial file
  safeUnlink(partPath);
  directAbortController = new AbortController();
  const startedAt = Date.now();
  lastProgressEmitAt = 0;

  sendUpdateStatus({
    status: 'downloading',
    version: target.version,
    fileName: safeName,
    percent: 0,
    transferred: 0,
    total: target.total || 0,
    bytesPerSecond: 0,
  });

  try {
    const response = await fetch(target.downloadUrl, {
      redirect: 'follow',
      signal: directAbortController.signal,
      headers: {
        'User-Agent': 'ControlDeCobranzas-Updater',
      },
    });

    // Verify redirected destination is still an official GitHub HTTPS host
    if (response.url && !isAllowedGitHubUrl(response.url)) {
      throw new Error('La redirección de descarga apunta a un dominio no autorizado.');
    }

    if (!response.ok || !response.body) {
      throw new Error(`Error al descargar el instalador (HTTP ${response.status}).`);
    }

    const headerTotal = Number(response.headers.get('content-length')) || 0;
    const totalBytes = headerTotal || target.total || 0;
    let transferred = 0;

    // Guard 4: Atomic streaming write to .part -> renameSync
    await new Promise((resolve, reject) => {
      const fileStream = fs.createWriteStream(partPath);
      const readable = Readable.fromWeb(response.body);

      const cleanupError = (err) => {
        try {
          readable.destroy();
        } catch {}
        try {
          fileStream.destroy();
        } catch {}
        reject(err);
      };

      readable.on('data', (chunk) => {
        transferred += chunk.length;
        const now = Date.now();
        if (now - lastProgressEmitAt >= PROGRESS_THROTTLE_MS) {
          lastProgressEmitAt = now;
          const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
          const bytesPerSecond = Math.round(transferred / elapsedSec);
          const percent = totalBytes > 0 ? Math.min(99, Math.round((transferred / totalBytes) * 100)) : 0;

          sendUpdateStatus({
            status: 'downloading',
            version: target.version,
            fileName: safeName,
            percent,
            transferred,
            total: totalBytes,
            bytesPerSecond,
          });
        }
      });

      readable.on('error', cleanupError);
      fileStream.on('error', cleanupError);
      fileStream.on('finish', resolve);
      readable.pipe(fileStream);
    });

    directAbortController = null;

    // Replace destination atomically
    safeUnlink(finalPath);
    fs.renameSync(partPath, finalPath);

    // Guard 3: Verify Windows PE header ('MZ')
    if (!hasWindowsPeHeader(finalPath)) {
      safeUnlink(finalPath);
      throw new Error('El archivo descargado no es un instalador válido de Windows.');
    }

    downloadedViaAutoUpdater = false;
    downloadedInstallerPath = finalPath;

    sendUpdateStatus({
      status: 'downloaded',
      version: target.version,
      fileName: safeName,
      percent: 100,
      transferred,
      total: totalBytes || transferred,
      autoInstalling: autoInstall,
      releaseNotes: target.releaseNotes,
      htmlUrl: target.htmlUrl,
    });

    if (autoInstall) {
      setTimeout(() => {
        launchInstallerAndQuit();
      }, 700);
    }

    return { ok: true, filePath: finalPath };
  } catch (err) {
    const wasAborted = err?.name === 'AbortError' || directAbortController?.signal?.aborted;
    directAbortController = null;
    safeUnlink(partPath);

    if (wasAborted) {
      sendUpdateStatus({
        status: 'available',
        version: target.version,
        fileName: safeName,
        total: target.total,
        releaseNotes: target.releaseNotes,
        htmlUrl: target.htmlUrl,
      });
      return { ok: false, canceled: true };
    }

    const message = err?.message || 'Ocurrió un error al descargar la actualización.';
    sendUpdateStatus({
      status: 'error',
      error: message,
      htmlUrl: target.htmlUrl || GITHUB_RELEASES_PAGE,
    });
    return { ok: false, error: message };
  }
}

async function downloadExeUpdate(autoInstall = true) {
  if (!pendingUpdate) {
    const checkRes = await checkForGitHubUpdate({ silent: false });
    if (!checkRes?.ok || !checkRes?.updateAvailable) {
      return checkRes;
    }
  }

  if (app.isPackaged && activeUpdaterMode === 'differential') {
    const autoUpdater = configureAutoUpdater();
    if (autoUpdater) {
      isDownloadingDifferential = true;
      differentialCanceled = false;
      lastProgressEmitAt = 0;

      sendUpdateStatus({
        status: 'downloading',
        version: pendingUpdate.version,
        fileName: pendingUpdate.fileName,
        percent: 0,
        transferred: 0,
        total: 0, // triggers "Calculando cambios..." until delta sizes arrive
        bytesPerSecond: 0,
      });

      try {
        await autoUpdater.downloadUpdate(activeUpdaterCancellationToken || undefined);
        isDownloadingDifferential = false;
        downloadedViaAutoUpdater = true;
        downloadedInstallerPath = null;

        sendUpdateStatus({
          status: 'downloaded',
          version: pendingUpdate.version,
          fileName: pendingUpdate.fileName,
          percent: 100,
          autoInstalling: autoInstall,
          releaseNotes: pendingUpdate.releaseNotes,
          htmlUrl: pendingUpdate.htmlUrl,
        });

        if (autoInstall) {
          setTimeout(() => {
            launchInstallerAndQuit();
          }, 700);
        }
        return { ok: true };
      } catch (err) {
        isDownloadingDifferential = false;
        if (differentialCanceled || err?.name === 'CancellationError') {
          differentialCanceled = false;
          sendUpdateStatus({
            status: 'available',
            version: pendingUpdate.version,
            fileName: pendingUpdate.fileName,
            total: pendingUpdate.total,
            releaseNotes: pendingUpdate.releaseNotes,
            htmlUrl: pendingUpdate.htmlUrl,
          });
          return { ok: false, canceled: true };
        }

        // Differential download failed (e.g., missing .blockmap) -> seamless fallback to Plan B
        console.warn('Descarga diferencial falló, pasando a descarga directa (Plan B):', err?.message || err);
        activeUpdaterMode = 'direct';
        return downloadDirectExeUpdate(autoInstall);
      }
    }
  }

  return downloadDirectExeUpdate(autoInstall);
}

async function cancelExeDownload() {
  if (isDownloadingDifferential) {
    differentialCanceled = true;
    try {
      activeUpdaterCancellationToken?.cancel();
    } catch {
      // ignore cancel errors
    }
    return { ok: true };
  }

  if (directAbortController) {
    try {
      directAbortController.abort();
    } catch {
      // ignore abort errors
    }
    return { ok: true };
  }

  return { ok: false };
}

async function launchInstallerAndQuit() {
  // Path A: downloaded via electron-updater
  if (downloadedViaAutoUpdater) {
    const autoUpdater = getAutoUpdater();
    if (!autoUpdater) {
      return { ok: false, error: 'Motor de actualización no disponible.' };
    }
    sendUpdateStatus({
      status: 'installing',
      version: pendingUpdate?.version,
      fileName: pendingUpdate?.fileName,
    });
    setTimeout(() => {
      autoUpdater.quitAndInstall(true, true); // silent = true, forceRunAfter = true
    }, 350);
    return { ok: true };
  }

  // Path B: direct .exe in %TEMP%
  if (!downloadedInstallerPath || !hasWindowsPeHeader(downloadedInstallerPath)) {
    const error = 'Archivo instalador inválido o no encontrado.';
    sendUpdateStatus({
      status: 'error',
      error,
      htmlUrl: pendingUpdate?.htmlUrl || GITHUB_RELEASES_PAGE,
    });
    return { ok: false, error };
  }

  sendUpdateStatus({
    status: 'installing',
    version: pendingUpdate?.version,
    fileName: pendingUpdate?.fileName || path.basename(downloadedInstallerPath),
  });

  const openError = await shell.openPath(downloadedInstallerPath);
  if (openError) {
    sendUpdateStatus({
      status: 'error',
      error: openError,
      htmlUrl: pendingUpdate?.htmlUrl || GITHUB_RELEASES_PAGE,
    });
    return { ok: false, error: openError };
  }

  // Wait 600ms so Windows launches the NSIS installer before Electron exits
  setTimeout(() => {
    app.quit();
  }, 600);
  return { ok: true };
}

// =========================================================================
// UPDATER IPC HANDLERS (6 Invoke Channels + 1 Push Event 'updater:status')
// =========================================================================

ipcMain.handle('updater:get-version', () => {
  return app.getVersion();
});

ipcMain.handle('updater:check', async () => {
  return checkForGitHubUpdate({ silent: false });
});

ipcMain.handle('updater:download', async (_event, autoInstall = true) => {
  return downloadExeUpdate(Boolean(autoInstall));
});

ipcMain.handle('updater:cancel', async () => {
  return cancelExeDownload();
});

ipcMain.handle('updater:install', async () => {
  return launchInstallerAndQuit();
});

ipcMain.handle('updater:open-releases', async (_event, rawUrl) => {
  const targetUrl = rawUrl && isAllowedGitHubUrl(rawUrl) ? rawUrl : GITHUB_RELEASES_PAGE;
  await shell.openExternal(targetUrl);
  return { ok: true, url: targetUrl };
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
      defaultBackupsDir: getDefaultBackupsDir(),
    };
  } catch {
    return { mainFilePath: '', defaultBackupsDir: '' };
  }
});

ipcMain.handle('backup-choose-directory', async (_event, currentPath) => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: 'Elegir carpeta para copias de seguridad y Excel',
    defaultPath: currentPath && fs.existsSync(currentPath) ? currentPath : app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory'],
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
        filePath,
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
      filePath,
    };
  } catch (err) {
    return {
      success: false,
      usedDir: '',
      usedFallback: true,
      error: err?.message || 'Error writing daily backup',
    };
  }
});

ipcMain.handle('backup-save-manual', async (_event, payload) => {
  const { defaultFilename, content, filters } = payload || {};
  const result = await dialog.showSaveDialog(mainWindow || undefined, {
    title: 'Guardar copia de seguridad',
    defaultPath: path.join(app.getPath('documents'), defaultFilename || 'copia_seguridad.json'),
    filters: filters || [{ name: 'Archivo JSON', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) {
    return { saved: false, canceled: true, filePath: '' };
  }
  await fs.promises.writeFile(result.filePath, content, 'utf8');
  return { saved: true, canceled: false, filePath: result.filePath };
});

// =========================================================================
// WINDOW CREATION & APP LIFECYCLE
// =========================================================================

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'Control de Cobranzas',
    icon: path.join(__dirname, 'public/icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'electron-preload.cjs'),
    },
  });

  // Load the built index.html from dist
  mainWindow.loadFile(path.join(__dirname, 'dist/index.html'));

  // Silent update check 3 seconds after the main screen finishes loading (packaged builds only)
  mainWindow.webContents.on('did-finish-load', () => {
    if (app.isPackaged) {
      setTimeout(() => {
        checkForGitHubUpdate({ silent: true }).catch(() => {
          // Silent on startup: never interrupt user if offline or up-to-date
        });
      }, 3000);
    }
  });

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

if (gotTheLock) {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
