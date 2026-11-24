/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Invoice, CreditNote, Client } from '../types';
import { formatPYG, formatDateDMY, formatInvoiceNumber } from '../utils/mockData';
import {
  PlusCircle,
  Info,
  FileMinus2,
  Search,
  Users,
  X,
  ChevronDown,
  FileText,
  Check,
  ListChecks,
  AlertTriangle
} from 'lucide-react';

interface RegistrarNotaCreditoProps {
  onAddCreditNote: (creditNote: Omit<CreditNote, 'id'>) => void;
  onNavigateToList?: () => void;
  invoices: Invoice[];
  clients?: Client[];
  systemDate: string;
}

export default function RegistrarNotaCredito({
  onAddCreditNote,
  onNavigateToList,
  invoices,
  clients = [],
  systemDate
}: RegistrarNotaCreditoProps) {
  // Refs for sequential keyboard navigation
  const sucursalInputRef = useRef<HTMLInputElement>(null);
  const cajaInputRef = useRef<HTMLInputElement>(null);
  const numeroInputRef = useRef<HTMLInputElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const clientCodeInputRef = useRef<HTMLInputElement>(null);
  const clientNameInputRef = useRef<HTMLInputElement>(null);
  const assocInvoiceInputRef = useRef<HTMLInputElement>(null);
  const iva10InputRef = useRef<HTMLInputElement>(null);
  const iva5InputRef = useRef<HTMLInputElement>(null);
  const exentasInputRef = useRef<HTMLInputElement>(null);
  const submitBtnRef = useRef<HTMLButtonElement>(null);

  // Modal F5 search refs
  const searchModalInputRef = useRef<HTMLInputElement>(null);

  // Form states
  const [sucursal, setSucursal] = useState('001');
  const [caja, setCaja] = useState('009');
  const [numero, setNumero] = useState('');
  const [date, setDate] = useState(systemDate);

  const [clientCode, setClientCode] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientRuc, setClientRuc] = useState('');
  const [showClientDropdown, setShowClientDropdown] = useState(false);
  const [clientDropdownIndex, setClientDropdownIndex] = useState(0);

  // F5 Client Search Modal
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [modalSearchTerm, setModalSearchTerm] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  // Associated Invoice state
  const [assocInvoiceSearch, setAssocInvoiceSearch] = useState('');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | undefined>(undefined);
  const [showInvoiceDropdown, setShowInvoiceDropdown] = useState(false);
  const [invoiceDropdownIndex, setInvoiceDropdownIndex] = useState(0);

  // Amounts breakdown (Paraguay: Gravada 10%, Gravada 5%, Exentas)
  const [amountIva10, setAmountIva10] = useState<number>(0);
  const [amountIva5, setAmountIva5] = useState<number>(0);
  const [amountExentas, setAmountExentas] = useState<number>(0);

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    setDate(systemDate);
  }, [systemDate]);

  useEffect(() => {
    sucursalInputRef.current?.focus();
    sucursalInputRef.current?.select();
  }, []);

  // Global F5 listener
  useEffect(() => {
    const handleGlobalF5 = (e: KeyboardEvent) => {
      if (e.key === 'F5') {
        e.preventDefault();
        e.stopPropagation();
        openSearchModal();
      }
    };
    window.addEventListener('keydown', handleGlobalF5, true);
    return () => window.removeEventListener('keydown', handleGlobalF5, true);
  }, []);

  const totalAmount = (amountIva10 || 0) + (amountIva5 || 0) + (amountExentas || 0);
  const calculatedIva10 = Math.round((amountIva10 || 0) / 11);
  const calculatedIva5 = Math.round((amountIva5 || 0) / 21);

  // Normalize helper
  const normalizeDigits = (val: string) => val.replace(/\D/g, '');
  const normalizeWithHyphen = (val: string) => val.replace(/[^\d-]/g, '').toLowerCase();

  const findClientByCodeOrRuc = (rawVal: string): Client | undefined => {
    const trimmed = rawVal.trim();
    if (!trimmed) return undefined;

    const cleanInputHyphen = normalizeWithHyphen(trimmed);
    const cleanInputDigits = normalizeDigits(trimmed);

    if (trimmed.includes('-') || cleanInputDigits.length >= 5) {
      const foundByRuc = clients.find((c) => {
        if (!c.ruc) return false;
        const cHyphen = normalizeWithHyphen(c.ruc);
        const cDigits = normalizeDigits(c.ruc);
        if (cHyphen && cHyphen === cleanInputHyphen) return true;
        if (cDigits && cDigits === cleanInputDigits) return true;
        const cBase = cHyphen.split('-')[0];
        if (cBase && cBase === cleanInputDigits) return true;
        const inputBase = cleanInputHyphen.split('-')[0];
        if (inputBase && cDigits === inputBase) return true;
        return false;
      });
      if (foundByRuc) return foundByRuc;
    }

    const codeNum = parseInt(trimmed, 10);
    if (!isNaN(codeNum) && codeNum > 0) {
      const foundByCode = clients.find((c) => c.code === codeNum);
      if (foundByCode) return foundByCode;
    }

    if (cleanInputDigits.length >= 3) {
      return clients.find((c) => c.ruc && normalizeDigits(c.ruc) === cleanInputDigits);
    }

    return undefined;
  };

  // Merge catalog clients with any unique client names appearing in invoices (so even ad-hoc clients are searchable)
  const searchableClients = useMemo(() => {
    const map = new Map<string, { name: string; code?: number; ruc?: string }>();
    clients.forEach((c) => {
      map.set(c.name.trim().toLowerCase(), { name: c.name, code: c.code, ruc: c.ruc });
    });
    invoices.forEach((inv) => {
      const key = inv.clientName.trim().toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, { name: inv.clientName.trim(), code: inv.clientCode, ruc: inv.clientRuc });
      }
    });
    return Array.from(map.values()).sort((a, b) => {
      const numA = typeof a.code === 'number' ? a.code : 999999;
      const numB = typeof b.code === 'number' ? b.code : 999999;
      if (numA !== numB) return numA - numB;
      return a.name.localeCompare(b.name);
    });
  }, [clients, invoices]);

  const inlineFilteredClients = useMemo(() => {
    const term = clientName.trim().toLowerCase();
    if (!term) return searchableClients.slice(0, 12);
    return searchableClients
      .filter(
        (c) =>
          c.name.toLowerCase().includes(term) ||
          (typeof c.code === 'number' && String(c.code).includes(term)) ||
          (c.ruc && c.ruc.toLowerCase().includes(term))
      )
      .slice(0, 15);
  }, [searchableClients, clientName]);

  const modalFilteredClients = useMemo(() => {
    const term = modalSearchTerm.trim().toLowerCase();
    return clients
      .filter((c) => {
        if (!term) return true;
        return (
          c.name.toLowerCase().includes(term) ||
          (typeof c.code === 'number' && c.code.toString().includes(term)) ||
          (c.ruc ? c.ruc.toLowerCase().includes(term) : false)
        );
      })
      .sort((a, b) => (Number(a.code) || 999999) - (Number(b.code) || 999999));
  }, [clients, modalSearchTerm]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [modalSearchTerm]);

  useEffect(() => {
    setClientDropdownIndex(0);
  }, [clientName]);

  // Invoices matching the currently selected or typed client
  const clientInvoices = useMemo(() => {
    const cleanName = clientName.trim().toLowerCase();
    const parsedCode = clientCode.trim() ? parseInt(clientCode.trim(), 10) : NaN;
    const cleanRucDigits = clientRuc ? normalizeDigits(clientRuc) : '';

    const hasClientFilter = Boolean(cleanName || (!isNaN(parsedCode) && parsedCode > 0) || cleanRucDigits);

    const matching = invoices.filter((inv) => {
      if (!hasClientFilter) return true;

      if (!isNaN(parsedCode) && parsedCode > 0 && inv.clientCode === parsedCode) {
        return true;
      }
      if (cleanRucDigits && inv.clientRuc && normalizeDigits(inv.clientRuc) === cleanRucDigits) {
        return true;
      }
      if (cleanName) {
        return inv.clientName.trim().toLowerCase().includes(cleanName);
      }
      return false;
    });

    // Sort: unpaid first, then most recent date, then invoice number
    return [...matching].sort((a, b) => {
      if (a.paid !== b.paid) return a.paid ? 1 : -1;
      const dateCmp = (b.invoiceDate || '').localeCompare(a.invoiceDate || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.numero || '').localeCompare(a.numero || '');
    });
  }, [invoices, clientName, clientCode, clientRuc]);

  // Further filter client invoices by whatever the user types in the Associated Invoice search box
  const filteredAssociatedInvoices = useMemo(() => {
    const query = assocInvoiceSearch.trim().toLowerCase();
    if (!query) return clientInvoices;
    const queryDigits = normalizeDigits(query);

    return clientInvoices.filter((inv) => {
      const formatted =
        inv.documentType === 'remision'
          ? `rem ${inv.remisionNumero || inv.numero}`
          : formatInvoiceNumber(inv.sucursal, inv.caja, inv.numero);
      if (formatted.toLowerCase().includes(query)) return true;
      if (inv.numero.toLowerCase().includes(query)) return true;
      if (queryDigits && normalizeDigits(formatted).includes(queryDigits)) return true;
      if (inv.clientName.toLowerCase().includes(query)) return true;
      if (String(inv.amount).includes(query)) return true;
      if (formatDateDMY(inv.invoiceDate).includes(query)) return true;
      return false;
    });
  }, [clientInvoices, assocInvoiceSearch]);

  useEffect(() => {
    setInvoiceDropdownIndex(0);
  }, [assocInvoiceSearch, clientName]);

  const selectedInvoice = useMemo(
    () => invoices.find((i) => i.id === selectedInvoiceId),
    [invoices, selectedInvoiceId]
  );

  const openSearchModal = () => {
    setModalSearchTerm('');
    setHighlightedIndex(0);
    setShowSearchModal(true);
    setTimeout(() => {
      searchModalInputRef.current?.focus();
      searchModalInputRef.current?.select();
    }, 50);
  };

  const applyClientSelection = (
    c: { name: string; code?: number; ruc?: string },
    focusNext: 'invoice' | 'stay' = 'invoice'
  ) => {
    const isDifferentClient = clientName.trim().toLowerCase() !== c.name.trim().toLowerCase();
    setClientCode(typeof c.code === 'number' ? String(c.code) : '');
    setClientName(c.name);
    setClientRuc(c.ruc || '');
    setShowClientDropdown(false);
    setShowSearchModal(false);
    setNotification(null);

    if (isDifferentClient) {
      setSelectedInvoiceId(undefined);
      setAssocInvoiceSearch('');
    }

    if (focusNext === 'invoice') {
      setTimeout(() => {
        assocInvoiceInputRef.current?.focus();
        setShowInvoiceDropdown(true);
      }, 40);
    }
  };

  const getInvoiceDisplayNumber = (inv: Invoice) =>
    inv.documentType === 'remision'
      ? `REM N° ${inv.remisionNumero || inv.numero}`
      : formatInvoiceNumber(inv.sucursal, inv.caja, inv.numero);

  const selectAssociatedInvoice = (inv: Invoice) => {
    const displayNum = getInvoiceDisplayNumber(inv);
    setSelectedInvoiceId(inv.id);
    setAssocInvoiceSearch(displayNum);
    setShowInvoiceDropdown(false);

    // If user picked an invoice before filling the client, auto-fill client data too
    if (!clientName.trim()) {
      setClientName(inv.clientName);
      if (typeof inv.clientCode === 'number') setClientCode(String(inv.clientCode));
      if (inv.clientRuc) setClientRuc(inv.clientRuc);
    }

    setTimeout(() => {
      iva10InputRef.current?.focus();
      iva10InputRef.current?.select();
    }, 40);
  };

  const handleKeyDownNext = (
    e: React.KeyboardEvent<HTMLInputElement>,
    nextRef: React.RefObject<HTMLInputElement | HTMLButtonElement | null>,
    selectContent: boolean = false
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (nextRef.current) {
        nextRef.current.focus();
        if (
          selectContent &&
          'select' in nextRef.current &&
          typeof nextRef.current.select === 'function' &&
          (nextRef.current as HTMLInputElement).type !== 'date'
        ) {
          (nextRef.current as HTMLInputElement).select();
        }
      }
    }
  };

  const handleClientCodeKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = clientCode.trim();
      if (!val) {
        clientNameInputRef.current?.focus();
        setShowClientDropdown(true);
        return;
      }
      const found = findClientByCodeOrRuc(val);
      if (found) {
        applyClientSelection(found, 'invoice');
      } else {
        setNotification({
          type: 'error',
          message: `No se encontró cliente con el Código o RUC "${val}". Puede escribir el nombre o presionar [F5].`
        });
        clientNameInputRef.current?.focus();
      }
    } else if (e.key === 'F5') {
      e.preventDefault();
      e.stopPropagation();
      openSearchModal();
    }
  };

  const handleClientNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setShowClientDropdown(true);
      setClientDropdownIndex((prev) => Math.min(prev + 1, Math.max(0, inlineFilteredClients.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setClientDropdownIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (showClientDropdown && inlineFilteredClients.length > 0) {
        const picked = inlineFilteredClients[clientDropdownIndex] || inlineFilteredClients[0];
        if (picked) {
          applyClientSelection(picked, 'invoice');
          return;
        }
      }
      setShowClientDropdown(false);
      assocInvoiceInputRef.current?.focus();
      setShowInvoiceDropdown(true);
    } else if (e.key === 'Escape') {
      setShowClientDropdown(false);
    } else if (e.key === 'F5') {
      e.preventDefault();
      e.stopPropagation();
      openSearchModal();
    }
  };

  const handleAssocInvoiceKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setShowInvoiceDropdown(true);
      setInvoiceDropdownIndex((prev) => Math.min(prev + 1, Math.max(0, filteredAssociatedInvoices.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setInvoiceDropdownIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (showInvoiceDropdown && filteredAssociatedInvoices.length > 0 && !selectedInvoiceId) {
        const picked = filteredAssociatedInvoices[invoiceDropdownIndex] || filteredAssociatedInvoices[0];
        if (picked) {
          selectAssociatedInvoice(picked);
          return;
        }
      }
      setShowInvoiceDropdown(false);
      iva10InputRef.current?.focus();
      iva10InputRef.current?.select();
    } else if (e.key === 'Escape') {
      setShowInvoiceDropdown(false);
    }
  };

  const handleModalKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.min(prev + 1, Math.max(0, modalFilteredClients.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (modalFilteredClients.length > 0) {
        const target = modalFilteredClients[highlightedIndex] || modalFilteredClients[0];
        if (target) applyClientSelection(target, 'invoice');
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setShowSearchModal(false);
      setTimeout(() => clientNameInputRef.current?.focus(), 50);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!numero.trim()) {
      setNotification({ type: 'error', message: 'Por favor, ingrese el N° de comprobante de la Nota de Crédito.' });
      numeroInputRef.current?.focus();
      return;
    }

    if (!clientName.trim()) {
      setNotification({ type: 'error', message: 'Por favor, ingrese o seleccione el cliente.' });
      clientNameInputRef.current?.focus();
      return;
    }

    if (!assocInvoiceSearch.trim()) {
      setNotification({
        type: 'error',
        message: 'Por favor, seleccione o ingrese el N° de Factura asociado de la cual descontar.'
      });
      assocInvoiceInputRef.current?.focus();
      return;
    }

    if (totalAmount <= 0) {
      setNotification({
        type: 'error',
        message: 'Debe ingresar al menos un monto mayor a cero en IVA 10%, IVA 5% o Exentas.'
      });
      iva10InputRef.current?.focus();
      return;
    }

    const cleanSucursal = sucursal.padStart(3, '0').substring(0, 3);
    const cleanCaja = caja.padStart(3, '0').substring(0, 3);
    const cleanNumero = numero.padStart(7, '0').substring(0, 7);

    // Match invoice automatically if user typed exact or short invoice number without clicking dropdown
    let resolvedInvoice = selectedInvoice;
    if (!resolvedInvoice && assocInvoiceSearch.trim()) {
      const searchClean = assocInvoiceSearch.trim().toLowerCase();
      const searchDigits = normalizeDigits(searchClean);
      const searchInt = searchDigits ? parseInt(searchDigits, 10) : NaN;
      resolvedInvoice = clientInvoices.find((inv) => {
        const disp = getInvoiceDisplayNumber(inv).toLowerCase();
        const invNumDigits = normalizeDigits(inv.numero || '');
        const invNumInt = invNumDigits ? parseInt(invNumDigits, 10) : NaN;
        return (
          disp === searchClean ||
          (searchDigits && normalizeDigits(disp) === searchDigits) ||
          inv.numero.toLowerCase() === searchClean ||
          (!isNaN(searchInt) && !isNaN(invNumInt) && searchInt === invNumInt)
        );
      });
    }

    const newCreditNote: Omit<CreditNote, 'id'> = {
      sucursal: cleanSucursal,
      caja: cleanCaja,
      numero: cleanNumero,
      date: date || systemDate,
      clientName: clientName.trim(),
      clientCode: clientCode ? parseInt(clientCode, 10) : undefined,
      clientRuc: clientRuc.trim() || undefined,
      associatedInvoiceId: resolvedInvoice?.id,
      associatedInvoiceNumber: resolvedInvoice ? getInvoiceDisplayNumber(resolvedInvoice) : assocInvoiceSearch.trim(),
      amountIva5: amountIva5 || 0,
      amountIva10: amountIva10 || 0,
      amountExentas: amountExentas || 0,
      totalAmount,
      createdAt: new Date().toISOString()
    };

    onAddCreditNote(newCreditNote);

    // Reset form
    setNumero('');
    setClientCode('');
    setClientName('');
    setClientRuc('');
    setAssocInvoiceSearch('');
    setSelectedInvoiceId(undefined);
    setAmountIva10(0);
    setAmountIva5(0);
    setAmountExentas(0);
    setNotification({
      type: 'success',
      message: `¡Nota de Crédito ${formatInvoiceNumber(cleanSucursal, cleanCaja, cleanNumero)} registrada y descontada exitosamente!`
    });

    setTimeout(() => {
      sucursalInputRef.current?.focus();
      sucursalInputRef.current?.select();
    }, 50);

    setTimeout(() => {
      setNotification(null);
    }, 4500);
  };

  const formatNumericInput = (val: number) =>
    val ? val.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '';

  const parseNumericInput = (rawStr: string) => {
    const clean = rawStr.replace(/\D/g, '');
    return clean ? parseInt(clean, 10) : 0;
  };

  return (
    <div className="max-w-3xl mx-auto p-4 animate-fade-in">
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-md border border-slate-200 dark:border-slate-700 overflow-hidden">
        {/* Header Banner */}
        <div className="bg-primary-gold p-5 text-slate-950 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <FileMinus2 className="w-6 h-6 text-slate-950" />
            <div>
              <h2 className="text-xl font-bold font-display">Registrar Nota de Crédito</h2>
              <p className="text-xs font-semibold opacity-85">
                Registre comprobantes de Nota de Crédito y descuéntelos de una factura asociada
              </p>
            </div>
          </div>

          {onNavigateToList && (
            <button
              type="button"
              onClick={onNavigateToList}
              className="px-3.5 py-2 bg-slate-950 hover:bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ListChecks className="w-4 h-4 text-amber-400" />
              <span>Notas de Crédito</span>
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {notification && (
            <div
              className={`p-4 rounded-lg flex items-center gap-2 text-sm border ${
                notification.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/40'
                  : 'bg-rose-50 dark:bg-rose-950/20 text-rose-800 dark:text-rose-400 border-rose-200 dark:border-rose-900/40'
              }`}
            >
              <Info className="w-5 h-5 flex-shrink-0" />
              <span>{notification.message}</span>
            </div>
          )}

          {/* Row 1: N° del Comprobante & Fecha */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* 1. N° del Comprobante igual como en Facturas */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                N° del Comprobante
              </label>
              <div className="grid grid-cols-12 gap-1 items-center">
                <input
                  id="nc-sucursal-input"
                  ref={sucursalInputRef}
                  aria-label="N° de Sucursal"
                  type="text"
                  maxLength={3}
                  value={sucursal}
                  onChange={(e) => setSucursal(e.target.value.replace(/\D/g, ''))}
                  onKeyDown={(e) => handleKeyDownNext(e, cajaInputRef, true)}
                  className="col-span-3 text-center px-2 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-mono font-bold tabular-nums"
                  placeholder="001"
                />
                <span className="col-span-1 text-center text-slate-400 font-bold">-</span>
                <input
                  id="nc-caja-input"
                  ref={cajaInputRef}
                  aria-label="N° de Caja"
                  type="text"
                  maxLength={3}
                  value={caja}
                  onChange={(e) => setCaja(e.target.value.replace(/\D/g, ''))}
                  onKeyDown={(e) => handleKeyDownNext(e, numeroInputRef, true)}
                  className="col-span-3 text-center px-2 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-mono font-bold tabular-nums"
                  placeholder="009"
                />
                <span className="col-span-1 text-center text-slate-400 font-bold">-</span>
                <input
                  id="nc-numero-input"
                  ref={numeroInputRef}
                  aria-label="Número de Comprobante"
                  type="text"
                  maxLength={7}
                  value={numero}
                  onChange={(e) => setNumero(e.target.value.replace(/\D/g, ''))}
                  onKeyDown={(e) => handleKeyDownNext(e, dateInputRef)}
                  className="col-span-4 text-center px-2 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-mono font-bold tabular-nums"
                  placeholder="0000123"
                  required
                />
              </div>
            </div>

            {/* 2. Fecha */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1" htmlFor="nc-date-input">
                Fecha
              </label>
              <input
                id="nc-date-input"
                ref={dateInputRef}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                onKeyDown={(e) => handleKeyDownNext(e, clientNameInputRef)}
                className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-semibold text-sm"
                required
              />
            </div>
          </div>

          {/* 3. Cliente (con búsqueda por código/RUC o escribiendo el nombre directamente) */}
          <div className="relative">
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400" htmlFor="nc-client-name">
                Cliente
              </label>
              <button
                type="button"
                onClick={openSearchModal}
                className="text-[11px] font-bold text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 inline-flex items-center gap-1.5 cursor-pointer bg-amber-100/70 dark:bg-amber-950/50 hover:bg-amber-200/70 px-2 py-0.5 rounded-lg border border-amber-300 dark:border-amber-800 transition-colors"
                title="Buscar cliente por nombre, código o RUC (F5)"
              >
                <Search className="w-3 h-3" />
                <span>Buscar</span>
                <span className="font-mono text-[9px] font-black bg-amber-500 text-slate-950 px-1 py-0.2 rounded shadow-xs">
                  F5
                </span>
              </button>
            </div>

            <div className="grid grid-cols-12 gap-2 items-center">
              {/* Cód. o RUC opcional */}
              <div className="col-span-4 sm:col-span-3">
                <input
                  id="nc-client-code"
                  ref={clientCodeInputRef}
                  type="text"
                  value={clientCode}
                  onChange={(e) => {
                    const val = e.target.value;
                    setClientCode(val);
                    if (val.trim()) {
                      const found = findClientByCodeOrRuc(val);
                      if (found) {
                        setClientName(found.name);
                        setClientRuc(found.ruc || '');
                        setSelectedInvoiceId(undefined);
                        setAssocInvoiceSearch('');
                      }
                    }
                  }}
                  onKeyDown={handleClientCodeKeyDown}
                  className="w-full text-center px-2 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-mono font-bold text-xs sm:text-sm"
                  placeholder="Cód / RUC"
                  title="Ingrese código o RUC y presione Enter"
                />
              </div>

              {/* Nombre del Cliente editable + autocompletado */}
              <div className="col-span-8 sm:col-span-9 relative">
                <input
                  id="nc-client-name"
                  ref={clientNameInputRef}
                  type="text"
                  value={clientName}
                  onFocus={() => setShowClientDropdown(true)}
                  onBlur={() => {
                    // Delay closing to allow click selection
                    setTimeout(() => setShowClientDropdown(false), 160);
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setClientName(nextVal);
                    setShowClientDropdown(true);
                    if (!nextVal.trim()) {
                      setClientCode('');
                      setClientRuc('');
                    }
                    setSelectedInvoiceId(undefined);
                    setAssocInvoiceSearch('');
                  }}
                  onKeyDown={handleClientNameKeyDown}
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-bold text-sm"
                  placeholder="Escriba el nombre del cliente para filtrar sus facturas..."
                  autoComplete="off"
                  required
                />

                {showClientDropdown && inlineFilteredClients.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {inlineFilteredClients.map((c, idx) => {
                      const isActive = idx === clientDropdownIndex;
                      return (
                        <button
                          key={`${c.name}-${c.code || idx}`}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applyClientSelection(c, 'invoice');
                          }}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-amber-50 dark:bg-amber-950/50 text-slate-950 dark:text-white'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {typeof c.code === 'number' && (
                              <span className="font-mono text-[11px] font-bold text-amber-700 dark:text-amber-400">
                                #{c.code}
                              </span>
                            )}
                            <span className="font-bold truncate">{c.name}</span>
                          </div>
                          {c.ruc && (
                            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                              RUC {c.ruc}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {clientRuc && (
              <div className="flex items-center gap-2 mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                <span>RUC:</span>
                <span className="font-mono font-bold text-amber-700 dark:text-amber-400">{clientRuc}</span>
              </div>
            )}
          </div>

          {/* 4. N° de Factura Asociado (Busca automáticamente entre las facturas del cliente) */}
          <div className="relative">
            <div className="flex items-center justify-between mb-1">
              <label
                className="block text-xs font-semibold text-slate-600 dark:text-slate-400"
                htmlFor="nc-assoc-invoice"
              >
                N° de Factura Asociado (de la cual descuenta)
              </label>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                {clientName.trim()
                  ? `${clientInvoices.length} ${clientInvoices.length === 1 ? 'factura encontrada' : 'facturas encontradas'} para este cliente`
                  : `${invoices.length} facturas en el sistema`}
              </span>
            </div>

            <div className="relative">
              <input
                id="nc-assoc-invoice"
                ref={assocInvoiceInputRef}
                type="text"
                value={assocInvoiceSearch}
                onFocus={() => setShowInvoiceDropdown(true)}
                onBlur={() => {
                  setTimeout(() => setShowInvoiceDropdown(false), 180);
                }}
                onChange={(e) => {
                  setAssocInvoiceSearch(e.target.value);
                  setSelectedInvoiceId(undefined);
                  setShowInvoiceDropdown(true);
                }}
                onKeyDown={handleAssocInvoiceKeyDown}
                className="w-full pl-9 pr-10 py-2.5 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-mono font-bold text-sm"
                placeholder={
                  clientName.trim()
                    ? 'Buscar o elegir factura de este cliente (ej: 001-009-0006493)...'
                    : 'Primero escriba el cliente o busque una factura...'
                }
                autoComplete="off"
                required
              />
              <FileText className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setShowInvoiceDropdown((prev) => !prev);
                  assocInvoiceInputRef.current?.focus();
                }}
                className="absolute right-2 top-1.5 p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                title="Mostrar facturas del cliente"
              >
                <ChevronDown className="w-4 h-4" />
              </button>

              {showInvoiceDropdown && (
                <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAssociatedInvoices.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      {clientName.trim()
                        ? `No se encontraron facturas registradas para "${clientName.trim()}". Puede dejar escrito el número manualmente.`
                        : 'No hay facturas coincidentes.'}
                    </div>
                  ) : (
                    filteredAssociatedInvoices.map((inv, idx) => {
                      const isActive = idx === invoiceDropdownIndex;
                      const isSelected = selectedInvoiceId === inv.id;
                      const dispNum = getInvoiceDisplayNumber(inv);
                      return (
                        <button
                          key={inv.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectAssociatedInvoice(inv);
                          }}
                          className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            isActive || isSelected
                              ? 'bg-amber-50 dark:bg-amber-950/50'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono font-black text-slate-900 dark:text-slate-100">
                                {dispNum}
                              </span>
                              <span className="text-slate-400">&middot;</span>
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                {inv.category}
                              </span>
                              <span className="text-slate-400">&middot;</span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {formatDateDMY(inv.invoiceDate)}
                              </span>
                            </div>
                            {!clientName.trim() && (
                              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 truncate mt-0.5">
                                {inv.clientName}
                              </p>
                            )}
                          </div>

                          <div className="text-right shrink-0">
                            <div className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100 tabular-nums">
                              {formatPYG(inv.amount)}
                            </div>
                            <div
                              className={`text-[10px] font-bold ${
                                inv.paid
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {inv.paid ? 'Pagado' : 'Pendiente'}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Selected invoice summary feedback */}
            {selectedInvoice && (
              <div className="mt-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    Factura vinculada: <strong className="font-mono">{getInvoiceDisplayNumber(selectedInvoice)}</strong>
                  </span>
                  <span className="text-slate-400">&middot;</span>
                  <span>
                    Monto actual: <strong className="font-mono tabular-nums">{formatPYG(selectedInvoice.amount)}</strong>
                  </span>
                </div>
                {totalAmount > 0 && (
                  <div className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    Nuevo saldo: {formatPYG(Math.max(0, selectedInvoice.amount - totalAmount))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 5. Montos en 10% IVA, 5% IVA y Exentas */}
          <div className="space-y-4 pt-1">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Gravada 10% */}
              <div>
                <label
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1"
                  htmlFor="nc-iva10-input"
                >
                  Monto IVA 10% (₲)
                </label>
                <input
                  id="nc-iva10-input"
                  ref={iva10InputRef}
                  type="text"
                  inputMode="numeric"
                  value={formatNumericInput(amountIva10)}
                  onChange={(e) => setAmountIva10(parseNumericInput(e.target.value))}
                  onKeyDown={(e) => handleKeyDownNext(e, iva5InputRef, true)}
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-mono font-bold tabular-nums"
                  placeholder="0"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                  IVA 10% incl.: {formatPYG(calculatedIva10)}
                </p>
              </div>

              {/* Gravada 5% */}
              <div>
                <label
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1"
                  htmlFor="nc-iva5-input"
                >
                  Monto IVA 5% (₲)
                </label>
                <input
                  id="nc-iva5-input"
                  ref={iva5InputRef}
                  type="text"
                  inputMode="numeric"
                  value={formatNumericInput(amountIva5)}
                  onChange={(e) => setAmountIva5(parseNumericInput(e.target.value))}
                  onKeyDown={(e) => handleKeyDownNext(e, exentasInputRef, true)}
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-mono font-bold tabular-nums"
                  placeholder="0"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                  IVA 5% incl.: {formatPYG(calculatedIva5)}
                </p>
              </div>

              {/* Exentas */}
              <div>
                <label
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1"
                  htmlFor="nc-exentas-input"
                >
                  Monto Exentas (₲)
                </label>
                <input
                  id="nc-exentas-input"
                  ref={exentasInputRef}
                  type="text"
                  inputMode="numeric"
                  value={formatNumericInput(amountExentas)}
                  onChange={(e) => setAmountExentas(parseNumericInput(e.target.value))}
                  onKeyDown={(e) => handleKeyDownNext(e, submitBtnRef)}
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-gold font-mono font-bold tabular-nums"
                  placeholder="0"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Sin IVA (0%)</p>
              </div>
            </div>

            {/* Total Summary Strip */}
            <div className="p-4 rounded-xl bg-slate-900 dark:bg-slate-950 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-300 space-y-0.5">
                <div className="font-semibold">Total a Descontar por Nota de Crédito</div>
                <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                  Total IVA (10% + 5%): {formatPYG(calculatedIva10 + calculatedIva5)}
                </div>
              </div>
              <div className="text-2xl font-mono font-black text-amber-400 tabular-nums">
                {formatPYG(totalAmount)}
              </div>
            </div>

            {selectedInvoice && totalAmount > selectedInvoice.amount && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-600" />
                <span>
                  El monto de la Nota de Crédito ({formatPYG(totalAmount)}) supera el monto actual de la factura (
                  {formatPYG(selectedInvoice.amount)}). El saldo de la factura quedará en ₲ 0.
                </span>
              </div>
            )}
          </div>

          <div className="pt-2">
            <button
              id="submit-register-nc-btn"
              ref={submitBtnRef}
              type="submit"
              className="w-full py-3 bg-slate-900 dark:bg-primary-gold hover:bg-slate-950 dark:hover:bg-primary-gold-dark text-white dark:text-slate-950 font-bold rounded-xl shadow-md transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer focus:outline-none focus:ring-4 focus:ring-amber-500/50"
            >
              <PlusCircle className="w-5 h-5" />
              <span>Registrar ND Crédito</span>
            </button>
          </div>
        </form>
      </div>

      {/* MODAL DIALOG: Búsqueda de Clientes (F5) */}
      {showSearchModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="nc-client-search-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fade-in"
          onClick={() => {
            setShowSearchModal(false);
            setTimeout(() => clientNameInputRef.current?.focus(), 50);
          }}
        >
          <div
            className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[85vh] animate-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 flex items-center justify-between shadow-xs">
              <div className="flex items-center gap-2.5">
                <Users className="w-5 h-5 text-slate-950" />
                <div>
                  <h3 id="nc-client-search-title" className="font-bold text-sm font-display tracking-tight text-slate-950">
                    Buscar Cliente
                  </h3>
                  <p className="text-[11px] font-medium opacity-90 text-slate-900">
                    Seleccione con clic o use las flechas ↑ ↓ y Enter
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowSearchModal(false);
                  setTimeout(() => clientNameInputRef.current?.focus(), 50);
                }}
                className="p-1.5 rounded-lg hover:bg-amber-600/40 text-slate-950 transition-colors cursor-pointer"
                title="Cerrar (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 border-b border-slate-100 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-900/40">
              <div className="relative">
                <input
                  id="nc-modal-client-search-input"
                  ref={searchModalInputRef}
                  type="text"
                  value={modalSearchTerm}
                  onChange={(e) => setModalSearchTerm(e.target.value)}
                  onKeyDown={handleModalKeyDown}
                  placeholder="Escriba nombre, código o RUC del cliente..."
                  className="w-full pl-9 pr-8 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 shadow-2xs"
                  autoComplete="off"
                />
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                {modalSearchTerm && (
                  <button
                    type="button"
                    onClick={() => {
                      setModalSearchTerm('');
                      searchModalInputRef.current?.focus();
                    }}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700/50 p-1.5">
              {modalFilteredClients.length === 0 ? (
                <div className="p-8 text-center text-slate-500 dark:text-slate-400 text-xs">
                  No se encontraron clientes con "{modalSearchTerm}".
                </div>
              ) : (
                modalFilteredClients.map((c, idx) => {
                  const isHighlighted = idx === highlightedIndex;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => applyClientSelection(c, 'invoice')}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        isHighlighted
                          ? 'bg-amber-50 dark:bg-amber-950/50 ring-1 ring-amber-400 dark:ring-amber-700'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-700/40'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs font-black shrink-0 ${
                            isHighlighted
                              ? 'bg-amber-500 text-slate-950 shadow-xs'
                              : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {typeof c.code === 'number' ? c.code : '#'}
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-xs text-slate-900 dark:text-slate-100 truncate">
                            {c.name}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {c.ruc ? `RUC: ${c.ruc}` : 'Sin RUC'}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
