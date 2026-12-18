/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Invoice, CreditNote, Client } from '../types';
import { formatDateDMY, formatInvoiceNumber, calculateDueDateString, getInvoiceStatus } from './mockData';

export interface ExcelSummaryReportDef {
  id: number;
  title: string;
  subtitle: string;
  filePrefix: string;
  badgeColor: string;
  filter: (invoices: Invoice[]) => Invoice[];
}

export const EXCEL_SUMMARY_REPORTS: ExcelSummaryReportDef[] = [
  {
    id: 2,
    title: 'Reporte de Vencimientos (Pendientes)',
    subtitle: 'Facturas pendientes por cobrar (a vencer y vencidas)',
    filePrefix: 'Reporte_Vencimientos_Pendientes',
    badgeColor: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    filter: (invs) => invs.filter((i) => i.category === 'Facturas' && !i.paid)
  },
  {
    id: 3,
    title: 'Planilla General de Facturas',
    subtitle: 'Historial completo de Facturas de la categoría principal',
    filePrefix: 'Planilla_Facturas_Generales',
    badgeColor: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
    filter: (invs) => invs.filter((i) => i.category === 'Facturas')
  },
  {
    id: 4,
    title: 'Planilla de Otras Facturas',
    subtitle: 'Facturas clasificadas en la categoría secundaria "Otras"',
    filePrefix: 'Planilla_Otras_Facturas',
    badgeColor: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300',
    filter: (invs) => invs.filter((i) => i.category === 'Otras')
  },
  {
    id: 5,
    title: 'Planilla de Facturas de Cristian',
    subtitle: 'Facturas asignadas a la cartera de Cristian',
    filePrefix: 'Planilla_Facturas_Cristian',
    badgeColor: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
    filter: (invs) => invs.filter((i) => i.category === 'Cristian')
  },
  {
    id: 10,
    title: 'Base de Datos Completa (Todas juntas)',
    subtitle: 'Todas las facturas y remisiones de todos los clientes y categorías',
    filePrefix: 'Control_De_Pagos_Base_Completa',
    badgeColor: 'bg-slate-800 text-white dark:bg-slate-700 dark:text-amber-300',
    filter: (invs) => invs
  }
];

export function getExcelReportFilename(report: ExcelSummaryReportDef, dateStr: string): string {
  return `${report.filePrefix}_${dateStr}.csv`;
}

// Generate Spanish CSV content for Excel
export function generateInvoicesCSVContent(
  invoices: Invoice[],
  todayStr: string
): string {
  // Column definitions matching user's requests and complete payment details
  const headers = [
    'Cliente',
    'Nro Documento',
    'Tipo Documento',
    'Monto Facturado (PYG)',
    'Fecha Emisión',
    'Término (Días)',
    'Fecha Vencimiento',
    'Estado',
    '¿Cobrado?',
    'Monto Cobrado (PYG)',
    'Fecha Cobro',
    'Método de Pago',
    'Detalle Comprobante'
  ];

  const rows = invoices.map((inv) => {
    const dueDate = calculateDueDateString(inv.invoiceDate, inv.terms);
    const status = getInvoiceStatus(inv, todayStr);
    const formattedNum =
      inv.documentType === 'remision'
        ? inv.remisionNumero || inv.numero
        : formatInvoiceNumber(inv.sucursal, inv.caja, inv.numero);

    let paymentDetail = '';
    if (inv.paymentDetails) {
      if (inv.paymentDetails.paymentMethod === 'Transferencia') {
        paymentDetail = `Comp: ${inv.paymentDetails.transferReceipt || '-'} (${inv.paymentDetails.bankName || ''})`;
      } else if (inv.paymentDetails.paymentMethod?.includes('Cheque')) {
        paymentDetail = `Chq: ${inv.paymentDetails.checkNumber || '-'} (${inv.paymentDetails.bankName || ''})`;
      }
    }

    return [
      inv.clientName,
      formattedNum,
      inv.documentType === 'remision' ? 'Remisión' : 'Factura',
      inv.amount.toString(),
      formatDateDMY(inv.invoiceDate),
      inv.terms.toString(),
      formatDateDMY(dueDate),
      status,
      inv.paid ? 'SI' : 'NO',
      inv.paidAmount ? inv.paidAmount.toString() : inv.paid ? inv.amount.toString() : '',
      inv.paymentDate ? formatDateDMY(inv.paymentDate) : '',
      inv.paymentMethod || (inv.paid ? 'Efectivo' : ''),
      paymentDetail
    ];
  });

  // Use semicolon as separator for flawless double-click compatibility in Spanish Excel
  return [
    headers.join(';'),
    ...rows.map((row) => row.map((cell) => `"${(cell || '').replace(/"/g, '""')}"`).join(';'))
  ].join('\n');
}

