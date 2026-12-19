/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as XLSX from 'xlsx';
import { Client, Invoice, InvoiceCategory } from '../types';
import { formatRuc } from './rucService';

export interface ParsedInvoiceRow {
  rowIndex: number; // 1-based Excel row number
  selected: boolean;
  status: 'ready' | 'duplicate' | 'error';
  issues: string[];
  warnings: string[];
  rawCategory: string;
  category: InvoiceCategory | null;
  documentType: 'factura' | 'remision';
  sucursal: string;
  caja: string;
  numero: string;
  comprobanteDisplay: string;
  invoiceDate: string; // YYYY-MM-DD
  clientName: string;
  clientRuc: string;
  clientCode?: number;
  isNewClient: boolean;
  terms: number;
  paid: boolean;
  amount: number;
  paymentDate: string; // YYYY-MM-DD or ''
}

export interface DetectedColumnsInfo {
  headerRowNumber: number; // 1-based
  detected: Record<string, string>;
  missingRequired: string[];
  sheetNames: string[];
  selectedSheet: string;
}

export interface ParseExcelResult {
  rows: ParsedInvoiceRow[];
  columns: DetectedColumnsInfo;
  paidWithoutDateCount: number;
}

const normalizeHeader = (val: unknown): string => {
  return String(val ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[()°º._\-\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizeRucDigits = (val?: string): string => {
  return String(val ?? '').replace(/\D/g, '');
};

const normalizeTextKey = (val?: string): string => {
  return String(val ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

export function getInvoiceDedupKey(
  docType: 'factura' | 'remision',
  sucursal: string,
  caja: string,
  numero: string
): string {
  if (docType === 'remision') {
    const digits = String(numero || '').replace(/\D/g, '');
    return `rem:${digits ? String(parseInt(digits, 10)) : normalizeTextKey(numero)}`;
  }
  const s = String(sucursal || '').replace(/\D/g, '').padStart(3, '0');
  const c = String(caja || '').replace(/\D/g, '').padStart(3, '0');
  const n = String(numero || '').replace(/\D/g, '').padStart(7, '0');
  return `fac:${s}-${c}-${n}`;
}

export function parseCategory(raw: unknown): InvoiceCategory | null {
  const clean = normalizeHeader(raw);
  if (!clean) return null;
  if (clean === '1') return 'Facturas';
  if (clean === '2') return 'Otras';
  if (clean === '3') return 'Cristian';
  if (clean.includes('cristian')) return 'Cristian';
  if (clean.includes('otra')) return 'Otras';
  if (clean === 'factura' || clean === 'facturas' || clean.includes('general') || clean.includes('factura')) {
    return 'Facturas';
  }
  return null;
}

function isValidYMD(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(year, month - 1, day);
  return dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day;
}

function formatYMD(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseExcelDate(raw: unknown): string {
  if (raw === null || raw === undefined || String(raw).trim() === '') return '';

  // Native Date object
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = raw.getMonth() + 1;
    const d = raw.getDate();
    return isValidYMD(y, m, d) ? formatYMD(y, m, d) : '';
  }

  // Excel serial number (e.g. 46337)
  if (typeof raw === 'number' && isFinite(raw) && raw > 1000 && raw < 100000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && isValidYMD(parsed.y, parsed.m, parsed.d)) {
      return formatYMD(parsed.y, parsed.m, parsed.d);
    }
  }

  const str = String(raw).trim();

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (isValidYMD(y, m, d)) return formatYMD(y, m, d);
  }

  // DD/MM/YYYY or DD-MM-YYYY (Paraguay standard)
  const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    let y = parseInt(dmyMatch[3], 10);
    if (y < 100) y += 2000;
    if (isValidYMD(y, m, d)) return formatYMD(y, m, d);
  }

  return '';
}

export function parseComprobante(raw: unknown): {
  valid: boolean;
  documentType: 'factura' | 'remision';
  sucursal: string;
  caja: string;
  numero: string;
  display: string;
} {
  const str = String(raw ?? '').trim();
  if (!str) {
    return { valid: false, documentType: 'factura', sucursal: '', caja: '', numero: '', display: '' };
  }

  // Check if Remision (e.g. "REM 10543", "REM N° 10543")
  if (/^rem/i.test(str)) {
    const numOnly = str.replace(/\D/g, '');
    if (!numOnly) {
      return { valid: false, documentType: 'remision', sucursal: '', caja: '', numero: '', display: str };
    }
    return {
      valid: true,
      documentType: 'remision',
      sucursal: 'REM',
      caja: '000',
      numero: numOnly,
      display: `REM N° ${numOnly}`
    };
  }

  // Standard Paraguayan invoice: 001-009-0007961
  const partsMatch = str.match(/(\d{1,3})\s*-\s*(\d{1,3})\s*-\s*(\d{1,7})/);
  if (partsMatch) {
    const sucursal = partsMatch[1].padStart(3, '0');
    const caja = partsMatch[2].padStart(3, '0');
    const numero = partsMatch[3].padStart(7, '0');
    return {
      valid: true,
      documentType: 'factura',
      sucursal,
      caja,
      numero,
      display: `${sucursal}-${caja}-${numero}`
    };
  }

  // Fallback: 13 continuous digits -> split 3-3-7
  const digits = str.replace(/\D/g, '');
  if (digits.length === 13) {
    const sucursal = digits.slice(0, 3);
    const caja = digits.slice(3, 6);
    const numero = digits.slice(6, 13);
    return {
      valid: true,
      documentType: 'factura',
      sucursal,
      caja,
      numero,
      display: `${sucursal}-${caja}-${numero}`
    };
  }

  return { valid: false, documentType: 'factura', sucursal: '', caja: '', numero: '', display: str };
}

export function parseParaguayanAmount(raw: unknown): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;

  if (typeof raw === 'number' && isFinite(raw)) {
    return raw >= 0 ? Math.round(raw) : null;
  }

  let s = String(raw).trim().replace(/Gs\.?|PYG|₲|\s/gi, '');
  if (!s) return null;

  // Format: 15.727.500,00 (dot thousands, comma decimal)
  if (s.includes('.') && s.includes(',')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 15,727,500.00
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    const parts = s.split(',');
    // e.g. 360,000 (thousands) vs 360,50 (decimal)
    if (parts.length > 2 || parts[parts.length - 1].length === 3) {
      s = s.replace(/,/g, '');
    } else {
      s = s.replace(',', '.');
    }
  } else if (s.includes('.')) {
    const parts = s.split('.');
    // e.g. 360.000 or 15.727.500 (Paraguay thousands)
    if (parts.length > 2 || parts[parts.length - 1].length === 3) {
      s = s.replace(/\./g, '');
    }
  }

  const num = Number(s);
  if (!isFinite(num) || num < 0) return null;
  return Math.round(num);
}

export function parsePaidFlag(raw: unknown): { paid: boolean; ambiguous: boolean } {
  if (typeof raw === 'boolean') {
    return { paid: raw, ambiguous: false };
  }
  if (typeof raw === 'number') {
    if (raw === 1) return { paid: true, ambiguous: false };
    if (raw === 0) return { paid: false, ambiguous: false };
  }

  const str = String(raw ?? '').trim();
  if (!str) return { paid: false, ambiguous: false };

  // Unicode check symbols
  if (/[☑✓✔√]/u.test(str)) return { paid: true, ambiguous: false };
  if (/[☐✗✘×]/u.test(str)) return { paid: false, ambiguous: false };

  const clean = normalizeHeader(str);
  if (['true', 'verdadero', 'si', 's', '1', 'x', 'pagado', 'pagada', 'yes', 'ok', 'cancelado'].includes(clean)) {
    return { paid: true, ambiguous: false };
  }
  if (['false', 'falso', 'no', 'n', '0', 'pendiente', 'impago', 'impaga', 'no pagado'].includes(clean)) {
    return { paid: false, ambiguous: false };
  }

  return { paid: false, ambiguous: true };
}

export function parseTermsDays(raw: unknown): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return 0;
  if (typeof raw === 'number' && isFinite(raw)) {
    return raw >= 0 ? Math.round(raw) : null;
  }
  const match = String(raw).trim().match(/^\d+/);
  if (!match) return null;
  const val = parseInt(match[0], 10);
  return isFinite(val) && val >= 0 ? val : null;
}

