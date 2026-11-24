/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useRef } from 'react';
import { CreditNote, Invoice, Client } from '../types';
import { formatPYG, formatDateDMY, formatInvoiceNumber, compareInvoiceNumbers } from '../utils/mockData';
import {
  FileMinus2,
  Search,
  X,
  PlusCircle,
  Eye,
  Edit3,
  Trash2,
  Printer,
  FileSpreadsheet,
  ArrowUpDown,
  ChevronDown,
  Save,
  Calendar
} from 'lucide-react';
import ConfirmModal from './ConfirmModal';
import DateInputWithEnter, { DateInputHandle } from './DateInputWithEnter';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { WALTER_LOGO_BASE64 } from '../assets/logoBase64';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

type CreditNoteSort =
  | 'date-desc'
  | 'date-asc'
  | 'num-asc'
  | 'num-desc'
  | 'amount-desc'
  | 'amount-asc'
  | 'client-asc'
  | 'client-desc';

const sortOptions: Array<{ value: CreditNoteSort; label: string }> = [
  { value: 'date-desc', label: 'Fecha: Reciente a Antigua' },
  { value: 'date-asc', label: 'Fecha: Antigua a Reciente' },
  { value: 'num-asc', label: 'N° Comprobante: Menor a Mayor' },
  { value: 'num-desc', label: 'N° Comprobante: Mayor a Menor' },
  { value: 'amount-desc', label: 'Monto Total: Mayor a Menor' },
  { value: 'amount-asc', label: 'Monto Total: Menor a Mayor' },
  { value: 'client-asc', label: 'Cliente: A a Z' },
  { value: 'client-desc', label: 'Cliente: Z a A' }
];

interface NotasCreditoListProps {
  creditNotes: CreditNote[];
  invoices: Invoice[];
  clients?: Client[];
  systemDate: string;
  onDeleteCreditNote: (id: string) => void;
  onEditCreditNote: (updated: CreditNote) => void;
  onNavigateToRegister?: () => void;
}