export function generateInvoicesCSVWithBOM(invoices: Invoice[], todayStr: string): string {
  return '\uFEFF' + generateInvoicesCSVContent(invoices, todayStr);
}

// Generate Spanish CSV for Excel and trigger browser download
export function exportInvoicesToCSV(
  invoices: Invoice[],
  title: string,
  todayStr: string
) {
  const csvWithBom = generateInvoicesCSVWithBOM(invoices, todayStr);
  const blob = new Blob([csvWithBom], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${title.replace(/\s+/g, '_')}_${todayStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Safe business-only backup payload (excludes passwords, tokens & local auth settings per security rules)
export function createSafeBusinessBackupPayload(
  invoices: Invoice[],
  clients?: Client[],
  creditNotes?: CreditNote[],
  systemDate?: string
) {
  return {
    version: '3.0.0',
    appName: 'Control de Pagos y Facturas',
    invoices: invoices || [],
    creditNotes: creditNotes || [],
    clients: clients || [],
    backupDate: new Date().toISOString(),
    systemDate: systemDate || new Date().toISOString().split('T')[0]
  };
}

// Legacy wrapper (kept compatible, now omits sensitive credentials like passwordHash)
export function createBackupPayload(
  invoices: Invoice[],
  _settings: any,
  clients?: Client[],
  systemDate?: string,
  creditNotes?: CreditNote[]
) {
  return createSafeBusinessBackupPayload(invoices, clients, creditNotes, systemDate);
}

export function exportJsonString(
  invoices: Invoice[],
  clients?: Client[],
  creditNotes?: CreditNote[],
  systemDate?: string
): string {
  const data = createSafeBusinessBackupPayload(invoices, clients, creditNotes, systemDate);
  return JSON.stringify(data, null, 2);
}

export interface ParsedBackupResult {
  valid: boolean;
  error?: string;
  payload?: {
    invoices: Invoice[];
    creditNotes?: CreditNote[];
    clients?: Client[];
    settings?: any;
  };
}

export function parseAndValidateBackupJson(rawText: string): ParsedBackupResult {
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.invoices)) {
      return { valid: false, error: 'Archivo inválido' };
    }

    // Minimal shape validation on invoice entries
    for (let i = 0; i < Math.min(parsed.invoices.length, 25); i++) {
      const inv = parsed.invoices[i];
      if (!inv || typeof inv !== 'object' || typeof inv.clientName !== 'string') {
        return { valid: false, error: 'Archivo inválido' };
      }
    }

    return {
      valid: true,
      payload: {
        invoices: parsed.invoices,
        creditNotes: Array.isArray(parsed.creditNotes) ? parsed.creditNotes : [],
        clients: Array.isArray(parsed.clients) ? parsed.clients : undefined,
        // Deliberately ignore sensitive credential fields if present in legacy backups
        settings: undefined
      }
    };
  } catch {
    return { valid: false, error: 'Archivo inválido' };
  }
}

// Download JSON database backup file (safe business data only)
export function exportBackup(
  invoices: Invoice[],
  _settings: any,
  clients?: Client[],
  creditNotes?: CreditNote[]
) {
  const str = exportJsonString(invoices, clients, creditNotes);
  const blob = new Blob([str], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const dateStr = new Date().toISOString().split('T')[0];
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `ControlPagos_copia_${dateStr}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