type FieldKey =
  | 'category'
  | 'invoiceDate'
  | 'comprobante'
  | 'clientName'
  | 'clientRuc'
  | 'terms'
  | 'paid'
  | 'amount'
  | 'paymentDate';

const HEADER_MATCHERS: Record<FieldKey, (h: string) => boolean> = {
  category: (h) => h === 'categoria' || h === 'destino' || h === 'tipo' || h.includes('categoria'),
  paymentDate: (h) =>
    (h.includes('fecha') && h.includes('pago')) || h === 'f pago' || h === 'fpago' || h === 'fecha cobro',
  invoiceDate: (h) =>
    !h.includes('pago') &&
    !h.includes('venc') &&
    (h === 'fecha' || h.includes('fecha factura') || h.includes('emision') || h === 'f emision'),
  comprobante: (h) =>
    h.includes('comprobante') || h.includes('factura') || h.includes('numero') || h === 'nro' || h === 'n',
  clientName: (h) => h === 'cliente' || h.includes('razon social') || h === 'nombre' || h.includes('cliente'),
  clientRuc: (h) => h === 'ruc' || h === 'ci' || h.includes('ruc') || h === 'documento',
  terms: (h) => h.includes('plazo') || h.includes('dias') || h.includes('termino') || h.includes('condicion'),
  paid: (h) => !h.includes('fecha') && (h === 'pago' || h === 'pagado' || h === 'pagada' || h === 'estado'),
  amount: (h) => h.includes('importe') || h.includes('monto') || h === 'total' || h.includes('valor')
};