export default function NotasCreditoList({
  creditNotes,
  invoices,
  clients = [],
  systemDate,
  onDeleteCreditNote,
  onEditCreditNote,
  onNavigateToRegister
}: NotasCreditoListProps) {
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortBy, setSortBy] = useState<CreditNoteSort>('date-desc');

  const dateFromRef = useRef<DateInputHandle>(null);
  const dateToRef = useRef<DateInputHandle>(null);

  const [noteToView, setNoteToView] = useState<CreditNote | null>(null);
  const [noteToEdit, setNoteToEdit] = useState<CreditNote | null>(null);
  const [noteToDelete, setNoteToDelete] = useState<CreditNote | null>(null);

  // Edit modal local states
  const [editSucursal, setEditSucursal] = useState('001');
  const [editCaja, setEditCaja] = useState('009');
  const [editNumero, setEditNumero] = useState('');
  const [editDate, setEditDate] = useState(systemDate);
  const [editClientName, setEditClientName] = useState('');
  const [editAssocInvoiceId, setEditAssocInvoiceId] = useState<string | undefined>(undefined);
  const [editAssocInvoiceNumber, setEditAssocInvoiceNumber] = useState('');
  const [editIva10, setEditIva10] = useState(0);
  const [editIva5, setEditIva5] = useState(0);
  const [editExentas, setEditExentas] = useState(0);
  const [editError, setEditError] = useState<string | null>(null);

  const openEditModal = (cn: CreditNote) => {
    setNoteToEdit(cn);
    setEditSucursal(cn.sucursal || '001');
    setEditCaja(cn.caja || '009');
    setEditNumero(cn.numero || '');
    setEditDate(cn.date || systemDate);
    setEditClientName(cn.clientName || '');
    setEditAssocInvoiceId(cn.associatedInvoiceId);
    setEditAssocInvoiceNumber(cn.associatedInvoiceNumber || '');
    setEditIva10(cn.amountIva10 || 0);
    setEditIva5(cn.amountIva5 || 0);
    setEditExentas(cn.amountExentas || 0);
    setEditError(null);
  };

  const filteredNotes = useMemo(() => {
    const query = search.trim().toLowerCase();

    return creditNotes
      .filter((cn) => {
        if (startDate && cn.date < startDate) return false;
        if (endDate && cn.date > endDate) return false;

        if (!query) return true;

        const formattedNum = formatInvoiceNumber(cn.sucursal, cn.caja, cn.numero).toLowerCase();
        return (
          formattedNum.includes(query) ||
          (cn.numero || '').toLowerCase().includes(query) ||
          (cn.clientName || '').toLowerCase().includes(query) ||
          (cn.clientRuc || '').toLowerCase().includes(query) ||
          (cn.associatedInvoiceNumber || '').toLowerCase().includes(query)
        );
      })
      .sort((a, b) => {
        switch (sortBy) {
          case 'date-desc':
            return (b.date || '').localeCompare(a.date || '');
          case 'date-asc':
            return (a.date || '').localeCompare(b.date || '');
          case 'num-asc':
            return compareInvoiceNumbers(a, b, true);
          case 'num-desc':
            return compareInvoiceNumbers(a, b, false);
          case 'amount-desc':
            return (b.totalAmount || 0) - (a.totalAmount || 0);
          case 'amount-asc':
            return (a.totalAmount || 0) - (b.totalAmount || 0);
          case 'client-asc':
            return (a.clientName || '').localeCompare(b.clientName || '');
          case 'client-desc':
            return (b.clientName || '').localeCompare(a.clientName || '');
          default:
            return 0;
        }
      });
  }, [creditNotes, search, startDate, endDate, sortBy]);

  const totals = useMemo(() => {
    return filteredNotes.reduce(
      (acc, cn) => {
        acc.iva10 += cn.amountIva10 || 0;
        acc.iva5 += cn.amountIva5 || 0;
        acc.exentas += cn.amountExentas || 0;
        acc.total += cn.totalAmount || 0;
        return acc;
      },
      { iva10: 0, iva5: 0, exentas: 0, total: 0 }
    );
  }, [filteredNotes]);

  const editClientInvoices = useMemo(() => {
    const cleanName = editClientName.trim().toLowerCase();
    if (!cleanName) return invoices;
    return invoices.filter((inv) => inv.clientName.trim().toLowerCase().includes(cleanName));
  }, [invoices, editClientName]);

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteToEdit) return;

    const cleanNum = editNumero.trim();
    if (!cleanNum) {
      setEditError('El número de comprobante no puede quedar vacío.');
      return;
    }
    if (!editClientName.trim()) {
      setEditError('El nombre del cliente no puede quedar vacío.');
      return;
    }
    if (!editAssocInvoiceNumber.trim()) {
      setEditError('Debe indicar el N° de Factura asociado.');
      return;
    }
    const newTotal = (editIva10 || 0) + (editIva5 || 0) + (editExentas || 0);
    if (newTotal <= 0) {
      setEditError('El monto total de la Nota de Crédito debe ser mayor a cero.');
      return;
    }

    const cleanSuc = editSucursal.padStart(3, '0').substring(0, 3);
    const cleanCaja = editCaja.padStart(3, '0').substring(0, 3);
    const paddedNum = cleanNum.padStart(7, '0').substring(0, 7);

    const matchedClient = clients.find(
      (c) => c.name.trim().toLowerCase() === editClientName.trim().toLowerCase()
    );

    let resolvedAssocId = editAssocInvoiceId;
    let resolvedAssocNumber = editAssocInvoiceNumber.trim();
    if (!resolvedAssocId && resolvedAssocNumber) {
      const targetLower = resolvedAssocNumber.toLowerCase();
      const targetDigits = resolvedAssocNumber.replace(/\D/g, '');
      const foundInv = editClientInvoices.find((inv) => {
        const disp =
          inv.documentType === 'remision'
            ? `rem n° ${inv.remisionNumero || inv.numero}`
            : formatInvoiceNumber(inv.sucursal, inv.caja, inv.numero);
        const invDigits = disp.replace(/\D/g, '');
        return (
          disp.toLowerCase() === targetLower ||
          (targetDigits && invDigits === targetDigits) ||
          (targetDigits && parseInt(inv.numero.replace(/\D/g, ''), 10) === parseInt(targetDigits, 10))
        );
      });
      if (foundInv) {
        resolvedAssocId = foundInv.id;
        resolvedAssocNumber =
          foundInv.documentType === 'remision'
            ? `REM N° ${foundInv.remisionNumero || foundInv.numero}`
            : formatInvoiceNumber(foundInv.sucursal, foundInv.caja, foundInv.numero);
      }
    }

    const updated: CreditNote = {
      ...noteToEdit,
      sucursal: cleanSuc,
      caja: cleanCaja,
      numero: paddedNum,
      date: editDate || systemDate,
      clientName: editClientName.trim(),
      clientCode: matchedClient?.code ?? noteToEdit.clientCode,
      clientRuc: matchedClient?.ruc ?? noteToEdit.clientRuc,
      associatedInvoiceId: resolvedAssocId,
      associatedInvoiceNumber: resolvedAssocNumber,
      amountIva10: editIva10 || 0,
      amountIva5: editIva5 || 0,
      amountExentas: editExentas || 0,
      totalAmount: newTotal
    };

    onEditCreditNote(updated);
    setNoteToEdit(null);
  };

  const handleExportCSV = () => {
    const headers = [
      'Comprobante NC',
      'Fecha',
      'Cliente',
      'RUC',
      'Factura Asociada',
      'Gravada IVA 10%',
      'Gravada IVA 5%',
      'Exentas',
      'IVA 10% (1/11)',
      'IVA 5% (1/21)',
      'Total Nota de Credito'
    ];

    const rows = filteredNotes.map((cn) => [
      formatInvoiceNumber(cn.sucursal, cn.caja, cn.numero),
      formatDateDMY(cn.date),
      cn.clientName,
      cn.clientRuc || '',
      cn.associatedInvoiceNumber,
      String(cn.amountIva10 || 0),
      String(cn.amountIva5 || 0),
      String(cn.amountExentas || 0),
      String(Math.round((cn.amountIva10 || 0) / 11)),
      String(Math.round((cn.amountIva5 || 0) / 21)),
      String(cn.totalAmount || 0)
    ]);

    const csv = [
      headers.join(';'),
      ...rows.map((r) => r.map((cell) => `"${(cell || '').replace(/"/g, '""')}"`).join(';'))
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `notas_de_credito_${systemDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportPDF = async () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 297, 25, 'F');
    doc.setFillColor(245, 158, 11);
    doc.rect(0, 25, 297, 1.5, 'F');

    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(12, 2.5, 31, 20, 2, 2, 'F');
      doc.addImage(WALTER_LOGO_BASE64, 'PNG', 13, 3.5, 29, 18);
    } catch {
      // ignore logo error
    }

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('COMERCIAL WALTER - LISTADO DE NOTAS DE CRÉDITO', 48, 12);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(203, 213, 225);
    doc.text(`Emitido: ${formatDateDMY(systemDate)} · Total de Comprobantes: ${filteredNotes.length}`, 48, 19);

    const fmtGs = (v: number) => `Gs. ${Math.round(v || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

    autoTable(doc, {
      startY: 32,
      head: [['N° Comprobante', 'Fecha', 'Cliente', 'RUC', 'Factura Asoc.', 'IVA 10%', 'IVA 5%', 'Exentas', 'Total NC']],
      body: filteredNotes.map((cn) => {
        const resolvedRuc =
          cn.clientRuc ||
          clients.find(
            (c) =>
              (typeof cn.clientCode === 'number' && c.code === cn.clientCode) ||
              c.name.trim().toLowerCase() === cn.clientName.trim().toLowerCase()
          )?.ruc ||
          '-';
        return [
          formatInvoiceNumber(cn.sucursal, cn.caja, cn.numero),
          formatDateDMY(cn.date),
          cn.clientName,
          resolvedRuc,
          cn.associatedInvoiceNumber,
          fmtGs(cn.amountIva10),
          fmtGs(cn.amountIva5),
          fmtGs(cn.amountExentas),
          fmtGs(cn.totalAmount)
        ];
      }),
      foot: [
        [
          'TOTALES',
          '',
          `${filteredNotes.length} reg.`,
          '',
          '',
          fmtGs(totals.iva10),
          fmtGs(totals.iva5),
          fmtGs(totals.exentas),
          fmtGs(totals.total)
        ]
      ],
      styles: { fontSize: 8, cellPadding: 2.2 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
      footStyles: { fillColor: [245, 158, 11], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: {
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right', fontStyle: 'bold' }
      }
    });

    const fileName = `notas_de_credito_${systemDate}.pdf`;
    if (Capacitor.isNativePlatform()) {
      try {
        const base64Data = doc.output('datauristring').split(',')[1];
        const savedFile = await Filesystem.writeFile({
          path: fileName,
          data: base64Data,
          directory: Directory.Cache
        });
        await Share.share({ title: 'Notas de Crédito', url: savedFile.uri });
        return;
      } catch {
        // fallback
      }
    }
    doc.save(fileName);
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
        <div className="bg-primary-gold p-5 text-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <FileMinus2 className="w-6 h-6 text-slate-950" />
            <div>
              <h2 className="text-xl font-bold font-display">Notas de Crédito</h2>
              <p className="text-xs font-semibold opacity-85">
                Listado completo de Notas de Crédito registradas y sus facturas asociadas
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onNavigateToRegister && (
              <button
                type="button"
                onClick={onNavigateToRegister}
                className="px-4 py-2 bg-slate-950 hover:bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <PlusCircle className="w-4 h-4 text-amber-400" />
                <span>Registrar ND Crédito</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={filteredNotes.length === 0}
              className="px-3 py-2 bg-white/90 hover:bg-white text-slate-900 rounded-xl text-xs font-bold flex items-center gap-1.5 border border-amber-600/30 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={handleExportPDF}
              disabled={filteredNotes.length === 0}
              className="px-3 py-2 bg-white/90 hover:bg-white text-slate-900 rounded-xl text-xs font-bold flex items-center gap-1.5 border border-amber-600/30 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4 text-rose-700" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-700 bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-700">
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Comprobantes</div>
            <div className="text-lg font-mono font-black text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {filteredNotes.length}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Total IVA 10%</div>
            <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
              {formatPYG(totals.iva10)}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Total IVA 5%</div>
            <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
              {formatPYG(totals.iva5)}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Total Exentas</div>
            <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
              {formatPYG(totals.exentas)}
            </div>
          </div>
          <div className="p-3.5 col-span-2 sm:col-span-1 bg-amber-50/60 dark:bg-amber-950/20">
            <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">Total Descontado</div>
            <div className="text-base font-mono font-black text-amber-900 dark:text-amber-400 tabular-nums mt-0.5">
              {formatPYG(totals.total)}
            </div>
          </div>
        </div>

        {/* Filters Bar */}
        <div className="p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between bg-white dark:bg-slate-800">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[240px]">
            <input
              id="nc-list-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por cliente, RUC, N° comprobante o N° factura..."
              className="w-full pl-9 pr-8 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary-gold"
            />
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Date Range + Sort */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5">
              <span className="text-[11px] font-semibold text-slate-500">Desde:</span>
              <DateInputWithEnter
                ref={dateFromRef}
                value={startDate}
                onChange={setStartDate}
                onEnterNext={() => dateToRef.current?.focus()}
                className="bg-transparent text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5">
              <span className="text-[11px] font-semibold text-slate-500">Hasta:</span>
              <DateInputWithEnter
                ref={dateToRef}
                value={endDate}
                onChange={setEndDate}
                className="bg-transparent text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none"
              />
            </div>

            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                }}
                className="px-2 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg cursor-pointer"
                title="Limpiar fechas"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            <div className="relative">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as CreditNoteSort)}
                className="appearance-none pl-8 pr-8 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-primary-gold cursor-pointer"
              >
                {sortOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-700">
          {filteredNotes.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <FileMinus2 className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
                  {creditNotes.length === 0
                    ? 'No hay Notas de Crédito registradas todavía'
                    : 'No se encontraron Notas de Crédito con esos filtros'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {creditNotes.length === 0
                    ? 'Agregue su primera Nota de Crédito para descontarla de una factura.'
                    : 'Pruebe cambiando el criterio de búsqueda o el rango de fechas.'}
                </p>
              </div>
              {creditNotes.length === 0 && onNavigateToRegister && (
                <button
                  type="button"
                  onClick={onNavigateToRegister}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Registrar ND Crédito</span>
                </button>
              )}
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[920px]">
              <thead>
                <tr className="bg-slate-900 text-white text-[11px] font-bold uppercase tracking-wider">
                  <th className="py-3 px-2.5 w-[1%] whitespace-nowrap">N° Comprobante</th>
                  <th className="py-3 px-2 w-[1%] whitespace-nowrap">Fecha</th>
                  <th className="py-3 px-2.5 min-w-[160px]">Cliente</th>
                  <th className="py-3 px-2 w-[1%] whitespace-nowrap">RUC</th>
                  <th className="py-3 px-2.5 w-[1%] whitespace-nowrap" title="N° de Factura Asociada">Factura Asoc.</th>
                  <th className="py-3 px-2 w-[1%] whitespace-nowrap text-right">IVA 10%</th>
                  <th className="py-3 px-2 w-[1%] whitespace-nowrap text-right">IVA 5%</th>
                  <th className="py-3 px-2 w-[1%] whitespace-nowrap text-right">Exentas</th>
                  <th className="py-3 px-2.5 w-[1%] whitespace-nowrap text-right">Total NC</th>
                  <th className="py-3 px-2 w-[1%] whitespace-nowrap text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-xs">
                {filteredNotes.map((cn) => {
                  const formattedNC = formatInvoiceNumber(cn.sucursal, cn.caja, cn.numero);
                  const resolvedRuc =
                    cn.clientRuc ||
                    clients.find(
                      (c) =>
                        (typeof cn.clientCode === 'number' && c.code === cn.clientCode) ||
                        c.name.trim().toLowerCase() === cn.clientName.trim().toLowerCase()
                    )?.ruc;
                  return (
                    <tr
                      key={cn.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
                    >
                      <td className="py-2.5 px-2.5 w-[1%] font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                        {formattedNC}
                      </td>
                      <td className="py-2.5 px-2 w-[1%] font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {formatDateDMY(cn.date)}
                      </td>
                      <td className="py-2.5 px-2.5 min-w-[160px] max-w-[240px]">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 truncate" title={cn.clientName}>
                          {cn.clientName}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 w-[1%] font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {resolvedRuc || <span className="text-slate-400">—</span>}
                      </td>
                      <td className="py-2.5 px-2.5 w-[1%] font-mono font-bold text-amber-800 dark:text-amber-400 whitespace-nowrap tabular-nums">
                        {cn.associatedInvoiceNumber}
                      </td>
                      <td className="py-2.5 px-2 w-[1%] text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {formatPYG(cn.amountIva10 || 0)}
                      </td>
                      <td className="py-2.5 px-2 w-[1%] text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {formatPYG(cn.amountIva5 || 0)}
                      </td>
                      <td className="py-2.5 px-2 w-[1%] text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {formatPYG(cn.amountExentas || 0)}
                      </td>
                      <td className="py-2.5 px-2.5 w-[1%] text-right font-mono font-black text-slate-950 dark:text-white whitespace-nowrap tabular-nums">
                        {formatPYG(cn.totalAmount || 0)}
                      </td>
                      <td className="py-2.5 px-2 w-[1%] text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => setNoteToView(cn)}
                            className="p-1.5 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400 rounded hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors cursor-pointer"
                            title="Ver Detalle"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(cn)}
                            className="p-1.5 bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 rounded hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors cursor-pointer"
                            title="Editar Nota de Crédito"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setNoteToDelete(cn)}
                            className="p-1.5 bg-rose-50 text-rose-600 dark:bg-rose-950/20 dark:text-rose-400 rounded hover:bg-rose-100 dark:hover:bg-rose-900/30 transition-colors cursor-pointer"
                            title="Eliminar Nota de Crédito"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* View Detail Modal */}
      {noteToView && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in"
          onClick={() => setNoteToView(null)}
        >
          <div
            className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <FileMinus2 className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="text-sm font-bold">Detalle de Nota de Crédito</h3>
                  <p className="text-[11px] font-mono text-amber-400">
                    {formatInvoiceNumber(noteToView.sucursal, noteToView.caja, noteToView.numero)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNoteToView(null)}
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 pb-3 border-b border-slate-100 dark:border-slate-700">
                <div>
                  <span className="text-slate-500 block">Cliente</span>
                  <span className="font-bold text-slate-900 dark:text-slate-100">{noteToView.clientName}</span>
                  {noteToView.clientRuc && (
                    <span className="block font-mono text-[11px] text-slate-500 mt-0.5">
                      RUC: {noteToView.clientRuc}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-slate-500 block">Fecha</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    {formatDateDMY(noteToView.date)}
                  </span>
                </div>
              </div>

              <div className="pb-3 border-b border-slate-100 dark:border-slate-700">
                <span className="text-slate-500 block">Factura Asociada (Descontada)</span>
                <span className="font-mono font-bold text-amber-700 dark:text-amber-400 text-sm">
                  {noteToView.associatedInvoiceNumber}
                </span>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Gravada IVA 10%</span>
                  <span className="font-mono font-bold tabular-nums">{formatPYG(noteToView.amountIva10 || 0)}</span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>Liquidación IVA 10% (÷11)</span>
                  <span className="font-mono tabular-nums">
                    {formatPYG(Math.round((noteToView.amountIva10 || 0) / 11))}
                  </span>
                </div>
                <div className="flex justify-between pt-1">
                  <span className="text-slate-600 dark:text-slate-400">Gravada IVA 5%</span>
                  <span className="font-mono font-bold tabular-nums">{formatPYG(noteToView.amountIva5 || 0)}</span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>Liquidación IVA 5% (÷21)</span>
                  <span className="font-mono tabular-nums">
                    {formatPYG(Math.round((noteToView.amountIva5 || 0) / 21))}
                  </span>
                </div>
                <div className="flex justify-between pt-1">
                  <span className="text-slate-600 dark:text-slate-400">Exentas</span>
                  <span className="font-mono font-bold tabular-nums">{formatPYG(noteToView.amountExentas || 0)}</span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-900 flex items-center justify-between">
                <span className="font-bold text-slate-700 dark:text-slate-200">Total Nota de Crédito</span>
                <span className="text-base font-mono font-black text-slate-950 dark:text-amber-400 tabular-nums">
                  {formatPYG(noteToView.totalAmount || 0)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {noteToEdit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-y-auto animate-fade-in"
          onClick={() => setNoteToEdit(null)}
        >
          <div
            className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-lg overflow-hidden my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 bg-primary-gold text-slate-950 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit3 className="w-5 h-5" />
                <h3 className="text-sm font-bold font-display">Editar Nota de Crédito</h3>
              </div>
              <button
                type="button"
                onClick={() => setNoteToEdit(null)}
                className="p-1 rounded-lg hover:bg-amber-600/30 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-5 space-y-4 text-xs">
              {editError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 rounded-lg font-medium">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">N° Comprobante</label>
                  <div className="grid grid-cols-12 gap-1 items-center">
                    <input
                      type="text"
                      maxLength={3}
                      value={editSucursal}
                      onChange={(e) => setEditSucursal(e.target.value.replace(/\D/g, ''))}
                      className="col-span-3 text-center px-1.5 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-mono font-bold"
                    />
                    <span className="col-span-1 text-center text-slate-400">-</span>
                    <input
                      type="text"
                      maxLength={3}
                      value={editCaja}
                      onChange={(e) => setEditCaja(e.target.value.replace(/\D/g, ''))}
                      className="col-span-3 text-center px-1.5 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-mono font-bold"
                    />
                    <span className="col-span-1 text-center text-slate-400">-</span>
                    <input
                      type="text"
                      maxLength={7}
                      value={editNumero}
                      onChange={(e) => setEditNumero(e.target.value.replace(/\D/g, ''))}
                      className="col-span-4 text-center px-1.5 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-mono font-bold"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Fecha</label>
                  <div className="relative">
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Cliente</label>
                <input
                  type="text"
                  value={editClientName}
                  onChange={(e) => setEditClientName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-bold"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  N° de Factura Asociado
                </label>
                <select
                  value={editAssocInvoiceId || ''}
                  onChange={(e) => {
                    const invId = e.target.value;
                    if (!invId) {
                      setEditAssocInvoiceId(undefined);
                      return;
                    }
                    const found = invoices.find((i) => i.id === invId);
                    if (found) {
                      setEditAssocInvoiceId(found.id);
                      setEditAssocInvoiceNumber(
                        found.documentType === 'remision'
                          ? `REM N° ${found.remisionNumero || found.numero}`
                          : formatInvoiceNumber(found.sucursal, found.caja, found.numero)
                      );
                    }
                  }}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-mono font-bold mb-2"
                >
                  <option value="">-- Seleccionar factura del cliente o escribir abajo --</option>
                  {editClientInvoices.map((inv) => {
                    const disp =
                      inv.documentType === 'remision'
                        ? `REM N° ${inv.remisionNumero || inv.numero}`
                        : formatInvoiceNumber(inv.sucursal, inv.caja, inv.numero);
                    return (
                      <option key={inv.id} value={inv.id}>
                        {disp} · {formatDateDMY(inv.invoiceDate)} · {formatPYG(inv.amount)}
                      </option>
                    );
                  })}
                </select>
                <input
                  type="text"
                  value={editAssocInvoiceNumber}
                  onChange={(e) => {
                    setEditAssocInvoiceNumber(e.target.value);
                    setEditAssocInvoiceId(undefined);
                  }}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  placeholder="N° de Factura Asociado"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">IVA 10%</label>
                  <input
                    type="number"
                    min={0}
                    value={editIva10 || ''}
                    onChange={(e) => setEditIva10(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">IVA 5%</label>
                  <input
                    type="number"
                    min={0}
                    value={editIva5 || ''}
                    onChange={(e) => setEditIva5(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Exentas</label>
                  <input
                    type="number"
                    min={0}
                    value={editExentas || ''}
                    onChange={(e) => setEditExentas(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setNoteToEdit(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 rounded-xl font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>Guardar Cambios</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      <ConfirmModal
        isOpen={!!noteToDelete}
        title="¿Eliminar Nota de Crédito?"
        message={
          noteToDelete
            ? `¿Está seguro de eliminar la Nota de Crédito ${formatInvoiceNumber(noteToDelete.sucursal, noteToDelete.caja, noteToDelete.numero)} de "${noteToDelete.clientName}" por ${formatPYG(noteToDelete.totalAmount)}? Si estaba descontando de una factura, se revertirá el descuento.`
            : ''
        }
        confirmText="Sí, Eliminar"
        cancelText="Cancelar"
        variant="danger"
        onConfirm={() => {
          if (noteToDelete) {
            onDeleteCreditNote(noteToDelete.id);
            setNoteToDelete(null);
          }
        }}
        onClose={() => setNoteToDelete(null)}
      />
    </div>
  );
}
