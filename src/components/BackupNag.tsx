/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ShieldAlert, Download, Clock } from 'lucide-react';

interface BackupNagProps {
  daysPending: number | null;
  onSaveNow: () => void | Promise<void>;
  onSnooze: () => void;
  isSaving?: boolean;
}

export default function BackupNag({
  daysPending,
  onSaveNow,
  onSnooze,
  isSaving = false
}: BackupNagProps) {
  if (daysPending === null || daysPending <= 0) return null;

  const daysLabel = daysPending === 1 ? '1 día' : `${daysPending} días`;

  return (
    <div
      role="alert"
      className="w-full bg-amber-50 dark:bg-amber-950/50 border-b border-amber-300 dark:border-amber-700/70 px-4 lg:px-8 py-2.5 shadow-xs animate-fade-in"
    >
      <div className="max-w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start sm:items-center gap-2.5 text-amber-950 dark:text-amber-100">
          <div className="p-1.5 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <p className="text-xs font-semibold leading-snug">
            Hace <span className="font-black">{daysLabel}</span> que hay cambios sin copia de seguridad. Guarde una copia para no perder sus datos.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
          <button
            type="button"
            id="backup-nag-save-now-btn"
            onClick={onSaveNow}
            disabled={isSaving}
            className="px-3 py-1.5 bg-slate-950 hover:bg-slate-900 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5 text-amber-400 dark:text-slate-950" />
            <span>{isSaving ? 'Guardando...' : 'Guardar copia ahora'}</span>
          </button>

          <button
            type="button"
            id="backup-nag-snooze-btn"
            onClick={onSnooze}
            className="px-3 py-1.5 bg-white/80 hover:bg-white dark:bg-slate-800 dark:hover:bg-slate-700 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Más tarde</span>
          </button>
        </div>
      </div>
    </div>
  );
}