function findColumnIndexes(rowsMatrix: unknown[][]): {
  headerRowIdx: number;
  indexes: Partial<Record<FieldKey, number>>;
  detectedNames: Record<string, string>;
} {
  let bestRowIdx = 0;
  let bestScore = -1;
  let bestIndexes: Partial<Record<FieldKey, number>> = {};
  let bestDetectedNames: Record<string, string> = {};

  const maxScan = Math.min(rowsMatrix.length, 12);
  for (let r = 0; r < maxScan; r++) {
    const row = rowsMatrix[r] || [];
    const indexes: Partial<Record<FieldKey, number>> = {};
    const detectedNames: Record<string, string> = {};

    // Order matters: check paymentDate before invoiceDate and paid
    const orderedKeys: FieldKey[] = [
      'category',
      'paymentDate',
      'invoiceDate',
      'comprobante',
      'clientRuc',
      'clientName',
      'terms',
      'paid',
      'amount'
    ];

    row.forEach((cell, colIdx) => {
      const h = normalizeHeader(cell);
      if (!h) return;
      for (const key of orderedKeys) {
        if (indexes[key] !== undefined) continue;
        if (HEADER_MATCHERS[key](h)) {
          indexes[key] = colIdx;
          detectedNames[key] = String(cell).trim();
          break;
        }
      }
    });

    const score = Object.keys(indexes).length;
    if (score > bestScore) {
      bestScore = score;
      bestRowIdx = r;
      bestIndexes = indexes;
      bestDetectedNames = detectedNames;
    }
  }

  return { headerRowIdx: bestRowIdx, indexes: bestIndexes, detectedNames: bestDetectedNames };
}

export function getWorkbookSheetNames(buffer: ArrayBuffer): string[] {
  const wb = XLSX.read(buffer, { type: 'array', bookSheets: true });
  return wb.SheetNames || [];
}

