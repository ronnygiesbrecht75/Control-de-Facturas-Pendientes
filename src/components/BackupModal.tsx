/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Database,
  X,
  Download,
  FolderOpen,
  Cloud,
  CloudUpload,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Trash2,
  HardDrive,
  ShieldCheck,
  Calendar,
  Layers,
  LogOut
} from 'lucide-react';
import { Invoice, CreditNote, Client, UserSettings } from '../types';
import {
  createSafeBusinessBackupPayload,
  parseAndValidateBackupJson
} from '../utils/exportHelpers';
import { BackupTrackerState } from '../utils/backupService';
import {
  initAuth,
  googleSignIn,
  googleSignOut,
  getAccessToken,
  uploadBackupToGoogleDrive,
  listGoogleDriveBackups,
  downloadBackupContentFromDrive,
  deleteBackupFromDrive,
  DriveBackupFile
} from '../lib/googleDriveService';
import ConfirmModal from './ConfirmModal';
import { User } from 'firebase/auth';

interface BackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoices: Invoice[];
  creditNotes?: CreditNote[];
  clients: Client[];
  settings: UserSettings;
  systemDate: string;
  backupState?: BackupTrackerState;
  onRestoreBackup: (payload: {
    invoices: Invoice[];
    creditNotes?: CreditNote[];
    settings?: any;
    clients?: Client[];
  }) => void | Promise<void>;
  onExportManualBackup?: () => Promise<{ exported: boolean; filePath?: string }>;
  onRunDailyBackupNow?: () => Promise<{ jsonSaved: boolean; excelSavedCount: number; usedDir: string }>;
  onMarkDriveBackupDone?: () => void;
}

