/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useMemo } from 'react';
import {
  X,
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Check,
  Users,
  ShieldCheck,
  Filter
} from 'lucide-react';
import { Client, Invoice, InvoiceCategory } from '../types';
import { formatDateDMY, formatPYG } from '../utils/mockData';
import {
  ParsedInvoiceRow,
  DetectedColumnsInfo,
  parseInvoicesExcelBuffer
} from '../utils/invoiceExcelImport';

interface ImportInvoicesModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingInvoices: Invoice[];
  existingClients: Client[];
  systemDate: string;
  onImportInvoices: (newInvoices: Invoice[], newClients: Client[]) => Promise<void> | void;
}

type PreviewFilter = 'all' | 'ready' | 'duplicate' | 'error';

const EXPECTED_COLUMN_LABELS: Array<[string, string]> = [
  ['category', 'Categoria (Destino)'],
  ['invoiceDate', 'Fecha'],
  ['comprobante', 'Comprobante'],
  ['clientName', 'Cliente'],
  ['clientRuc', 'RUC'],
  ['terms', 'Plazo (Días)'],
  ['paid', 'Pago'],
  ['amount', 'Importe'],
  ['paymentDate', 'Fecha de Pago']
];

export default function ImportInvoicesModal({
  isOpen,
  onClose,
  existingInvoices,
  existingClients,
  systemDate,
  onImportInvoices
}: ImportInvoicesModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [rows, setRows] = useState<ParsedInvoiceRow[]>([]);
  const [columnsInfo, setColumnsInfo] = useState<DetectedColumnsInfo | null>(null);
  const [paidWithoutDateCount, setPaidWithoutDateCount] = useState(0);
  const [filterMode, setFilterMode] = useState<PreviewFilter>('all');
  const [emptyPaidDatePolicy, setEmptyPaidDatePolicy] = useState<'invoiceDate' | 'empty'>('empty');
  const [registerNewClients, setRegisterNewClients] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importDone, setImportDone] = useState<{ invoicesCount: number; clientsCount: number } | null>(null);

  const resetState = () => {
    setFileName('');
    setFileBuffer(null);
    setRows([]);
    setColumnsInfo(null);
    setPaidWithoutDateCount(0);
    setFilterMode('all');
    setEmptyPaidDatePolicy('empty');
    setRegisterNewClients(true);
    setIsImporting(false);
    setParseError(null);
    setImportDone(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (isImporting) return;
    resetState();
    onClose();
  };

  const processBuffer = (buffer: ArrayBuffer, chosenSheet?: string) => {
    try {
      setParseError(null);
      setImportDone(null);
      const res = parseInvoicesExcelBuffer(buffer, existingInvoices, existingClients, chosenSheet);
      setRows(res.rows);
      setColumnsInfo(res.columns);
      setPaidWithoutDateCount(res.paidWithoutDateCount);
      setFilterMode('all');
    } catch (err: any) {
      setParseError(
        err?.message
          ? `No se pudo leer el archivo: ${err.message}`
          : 'No se pudo leer el archivo. Verifica que sea un Excel (.xlsx, .xls) o CSV válido.'
      );
      setRows([]);
      setColumnsInfo(null);
    }
  };

  const handleFileSelected = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      setFileName(file.name);
      setFileBuffer(buffer);
      processBuffer(buffer);
    } catch {
      setParseError('No se pudo abrir el archivo seleccionado.');
    }
  };

  const handleSheetChange = (nextSheet: string) => {
    if (!fileBuffer) return;
    processBuffer(fileBuffer, nextSheet);
  };

  const handleToggleRow = (rowIndex: number) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowIndex !== rowIndex) return r;
        if (r.status === 'error') return r;
        return { ...r, selected: !r.selected };
      })
    );
  };

  const handleFixCategory = (rowIndex: number, category: InvoiceCategory) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowIndex !== rowIndex) return r;
        const remainingIssues = r.issues.filter((i) => !i.startsWith('Categoría'));
        const nextStatus: ParsedInvoiceRow['status'] =
          remainingIssues.length > 0
            ? 'error'
            : r.warnings.some((w) => w.includes('Ya existe') || w.includes('repetido'))
              ? 'duplicate'
              : 'ready';
        return {
          ...r,
          category,
          issues: remainingIssues,
          status: nextStatus,
          selected: nextStatus === 'ready'
        };
      })
    );
  };

  const handleSelectAllReady = () => {
    setRows((prev) =>
      prev.map((r) => (r.status === 'ready' ? { ...r, selected: true } : r))
    );
  };

  const handleDeselectAll = () => {
    setRows((prev) => prev.map((r) => ({ ...r, selected: false })));
  };

  const stats = useMemo(() => {
    const ready = rows.filter((r) => r.status === 'ready').length;
    const duplicate = rows.filter((r) => r.status === 'duplicate').length;
    const error = rows.filter((r) => r.status === 'error').length;
    const selectedRows = rows.filter((r) => r.selected && r.status !== 'error');
    const selectedAmount = selectedRows.reduce((sum, r) => sum + (r.amount || 0), 0);

    // Unique unmatched clients among selected rows
    const newClientKeys = new Set<string>();
    selectedRows.forEach((r) => {
      if (r.isNewClient) {
        const key = (r.clientRuc.replace(/\D/g, '') || r.clientName.trim().toLowerCase());
        if (key) newClientKeys.add(key);
      }
    });

    return {
      total: rows.length,
      ready,
      duplicate,
      error,
      selectedCount: selectedRows.length,
      selectedAmount,
      newClientsCount: newClientKeys.size
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (filterMode === 'all') return rows;
    return rows.filter((r) => r.status === filterMode);
  }, [rows, filterMode]);

  const handleConfirmImport = async () => {
    const chosen = rows.filter((r) => r.selected && r.status !== 'error' && r.category);
    if (chosen.length === 0) return;

    setIsImporting(true);
    try {
      const nowBase = Date.now();
      let maxCode = existingClients.reduce(
        (max, c) => Math.max(max, typeof c.code === 'number' ? c.code : 0),
        0
      );

      const newClientsMap = new Map<string, Client>();
      const newInvoices: Invoice[] = chosen.map((r, idx) => {
        let clientCode = r.clientCode;
        if (r.isNewClient && registerNewClients) {
          const cKey = r.clientRuc.replace(/\D/g, '') || r.clientName.trim().toLowerCase();
          if (newClientsMap.has(cKey)) {
            clientCode = newClientsMap.get(cKey)!.code;
          } else {
            maxCode++;
            const createdClient: Client = {
              id: `client-${nowBase}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
              name: r.clientName,
              code: maxCode,
              ...(r.clientRuc ? { ruc: r.clientRuc } : {}),
              createdAt: systemDate
            };
            newClientsMap.set(cKey, createdClient);
            clientCode = maxCode;
          }
        }

        const resolvedPaymentDate = r.paid
          ? r.paymentDate || (emptyPaidDatePolicy === 'invoiceDate' ? r.invoiceDate : undefined)
          : undefined;

        const inv: Invoice = {
          id: `invoice-${nowBase}-${idx}-${Math.random().toString(36).slice(2, 8)}`,
          category: r.category!,
          documentType: r.documentType,
          ...(r.documentType === 'remision' ? { remisionNumero: r.numero } : {}),
          clientName: r.clientName,
          ...(typeof clientCode === 'number' ? { clientCode } : {}),
          ...(r.clientRuc ? { clientRuc: r.clientRuc } : {}),
          sucursal: r.sucursal,
          caja: r.caja,
          numero: r.numero,
          amount: r.amount,
          invoiceDate: r.invoiceDate,
          terms: r.terms,
          paid: r.paid,
          ...(r.paid ? { paidAmount: r.amount } : {}),
          ...(resolvedPaymentDate ? { paymentDate: resolvedPaymentDate } : {})
        };
        return inv;
      });

      const newClientsList = Array.from(newClientsMap.values());
      await onImportInvoices(newInvoices, newClientsList);

      setImportDone({
        invoicesCount: newInvoices.length,
        clientsCount: newClientsList.length
      });
    } finally {
      setIsImporting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-6xl max-h-[92vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-950 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black tracking-tight truncate">
                Importar Facturas desde Excel
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                Soporta .xlsx, .xls y .csv • Agrega facturas nuevas sin eliminar las existentes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isImporting}
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Success Screen */}
          {importDone ? (
            <div className="py-10 text-center space-y-4">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-slate-100">
                  Importación completada
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                  Se agregaron <strong>{importDone.invoicesCount}</strong> facturas nuevas
                  {importDone.clientsCount > 0 ? (
                    <> y <strong>{importDone.clientsCount}</strong> clientes nuevos al catálogo</>
                  ) : null}
                  .
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Todas las facturas anteriores se conservaron intactas y los datos se están sincronizando con la nube.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={resetState}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Importar otro archivo
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black cursor-pointer"
                >
                  Listo
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Append-only guarantee banner */}
              <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 text-xs">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  <strong>Modo seguro (sin borrar nada):</strong> Tus facturas actuales no se eliminarán ni modificarán.
                  Solo se sumarán las filas válidas que estén marcadas en la vista previa.
                </span>
              </div>

              {/* File picker / drop zone */}
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => handleFileSelected(e.target.files?.[0])}
              />

              {!fileBuffer ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFileSelected(e.dataTransfer.files?.[0]);
                  }}
                  className="w-full py-10 px-6 border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-amber-500 dark:hover:border-amber-500 rounded-2xl bg-slate-50 dark:bg-slate-800/40 flex flex-col items-center justify-center gap-2.5 transition-colors cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                    <Upload className="w-6 h-6" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      Haz clic o arrastra tu archivo Excel aquí
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Columnas esperadas: <strong>Categoria</strong> (destino), <strong>Fecha</strong>,{' '}
                      <strong>Comprobante</strong>, <strong>Cliente</strong>, <strong>RUC</strong>,{' '}
                      <strong>Plazo(Dias)</strong>, <strong>Pago</strong> (casilla ✓), <strong>Importe</strong>,{' '}
                      <strong>Fecha de Pago</strong>.
                    </p>
                  </div>
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                      {fileName}
                    </span>
                    {columnsInfo && columnsInfo.sheetNames.length > 1 && (
                      <div className="flex items-center gap-1.5 ml-2">
                        <span className="text-slate-500">Hoja:</span>
                        <select
                          value={columnsInfo.selectedSheet}
                          onChange={(e) => handleSheetChange(e.target.value)}
                          className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-xs font-semibold"
                        >
                          {columnsInfo.sheetNames.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    Cambiar archivo
                  </button>
                </div>
              )}

              {parseError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Detected columns summary */}
              {columnsInfo && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-bold text-slate-600 dark:text-slate-300 mr-1">
                      Columnas detectadas (fila {columnsInfo.headerRowNumber}):
                    </span>
                    {EXPECTED_COLUMN_LABELS.map(([key, label]) => {
                      const found = Boolean(columnsInfo.detected[key]);
                      return (
                        <span
                          key={key}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold border ${
                            found
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {found && <Check className="w-3 h-3" />}
                          {label}
                        </span>
                      );
                    })}
                  </div>

                  {columnsInfo.missingRequired.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>
                        Faltan columnas obligatorias: <strong>{columnsInfo.missingRequired.join(', ')}</strong>.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Stats & Import Options */}
              {rows.length > 0 && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Filas leídas</p>
                      <p className="text-lg font-black text-slate-900 dark:text-white">{stats.total}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60">
                      <p className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                        Listas para agregar
                      </p>
                      <p className="text-lg font-black text-emerald-700 dark:text-emerald-300">{stats.ready}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
                      <p className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
                        Duplicadas (omitidas)
                      </p>
                      <p className="text-lg font-black text-amber-700 dark:text-amber-300">{stats.duplicate}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60">
                      <p className="text-[10px] font-bold uppercase text-rose-700 dark:text-rose-300">
                        Con revisión / error
                      </p>
                      <p className="text-lg font-black text-rose-700 dark:text-rose-300">{stats.error}</p>
                    </div>
                  </div>

                  {/* Clarifying options */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs">
                    <div className="flex flex-col gap-2">
                      {paidWithoutDateCount > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-200">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span>
                            <strong>{paidWithoutDateCount}</strong> factura(s) pagada(s) sin Fecha de Pago:
                          </span>
                          <select
                            value={emptyPaidDatePolicy}
                            onChange={(e) => setEmptyPaidDatePolicy(e.target.value as 'invoiceDate' | 'empty')}
                            className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-[11px] font-semibold"
                          >
                            <option value="empty">Dejar vacía</option>
                            <option value="invoiceDate">Usar la Fecha de la factura</option>
                          </select>
                        </div>
                      )}

                      {stats.newClientsCount > 0 && (
                        <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-200">
                          <input
                            type="checkbox"
                            checked={registerNewClients}
                            onChange={(e) => setRegisterNewClients(e.target.checked)}
                            className="w-3.5 h-3.5 accent-amber-500 rounded"
                          />
                          <Users className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          <span>
                            Agregar también <strong>{stats.newClientsCount}</strong> cliente(s) nuevo(s) al catálogo
                          </span>
                        </label>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleSelectAllReady}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-[11px] font-semibold hover:bg-slate-100 cursor-pointer"
                      >
                        Marcar listas
                      </button>
                      <button
                        type="button"
                        onClick={handleDeselectAll}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-[11px] font-semibold hover:bg-slate-100 cursor-pointer"
                      >
                        Desmarcar
                      </button>
                    </div>
                  </div>

                  {/* Filter tabs */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <Filter className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
                    {(
                      [
                        ['all', `Todas (${stats.total})`],
                        ['ready', `Listas (${stats.ready})`],
                        ['duplicate', `Duplicadas (${stats.duplicate})`],
                        ['error', `Con error (${stats.error})`]
                      ] as Array<[PreviewFilter, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setFilterMode(mode)}
                        className={`px-2.5 py-1 rounded-lg font-bold border transition-colors cursor-pointer ${
                          filterMode === mode
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-500'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Preview table */}
                  <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto max-h-[340px]">
                      <table className="w-full text-[11px] text-left border-collapse">
                        <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700 z-10">
                          <tr>
                            <th className="py-2 px-2 w-8 text-center">Inc.</th>
                            <th className="py-2 px-2">Fila</th>
                            <th className="py-2 px-2">Destino</th>
                            <th className="py-2 px-2 whitespace-nowrap">Fecha</th>
                            <th className="py-2 px-2 whitespace-nowrap">Comprobante</th>
                            <th className="py-2 px-2 min-w-[180px]">Cliente</th>
                            <th className="py-2 px-2 whitespace-nowrap">RUC</th>
                            <th className="py-2 px-2 text-center">Plazo</th>
                            <th className="py-2 px-2 text-center">Pago</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Importe</th>
                            <th className="py-2 px-2 whitespace-nowrap">F. Pago</th>
                            <th className="py-2 px-2 min-w-[150px]">Estado</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/70">
                          {filteredRows.map((row) => (
                            <tr
                              key={row.rowIndex}
                              className={
                                row.status === 'error'
                                  ? 'bg-rose-50/70 dark:bg-rose-950/25'
                                  : row.status === 'duplicate'
                                    ? 'bg-amber-50/50 dark:bg-amber-950/15 opacity-75'
                                    : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                              }
                            >
                              <td className="py-1.5 px-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={row.selected}
                                  disabled={row.status === 'error'}
                                  onChange={() => handleToggleRow(row.rowIndex)}
                                  className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer disabled:opacity-40"
                                />
                              </td>
                              <td className="py-1.5 px-2 text-slate-400 font-mono">{row.rowIndex}</td>
                              <td className="py-1.5 px-2 whitespace-nowrap">
                                {row.category ? (
                                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                                    {row.category === 'Facturas'
                                      ? 'Facturas'
                                      : row.category === 'Otras'
                                        ? 'Otras'
                                        : 'Cristian'}
                                  </span>
                                ) : (
                                  <select
                                    value=""
                                    onChange={(e) => {
                                      if (e.target.value) {
                                        handleFixCategory(row.rowIndex, e.target.value as InvoiceCategory);
                                      }
                                    }}
                                    className="px-1.5 py-0.5 rounded border border-rose-400 bg-white dark:bg-slate-900 text-[10px] font-bold text-rose-700 dark:text-rose-300"
                                  >
                                    <option value="">Elegir...</option>
                                    <option value="Facturas">Facturas</option>
                                    <option value="Otras">Otras</option>
                                    <option value="Cristian">Cristian</option>
                                  </select>
                                )}
                              </td>
                              <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                                {row.invoiceDate ? formatDateDMY(row.invoiceDate) : '-'}
                              </td>
                              <td className="py-1.5 px-2 font-mono font-semibold whitespace-nowrap">
                                {row.comprobanteDisplay || '-'}
                              </td>
                              <td className="py-1.5 px-2 font-medium text-slate-800 dark:text-slate-100">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate max-w-[230px]" title={row.clientName}>
                                    {row.clientName || '-'}
                                  </span>
                                  {row.isNewClient && (
                                    <span className="shrink-0 text-[9px] px-1 py-0.2 rounded bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 font-bold">
                                      Nuevo
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-1.5 px-2 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                                {row.clientRuc || '-'}
                              </td>
                              <td className="py-1.5 px-2 text-center font-mono">{row.terms}</td>
                              <td className="py-1.5 px-2 text-center">
                                {row.paid ? (
                                  <span className="inline-flex px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 font-bold text-[10px]">
                                    Sí
                                  </span>
                                ) : (
                                  <span className="inline-flex px-1.5 py-0.2 rounded bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 font-bold text-[10px]">
                                    No
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono font-bold whitespace-nowrap">
                                {formatPYG(row.amount)}
                              </td>
                              <td className="py-1.5 px-2 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                                {row.paid
                                  ? row.paymentDate
                                    ? formatDateDMY(row.paymentDate)
                                    : emptyPaidDatePolicy === 'invoiceDate' && row.invoiceDate
                                      ? `${formatDateDMY(row.invoiceDate)}*`
                                      : '-'
                                  : '-'}
                              </td>
                              <td className="py-1.5 px-2 text-[10px]">
                                {row.issues.length > 0 ? (
                                  <span className="text-rose-700 dark:text-rose-300 font-semibold">
                                    {row.issues.join(' • ')}
                                  </span>
                                ) : row.warnings.length > 0 ? (
                                  <span className="text-amber-700 dark:text-amber-300 font-medium">
                                    {row.warnings.join(' • ')}
                                  </span>
                                ) : (
                                  <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                                    Lista
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {!importDone && (
          <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {stats.selectedCount > 0 ? (
                <span>
                  Seleccionadas: <strong>{stats.selectedCount}</strong> factura(s) — Total:{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {formatPYG(stats.selectedAmount)}
                  </strong>
                </span>
              ) : (
                <span>Selecciona un archivo Excel para revisar las facturas antes de agregarlas.</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={isImporting}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                id="btn-confirm-import-invoices"
                onClick={handleConfirmImport}
                disabled={isImporting || stats.selectedCount === 0}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
              >
                {isImporting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Agregando...</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-3.5 h-3.5" />
                    <span>Agregar {stats.selectedCount} factura(s)</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