export function parseInvoicesExcelBuffer(
  buffer: ArrayBuffer,
  existingInvoices: Invoice[],
  existingClients: Client[],
  sheetName?: string
): ParseExcelResult {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetNames = wb.SheetNames || [];
  const chosenSheet = sheetName && sheetNames.includes(sheetName) ? sheetName : sheetNames[0];
  const sheet = wb.Sheets[chosenSheet];

  if (!sheet) {
    return {
      rows: [],
      columns: {
        headerRowNumber: 1,
        detected: {},
        missingRequired: ['Categoria', 'Fecha', 'Comprobante', 'Cliente', 'Importe'],
        sheetNames,
        selectedSheet: chosenSheet || ''
      },
      paidWithoutDateCount: 0
    };
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
    blankrows: false
  });

  const { headerRowIdx, indexes, detectedNames } = findColumnIndexes(matrix);

  const requiredLabels: Array<[FieldKey, string]> = [
    ['invoiceDate', 'Fecha'],
    ['comprobante', 'Comprobante'],
    ['clientName', 'Cliente'],
    ['amount', 'Importe']
  ];
  const missingRequired = requiredLabels
    .filter(([k]) => indexes[k] === undefined)
    .map(([, label]) => label);

  // Build lookup maps for existing invoices (dedup) and existing clients
  const existingKeys = new Set<string>();
  existingInvoices.forEach((inv) => {
    const k = getInvoiceDedupKey(
      inv.documentType === 'remision' ? 'remision' : 'factura',
      inv.sucursal,
      inv.caja,
      inv.documentType === 'remision' ? inv.remisionNumero || inv.numero : inv.numero
    );
    existingKeys.add(k);
  });

  const clientByRuc = new Map<string, Client>();
  const clientByName = new Map<string, Client>();
  existingClients.forEach((c) => {
    const r = normalizeRucDigits(c.ruc);
    if (r) clientByRuc.set(r, c);
    const n = normalizeTextKey(c.name);
    if (n) clientByName.set(n, c);
  });

  const seenInSheet = new Set<string>();
  const rows: ParsedInvoiceRow[] = [];
  let paidWithoutDateCount = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const rawRow = matrix[r] || [];
    // Skip fully empty rows
    const hasAnyValue = rawRow.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const getVal = (key: FieldKey) => (indexes[key] !== undefined ? rawRow[indexes[key]!] : '');

    const rawCategory = String(getVal('category') ?? '').trim();
    const rawDate = getVal('invoiceDate');
    const rawComprobante = getVal('comprobante');
    const rawClientName = String(getVal('clientName') ?? '').trim();
    const rawRuc = String(getVal('clientRuc') ?? '').trim();
    const rawTerms = getVal('terms');
    const rawPaid = getVal('paid');
    const rawAmount = getVal('amount');
    const rawPaymentDate = getVal('paymentDate');

    // Skip summary/total rows at the bottom (no comprobante and no date)
    if (
      !String(rawComprobante ?? '').trim() &&
      !String(rawDate ?? '').trim() &&
      (normalizeTextKey(rawClientName).includes('total') || normalizeTextKey(rawCategory).includes('total'))
    ) {
      continue;
    }

    const issues: string[] = [];
    const warnings: string[] = [];

    // 1. Category
    let category: InvoiceCategory | null = null;
    if (indexes.category === undefined) {
      category = 'Facturas';
      warnings.push('Sin columna Categoría (asignada a Facturas)');
    } else {
      category = parseCategory(rawCategory);
      if (!category) {
        issues.push(`Categoría no reconocida: "${rawCategory || '(vacía)'}"`);
      }
    }

    // 2. Date
    const invoiceDate = parseExcelDate(rawDate);
    if (!invoiceDate) {
      issues.push(`Fecha inválida: "${String(rawDate ?? '').trim() || '(vacía)'}"`);
    }

    // 3. Comprobante
    const comp = parseComprobante(rawComprobante);
    if (!comp.valid) {
      issues.push(`Comprobante inválido: "${String(rawComprobante ?? '').trim() || '(vacío)'}"`);
    }

    // 4. Client & RUC matching
    const cleanRuc = rawRuc ? formatRuc(rawRuc) : '';
    const rucDigits = normalizeRucDigits(cleanRuc);
    const matchedClient =
      (rucDigits ? clientByRuc.get(rucDigits) : undefined) ||
      (rawClientName ? clientByName.get(normalizeTextKey(rawClientName)) : undefined);

    const finalClientName = matchedClient?.name || rawClientName;
    const finalClientRuc = cleanRuc || matchedClient?.ruc || '';
    if (!finalClientName) {
      issues.push('Falta el nombre del cliente');
    }

    // 5. Terms (Plazo en días)
    const parsedTerms = parseTermsDays(rawTerms);
    const terms = parsedTerms ?? 0;
    if (parsedTerms === null) {
      warnings.push(`Plazo inválido "${String(rawTerms)}", usando 0 días`);
    }

    // 6. Paid checkbox
    const paidRes = parsePaidFlag(rawPaid);
    if (paidRes.ambiguous) {
      issues.push(`Valor de Pago no reconocido: "${String(rawPaid)}"`);
    }

    // 7. Amount
    const parsedAmount = parseParaguayanAmount(rawAmount);
    const amount = parsedAmount ?? 0;
    if (parsedAmount === null) {
      issues.push(`Importe inválido: "${String(rawAmount ?? '').trim() || '(vacío)'}"`);
    }

    // 8. Payment Date
    const paymentDateRawStr = String(rawPaymentDate ?? '').trim();
    const paymentDate = paymentDateRawStr ? parseExcelDate(rawPaymentDate) : '';
    if (paymentDateRawStr && !paymentDate) {
      warnings.push(`Fecha de Pago inválida ("${paymentDateRawStr}"), se revisará`);
    }
    if (paidRes.paid && !paymentDate) {
      paidWithoutDateCount++;
    }

    // 9. Duplicate check
    let isDuplicate = false;
    if (comp.valid) {
      const key = getInvoiceDedupKey(comp.documentType, comp.sucursal, comp.caja, comp.numero);
      if (existingKeys.has(key)) {
        isDuplicate = true;
        warnings.push('Ya existe en la app (se omitirá)');
      } else if (seenInSheet.has(key)) {
        isDuplicate = true;
        warnings.push('Comprobante repetido en el Excel (se omitirá)');
      } else {
        seenInSheet.add(key);
      }
    }

    const status: ParsedInvoiceRow['status'] =
      issues.length > 0 ? 'error' : isDuplicate ? 'duplicate' : 'ready';

    rows.push({
      rowIndex: r + 1,
      selected: status === 'ready',
      status,
      issues,
      warnings,
      rawCategory,
      category,
      documentType: comp.documentType,
      sucursal: comp.sucursal,
      caja: comp.caja,
      numero: comp.numero,
      comprobanteDisplay: comp.display,
      invoiceDate,
      clientName: finalClientName,
      clientRuc: finalClientRuc,
      clientCode: matchedClient?.code,
      isNewClient: !matchedClient && Boolean(finalClientName),
      terms,
      paid: paidRes.paid,
      amount,
      paymentDate
    });
  }

  return {
    rows,
    columns: {
      headerRowNumber: headerRowIdx + 1,
      detected: detectedNames,
      missingRequired,
      sheetNames,
      selectedSheet: chosenSheet || ''
    },
    paidWithoutDateCount
  };
}