export default function BackupModal({
  isOpen,
  onClose,
  invoices,
  creditNotes = [],
  clients,
  systemDate,
  backupState,
  onRestoreBackup,
  onExportManualBackup,
  onRunDailyBackupNow,
  onMarkDriveBackupDone
}: BackupModalProps) {
  const [activeTab, setActiveTab] = useState<'cloud' | 'local'>('cloud');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Auth & Token States
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [hasToken, setHasToken] = useState<boolean>(false);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);

  // Cloud backup states
  const [driveBackups, setDriveBackups] = useState<DriveBackupFile[]>([]);
  const [isLoadingDrive, setIsLoadingDrive] = useState<boolean>(false);
  const [isUploadingDrive, setIsUploadingDrive] = useState<boolean>(false);
  const [isRunningDailyNow, setIsRunningDailyNow] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; msg: string } | null>(null);

  // Confirmation Modal state for destructive operations
  const [confirmConfig, setConfirmConfig] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    variant: 'danger' | 'warning' | 'info';
    confirmText: string;
    action: () => Promise<void> | void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    variant: 'danger',
    confirmText: 'Confirmar',
    action: () => {}
  });

  useEffect(() => {
    if (!isOpen) return;

    const unsubscribe = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setHasToken(!!token);
        fetchDriveBackups();
      },
      () => {
        setGoogleUser(null);
        setHasToken(false);
        setDriveBackups([]);
      }
    );

    getAccessToken().then((token) => {
      if (token) {
        setHasToken(true);
        fetchDriveBackups();
      }
    });

    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [isOpen]);

  const showToast = (type: 'success' | 'error' | 'info', msg: string) => {
    setNotice({ type, msg });
    setTimeout(() => {
      setNotice((prev) => (prev?.msg === msg ? null : prev));
    }, 5000);
  };

  const handleGoogleLogin = async () => {
    setIsLoggingIn(true);
    try {
      const result = await googleSignIn();
      if (result) {
        setGoogleUser(result.user);
        setHasToken(true);
        showToast('success', `¡Conectado exitosamente como ${result.user.email}!`);
        await fetchDriveBackups();
      } else {
        showToast('info', 'Inicio de sesión cancelado o ventana cerrada.');
      }
    } catch (err: any) {
      if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') {
        showToast('info', 'Inicio de sesión cancelado o ventana cerrada.');
      } else {
        console.warn('Google Sign-In non-fatal error:', err);
        showToast('error', err?.message || 'Error al conectar con la cuenta de Google.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    try {
      await googleSignOut();
      setGoogleUser(null);
      setHasToken(false);
      setDriveBackups([]);
      showToast('success', 'Sesión de Google cerrada.');
    } catch {
      showToast('error', 'Error al desconectar la cuenta.');
    }
  };

  const fetchDriveBackups = async () => {
    setIsLoadingDrive(true);
    try {
      const list = await listGoogleDriveBackups();
      setDriveBackups(list);
    } catch (err: any) {
      console.error('Error listing Drive backups:', err);
    } finally {
      setIsLoadingDrive(false);
    }
  };

  const handleUploadBackupToDrive = async () => {
    setIsUploadingDrive(true);
    try {
      // Safe business payload without local passwords or tokens
      const payload = createSafeBusinessBackupPayload(invoices, clients, creditNotes, systemDate);
      const uploaded = await uploadBackupToGoogleDrive(payload);
      onMarkDriveBackupDone?.();
      showToast('success', `¡Copia guardada con éxito en Google Drive (${uploaded.name})!`);
      await fetchDriveBackups();
    } catch (err: any) {
      console.error('Error uploading to Drive:', err);
      showToast('error', err?.message || 'Error al subir la copia a Google Drive.');
    } finally {
      setIsUploadingDrive(false);
    }
  };

  // User Confirmation prior to restoring from Drive
  const promptRestoreFromDrive = (file: DriveBackupFile) => {
    setConfirmConfig({
      isOpen: true,
      title: '¿Restaurar copia de seguridad desde Google Drive?',
      message: `Esto reemplazará todos los datos actuales con "${file.name}" (${new Date(file.createdTime).toLocaleString()}). ¿Desea continuar?`,
      variant: 'warning',
      confirmText: 'Sí, Restaurar Datos',
      action: async () => {
        try {
          const raw = await downloadBackupContentFromDrive(file.id);
          if (raw && Array.isArray(raw.invoices)) {
            await onRestoreBackup({
              invoices: raw.invoices,
              creditNotes: Array.isArray(raw.creditNotes) ? raw.creditNotes : [],
              clients: Array.isArray(raw.clients) ? raw.clients : undefined
            });
            showToast('success', '¡Copia de seguridad restaurada correctamente desde Google Drive!');
          } else {
            showToast('error', 'Archivo inválido');
          }
        } catch (e: any) {
          showToast('error', e?.message || 'Error al descargar la copia desde Google Drive.');
        }
      }
    });
  };

  // User Confirmation prior to deleting from Drive
  const promptDeleteFromDrive = (file: DriveBackupFile) => {
    setConfirmConfig({
      isOpen: true,
      title: '¿Eliminar copia de Google Drive?',
      message: `Está a punto de eliminar permanentemente la copia "${file.name}" de su cuenta de Google Drive. Esta acción no se puede deshacer.`,
      variant: 'danger',
      confirmText: 'Eliminar de Drive',
      action: async () => {
        try {
          await deleteBackupFromDrive(file.id);
          setDriveBackups((prev) => prev.filter((b) => b.id !== file.id));
          showToast('success', 'Copia eliminada de Google Drive.');
        } catch (e: any) {
          showToast('error', e?.message || 'Error al eliminar el archivo.');
        }
      }
    });
  };

  // Local Import logic with strict validation
  const handleImportLocalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    const reader = new FileReader();
    reader.onload = (event) => {
      const parsed = parseAndValidateBackupJson(String(event.target?.result || ''));
      if (!parsed.valid || !parsed.payload) {
        showToast('error', 'Archivo inválido');
        return;
      }

      const payload = parsed.payload;
      setConfirmConfig({
        isOpen: true,
        title: '¿Restaurar copia de archivo local?',
        message: `Esto reemplazará todos los datos actuales por los de "${file.name}" (${payload.invoices.length} facturas).`,
        variant: 'warning',
        confirmText: 'Restaurar Ahora',
        action: async () => {
          await onRestoreBackup(payload);
          showToast('success', '¡Copia de seguridad local restaurada exitosamente!');
        }
      });
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleManualExportClick = async () => {
    if (!onExportManualBackup) return;
    const res = await onExportManualBackup();
    if (res.exported) {
      showToast(
        'success',
        res.filePath
          ? `¡Copia guardada en: ${res.filePath}!`
          : '¡Archivo de respaldo descargado en tu equipo!'
      );
    }
  };

  const handleRunDailyClick = async () => {
    if (!onRunDailyBackupNow) return;
    setIsRunningDailyNow(true);
    try {
      const res = await onRunDailyBackupNow();
      if (res.jsonSaved) {
        const excelPart =
          res.excelSavedCount > 0 ? ` + ${res.excelSavedCount} planilla(s) Excel (.csv)` : '';
        showToast('success', `Copia diaria${excelPart} guardada en: ${res.usedDir}`);
      }
    } finally {
      setIsRunningDailyNow(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
        <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-xl w-full shadow-2xl border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 overflow-hidden flex flex-col max-h-[90vh]">
          {/* Header */}
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-950/40">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <Database className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-base font-display">Copias de Seguridad y Resguardo</h3>
                <p className="text-xs text-slate-500">4 capas de protección · Nube, copia diaria, Excel y manual</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
              title="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Navigation Tabs */}
          <div className="flex border-b border-slate-200 dark:border-slate-800 px-6 pt-2 bg-slate-50/30 dark:bg-slate-950/20">
            <button
              onClick={() => setActiveTab('cloud')}
              className={`pb-3 px-3 text-xs font-bold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
                activeTab === 'cloud'
                  ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Cloud className="w-4 h-4" />
              Google Drive (Nube)
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-semibold">
                Recomendado
              </span>
            </button>
            <button
              onClick={() => setActiveTab('local')}
              className={`pb-3 px-3 text-xs font-bold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
                activeTab === 'local'
                  ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <HardDrive className="w-4 h-4" />
              Archivo Local y Copia Diaria
            </button>
          </div>

          {/* Main Content Area */}
          <div className="p-6 overflow-y-auto space-y-5 flex-1">
            {/* Global Notice Toast */}
            {notice && (
              <div
                className={`p-3 text-xs rounded-xl border flex items-center gap-2.5 animate-fade-in ${
                  notice.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                    : notice.type === 'info'
                    ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                    : 'bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                }`}
              >
                {notice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertCircle
                    className={`w-4 h-4 flex-shrink-0 ${
                      notice.type === 'info' ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'
                    }`}
                  />
                )}
                <span className="font-medium">{notice.msg}</span>
              </div>
            )}

            {/* TAB 1: GOOGLE DRIVE CLOUD */}
            {activeTab === 'cloud' && (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent border border-amber-300/60 dark:border-amber-600/40">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {googleUser?.photoURL ? (
                        <img
                          src={googleUser.photoURL}
                          alt="Foto de perfil de Google"
                          className="w-10 h-10 rounded-full border border-amber-400 object-cover"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center font-bold text-sm">
                          {googleUser?.email ? googleUser.email.charAt(0).toUpperCase() : <Cloud className="w-5 h-5" />}
                        </div>
                      )}
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {googleUser?.displayName || 'Cuenta de Google'}
                          </span>
                          {hasToken && (
                            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                              <ShieldCheck className="w-2.5 h-2.5" />
                              Conectado
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                          {googleUser?.email || 'Conecta tu cuenta para respaldar en Google Drive'}
                        </p>
                      </div>
                    </div>

                    <div>
                      {hasToken && googleUser ? (
                        <button
                          onClick={handleGoogleLogout}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-600 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:border-rose-300 rounded-xl transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Desconectar
                        </button>
                      ) : (
                        <button
                          onClick={handleGoogleLogin}
                          disabled={isLoggingIn}
                          className="gsi-material-button inline-flex items-center gap-2 px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50"
                        >
                          <span>{isLoggingIn ? 'Conectando...' : 'Conectar con Google'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 pt-3 border-t border-amber-200/50 dark:border-amber-800/40 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                    <p className="flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                      <span>
                        <strong>Copia segura:</strong> Solo guarda datos del negocio (sin contraseñas ni claves).
                      </span>
                    </p>
                  </div>
                </div>

                {hasToken ? (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <button
                        onClick={handleUploadBackupToDrive}
                        disabled={isUploadingDrive}
                        className="flex-1 py-2.5 px-4 bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 font-bold rounded-xl text-xs flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-60"
                      >
                        {isUploadingDrive ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            <span>Guardando en Google Drive...</span>
                          </>
                        ) : (
                          <>
                            <CloudUpload className="w-4 h-4" />
                            <span>Guardar Nueva Copia en Google Drive</span>
                          </>
                        )}
                      </button>

                      <button
                        onClick={fetchDriveBackups}
                        disabled={isLoadingDrive}
                        className="p-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl transition-colors cursor-pointer"
                        title="Actualizar lista de respaldos"
                      >
                        <RefreshCw className={`w-4 h-4 ${isLoadingDrive ? 'animate-spin' : ''}`} />
                      </button>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                        <span className="flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-amber-500" />
                          Copias guardadas en Google Drive ({driveBackups.length})
                        </span>
                      </div>

                      {isLoadingDrive ? (
                        <div className="text-center py-8 text-xs text-slate-500 space-y-2">
                          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-amber-500" />
                          <p>Consultando copias en Google Drive...</p>
                        </div>
                      ) : driveBackups.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/50 rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 space-y-1.5">
                          <Cloud className="w-8 h-8 mx-auto text-slate-400" />
                          <p className="font-semibold text-slate-700 dark:text-slate-300">Aún no hay copias de seguridad en Google Drive</p>
                          <p className="text-[11px]">Pulsa "Guardar Nueva Copia" para resguardar todos tus datos ahora.</p>
                        </div>
                      ) : (
                        <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                          {driveBackups.map((file) => {
                            const date = new Date(file.createdTime);
                            const formattedDate =
                              date.toLocaleDateString() +
                              ' ' +
                              date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                            return (
                              <div
                                key={file.id}
                                className="p-3 hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors flex items-center justify-between gap-3 text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="font-bold text-slate-900 dark:text-slate-100 truncate">
                                    {file.name}
                                  </p>
                                  <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                                    <span className="flex items-center gap-1">
                                      <Calendar className="w-3 h-3 text-amber-500" />
                                      {formattedDate}
                                    </span>
                                    {file.size && (
                                      <span>• {(parseInt(file.size, 10) / 1024).toFixed(1)} KB</span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 flex-shrink-0">
                                  <button
                                    onClick={() => promptRestoreFromDrive(file)}
                                    className="px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 hover:bg-amber-200 dark:hover:bg-amber-900/60 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                                    title="Restaurar datos desde esta copia"
                                  >
                                    <Download className="w-3 h-3" />
                                    Restaurar
                                  </button>
                                  <button
                                    onClick={() => promptDeleteFromDrive(file)}
                                    className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer"
                                    title="Eliminar de Google Drive"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="p-6 text-center rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 space-y-3">
                    <Cloud className="w-10 h-10 text-amber-500 mx-auto" />
                    <div className="space-y-1">
                      <h4 className="font-bold text-sm text-slate-800 dark:text-slate-200">
                        Guarda tus copias de seguridad en tu Google Drive
                      </h4>
                      <p className="text-xs text-slate-500 max-w-sm mx-auto">
                        Al conectar tu cuenta de Google, tus facturas, notas de crédito y clientes se guardarán en tu carpeta de Google Drive.
                      </p>
                    </div>
                    <button
                      onClick={handleGoogleLogin}
                      disabled={isLoggingIn}
                      className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-md transition-all cursor-pointer"
                    >
                      <Cloud className="w-4 h-4" />
                      <span>{isLoggingIn ? 'Conectando...' : 'Iniciar Sesión con Google'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: ARCHIVO LOCAL (.JSON) Y COPIA DIARIA */}
            {activeTab === 'local' && (
              <div className="space-y-4">
                {onRunDailyBackupNow && (
                  <div className="p-4 bg-amber-50/70 dark:bg-amber-950/20 rounded-2xl border border-amber-200 dark:border-amber-800/50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                        <HardDrive className="w-4 h-4 text-amber-500" />
                        <h4>Copia diaria automática (.json + Excel)</h4>
                      </div>
                      <span className="text-[10px] font-mono text-slate-500">Últimas 14</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Carpeta actual:{' '}
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {backupState?.backupDir || backupState?.defaultBackupsPath || 'Por defecto'}
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={handleRunDailyClick}
                      disabled={isRunningDailyNow}
                      className="w-full py-2 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-amber-300 dark:border-amber-700 text-slate-900 dark:text-slate-100 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-amber-500 ${isRunningDailyNow ? 'animate-spin' : ''}`} />
                      <span>{isRunningDailyNow ? 'Generando...' : 'Hacer una copia ahora'}</span>
                    </button>
                  </div>
                )}

                {/* Action 1: Export Local File */}
                <div className="p-4 bg-slate-50 dark:bg-slate-950/60 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                    <Download className="w-4 h-4 text-amber-500" />
                    <h4>1. Exportar copia manual (.json)</h4>
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Guarda solo los datos del negocio (facturas, notas de crédito y clientes), sin contraseñas ni tokens. En el celular puedes elegir Google Drive.
                  </p>
                  <button
                    id="backup-download-btn"
                    onClick={handleManualExportClick}
                    className="w-full py-2.5 bg-slate-900 hover:bg-slate-950 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Exportar Copia (.json)
                  </button>
                </div>

                {/* Action 2: Import Local File */}
                <div className="p-4 bg-slate-50 dark:bg-slate-950/60 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                    <FolderOpen className="w-4 h-4 text-amber-500" />
                    <h4>2. Restaurar copia desde archivo local</h4>
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Selecciona un archivo <code className="px-1 py-0.5 bg-slate-200 dark:bg-slate-800 rounded font-mono text-[10px]">.json</code> previamente guardado para restaurar los datos en el sistema y sincronizarlos con la nube.
                  </p>

                  <input
                    id="backup-import-file-selector"
                    type="file"
                    accept=".json"
                    ref={fileInputRef}
                    onChange={handleImportLocalFile}
                    className="hidden"
                  />

                  <button
                    id="backup-upload-trigger-btn"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2.5 border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4 text-amber-500" />
                    Seleccionar Archivo JSON de Resguardo
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <span className="text-[11px] text-slate-500 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Sin contraseñas ni credenciales en las copias
            </span>
            <button
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      <ConfirmModal
        isOpen={confirmConfig.isOpen}
        title={confirmConfig.title}
        message={confirmConfig.message}
        variant={confirmConfig.variant}
        confirmText={confirmConfig.confirmText}
        cancelText="Cancelar"
        onConfirm={confirmConfig.action}
        onClose={() => setConfirmConfig((prev) => ({ ...prev, isOpen: false }))}
      />
    </>
  );
}
