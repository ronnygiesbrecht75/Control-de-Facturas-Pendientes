/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Invoice, CreditNote, Client } from '../types';
import {
  EXCEL_SUMMARY_REPORTS,
  exportJsonString,
  generateInvoicesCSVWithBOM,
  getExcelReportFilename
} from './exportHelpers';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const NAG_AFTER_MS = 2 * DAY_MS; // 2 días sin copia externa ni nube al día
export const DAILY_KEEP_COUNT = 14;     // Conserva las últimas 14 copias diarias

const CONFIG_STORAGE_KEY = 'pagos_app_cr_backup_config_v1';
const FALLBACK_SNAPSHOT_STORAGE_KEY = 'pagos_app_main_snapshot_v1';

// IndexedDB for persisting Chromium FileSystemDirectoryHandle & browser fallback daily backups
const IDB_NAME = 'pagos_backup_fs';
const IDB_VERSION = 1;
const IDB_HANDLE_STORE = 'handles';
const IDB_DAILY_STORE = 'daily_files';
const HANDLE_KEY = 'chosen_backup_dir';

export interface BackupTrackerState {
  autoBackup: boolean;
  autoExcelBackup: boolean;
  excelReportIds: number[];      // IDs de EXCEL_SUMMARY_REPORTS habilitados para copia diaria
  backupDir: string;             // Ruta en PC (Electron) o nombre de carpeta elegida (Web Chromium)
  defaultBackupsPath: string;    // Ruta por defecto (<Documentos>/ControlDePagos/backups)
  unsavedSince: number;          // Epoch ms del primer cambio local tras la última copia externa (0 = al día)
  lastExternalBackup: number;    // Epoch ms de la última copia externa
  nagSnoozeUntil: number;        // Epoch ms hasta cuando se pospuso el aviso ("Más tarde")
  lastDailyBackupAt: number;
  lastDailyBackupDir: string;
  lastDailyUsedFallback: boolean;
  lastExcelBackupAt: number;
  lastExcelFilesCount: number;
  cloudConnected: boolean;
  hasPendingCloudWrites: boolean;
  lastCloudSyncAt: number;
}

export const DEFAULT_BACKUP_STATE: BackupTrackerState = {
  autoBackup: true,
  autoExcelBackup: true,
  excelReportIds: [2, 3, 4, 5, 10], // Todos los reportes de Exportar Resumen activados por defecto
  backupDir: '',
  defaultBackupsPath: '',
  unsavedSince: 0,
  lastExternalBackup: 0,
  nagSnoozeUntil: 0,
  lastDailyBackupAt: 0,
  lastDailyBackupDir: '',
  lastDailyUsedFallback: false,
  lastExcelBackupAt: 0,
  lastExcelFilesCount: 0,
  cloudConnected: false,
  hasPendingCloudWrites: false,
  lastCloudSyncAt: 0
};

export function loadBackupTrackerState(): BackupTrackerState {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_BACKUP_STATE,
        ...parsed,
        excelReportIds: Array.isArray(parsed.excelReportIds)
          ? parsed.excelReportIds
          : DEFAULT_BACKUP_STATE.excelReportIds
      };
    }
  } catch (e) {
    console.warn('Error loading backup config:', e);
  }
  return { ...DEFAULT_BACKUP_STATE };
}

export function saveBackupTrackerState(state: BackupTrackerState): void {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('Error saving backup config:', e);
  }
}

export function isMobilePlatform(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  if (typeof navigator !== 'undefined') {
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  }
  return false;
}

export function isElectronDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);
}

