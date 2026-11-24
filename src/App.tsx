/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  Invoice, 
  CreditNote,
  InvoiceCategory, 
  UserSettings,
  Client,
  PaymentDetails,
  UserAccount,
  UserPermissions,
  TabId
} from './types';
import { 
  initialInvoices, 
  defaultSettings, 
  getInvoiceStatus,
  formatPYG,
  formatInvoiceNumber
} from './utils/mockData';
import {
  initialClients
} from './utils/initialClients';
import {
  initialUsers,
  allPermissionsTrue
} from './utils/initialUsers';
import { formatRuc } from './utils/rucService';

import { 
  subscribeInvoices, 
  syncInvoiceToCloud, 
  removeInvoiceFromCloud, 
  removeAllInvoicesFromCloud,
  subscribeCreditNotes,
  syncCreditNoteToCloud,
  removeCreditNoteFromCloud,
  removeAllCreditNotesFromCloud,
  subscribeClients,
  syncClientToCloud,
  syncAllClientsBatch,
  removeClientFromCloud,
  removeAllClientsFromCloud,
  subscribeSettings,
  syncSettingsToCloud,
  subscribeUsers,
  syncUserToCloud,
  removeUserFromCloud,
  validateLicenseInFirebase,
  subscribeToLicense,
  saveLicenseToCloud
} from './lib/syncService';
import { AppLicense } from './types';
import LicenseModal from './components/LicenseModal';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';

// Subcomponents
import LockScreen from './components/LockScreen';
import RegistrarFactura from './components/RegistrarFactura';
import RegistrarRemision from './components/RegistrarRemision';
import RegistrarNotaCredito from './components/RegistrarNotaCredito';
import NotasCreditoList from './components/NotasCreditoList';
import FacturasPendientes from './components/FacturasPendientes';
import FacturaList from './components/FacturaList';
import RegistrarPagos from './components/RegistrarPagos';
import Clientes from './components/Clientes';
import Ajustes from './components/Ajustes';
import CobroMovilRepartidor from './components/CobroMovilRepartidor';
import BackupModal from './components/BackupModal';
import ExportSummaryModal from './components/ExportSummaryModal';
import UpdateNotificationToast from './components/UpdateNotificationToast';
import { getUpdateConfig, checkForAppUpdates, UpdateInfo, CURRENT_APP_VERSION } from './utils/autoUpdater';

// Icons for navigation sidebar - all from lucide-react as required
import { 
  PlusCircle, 
  Clock, 
  FileText,
  FileMinus2,
  CreditCard, 
  Settings2,
  Calendar,
  Lock,
  LogOut,
  FolderOpen,
  ArrowRight,
  Database,
  Download,
  AlertTriangle,
  ChevronRight,
  Menu,
  X,
  Users,
  Smartphone,
  Truck,
  ShieldCheck,
  User
} from 'lucide-react';

// Helper to guarantee every client has an automatic sequential integer code starting from 1, sorted numerically (1, 2, 3, 4...)
const normalizeClientsWithCodes = (rawList: Client[]): Client[] => {
  if (!rawList || !Array.isArray(rawList)) return [];
  let maxCode = 0;
  rawList.forEach((c) => {
    if (typeof c.code === 'number' && c.code > maxCode) {
      maxCode = c.code;
    }
  });

  let nextCode = maxCode > 0 ? maxCode + 1 : 1;
  const list = rawList.map((c, idx) => {
    if (typeof c.code === 'number' && c.code > 0) {
      return c;
    }
    const assigned = maxCode > 0 ? nextCode++ : idx + 1;
    return { ...c, code: assigned };
  });

  return list.sort((a, b) => {
    const numA = typeof a.code === 'number' ? a.code : Number(a.code) || 999999;
    const numB = typeof b.code === 'number' ? b.code : Number(b.code) || 999999;
    return numA - numB;
  });
};

