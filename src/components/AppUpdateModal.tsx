import React, { useEffect } from 'react';
import {
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  X,
  ExternalLink,
  RotateCcw,
  Sparkles,
  FileArchive,
} from 'lucide-react';
import type { UpdaterStatusPayload } from '../vite-env';

interface AppUpdateModalProps {
  isOpen: boolean;
  isElectron: boolean;
  currentVersion: string;
  updateState: UpdaterStatusPayload;
  onClose: () => void;
  onDownload: () => void;
  onCancel: () => void;
  onInstall: () => void;
  onOpenReleases: (url?: string) => void;
  onRetry: () => void;
}

function formatBytesMB(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bytesPerSecond?: number): string {
  if (!bytesPerSecond || bytesPerSecond <= 0) return '';
  if (bytesPerSecond < 1024 * 1024) {
    return `${(bytesPerSecond / 1024).toFixed(0)} KB/s`;
  }
  return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
}

export default function AppUpdateModal({
  isOpen,
  isElectron,
  currentVersion,
  updateState,
  onClose,
  onDownload,
  onCancel,
  onInstall,
  onOpenReleases,
  onRetry,
}: AppUpdateModalProps) {
  const {
    status,
    version,
    fileName,
    percent = 0,
    transferred = 0,
    total = 0,
    bytesPerSecond = 0,
    releaseNotes,
    htmlUrl,
    downloadUrl,
    autoInstalling,
    error,
  } = updateState;

  const canClose =
    status === 'available' ||
    status === 'error' ||
    (status === 'downloaded' && !autoInstalling);

  useEffect(() => {
    if (!isOpen || !canClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, canClose, onClose]);

  if (!isOpen) return null;
  if (!['available', 'downloading', 'downloaded', 'installing', 'error'].includes(status)) {
    return null;
  }

  const clampedPercent = Math.min(100, Math.max(0, Math.round(percent)));
  const isCalculatingDelta = status === 'downloading' && total === 0;
  const noteLines = (releaseNotes || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-update-modal-title"
      onClick={(e) => {
        if (canClose && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/60 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2.5 rounded-xl shrink-0 ${
                status === 'error'
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                  : status === 'downloaded' || status === 'installing'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
              }`}
            >
              {status === 'error' ? (
                <AlertCircle className="w-5 h-5" />
              ) : status === 'downloaded' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : status === 'downloading' || status === 'installing' ? (
                <RefreshCw className="w-5 h-5 animate-spin" />
              ) : (
                <Sparkles className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h3
                id="app-update-modal-title"
                className="text-sm font-black text-slate-900 dark:text-slate-100 truncate"
              >
                {status === 'available' && `Nueva versión v${version || ''}`}
                {status === 'downloading' && 'Descargando actualización'}
                {status === 'downloaded' && 'Actualización lista'}
                {status === 'installing' && 'Instalando actualización'}
                {status === 'error' && 'Error al actualizar'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                {status === 'available' && `Versión actual: v${currentVersion}`}
                {status === 'downloading' && (version ? `Preparando v${version}` : 'Obteniendo archivos...')}
                {status === 'downloaded' && (version ? `v${version} verificada correctamente` : 'Archivo verificado')}
                {status === 'installing' && 'Control de Cobranzas se reiniciará solo'}
                {status === 'error' && 'No se pudo completar la operación'}
              </p>
            </div>
          </div>

          {canClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ventana"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {status === 'available' && (
            <>
              {(fileName || total > 0) && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100/80 dark:bg-slate-800/70 text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileArchive className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{fileName || `Control-de-Cobranzas-Setup-${version}.exe`}</span>
                  </div>
                  {total > 0 && (
                    <span className="font-bold text-slate-700 dark:text-slate-200 shrink-0">
                      {formatBytesMB(total)}
                    </span>
                  )}
                </div>
              )}

              {noteLines.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 max-h-40 overflow-y-auto space-y-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                    Novedades
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-300 space-y-1 leading-relaxed whitespace-pre-wrap">
                    {noteLines.map((line, i) => (
                      <p key={i}>{line}</p>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 text-xs text-emerald-800 dark:text-emerald-300">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                <span>
                  Tus facturas, clientes, configuraciones y copias de seguridad no se pierden al actualizar.
                </span>
              </div>
            </>
          )}

          {status === 'downloading' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                <span>
                  {isCalculatingDelta ? 'Calculando cambios...' : `Descargando v${version || ''}...`}
                </span>
                <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                  {isCalculatingDelta ? '—' : `${clampedPercent}%`}
                </span>
              </div>

              <div className="w-full h-3 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                {isCalculatingDelta ? (
                  <div className="h-full w-2/5 bg-amber-500 rounded-full animate-pulse" />
                ) : (
                  <div
                    className="h-full bg-amber-500 rounded-full transition-all duration-200 ease-out"
                    style={{ width: `${clampedPercent}%` }}
                  />
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span>
                  {isCalculatingDelta
                    ? 'Verificando bloques modificados'
                    : `${formatBytesMB(transferred) || '0 KB'} / ${formatBytesMB(total)}`}
                </span>
                <span>{formatSpeed(bytesPerSecond)}</span>
              </div>
            </div>
          )}

          {status === 'downloaded' && (
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 space-y-2 text-xs text-emerald-900 dark:text-emerald-200">
              <p className="font-bold">
                El instalador de la versión v{version || ''} está listo y validado.
              </p>
              <p className="text-emerald-800 dark:text-emerald-300">
                {autoInstalling
                  ? 'La aplicación se cerrará en un instante para aplicar la actualización y volverá a abrirse automáticamente.'
                  : 'Haz clic en "Instalar Ahora" para cerrar la app, actualizar y volver a abrirla automáticamente.'}
              </p>
            </div>
          )}

          {status === 'installing' && (
            <div className="py-4 flex flex-col items-center text-center space-y-3">
              <RefreshCw className="w-9 h-9 text-amber-500 animate-spin" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Aplicando actualización...
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
                  La aplicación se cerrará unos segundos mientras se instala la nueva versión y volverá a abrirse sola.
                </p>
              </div>
            </div>
          )}

          {status === 'error' && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-800 dark:text-rose-200 space-y-1.5">
              <p className="font-bold">Detalle del error:</p>
              <p className="leading-relaxed">
                {error || 'No se pudo conectar con GitHub Releases para descargar la actualización.'}
              </p>
            </div>
          )}
        </div>

        {/* Footer actions */}
        {status !== 'installing' && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center justify-end gap-2">
            {status === 'available' && (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Más tarde
                </button>
                {isElectron ? (
                  <button
                    type="button"
                    onClick={onDownload}
                    className="px-4 py-2 rounded-xl text-xs font-black bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-sm transition-colors flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Descargar e Instalar</span>
                  </button>
                ) : (
                  <a
                    href={downloadUrl || htmlUrl || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl text-xs font-black bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-sm transition-colors flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Descargar Instalador (.exe)</span>
                  </a>
                )}
              </>
            )}

            {status === 'downloading' && (
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 transition-colors cursor-pointer"
              >
                Cancelar descarga
              </button>
            )}

            {status === 'downloaded' && (
              <>
                {!autoInstalling && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Más tarde
                  </button>
                )}
                <button
                  type="button"
                  onClick={onInstall}
                  className="px-4 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Instalar Ahora</span>
                </button>
              </>
            )}

            {status === 'error' && (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={() => onOpenReleases(htmlUrl)}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir GitHub</span>
                </button>
                <button
                  type="button"
                  onClick={onRetry}
                  className="px-4 py-2 rounded-xl text-xs font-black bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reintentar</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