export function canChooseDesktopBackupFolder(): boolean {
  if (isMobilePlatform()) return false;
  if (isElectronDesktop()) return true;
  return typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ============================================================================
// IndexedDB helpers (Directory Handle + Browser Daily Plan B storage)
// ============================================================================
function openBackupIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB not available'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_HANDLE_STORE)) {
        db.createObjectStore(IDB_HANDLE_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_DAILY_STORE)) {
        db.createObjectStore(IDB_DAILY_STORE, { keyPath: 'filename' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveDirectoryHandleToIDB(handle: any): Promise<void> {
  const db = await openBackupIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_HANDLE_STORE, 'readwrite');
    tx.objectStore(IDB_HANDLE_STORE).put(handle, HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getDirectoryHandleFromIDB(): Promise<any | null> {
  try {
    const db = await openBackupIDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_HANDLE_STORE, 'readonly');
      const req = tx.objectStore(IDB_HANDLE_STORE).get(HANDLE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function clearDirectoryHandleFromIDB(): Promise<void> {
  try {
    const db = await openBackupIDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_HANDLE_STORE, 'readwrite');
      tx.objectStore(IDB_HANDLE_STORE).delete(HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

async function savePlanBFileToIDB(filename: string, content: string, regexSource: string): Promise<void> {
  try {
    const db = await openBackupIDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_DAILY_STORE, 'readwrite');
      const store = tx.objectStore(IDB_DAILY_STORE);
      store.put({ filename, content, updatedAt: Date.now() });

      // Safe rotation inside IDB fallback store matching exact regex
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const pattern = new RegExp(regexSource);
        const matching = (req.result as string[])
          .filter((name) => pattern.test(name))
          .sort((a, b) => a.localeCompare(b));
        while (matching.length > DAILY_KEEP_COUNT) {
          const oldest = matching.shift();
          if (oldest) store.delete(oldest);
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

// ============================================================================
// Platform Directory Writers (Electron, Chromium FS Access, Capacitor, Web Plan B)
// ============================================================================

async function writeToBrowserDirHandle(
  dirHandle: any,
  filename: string,
  content: string,
  regexSource: string
): Promise<boolean> {
  try {
    if (!dirHandle) return false;
    // Check permission without popping up a dialog unnecessarily during background auto-save
    let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      return false;
    }

    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();

    // Rotate safely: ONLY files matching regexSource (never touch other files in Google Drive!)
    const pattern = new RegExp(regexSource);
    const matchingNames: string[] = [];
    for await (const [name, handle] of dirHandle.entries()) {
      if (handle.kind === 'file' && pattern.test(name)) {
        matchingNames.push(name);
      }
    }
    matchingNames.sort((a, b) => a.localeCompare(b));
    while (matchingNames.length > DAILY_KEEP_COUNT) {
      const oldest = matchingNames.shift();
      if (oldest) {
        try {
          await dirHandle.removeEntry(oldest);
        } catch {
          // ignore
        }
      }
    }

    return true;
  } catch (err) {
    console.warn('Browser DirectoryHandle write failed, falling back to Plan B:', err);
    return false;
  }
}

async function writeToCapacitorDocuments(
  filename: string,
  content: string,
  regexSource: string
): Promise<string | null> {
  try {
    const folder = 'ControlDePagos/backups';
    try {
      await Filesystem.mkdir({
        path: folder,
        directory: Directory.Documents,
        recursive: true
      });
    } catch {
      // already exists
    }

    await Filesystem.writeFile({
      path: `${folder}/${filename}`,
      data: content,
      directory: Directory.Documents,
      encoding: Encoding.UTF8
    });

    // Safe rotation
    try {
      const listed = await Filesystem.readdir({
        path: folder,
        directory: Directory.Documents
      });
      const pattern = new RegExp(regexSource);
      const matching = (listed.files || [])
        .map((f: any) => (typeof f === 'string' ? f : f.name))
        .filter((name: string) => pattern.test(name))
        .sort((a: string, b: string) => a.localeCompare(b));

      while (matching.length > DAILY_KEEP_COUNT) {
        const oldest = matching.shift();
        if (oldest) {
          try {
            await Filesystem.deleteFile({
              path: `${folder}/${oldest}`,
              directory: Directory.Documents
            });
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore readdir failure
    }

    return 'Documentos/ControlDePagos/backups';
  } catch (err) {
    console.warn('Capacitor Documents write failed:', err);
    return null;
  }
}

// Write Capa 1: Main Local File (full app state snapshot)
export async function persistMainLocalFile(data: {
  invoices: Invoice[];
  creditNotes: CreditNote[];
  clients: Client[];
  systemDate: string;
}): Promise<void> {
  const mainPayload = {
    version: '3.0.0',
    updatedAt: new Date().toISOString(),
    ...data
  };
  const jsonStr = JSON.stringify(mainPayload, null, 2);

  try {
    localStorage.setItem(FALLBACK_SNAPSHOT_STORAGE_KEY, jsonStr);
  } catch {
    // ignore quota limits
  }

  if (isElectronDesktop() && window.electronAPI?.backupWriteMain) {
    await window.electronAPI.backupWriteMain(jsonStr);
  } else if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.mkdir({
        path: 'ControlDePagos',
        directory: Directory.Documents,
        recursive: true
      }).catch(() => {});
      await Filesystem.writeFile({
        path: 'ControlDePagos/control_pagos_datos.json',
        data: jsonStr,
        directory: Directory.Documents,
        encoding: Encoding.UTF8
      });
    } catch {
      // ignore
    }
  }
}

// Initialize default paths on startup
export async function initDefaultBackupPaths(current: BackupTrackerState): Promise<BackupTrackerState> {
  if (isElectronDesktop() && window.electronAPI?.backupGetDefaultPath) {
    const info = await window.electronAPI.backupGetDefaultPath();
    if (info?.defaultBackupsDir && info.defaultBackupsDir !== current.defaultBackupsPath) {
      const updated = { ...current, defaultBackupsPath: info.defaultBackupsDir };
      saveBackupTrackerState(updated);
      return updated;
    }
  } else if (Capacitor.isNativePlatform() && !current.defaultBackupsPath) {
    const updated = { ...current, defaultBackupsPath: 'Documentos/ControlDePagos/backups' };
    saveBackupTrackerState(updated);
    return updated;
  } else if (!current.defaultBackupsPath) {
    const updated = {
      ...current,
      defaultBackupsPath: 'Almacenamiento interno del navegador (IndexedDB)'
    };
    saveBackupTrackerState(updated);
    return updated;
  }
  return current;
}

// Choose custom folder (Electron native dialog or Chromium showDirectoryPicker)
export async function chooseBackupFolder(currentState: BackupTrackerState): Promise<{
  selected: boolean;
  dirName: string;
  nextState: BackupTrackerState;
  error?: string;
}> {
  if (isMobilePlatform()) {
    return {
      selected: false,
      dirName: '',
      nextState: currentState,
      error: 'En celulares utilice "Exportar copia" para guardar directamente en Google Drive o en su teléfono.'
    };
  }

  if (isElectronDesktop() && window.electronAPI?.backupChooseDirectory) {
    const res = await window.electronAPI.backupChooseDirectory(currentState.backupDir);
    if (res.canceled || !res.path) {
      return { selected: false, dirName: '', nextState: currentState };
    }
    const nextState: BackupTrackerState = {
      ...currentState,
      backupDir: res.path
    };
    saveBackupTrackerState(nextState);
    return { selected: true, dirName: res.path, nextState };
  }

  if (typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function') {
    try {
      const handle = await (window as any).showDirectoryPicker({
        id: 'control-pagos-backups',
        mode: 'readwrite'
      });
      if (!handle) {
        return { selected: false, dirName: '', nextState: currentState };
      }
      await saveDirectoryHandleToIDB(handle);
      const label = `Carpeta elegida: ${handle.name}`;
      const nextState: BackupTrackerState = {
        ...currentState,
        backupDir: label
      };
      saveBackupTrackerState(nextState);
      return { selected: true, dirName: label, nextState };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { selected: false, dirName: '', nextState: currentState };
      }
      return {
        selected: false,
        dirName: '',
        nextState: currentState,
        error: err?.message || 'No se pudo seleccionar la carpeta.'
      };
    }
  }

  return {
    selected: false,
    dirName: '',
    nextState: currentState,
    error: 'Su navegador no soporta selección de carpeta local. Puede usar Google Drive o la descarga manual.'
  };
}

export async function resetBackupFolderToDefault(currentState: BackupTrackerState): Promise<BackupTrackerState> {
  await clearDirectoryHandleFromIDB();
  const nextState: BackupTrackerState = {
    ...currentState,
    backupDir: ''
  };
  saveBackupTrackerState(nextState);
  return nextState;
}

export interface DailyBackupResult {
  jsonSaved: boolean;
  excelSavedCount: number;
  usedDir: string;
  usedFallback: boolean;
  countedAsExternal: boolean;
  nextState: BackupTrackerState;
}

// Write Layer 2: Daily JSON backup + Daily Excel (.csv) reports with Plan B fallback & 14-day rotation
export async function runDailyBackupAndExcel(
  params: {
    invoices: Invoice[];
    creditNotes: CreditNote[];
    clients: Client[];
    systemDate: string;
    state: BackupTrackerState;
    forceExcel?: boolean;
    onlyReportIds?: number[];
  }
): Promise<DailyBackupResult> {
  const { invoices, creditNotes, clients, systemDate, state, forceExcel = false, onlyReportIds } = params;
  const today = getTodayIsoDate();
  const backupFilename = `backup_${today}.json`;
  const backupRegexSource = '^backup_\\d{4}-\\d{2}-\\d{2}\\.json$';
  const jsonContent = exportJsonString(invoices, clients, creditNotes, systemDate);

  let jsonSaved = false;
  let usedDir = '';
  let usedFallback = false;
  let browserDirHandle: any = null;

  // Prepare targets
  if (isElectronDesktop() && window.electronAPI?.backupWriteDaily) {
    const res = await window.electronAPI.backupWriteDaily({
      filename: backupFilename,
      content: jsonContent,
      keepCount: DAILY_KEEP_COUNT,
      fileRegexSource: backupRegexSource,
      preferredDir: state.backupDir
    });
    jsonSaved = res.success;
    usedDir = res.usedDir;
    usedFallback = res.usedFallback;
  } else if (Capacitor.isNativePlatform()) {
    const dir = await writeToCapacitorDocuments(backupFilename, jsonContent, backupRegexSource);
    jsonSaved = Boolean(dir);
    usedDir = dir || 'Almacenamiento interno';
    usedFallback = false;
  } else {
    // Web Browser (Chromium DirectoryHandle or IndexedDB Plan B)
    if (state.backupDir) {
      browserDirHandle = await getDirectoryHandleFromIDB();
      const ok = await writeToBrowserDirHandle(browserDirHandle, backupFilename, jsonContent, backupRegexSource);
      if (ok) {
        jsonSaved = true;
        usedDir = state.backupDir;
        usedFallback = false;
      } else {
        await savePlanBFileToIDB(backupFilename, jsonContent, backupRegexSource);
        jsonSaved = true;
        usedDir = state.defaultBackupsPath || 'Almacenamiento interno del navegador';
        usedFallback = true;
      }
    } else {
      await savePlanBFileToIDB(backupFilename, jsonContent, backupRegexSource);
      jsonSaved = true;
      usedDir = state.defaultBackupsPath || 'Almacenamiento interno del navegador';
      usedFallback = false;
    }
  }

  // Now write Excel (.csv) summaries if enabled or forced
  let excelSavedCount = 0;
  const shouldWriteExcel = forceExcel || state.autoExcelBackup;
  if (shouldWriteExcel) {
    const targetIds = onlyReportIds || state.excelReportIds || [2, 3, 4, 5, 10];
    const selectedReports = EXCEL_SUMMARY_REPORTS.filter((r) => targetIds.includes(r.id));

    for (const rep of selectedReports) {
      const list = rep.filter(invoices);
      if (list.length === 0) continue;

      const csvFilename = getExcelReportFilename(rep, today);
      const csvContent = generateInvoicesCSVWithBOM(list, systemDate);
      const csvRegexSource = `^${escapeRegExp(rep.filePrefix)}_\\d{4}-\\d{2}-\\d{2}\\.csv$`;

      if (isElectronDesktop() && window.electronAPI?.backupWriteDaily) {
        const res = await window.electronAPI.backupWriteDaily({
          filename: csvFilename,
          content: csvContent,
          keepCount: DAILY_KEEP_COUNT,
          fileRegexSource: csvRegexSource,
          preferredDir: state.backupDir
        });
        if (res.success) excelSavedCount++;
      } else if (Capacitor.isNativePlatform()) {
        const dir = await writeToCapacitorDocuments(csvFilename, csvContent, csvRegexSource);
        if (dir) excelSavedCount++;
      } else {
        if (state.backupDir && browserDirHandle && !usedFallback) {
          const ok = await writeToBrowserDirHandle(browserDirHandle, csvFilename, csvContent, csvRegexSource);
          if (ok) {
            excelSavedCount++;
            continue;
          }
        }
        await savePlanBFileToIDB(csvFilename, csvContent, csvRegexSource);
        excelSavedCount++;
      }
    }
  }

  const countedAsExternal = Boolean(
    jsonSaved && state.backupDir.trim() !== '' && usedDir === state.backupDir && !usedFallback
  );

  const now = Date.now();
  let nextState: BackupTrackerState = {
    ...state,
    lastDailyBackupAt: jsonSaved ? now : state.lastDailyBackupAt,
    lastDailyBackupDir: usedDir || state.lastDailyBackupDir,
    lastDailyUsedFallback: usedFallback,
    lastExcelBackupAt: excelSavedCount > 0 ? now : state.lastExcelBackupAt,
    lastExcelFilesCount: excelSavedCount > 0 ? excelSavedCount : state.lastExcelFilesCount
  };

  if (countedAsExternal) {
    nextState = markExternalBackup(nextState, false);
  } else {
    saveBackupTrackerState(nextState);
  }

  return {
    jsonSaved,
    excelSavedCount,
    usedDir,
    usedFallback,
    countedAsExternal,
    nextState
  };
}

// Re-request folder permission in Chromium if user clicks "Elegir" or "Hacer copia ahora" after reload
export async function ensureBrowserFolderPermissionIfNeeded(state: BackupTrackerState): Promise<void> {
  if (!state.backupDir || isElectronDesktop() || isMobilePlatform()) return;
  try {
    const handle = await getDirectoryHandleFromIDB();
    if (handle) {
      const perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        await handle.requestPermission({ mode: 'readwrite' });
      }
    }
  } catch {
    // ignore
  }
}

// Layer 3: Manual Export Backup (.json safe, no passwords/tokens)
export async function exportManualBackupNow(params: {
  invoices: Invoice[];
  creditNotes: CreditNote[];
  clients: Client[];
  systemDate: string;
  state: BackupTrackerState;
}): Promise<{ exported: boolean; filePath?: string; nextState: BackupTrackerState }> {
  const { invoices, creditNotes, clients, systemDate, state } = params;
  const today = getTodayIsoDate();
  const filename = `ControlPagos_copia_${today}.json`;
  const jsonContent = exportJsonString(invoices, clients, creditNotes, systemDate);

  if (isElectronDesktop() && window.electronAPI?.backupSaveManual) {
    const res = await window.electronAPI.backupSaveManual({
      defaultFilename: filename,
      content: jsonContent,
      filters: [{ name: 'Copia Control de Cobranzas (.json)', extensions: ['json'] }]
    });
    if (res.saved) {
      const nextState = markExternalBackup(state);
      return { exported: true, filePath: res.filePath, nextState };
    }
    return { exported: false, nextState: state };
  }

  if (Capacitor.isNativePlatform()) {
    try {
      const savedFile = await Filesystem.writeFile({
        path: filename,
        data: jsonContent,
        directory: Directory.Cache,
        encoding: Encoding.UTF8
      });
      await Share.share({
        title: 'Copia de Seguridad - Control de Cobranzas',
        text: 'Guardar copia de seguridad en Google Drive o en el dispositivo',
        url: savedFile.uri
      });
      const nextState = markExternalBackup(state);
      return { exported: true, filePath: filename, nextState };
    } catch {
      return { exported: false, nextState: state };
    }
  }

  // Web Browser: try showSaveFilePicker if available so user can choose Google Drive / USB
  if (typeof window !== 'undefined' && typeof (window as any).showSaveFilePicker === 'function') {
    try {
      const fileHandle = await (window as any).showSaveFilePicker({
        suggestedName: filename,
        types: [
          {
            description: 'Archivo de Copia de Seguridad (.json)',
            accept: { 'application/json': ['.json'] }
          }
        ]
      });
      const writable = await fileHandle.createWritable();
      await writable.write(jsonContent);
      await writable.close();
      const nextState = markExternalBackup(state);
      return { exported: true, filePath: fileHandle.name || filename, nextState };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { exported: false, nextState: state };
      }
      // fallback to standard download
    }
  }

  // Standard Web download
  const blob = new Blob([jsonContent], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  const nextState = markExternalBackup(state);
  return { exported: true, filePath: filename, nextState };
}

// ============================================================================
// BackupNag State Machine (Matches CR7.90 PDF Rules)
// ============================================================================

export function markUnsavedChange(state: BackupTrackerState): BackupTrackerState {
  if (state.unsavedSince && state.unsavedSince > 0) {
    return state;
  }
  const nextState: BackupTrackerState = {
    ...state,
    unsavedSince: Date.now()
  };
  saveBackupTrackerState(nextState);
  return nextState;
}

export function markExternalBackup(state: BackupTrackerState, persist = true): BackupTrackerState {
  const nextState: BackupTrackerState = {
    ...state,
    unsavedSince: 0,
    lastExternalBackup: Date.now(),
    nagSnoozeUntil: 0
  };
  if (persist) {
    saveBackupTrackerState(nextState);
  } else {
    saveBackupTrackerState(nextState);
  }
  return nextState;
}

export function snoozeBackupNag(state: BackupTrackerState): BackupTrackerState {
  const nextState: BackupTrackerState = {
    ...state,
    nagSnoozeUntil: Date.now() + DAY_MS
  };
  saveBackupTrackerState(nextState);
  return nextState;
}

export function isCloudInSync(state: BackupTrackerState, nagAfterMs = NAG_AFTER_MS): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  if (!state.cloudConnected || state.hasPendingCloudWrites) {
    return false;
  }
  if (!state.lastCloudSyncAt) {
    return false;
  }
  return Date.now() - state.lastCloudSyncAt < nagAfterMs;
}

export function getBackupNagDays(state: BackupTrackerState, nagAfterMs = NAG_AFTER_MS): number | null {
  if (!state.unsavedSince || state.unsavedSince === 0) return null;
  if (isCloudInSync(state, nagAfterMs)) return null;
  const now = Date.now();
  if (state.nagSnoozeUntil && now < state.nagSnoozeUntil) return null;
  const ageMs = now - state.unsavedSince;
  if (ageMs < nagAfterMs) return null;
  return Math.max(1, Math.floor(ageMs / DAY_MS));
}
