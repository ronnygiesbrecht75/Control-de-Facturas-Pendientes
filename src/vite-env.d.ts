/// <reference types="vite/client" />

declare module '*.jpg' {
  const src: string;
  export default src;
}

declare module '*.png' {
  const src: string;
  export default src;
}

declare module '*.webp' {
  const src: string;
  export default src;
}

declare module '*.svg' {
  const src: string;
  export default src;
}

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

export interface UpdaterStatusPayload {
  status: UpdaterStatus;
  version?: string;
  fileName?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  releaseNotes?: string;
  htmlUrl?: string;
  downloadUrl?: string;
  autoInstalling?: boolean;
  error?: string;
}

export interface ElectronUpdaterAPI {
  isElectron: boolean;
  getVersion: () => Promise<string>;
  checkForUpdates: () => Promise<{ ok: boolean; updateAvailable?: boolean; version?: string; error?: string; htmlUrl?: string }>;
  downloadUpdate: (autoInstall?: boolean) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
  cancelDownload: () => Promise<{ ok: boolean }>;
  installUpdate: () => Promise<{ ok: boolean; error?: string }>;
  openReleases: (url?: string) => Promise<{ ok: boolean; url?: string }>;
  onStatus: (callback: (payload: UpdaterStatusPayload) => void) => () => void;
}

export interface ElectronAPI {
  isElectron: boolean;
  platform: string;
  backupGetDefaultPath?: () => Promise<{ mainFilePath: string; defaultBackupsDir: string }>;
  backupChooseDirectory?: (currentPath?: string) => Promise<{ canceled: boolean; path: string }>;
  backupWriteMain?: (jsonContent: string) => Promise<{ success: boolean; filePath?: string; error?: string }>;
  backupWriteDaily?: (payload: {
    filename: string;
    content: string;
    keepCount?: number;
    fileRegexSource?: string;
    preferredDir?: string;
  }) => Promise<{ success: boolean; usedDir: string; usedFallback: boolean; filePath?: string; error?: string }>;
  backupSaveManual?: (payload: {
    defaultFilename: string;
    content: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<{ saved: boolean; canceled: boolean; filePath?: string }>;
}

declare global {
  const __APP_VERSION__: string;
  interface Window {
    electronUpdater?: ElectronUpdaterAPI;
    electronAPI?: ElectronAPI;
  }
}