export default function App() {
  // --- STATE PERSISTENCE CLIENT-SIDE ---
  const [invoices, setInvoices] = useState<Invoice[]>(() => {
    const saved = localStorage.getItem('pagos_app_invoices');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch (e) {
        console.error('Error loading invoices from localStorage, falling back.', e);
      }
    }
    const snapshotBackup = localStorage.getItem('pagos_app_invoices_snapshot_backup');
    if (snapshotBackup) {
      try {
        const parsed = JSON.parse(snapshotBackup);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch (e) {}
    }
    return initialInvoices;
  });

  const [creditNotes, setCreditNotes] = useState<CreditNote[]>(() => {
    const saved = localStorage.getItem('pagos_app_credit_notes');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {
        console.error('Error loading credit notes from localStorage:', e);
      }
    }
    return [];
  });

  const [invoicesSyncedFromCloud, setInvoicesSyncedFromCloud] = useState(false);
  const [creditNotesSyncedFromCloud, setCreditNotesSyncedFromCloud] = useState(false);

  const [clients, setClients] = useState<Client[]>(() => {
    const pdfImportVersion = 'v2_pdf_426_clients';
    const isImported = localStorage.getItem('pagos_app_catalog_version') === pdfImportVersion;

    if (!isImported) {
      localStorage.removeItem('pagos_app_clients_cleared');
      localStorage.setItem('pagos_app_catalog_version', pdfImportVersion);
      localStorage.setItem('pagos_app_clients', JSON.stringify(initialClients));
      return initialClients;
    }

    const saved = localStorage.getItem('pagos_app_clients');
    if (saved !== null) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return normalizeClientsWithCodes(parsed);
        }
      } catch (e) {
        console.error('Error loading clients from localStorage, falling back.', e);
      }
    }
    return initialClients;
  });

  const [settings, setSettings] = useState<UserSettings>(() => {
    const saved = localStorage.getItem('pagos_app_settings');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error('Error loading settings from localStorage, falling back.', e);
      }
    }
    return defaultSettings;
  });

  // Registered multi-user accounts state
  const [users, setUsers] = useState<UserAccount[]>(() => {
    const saved = localStorage.getItem('pagos_app_users');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch (e) {}
    }
    return initialUsers;
  });

  // Currently authenticated user session
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(() => {
    const saved = localStorage.getItem('pagos_app_current_user');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {}
    }
    return initialUsers[0]; // Default to Admin
  });

  // Current system virtual date for status calculations - defaults to today's date dynamically
  const [systemDate, setSystemDate] = useState<string>(() => {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  });

  // Navigation tab state
  const [currentTab, setCurrentTab] = useState<string>('registrar-factura');

  // Mobile sidebar visibility
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Authentication session state
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    // If password requirement is disabled, start unlocked
    const savedSettings = localStorage.getItem('pagos_app_settings');
    if (savedSettings) {
      try {
        const parsed = JSON.parse(savedSettings);
        return !parsed.passwordEnabled;
      } catch (e) {}
    }
    return !defaultSettings.passwordEnabled;
  });

  // Modal overviews
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);

  // Automatic Updater state
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);

  // License Verification State (Comercial Walter master installation by default)
  const [licenseKey, setLicenseKey] = useState<string>(() => {
    return localStorage.getItem('pagos_app_license_key') || 'REMIX-2026-WALTER-PY';
  });
  const [isLicenseActive, setIsLicenseActive] = useState<boolean>(() => {
    const saved = localStorage.getItem('pagos_app_license_verified');
    // Por defecto la aplicación de Comercial Walter inicia activa
    return saved !== 'false';
  });
  const [licenseData, setLicenseData] = useState<AppLicense | null>(() => {
    const saved = localStorage.getItem('pagos_app_license_data');
    if (saved) {
      try { return JSON.parse(saved); } catch (e) {}
    }
    return {
      key: 'REMIX-2026-WALTER-PY',
      assignedTo: 'Comercial Walter',
      active: true,
      maxDevices: 15,
      createdAt: '2026-01-01',
      expiresAt: 'permanente'
    };
  });

  // Verify license against Firebase on startup and listen for real-time remote revocations
  useEffect(() => {
    const currentKey = licenseKey || 'REMIX-2026-WALTER-PY';
    let isMounted = true;

    // Direct verification against Firestore
    validateLicenseInFirebase(currentKey).then((res) => {
      if (!isMounted) return;
      if (res.valid && res.license) {
        setIsLicenseActive(true);
        setLicenseData(res.license);
        localStorage.setItem('pagos_app_license_verified', 'true');
        localStorage.setItem('pagos_app_license_data', JSON.stringify(res.license));
      } else if (res.isNetworkError) {
        // En caso de no tener internet o error de red, mantener acceso activo
        setIsLicenseActive(true);
      } else if (res.valid === false && !res.isNetworkError && currentKey !== 'REMIX-2026-WALTER-PY') {
        // Solo bloquear si una clave de cliente externa fue explícitamente revocada
        setIsLicenseActive(false);
        localStorage.setItem('pagos_app_license_verified', 'false');
      }
    }).catch(() => {
      if (isMounted) setIsLicenseActive(true);
    });

    // Listen in real-time in case the license is suspended remotely
    const unsubscribe = subscribeToLicense(currentKey, (updatedLicense) => {
      if (!isMounted) return;
      if (updatedLicense && updatedLicense.active === false && currentKey !== 'REMIX-2026-WALTER-PY') {
        setIsLicenseActive(false);
        localStorage.setItem('pagos_app_license_verified', 'false');
      } else if (updatedLicense) {
        setIsLicenseActive(true);
        setLicenseData(updatedLicense);
        localStorage.setItem('pagos_app_license_verified', 'true');
        localStorage.setItem('pagos_app_license_data', JSON.stringify(updatedLicense));
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [licenseKey]);

  const handleLicenseActivated = (license: AppLicense) => {
    setLicenseKey(license.key);
    setLicenseData(license);
    setIsLicenseActive(true);
    localStorage.setItem('pagos_app_license_key', license.key);
    localStorage.setItem('pagos_app_license_verified', 'true');
    localStorage.setItem('pagos_app_license_data', JSON.stringify(license));
  };

  // Auto-check for updates on app launch if enabled
  useEffect(() => {
    const updateConf = getUpdateConfig();
    if (updateConf.autoCheckOnStartup) {
      // Run after slight delay to allow smooth initial UI render
      const timer = setTimeout(() => {
        checkForAppUpdates()
          .then((info) => {
            if (info && info.hasUpdate) {
              setAvailableUpdate(info);
            }
          })
          .catch((err) => {
            console.warn('Silent update check skipped:', err);
          });
      }, 2500);
      return () => clearTimeout(timer);
    }
  }, []);

  // Sync state changes with local storage
  useEffect(() => {
    localStorage.setItem('pagos_app_invoices', JSON.stringify(invoices));
    if (invoices.length > 0) {
      localStorage.setItem('pagos_app_invoices_snapshot_backup', JSON.stringify(invoices));
    }
  }, [invoices]);

  useEffect(() => {
    localStorage.setItem('pagos_app_credit_notes', JSON.stringify(creditNotes));
  }, [creditNotes]);

  useEffect(() => {
    localStorage.setItem('pagos_app_clients', JSON.stringify(clients));
  }, [clients]);

  useEffect(() => {
    localStorage.setItem('pagos_app_users', JSON.stringify(users));
  }, [users]);

  useEffect(() => {
    if (currentUser) {
      localStorage.setItem('pagos_app_current_user', JSON.stringify(currentUser));
    } else {
      localStorage.removeItem('pagos_app_current_user');
    }
  }, [currentUser]);

  // Sync settings and HTML theme
  useEffect(() => {
    localStorage.setItem('pagos_app_settings', JSON.stringify(settings));
    
    // Apply dark mode class to root HTML
    if (settings.darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }

    // Configure native Android/iOS Status Bar (keep native phone indicators visible: battery, clock, icons)
    if (Capacitor.isNativePlatform()) {
      try {
        StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
        StatusBar.setStyle({ style: settings.darkMode ? Style.Dark : Style.Light }).catch(() => {});
        StatusBar.setBackgroundColor({ color: settings.darkMode ? '#1c1c1f' : '#ffffff' }).catch(() => {});
        StatusBar.show().catch(() => {});
      } catch (e) {
        console.warn('Status bar native config error:', e);
      }
    }
    
    // If they disabled password protection, ensure they are authenticated
    if (!settings.passwordEnabled) {
      setIsAuthenticated(true);
    }
  }, [settings]);

  // One-time startup sync for the official PDF catalog (426 clients)
  useEffect(() => {
    // Purge any stale firestore pending mutations or client state from localStorage
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('firestore_mutations_') || k.startsWith('firestore_client_state_'))) {
          localStorage.removeItem(k);
        }
      }
    } catch (e) {}

    const pdfImportVersion = 'v2_pdf_426_clients';
    if (localStorage.getItem('pagos_app_catalog_version') !== pdfImportVersion) {
      localStorage.removeItem('pagos_app_clients_cleared');
      localStorage.setItem('pagos_app_catalog_version', pdfImportVersion);
      localStorage.setItem('pagos_app_clients', JSON.stringify(initialClients));
      setClients(initialClients);
      // Sync all 426 clients to cloud via atomic batches
      syncAllClientsBatch(initialClients);
    }
  }, []);

  // --- FIRESTORE REALTIME SYNC (PC ↔ MOBILE CLOUD DATABASE) ---
  useEffect(() => {
    const unsubInvoices = subscribeInvoices((cloudInvoices) => {
      if (cloudInvoices && cloudInvoices.length > 0) {
        setInvoices(cloudInvoices);
      } else {
        // Si la nube está vacía pero existen documentos locales, conservarlos y respaldarlos en Firestore
        const localSaved = localStorage.getItem('pagos_app_invoices');
        if (localSaved) {
          try {
            const parsed: Invoice[] = JSON.parse(localSaved);
            if (Array.isArray(parsed) && parsed.length > 0) {
              parsed.forEach((inv) => syncInvoiceToCloud(inv));
              setInvoices(parsed);
            }
          } catch (e) {}
        }
      }
      setInvoicesSyncedFromCloud(true);
    });

    let isFirstCreditNotesSnapshot = true;
    const unsubCreditNotes = subscribeCreditNotes((cloudCreditNotes) => {
      if (cloudCreditNotes && cloudCreditNotes.length > 0) {
        isFirstCreditNotesSnapshot = false;
        setCreditNotes(cloudCreditNotes);
        localStorage.setItem('pagos_app_credit_notes', JSON.stringify(cloudCreditNotes));
      } else if (isFirstCreditNotesSnapshot) {
        isFirstCreditNotesSnapshot = false;
        const localSaved = localStorage.getItem('pagos_app_credit_notes');
        let restoredLocal = false;
        if (localSaved) {
          try {
            const parsed: CreditNote[] = JSON.parse(localSaved);
            if (Array.isArray(parsed) && parsed.length > 0) {
              parsed.forEach((cn) => syncCreditNoteToCloud(cn));
              setCreditNotes(parsed);
              restoredLocal = true;
            }
          } catch (e) {}
        }
        if (!restoredLocal) {
          setCreditNotes([]);
        }
      } else {
        setCreditNotes([]);
        localStorage.setItem('pagos_app_credit_notes', JSON.stringify([]));
      }
      setCreditNotesSyncedFromCloud(true);
    });

    const unsubClients = subscribeClients((cloudClients) => {
      // If user explicitly cleared clients, honor it
      if (localStorage.getItem('pagos_app_clients_cleared') === 'true') {
        setClients([]);
        return;
      }

      if (cloudClients && cloudClients.length > 0) {
        const normalized = normalizeClientsWithCodes(cloudClients);
        // If cloudClients has fewer clients than initialClients (initial sync in progress), merge
        if (normalized.length < initialClients.length) {
          const map = new Map<number, Client>();
          initialClients.forEach((c) => map.set(c.code, c));
          normalized.forEach((c) => map.set(c.code, c));
          const merged = Array.from(map.values()).sort((a, b) => (a.code || 0) - (b.code || 0));
          setClients(merged);
          localStorage.setItem('pagos_app_clients', JSON.stringify(merged));
          // Sync missing to cloud in batch
          const missing = initialClients.filter((c) => !cloudClients.some((cc) => cc.code === c.code));
          if (missing.length > 0) {
            syncAllClientsBatch(missing);
          }
        } else {
          setClients(normalized);
          localStorage.setItem('pagos_app_clients', JSON.stringify(normalized));
        }
      } else {
        const localSaved = localStorage.getItem('pagos_app_clients');
        if (localSaved) {
          try {
            const parsed: Client[] = JSON.parse(localSaved);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const normalized = normalizeClientsWithCodes(parsed);
              setClients(normalized);
            }
          } catch (e) {}
        }
      }
    });

    const unsubSettings = subscribeSettings((cloudSettings) => {
      if (cloudSettings) {
        setSettings(cloudSettings);
      } else {
        const localSaved = localStorage.getItem('pagos_app_settings');
        if (localSaved) {
          try {
            const parsed: UserSettings = JSON.parse(localSaved);
            syncSettingsToCloud(parsed);
            setSettings(parsed);
          } catch (e) {}
        }
      }
    });

    const unsubUsers = subscribeUsers((cloudUsers) => {
      if (cloudUsers && cloudUsers.length > 0) {
        setUsers(cloudUsers);
      } else {
        const localSaved = localStorage.getItem('pagos_app_users');
        if (localSaved) {
          try {
            const parsed: UserAccount[] = JSON.parse(localSaved);
            if (Array.isArray(parsed) && parsed.length > 0) {
              parsed.forEach((u) => syncUserToCloud(u));
              setUsers(parsed);
              return;
            }
          } catch (e) {}
        }
        initialUsers.forEach((u) => syncUserToCloud(u));
      }
    });

    // Ensure the default business license exists in Firestore
    saveLicenseToCloud({
      key: 'REMIX-2026-WALTER-PY',
      assignedTo: 'Comercial Walter',
      active: true,
      maxDevices: 15,
      createdAt: '2026-01-01',
      expiresAt: 'permanente',
      notes: 'Licencia principal de producción para computadoras y cobro móvil'
    });

    return () => {
      unsubInvoices();
      unsubCreditNotes();
      unsubClients();
      unsubSettings();
      unsubUsers();
    };
  }, []);

  // --- USER MANAGEMENT & PERMISSIONS ---
  const handleSaveUser = (user: UserAccount) => {
    setUsers((prev) => {
      const index = prev.findIndex((u) => u.id === user.id);
      if (index >= 0) {
        const copy = [...prev];
        copy[index] = user;
        return copy;
      } else {
        return [user, ...prev];
      }
    });

    // If updating currently logged in user, update session state
    if (currentUser && currentUser.id === user.id) {
      setCurrentUser(user);
    }

    syncUserToCloud(user);
  };

  const handleDeleteUser = (userId: string) => {
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    removeUserFromCloud(userId);
  };

  // Helper to verify if logged in user has permission for a given tab
  const hasTabPermission = (tabId: string): boolean => {
    if (!currentUser) return true;
    if (currentUser.role === 'admin') return true;
    return !!currentUser.permissions?.[tabId as keyof UserPermissions];
  };

  // Auto-redirect if current active tab is disallowed for current user
  useEffect(() => {
    if (isAuthenticated && currentUser && currentUser.role !== 'admin') {
      if (!hasTabPermission(currentTab)) {
        const allTabs: TabId[] = [
          'registrar-factura',
          'registrar-remision',
          'registrar-nota-credito',
          'registrar-pagos',
          'cobro-movil',
          'facturas-pendientes',
          'facturas',
          'otras-facturas',
          'cristian-facturas',
          'notas-credito',
          'clientes',
          'ajustes'
        ];
        const firstAllowed = allTabs.find((t) => currentUser.permissions?.[t]);
        if (firstAllowed) {
          setCurrentTab(firstAllowed);
        }
      }
    }
  }, [currentTab, currentUser, isAuthenticated]);

  // --- ACTIONS ---
  
  // Clientes Tab Actions
  const handleAddClient = (name: string, ruc?: string): boolean | string => {
    const cleanName = name.trim();
    const cleanRuc = ruc?.trim() || undefined;
    const exists = clients.some(c => c.name.trim().toLowerCase() === cleanName.toLowerCase());
    if (exists) {
      return 'El cliente ya se encuentra registrado.';
    }
    // Generate next automatic sequential code starting from 1
    const maxCode = clients.reduce((max, c) => Math.max(max, typeof c.code === 'number' ? c.code : 0), 0);
    const newCode = maxCode + 1;
    const newClient: Client = {
      id: `client-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      name: cleanName,
      code: newCode,
      ruc: cleanRuc,
      createdAt: systemDate
    };
    setClients(prev => {
      const next = [...prev, newClient].sort((a, b) => (Number(a.code) || 0) - (Number(b.code) || 0));
      localStorage.setItem('pagos_app_clients', JSON.stringify(next));
      return next;
    });
    syncClientToCloud(newClient);
    return true;
  };

  const handleDeleteClient = (id: string) => {
    setClients(prev => prev.filter(c => c.id !== id));
    removeClientFromCloud(id);
  };

  const handleEditClient = (
    updatedClient: Client, 
    oldClient: Client, 
    updateInvoices: boolean = true
  ): boolean | string => {
    const cleanName = updatedClient.name.trim();
    if (!cleanName) {
      return 'El nombre del cliente no puede estar vacío.';
    }

    // Verify if another client already has this name
    const existsName = clients.some(
      (c) => c.id !== updatedClient.id && c.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (existsName) {
      return 'Ya existe otro cliente con este mismo nombre.';
    }

    // Verify if another client already has this code (if code provided)
    if (typeof updatedClient.code === 'number') {
      const existsCode = clients.some(
        (c) => c.id !== updatedClient.id && c.code === updatedClient.code
      );
      if (existsCode) {
        return `Ya existe otro cliente con el código #${updatedClient.code}.`;
      }
    }

    const finalClient: Client = {
      ...updatedClient,
      name: cleanName,
      ruc: updatedClient.ruc?.trim() ? formatRuc(updatedClient.ruc.trim()) : undefined
    };

    setClients((prev) =>
      prev.map((c) => (c.id === finalClient.id ? finalClient : c))
    );
    syncClientToCloud(finalClient);

    // If updateInvoices is requested, update existing invoices referencing this client
    if (updateInvoices) {
      const oldNameLower = oldClient.name.trim().toLowerCase();
      const oldCode = oldClient.code;

      setInvoices((prev) =>
        prev.map((inv) => {
          const matchesName = inv.clientName.trim().toLowerCase() === oldNameLower;
          const matchesCode = typeof oldCode === 'number' && typeof inv.clientCode === 'number' && inv.clientCode === oldCode;

          if (matchesName || matchesCode) {
            const updatedInv: Invoice = {
              ...inv,
              clientName: finalClient.name,
              clientCode: finalClient.code,
              clientRuc: finalClient.ruc
            };
            syncInvoiceToCloud(updatedInv);
            return updatedInv;
          }
          return inv;
        })
      );
    }

    return true;
  };

  const handleClearAllInvoices = async () => {
    setInvoices([]);
    localStorage.setItem('pagos_app_invoices', JSON.stringify([]));
    await removeAllInvoicesFromCloud();
  };

  const handleClearAllClients = async () => {
    setClients([]);
    localStorage.setItem('pagos_app_clients', JSON.stringify([]));
    localStorage.setItem('pagos_app_clients_cleared', 'true');
    await removeAllClientsFromCloud();
  };

  const handleLoadDemoClients = async () => {
    const normalized = normalizeClientsWithCodes(initialClients);
    setClients(normalized);
    localStorage.setItem('pagos_app_clients', JSON.stringify(normalized));
    localStorage.removeItem('pagos_app_clients_cleared');
    await syncAllClientsBatch(normalized);
  };

  const handleBatchAddClients = async (newClientsList: Array<{ name: string; ruc?: string }>): Promise<number> => {
    localStorage.removeItem('pagos_app_clients_cleared');
    const existingNames = new Set(clients.map(c => c.name.trim().toLowerCase()));
    let maxCode = clients.reduce((max, c) => Math.max(max, typeof c.code === 'number' ? c.code : 0), 0);
    const addedClients: Client[] = [];

    for (const item of newClientsList) {
      const cleanName = item.name.trim();
      if (!cleanName || existingNames.has(cleanName.toLowerCase())) {
        continue;
      }
      maxCode++;
      const newClient: Client = {
        id: `client-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        name: cleanName,
        code: maxCode,
        ruc: item.ruc?.trim() ? formatRuc(item.ruc.trim()) : undefined,
        createdAt: systemDate
      };
      existingNames.add(cleanName.toLowerCase());
      addedClients.push(newClient);
    }

    if (addedClients.length > 0) {
      setClients(prev => {
        const next = [...prev, ...addedClients].sort((a, b) => (Number(a.code) || 0) - (Number(b.code) || 0));
        localStorage.setItem('pagos_app_clients', JSON.stringify(next));
        return next;
      });
      // Synchronize in background
      addedClients.forEach(c => syncClientToCloud(c));
    }

    return addedClients.length;
  };

  const handleRestoreBaseCatalog = async (): Promise<number> => {
    localStorage.removeItem('pagos_app_clients_cleared');
    const existingCodes = new Set(clients.map(c => c.code));
    const missing: Client[] = [];

    for (const b of initialClients) {
      if (!existingCodes.has(b.code)) {
        missing.push(b);
        existingCodes.add(b.code);
      }
    }

    if (missing.length > 0) {
      setClients(prev => {
        const next = [...prev, ...missing].sort((a, b) => (a.code || 0) - (b.code || 0));
        localStorage.setItem('pagos_app_clients', JSON.stringify(next));
        return next;
      });
      syncAllClientsBatch(missing);
      return missing.length;
    } else {
      if (clients.length === 0) {
        setClients(initialClients);
        localStorage.setItem('pagos_app_clients', JSON.stringify(initialClients));
        syncAllClientsBatch(initialClients);
        return initialClients.length;
      }
      return 0;
    }
  };

  const handleResetToCoreClients = async () => {
    localStorage.removeItem('pagos_app_clients_cleared');
    const normalized = normalizeClientsWithCodes(initialClients);
    setClients(normalized);
    localStorage.setItem('pagos_app_clients', JSON.stringify(normalized));
    await removeAllClientsFromCloud();
    await syncAllClientsBatch(normalized);
  };

  const handleResetApp = async () => {
    setInvoices([]);
    setCreditNotes([]);
    setClients([]);
    setSettings(defaultSettings);
    localStorage.setItem('pagos_app_invoices', JSON.stringify([]));
    localStorage.setItem('pagos_app_credit_notes', JSON.stringify([]));
    localStorage.setItem('pagos_app_clients', JSON.stringify([]));
    localStorage.setItem('pagos_app_clients_cleared', 'true');
    localStorage.setItem('pagos_app_settings', JSON.stringify(defaultSettings));
    await Promise.all([
      removeAllInvoicesFromCloud(),
      removeAllCreditNotesFromCloud(),
      removeAllClientsFromCloud(),
      syncSettingsToCloud(defaultSettings)
    ]);
  };

  // Helper to match a Credit Note to its associated Invoice reliably (by ID or by invoice number + client)
  const doesCreditNoteMatchInvoice = (cn: CreditNote, inv: Invoice): boolean => {
    if (cn.associatedInvoiceId && cn.associatedInvoiceId === inv.id) {
      return true;
    }
    const normalizeNum = (val?: string) => (val || '').replace(/\D/g, '');
    const invFull =
      inv.documentType === 'remision'
        ? `rem n° ${inv.remisionNumero || inv.numero}`
        : formatInvoiceNumber(inv.sucursal, inv.caja, inv.numero);
    const cnTargetLower = (cn.associatedInvoiceNumber || '').trim().toLowerCase();
    const invFullLower = invFull.trim().toLowerCase();

    const sameClient =
      (typeof cn.clientCode === 'number' && typeof inv.clientCode === 'number' && cn.clientCode === inv.clientCode) ||
      cn.clientName.trim().toLowerCase() === inv.clientName.trim().toLowerCase();

    if (!sameClient || !cnTargetLower) return false;

    if (cnTargetLower === invFullLower) return true;

    const cnDigits = normalizeNum(cn.associatedInvoiceNumber);
    const invFullDigits = normalizeNum(invFull);
    const invShortDigits = normalizeNum(inv.documentType === 'remision' ? inv.remisionNumero || inv.numero : inv.numero);

    if (cnDigits && invFullDigits && cnDigits === invFullDigits) return true;
    if (cnDigits && invShortDigits && parseInt(cnDigits, 10) === parseInt(invShortDigits, 10)) return true;

    return false;
  };

  // Automatic reconciliation: once both Invoices and Credit Notes are synced from Firestore,
  // clear any orphaned creditNoteDiscount left from previously deleted Credit Notes and keep totals exact.
  useEffect(() => {
    if (!invoicesSyncedFromCloud || !creditNotesSyncedFromCloud) return;

    const changedInvoices: Invoice[] = [];
    const nextInvoices = invoices.map((inv) => {
      const matchingNotes = creditNotes.filter((cn) => doesCreditNoteMatchInvoice(cn, inv));
      const expectedDiscount = matchingNotes.reduce((sum, cn) => sum + (cn.totalAmount || 0), 0);
      const currentDiscount = inv.creditNoteDiscount || 0;
      const baseOriginal = inv.originalAmount ?? (inv.amount + currentDiscount);

      if (expectedDiscount > 0) {
        const expectedAmount = Math.max(0, baseOriginal - expectedDiscount);
        const needsUpdate =
          currentDiscount !== expectedDiscount ||
          inv.originalAmount !== baseOriginal ||
          inv.amount !== expectedAmount;

        if (!needsUpdate) return inv;

        const updatedInv: Invoice = {
          ...inv,
          originalAmount: baseOriginal,
          creditNoteDiscount: expectedDiscount,
          amount: expectedAmount,
          ...(expectedAmount === 0 && !inv.paid
            ? { paid: true, paidAmount: 0, paymentDate: matchingNotes[0]?.date || systemDate }
            : {})
        };
        changedInvoices.push(updatedInv);
        return updatedInv;
      } else if (currentDiscount > 0 || inv.originalAmount !== undefined) {
        const restoredInv: Invoice = {
          ...inv,
          amount: baseOriginal,
          originalAmount: undefined,
          creditNoteDiscount: undefined,
          ...(inv.paid && inv.paidAmount === 0
            ? { paid: false, paidAmount: undefined, paymentDate: undefined }
            : {})
        };
        changedInvoices.push(restoredInv);
        return restoredInv;
      }

      return inv;
    });

    if (changedInvoices.length > 0) {
      setInvoices(nextInvoices);
      localStorage.setItem('pagos_app_invoices', JSON.stringify(nextInvoices));
      changedInvoices.forEach((u) => syncInvoiceToCloud(u));
    }
  }, [invoicesSyncedFromCloud, creditNotesSyncedFromCloud, invoices, creditNotes, systemDate]);

  // Recalculate invoice net amount based on associated Credit Notes
  const recalculateInvoicesForCreditNotes = (
    affectedNotes: CreditNote[],
    nextCreditNotes: CreditNote[]
  ) => {
    const changedInvoices: Invoice[] = [];
    const nextInvoices = invoices.map((inv) => {
      const isAffected =
        affectedNotes.some((n) => doesCreditNoteMatchInvoice(n, inv)) ||
        (typeof inv.creditNoteDiscount === 'number' && inv.creditNoteDiscount > 0);

      if (!isAffected) return inv;

      const matchingNotes = nextCreditNotes.filter((cn) => doesCreditNoteMatchInvoice(cn, inv));
      const totalDiscount = matchingNotes.reduce((sum, cn) => sum + (cn.totalAmount || 0), 0);
      const baseOriginal = inv.originalAmount ?? (inv.amount + (inv.creditNoteDiscount || 0));

      if (totalDiscount > 0) {
        const nextAmount = Math.max(0, baseOriginal - totalDiscount);
        const updatedInv: Invoice = {
          ...inv,
          originalAmount: baseOriginal,
          creditNoteDiscount: totalDiscount,
          amount: nextAmount,
          ...(nextAmount === 0 && !inv.paid
            ? { paid: true, paidAmount: 0, paymentDate: matchingNotes[0]?.date || systemDate }
            : {})
        };
        changedInvoices.push(updatedInv);
        return updatedInv;
      } else {
        // Restore original amount and strip creditNoteDiscount & originalAmount completely
        const restoredInv: Invoice = {
          ...inv,
          amount: baseOriginal,
          originalAmount: undefined,
          creditNoteDiscount: undefined,
          ...(inv.paid && inv.paidAmount === 0
            ? { paid: false, paidAmount: undefined, paymentDate: undefined }
            : {})
        };
        changedInvoices.push(restoredInv);
        return restoredInv;
      }
    });

    if (changedInvoices.length > 0) {
      setInvoices(nextInvoices);
      localStorage.setItem('pagos_app_invoices', JSON.stringify(nextInvoices));
      changedInvoices.forEach((u) => syncInvoiceToCloud(u));
    }
  };

  // Credit Notes handlers
  const handleAddCreditNote = (newCn: Omit<CreditNote, 'id'>) => {
    const cnToAdd: CreditNote = {
      ...newCn,
      id: `nc-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    };
    const nextList = [cnToAdd, ...creditNotes];
    setCreditNotes(nextList);
    localStorage.setItem('pagos_app_credit_notes', JSON.stringify(nextList));
    syncCreditNoteToCloud(cnToAdd);
    recalculateInvoicesForCreditNotes([cnToAdd], nextList);
  };

  const handleEditCreditNote = (updatedCn: CreditNote) => {
    const existing = creditNotes.find((cn) => cn.id === updatedCn.id);
    const nextList = creditNotes.map((cn) => (cn.id === updatedCn.id ? updatedCn : cn));
    setCreditNotes(nextList);
    localStorage.setItem('pagos_app_credit_notes', JSON.stringify(nextList));
    syncCreditNoteToCloud(updatedCn);
    recalculateInvoicesForCreditNotes(
      existing ? [existing, updatedCn] : [updatedCn],
      nextList
    );
  };

  const handleDeleteCreditNote = (id: string) => {
    const target = creditNotes.find((cn) => cn.id === id);
    const nextList = creditNotes.filter((cn) => cn.id !== id);
    setCreditNotes(nextList);
    localStorage.setItem('pagos_app_credit_notes', JSON.stringify(nextList));
    removeCreditNoteFromCloud(id);
    recalculateInvoicesForCreditNotes(target ? [target] : [], nextList);
  };
  
  // Tab 1: Registrar nueva factura
  const handleAddInvoice = (newInv: Omit<Invoice, 'id'>) => {
    const invoiceToAdd: Invoice = {
      ...newInv,
      id: `invoice-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    };
    setInvoices((prev) => [invoiceToAdd, ...prev]);
    syncInvoiceToCloud(invoiceToAdd);
  };

  // Delete invoice with safeguard
  const handleDeleteInvoice = (id: string) => {
    setInvoices((prev) => prev.filter((inv) => inv.id !== id));
    removeInvoiceFromCloud(id);
  };

  // Edit/Update entire invoice
  const handleEditInvoice = (updatedInvoice: Invoice) => {
    setInvoices((prev) =>
      prev.map((inv) => (inv.id === updatedInvoice.id ? updatedInvoice : inv))
    );
    syncInvoiceToCloud(updatedInvoice);
  };

  // Flip paid state quickly from tables
  const handleTogglePaid = (id: string) => {
    setInvoices((prev) =>
      prev.map((inv) => {
        if (inv.id === id) {
          const nextPaid = !inv.paid;
          const updatedInv: Invoice = {
            ...inv,
            paid: nextPaid,
            paidAmount: nextPaid ? inv.amount : undefined,
            paymentDate: nextPaid ? systemDate : undefined
          };
          syncInvoiceToCloud(updatedInv);
          return updatedInv;
        }
        return inv;
      })
    );
  };

  // Tab 6: Registrar/Editar Pago de manera detallada
  const handleUpdatePayment = (
    id: string, 
    paidState: boolean, 
    amount?: number, 
    date?: string,
    details?: PaymentDetails
  ) => {
    setInvoices((prev) =>
      prev.map((inv) => {
        if (inv.id === id) {
          const updatedInv: Invoice = {
            ...inv,
            paid: paidState,
            paidAmount: paidState ? (amount ?? inv.amount) : undefined,
            paymentDate: paidState ? (date ?? systemDate) : undefined,
            paymentMethod: paidState ? (details?.paymentMethod || inv.paymentMethod || 'Efectivo') : undefined,
            paymentDetails: paidState ? (details || inv.paymentDetails) : undefined
          };
          syncInvoiceToCloud(updatedInv);
          return updatedInv;
        }
        return inv;
      })
    );
  };

  // Mobile Delivery Collector payment handler
  const handleRegisterMobilePayment = (
    invoiceId: string,
    details: PaymentDetails,
    sucursal: string,
    caja: string,
    numero: string,
    clientName?: string
  ) => {
    setInvoices((prev) => {
      const existingIndex = prev.findIndex((i) => i.id === invoiceId);
      if (existingIndex >= 0) {
        return prev.map((inv, idx) => {
          if (idx === existingIndex) {
            const updatedInv: Invoice = {
              ...inv,
              paid: true,
              paidAmount: details.amount,
              paymentDate: details.paymentDate,
              paymentMethod: details.paymentMethod,
              paymentDetails: details
            };
            syncInvoiceToCloud(updatedInv);
            return updatedInv;
          }
          return inv;
        });
      } else {
        // Create new paid invoice entry if not pre-existing
        const newInv: Invoice = {
          id: invoiceId,
          category: 'Facturas',
          clientName: clientName || 'Cliente Móvil',
          sucursal,
          caja,
          numero,
          amount: details.amount,
          invoiceDate: details.paymentDate,
          terms: 0,
          paid: true,
          paidAmount: details.amount,
          paymentDate: details.paymentDate,
          paymentMethod: details.paymentMethod,
          paymentDetails: details
        };
        syncInvoiceToCloud(newInv);
        return [newInv, ...prev];
      }
    });
  };

  // Tab 7: Actualizar Ajustes
  const handleUpdateSettings = (newSet: Partial<UserSettings>) => {
    setSettings((prev) => {
      const updated = { ...prev, ...newSet };
      syncSettingsToCloud(updated);
      return updated;
    });
  };

  // 1. Mandatory software license validation - blocks all access if not activated
  if (!isLicenseActive) {
    return (
      <LicenseModal
        initialKey={licenseKey}
        onLicenseActivated={handleLicenseActivated}
      />
    );
  }

  // 2. Render LockScreen wrapper if security is active and we are not verified yet
  if (settings.passwordEnabled && !isAuthenticated) {
    return (
      <LockScreen 
        settings={settings}
        users={users}
        onUnlockWithUser={(user) => {
          setCurrentUser(user);
          setIsAuthenticated(true);
        }} 
      />
    );
  }

  // Count outstanding items for red badge alerts (unpaid & category = 'Facturas')
  const overdueCount = invoices.filter(
    i => i.category === 'Facturas' && !i.paid && getInvoiceStatus(i, systemDate) === 'Vencido'
  ).length;

  const handleLogout = () => {
    setIsAuthenticated(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row font-sans transition-colors duration-200">
      
      {/* DESKTOP SIDEBAR - Agro Servicios AHF Reference Layout */}
      <aside className="hidden lg:flex w-72 h-screen sticky top-0 bg-amber-500 border-r border-amber-600 flex-col justify-between text-slate-900 flex-shrink-0 select-none overflow-y-auto z-30">
        <div>
          {/* Header section with brand */}
          <div className="p-5 pb-6 border-b border-amber-600 flex items-center gap-3">
            {/* White rounded box with circular emblem */}
            <div className="bg-white rounded-2xl w-14 h-14 p-1.5 flex items-center justify-center shadow-md flex-shrink-0">
              <div className="bg-gradient-to-tr from-[#0f172a] to-[#1e3a8a] rounded-full w-full h-full flex items-center justify-center text-white font-bold text-xs shadow-inner">
                {/* Visual replacement of logo, using Database symbol with amber details */}
                <Database className="w-5 h-5 text-amber-400" />
              </div>
            </div>
            <div>
              <h2 className="text-xs font-black font-display text-slate-950 leading-tight">
                Comercial Walter
              </h2>
              <p className="text-[10px] font-black tracking-wider text-slate-900 uppercase mt-0.5 font-mono">
                Control de Pagos
              </p>
            </div>
          </div>

          {/* Sidebar Menu divided into styled section groups */}
          <div className="p-4 py-6 space-y-6">
            
            {/* Group 1: REGISTRO CENTRAL & SECTORES */}
            <div className="space-y-1">
              <span className="text-[10px] text-slate-900/60 font-black uppercase tracking-widest px-3 font-mono block mb-2">
                Control Central
              </span>
              
              {hasTabPermission('registrar-factura') && (
                <button
                  id="sidebar-tab-registrar-factura"
                  onClick={() => setCurrentTab('registrar-factura')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'registrar-factura'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Registrar Factura</span>
                </button>
              )}

              {hasTabPermission('registrar-remision') && (
                <button
                  id="sidebar-tab-registrar-remision"
                  onClick={() => setCurrentTab('registrar-remision')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'registrar-remision'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Registrar Remisión</span>
                </button>
              )}

              {hasTabPermission('registrar-nota-credito') && (
                <button
                  id="sidebar-tab-registrar-nota-credito"
                  onClick={() => setCurrentTab('registrar-nota-credito')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'registrar-nota-credito'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Registrar ND Crédito</span>
                </button>
              )}

              {hasTabPermission('registrar-pagos') && (
                <button
                  id="sidebar-tab-registrar-pagos"
                  onClick={() => setCurrentTab('registrar-pagos')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'registrar-pagos'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Registrar Pagos</span>
                </button>
              )}

              {hasTabPermission('cobro-movil') && (
                <button
                  id="sidebar-tab-cobro-movil"
                  onClick={() => setCurrentTab('cobro-movil')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'cobro-movil'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Cobro Repartidor (Móvil)</span>
                </button>
              )}

              {hasTabPermission('facturas-pendientes') && (
                <button
                  id="sidebar-tab-facturas-pendientes"
                  onClick={() => setCurrentTab('facturas-pendientes')}
                  className={`w-full flex items-center justify-between p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'facturas-pendientes'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Clock className="w-4 h-4" />
                    <span>Facturas Pendientes</span>
                  </div>
                  {overdueCount > 0 ? (
                    <span className={`font-bold text-[9px] px-2 py-0.5 rounded-full font-mono ${
                      currentTab === 'facturas-pendientes' ? 'bg-rose-700 text-white animate-pulse' : 'bg-rose-500 text-white'
                    }`}>
                      {overdueCount} Vencido
                    </span>
                  ) : null}
                </button>
              )}

              {hasTabPermission('facturas') && (
                <button
                  id="sidebar-tab-facturas"
                  onClick={() => setCurrentTab('facturas')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'facturas'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  <span>Facturas (Gral.)</span>
                </button>
              )}

              {hasTabPermission('otras-facturas') && (
                <button
                  id="sidebar-tab-otras-facturas"
                  onClick={() => setCurrentTab('otras-facturas')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'otras-facturas'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  <span>Otras Facturas</span>
                </button>
              )}

              {hasTabPermission('cristian-facturas') && (
                <button
                  id="sidebar-tab-cristian"
                  onClick={() => setCurrentTab('cristian-facturas')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'cristian-facturas'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  <span>Cristian</span>
                </button>
              )}

              {hasTabPermission('notas-credito') && (
                <button
                  id="sidebar-tab-notas-credito"
                  onClick={() => setCurrentTab('notas-credito')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'notas-credito'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <FileMinus2 className="w-4 h-4" />
                  <span>Notas de Crédito</span>
                </button>
              )}

              {hasTabPermission('clientes') && (
                <button
                  id="sidebar-tab-clientes"
                  onClick={() => setCurrentTab('clientes')}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'clientes'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>Clientes</span>
                </button>
              )}
            </div>

            {/* Group 3: CONFIGURACIÓN */}
            {hasTabPermission('ajustes') && (
              <div className="space-y-1">
                <span className="text-[10px] text-slate-900/60 font-black uppercase tracking-widest px-3 font-mono block mb-2">
                  Configuración
                </span>

                <button
                  id="sidebar-tab-ajustes"
                  onClick={() => setCurrentTab('ajustes')}
                  className={`w-full flex items-center justify-between p-3 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    currentTab === 'ajustes'
                      ? 'bg-[#0f172a] text-white shadow-md'
                      : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Settings2 className="w-4 h-4" />
                    <span>Ajustes</span>
                  </div>
                  {availableUpdate?.hasUpdate && (
                    <span className="flex h-2 w-2 relative">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
                    </span>
                  )}
                </button>
              </div>
            )}

          </div>
        </div>

        {/* Bottom Panel with Active User Badge + Version + Cerrar Sesión */}
        <div className="p-4 space-y-3 border-t border-amber-600 bg-amber-600/20">
          {currentUser && (
            <div className="bg-[#0f172a] text-white p-2.5 rounded-xl flex items-center gap-2.5 shadow-sm">
              <div className="p-1.5 bg-amber-500 rounded-lg text-slate-950">
                <User className="w-3.5 h-3.5" />
              </div>
              <div className="overflow-hidden">
                <div className="text-xs font-bold truncate leading-tight">{currentUser.username}</div>
                <div className="text-[9px] text-amber-400 font-mono capitalize">
                  {currentUser.role === 'admin' ? 'Administrador' : 'Usuario'}
                </div>
              </div>
            </div>
          )}

          <div className="text-center select-none">
            <div className="text-[10px] font-black tracking-wider text-amber-950 bg-amber-400/40 py-0.5 px-2.5 rounded-full inline-block">
              Versión {CURRENT_APP_VERSION}
            </div>
          </div>

          {settings.passwordEnabled && (
            <button
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 bg-rose-600/10 hover:bg-rose-600 hover:text-white text-rose-950 border border-rose-600/30 rounded-xl text-xs font-bold transition-all cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Cerrar Sesión</span>
            </button>
          )}
        </div>
      </aside>

      {/* RIGHT WORKSPACE AREA - Takes remaining space on desktop */}
      <div className={`flex-1 flex flex-col min-w-0 ${currentTab === 'ajustes' ? 'lg:h-screen lg:overflow-hidden min-h-screen' : 'min-h-screen'}`}>
        
        {/* Fixed Header / Navbar - stays completely static while scrolling */}
        <header className="sticky top-0 z-40 shrink-0 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 shadow-sm backdrop-blur-md bg-white/95 dark:bg-slate-800/95">
          <div className="w-full max-w-full px-3 sm:px-4 lg:px-8 py-2.5 sm:py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              {/* Mobile menu trigger */}
              <button
                onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
                className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg lg:hidden flex-shrink-0 text-slate-800 dark:text-slate-200"
                aria-label="Abrir navegación"
              >
                <Menu className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>
              <div className="bg-[#0f172a] lg:hidden p-1.5 rounded-lg text-white font-bold flex items-center justify-center flex-shrink-0">
                <Database className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400" />
              </div>
              <div className="lg:hidden truncate">
                <h1 className="text-xs sm:text-sm font-bold tracking-tight font-display text-slate-900 dark:text-slate-100 truncate">
                  Comercial Walter
                </h1>
                <p className="text-[9px] sm:text-[10px] text-slate-500 dark:text-slate-400 font-mono uppercase tracking-wider truncate">Control de Pagos</p>
              </div>
            </div>

            {/* Quick system date control & Cloud sync status */}
            <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
              <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-900 px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 shadow-xs">
                <span className="hidden sm:inline-flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400 font-mono">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  Fecha:
                </span>
                <input
                  id="global-system-date-picker"
                  type="date"
                  value={systemDate}
                  onChange={(e) => setSystemDate(e.target.value)}
                  className="px-1 py-0.5 border-none bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                />
              </div>

              {/* Cloud Real-Time Sync Indicator */}
              <div className="hidden xl:flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold rounded-lg border border-emerald-200 dark:border-emerald-800/60">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>Nube Sincronizada (PC ↔ Celular)</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
              {currentUser && (
                <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-200 rounded-lg text-xs font-bold">
                  <User className="w-3.5 h-3.5 text-amber-500" />
                  <span>{currentUser.username}</span>
                </div>
              )}

              <button
                id="top-open-export-modal"
                onClick={() => setExportModalOpen(true)}
                className="hidden md:flex items-center gap-1.5 text-xs font-bold py-1.5 px-3 bg-[#0f172a] hover:bg-[#1e293b] text-white rounded-lg transition-all cursor-pointer shadow-sm"
              >
                <Download className="w-4 h-4 text-amber-400" />
                Exportar Resumen
              </button>
              
              <button
                id="top-open-backup-modal"
                onClick={() => setBackupModalOpen(true)}
                className="flex items-center gap-1.5 text-xs font-bold py-1.5 px-2.5 sm:px-3 bg-[#0f172a] hover:bg-[#1e293b] text-white rounded-lg shadow-sm transition-all cursor-pointer"
              >
                <Database className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400" />
                <span className="hidden sm:inline">Copia de Seguridad</span>
                <span className="sm:hidden">Backup</span>
              </button>

              {settings.passwordEnabled && (
                <button
                  id="top-logout-btn"
                  onClick={handleLogout}
                  className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/20 dark:text-rose-400 rounded-lg transition-all cursor-pointer lg:hidden"
                  title="Cerrar Sesión"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* MOBILE SIDEBAR DRAWERS */}
        {mobileSidebarOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden bg-black/60 backdrop-blur-xs">
            <div className="w-80 bg-amber-500 border-r border-amber-600 text-slate-900 h-full p-4 flex flex-col justify-between animate-fade-in">
              <div>
                <div className="flex items-center justify-between mb-6 pb-4 border-b border-amber-600">
                  <div className="flex items-center gap-2.5">
                    <div className="bg-white rounded-xl w-10 h-10 p-1 flex items-center justify-center">
                      <div className="bg-gradient-to-tr from-[#0f172a] to-[#1e3a8a] rounded-full w-full h-full flex items-center justify-center text-white">
                        <Database className="w-4 h-4 text-amber-400" />
                      </div>
                    </div>
                    <div>
                      <h2 className="text-xs font-black font-display text-slate-950">Comercial Walter</h2>
                      <p className="text-[8px] font-bold text-slate-900 tracking-wider">Control de Pagos</p>
                    </div>
                  </div>
                  <button onClick={() => setMobileSidebarOpen(false)} className="p-1 rounded-full bg-[#0f172a]/10 hover:bg-[#0f172a]/20">
                    <X className="w-5 h-5 text-slate-950" />
                  </button>
                </div>
                
                <nav className="space-y-4">
                  {/* Group 1 & 2 combined */}
                  <div className="space-y-1">
                    <span className="text-[9px] text-slate-900/60 font-black uppercase tracking-wider block px-2 mb-1.5 font-mono">Control Central</span>
                    {[
                      { id: 'registrar-factura', label: 'Registrar Factura', icon: PlusCircle },
                      { id: 'registrar-remision', label: 'Registrar Remisión', icon: PlusCircle },
                      { id: 'registrar-nota-credito', label: 'Registrar ND Crédito', icon: PlusCircle },
                      { id: 'registrar-pagos', label: 'Registrar Pagos', icon: PlusCircle },
                      { id: 'cobro-movil', label: 'Cobro Repartidor (Móvil)', icon: PlusCircle },
                      { id: 'facturas-pendientes', label: 'Facturas Pendientes', icon: Clock },
                      { id: 'facturas', label: 'Facturas (Gral.)', icon: FileText },
                      { id: 'otras-facturas', label: 'Otras Facturas', icon: FileText },
                      { id: 'cristian-facturas', label: 'Cristian', icon: FileText },
                      { id: 'notas-credito', label: 'Notas de Crédito', icon: FileMinus2 },
                      { id: 'clientes', label: 'Clientes', icon: Users },
                    ].filter(tab => hasTabPermission(tab.id)).map((tab) => {
                      const TabIcon = tab.icon;
                      return (
                        <button
                          key={tab.id}
                          onClick={() => {
                            setCurrentTab(tab.id);
                            setMobileSidebarOpen(false);
                          }}
                          className={`w-full flex items-center justify-between p-2.5 rounded-xl text-xs font-semibold transition-all ${
                            currentTab === tab.id
                              ? 'bg-[#0f172a] text-white shadow-md'
                              : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <TabIcon className="w-4 h-4" />
                            <span>{tab.label}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Group 3 */}
                  {hasTabPermission('ajustes') && (
                    <div className="space-y-1">
                      <span className="text-[9px] text-slate-900/60 font-black uppercase tracking-wider block px-2 mb-1.5 font-mono">Ajustes</span>
                      {[
                        { id: 'ajustes', label: 'Ajustes', icon: Settings2 }
                      ].map((tab) => {
                        const TabIcon = tab.icon;
                        return (
                          <button
                            key={tab.id}
                            onClick={() => {
                              setCurrentTab(tab.id);
                              setMobileSidebarOpen(false);
                            }}
                            className={`w-full flex items-center justify-between p-2.5 rounded-xl text-xs font-semibold transition-all ${
                              currentTab === tab.id
                                ? 'bg-[#0f172a] text-white shadow-md'
                                : 'text-slate-900 hover:bg-amber-600/30 hover:text-slate-950'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <TabIcon className="w-4 h-4" />
                              <span>{tab.label}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </nav>
              </div>

              {/* Mobile bottom shortcuts */}
              <div className="space-y-2 pt-4 border-t border-amber-600">
                <button
                  onClick={() => { setExportModalOpen(true); setMobileSidebarOpen(false); }}
                  className="w-full flex items-center justify-center gap-2 py-2.5 text-xs bg-[#0f172a] hover:bg-[#1e293b] text-white rounded-xl font-bold transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4 text-amber-400" />
                  Exportar Resumen
                </button>
                {settings.passwordEnabled && (
                  <button
                    onClick={() => { handleLogout(); setMobileSidebarOpen(false); }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 text-xs bg-rose-600/10 hover:bg-rose-600 hover:text-white text-rose-950 border border-rose-600/30 rounded-xl font-bold transition-all cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    Cerrar Sesión
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ACTIVE WORKSPACE ZONE */}
        <div className={`w-full max-w-full px-4 lg:px-8 ${currentTab === 'ajustes' ? 'py-4 lg:py-5 flex-1 min-h-0 flex flex-col lg:overflow-hidden' : 'py-6 flex-1'}`}>
          <main className={currentTab === 'ajustes' ? 'flex-1 min-h-0 flex flex-col' : 'space-y-6'}>
            {currentTab === 'registrar-factura' && (
              <RegistrarFactura 
                onAddInvoice={handleAddInvoice} 
                systemDate={systemDate} 
                clients={clients}
              />
            )}

            {currentTab === 'registrar-remision' && (
              <RegistrarRemision 
                onAddInvoice={handleAddInvoice} 
                systemDate={systemDate} 
                clients={clients}
              />
            )}

            {currentTab === 'registrar-nota-credito' && (
              <RegistrarNotaCredito
                onAddCreditNote={handleAddCreditNote}
                onNavigateToList={() => setCurrentTab('notas-credito')}
                invoices={invoices}
                clients={clients}
                systemDate={systemDate}
              />
            )}

            {currentTab === 'notas-credito' && (
              <NotasCreditoList
                creditNotes={creditNotes}
                invoices={invoices}
                clients={clients}
                systemDate={systemDate}
                onDeleteCreditNote={handleDeleteCreditNote}
                onEditCreditNote={handleEditCreditNote}
                onNavigateToRegister={() => setCurrentTab('registrar-nota-credito')}
              />
            )}

            {currentTab === 'facturas-pendientes' && (
              <FacturasPendientes 
                invoices={invoices} 
                systemDate={systemDate} 
                clients={clients}
              />
            )}

            {currentTab === 'facturas' && (
              <FacturaList 
                category="Facturas"
                invoices={invoices}
                onDeleteInvoice={handleDeleteInvoice}
                onTogglePaid={handleTogglePaid}
                onEditInvoice={handleEditInvoice}
                clients={clients}
                systemDate={systemDate}
              />
            )}

            {currentTab === 'otras-facturas' && (
              <FacturaList 
                category="Otras"
                invoices={invoices}
                onDeleteInvoice={handleDeleteInvoice}
                onTogglePaid={handleTogglePaid}
                onEditInvoice={handleEditInvoice}
                clients={clients}
                systemDate={systemDate}
              />
            )}

            {currentTab === 'cristian-facturas' && (
              <FacturaList 
                category="Cristian"
                invoices={invoices}
                onDeleteInvoice={handleDeleteInvoice}
                onTogglePaid={handleTogglePaid}
                onEditInvoice={handleEditInvoice}
                clients={clients}
                systemDate={systemDate}
              />
            )}

            {currentTab === 'registrar-pagos' && (
              <RegistrarPagos 
                invoices={invoices}
                onUpdatePayment={handleUpdatePayment}
                systemDate={systemDate}
                clients={clients}
              />
            )}

            {currentTab === 'cobro-movil' && (
              <CobroMovilRepartidor
                invoices={invoices}
                clients={clients}
                onRegisterMobilePayment={handleRegisterMobilePayment}
                systemDate={systemDate}
              />
            )}

            {currentTab === 'clientes' && (
              <Clientes 
                clients={clients}
                onAddClient={handleAddClient}
                onEditClient={handleEditClient}
                onDeleteClient={handleDeleteClient}
                onResetToCoreClients={handleResetToCoreClients}
              />
            )}

            {currentTab === 'ajustes' && (
              <Ajustes 
                settings={settings}
                onUpdateSettings={handleUpdateSettings}
                users={users}
                currentUser={currentUser}
                onSaveUser={handleSaveUser}
                onDeleteUser={handleDeleteUser}
                onResetApp={handleResetApp}
                licenseData={licenseData}
                onOpenBackupModal={() => setBackupModalOpen(true)}
                onOpenExportModal={() => setExportModalOpen(true)}
                clients={clients}
                onDeactivateLicense={() => {
                  localStorage.removeItem('pagos_app_license_key');
                  localStorage.removeItem('pagos_app_license_verified');
                  localStorage.removeItem('pagos_app_license_data');
                  setLicenseKey('');
                  setLicenseData(null);
                  setIsLicenseActive(false);
                }}
              />
            )}
          </main>
        </div>

        {/* FOOTER */}
        <footer className="bg-white dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 py-4 text-center text-slate-500 dark:text-slate-400 text-xs">
          <p className="font-semibold font-display text-slate-700 dark:text-slate-300">
            Control de Pagos © 2026. Todos los derechos reservados.
          </p>
          <p className="text-[10px] text-slate-400 mt-0.5">
            Diseñado para cumplir con los requisitos fiscales y organizativos del mercado Paraguayo.
          </p>
        </footer>
      </div>

      {/* --- EXPORT MODAL (Descarga Local + Google Drive) --- */}
      <ExportSummaryModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        invoices={invoices}
        systemDate={systemDate}
      />

      {/* --- BACKUP MODAL (Google Drive + Archivo Local) --- */}
      <BackupModal
        isOpen={backupModalOpen}
        onClose={() => setBackupModalOpen(false)}
        invoices={invoices}
        creditNotes={creditNotes}
        clients={clients}
        settings={settings}
        systemDate={systemDate}
        onRestoreBackup={(payload) => {
          if (payload.invoices && Array.isArray(payload.invoices)) {
            setInvoices(payload.invoices);
            payload.invoices.forEach(inv => syncInvoiceToCloud(inv));
          }
          if (payload.creditNotes && Array.isArray(payload.creditNotes)) {
            setCreditNotes(payload.creditNotes);
            payload.creditNotes.forEach(cn => syncCreditNoteToCloud(cn));
          }
          if (payload.clients && Array.isArray(payload.clients)) {
            setClients(payload.clients);
            syncAllClientsBatch(payload.clients);
          }
          if (payload.settings) {
            setSettings(prev => {
              const updated = { ...prev, ...payload.settings };
              syncSettingsToCloud(updated);
              return updated;
            });
          }
        }}
      />

      {/* Floating Update Notification Toast */}
      {availableUpdate && availableUpdate.hasUpdate && (
        <UpdateNotificationToast
          updateInfo={availableUpdate}
          onOpenUpdater={() => setCurrentTab('ajustes')}
          onDismiss={() => setAvailableUpdate(null)}
        />
      )}

    </div>
  );
}
