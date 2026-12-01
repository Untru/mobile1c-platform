import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OPERATIONS_DIR = path.resolve(__dirname, '../../operations');

export function createDatabase() {
  const operations = new Map();
  const operationRevisions = new Map();

  // Load boxed Git-First operations from ../../operations/*.json
  if (fs.existsSync(OPERATIONS_DIR)) {
    for (const file of fs.readdirSync(OPERATIONS_DIR).filter((f) => f.endsWith('.json'))) {
      const op = JSON.parse(fs.readFileSync(path.join(OPERATIONS_DIR, file), 'utf-8'));
      operations.set(op.code, op);
      operationRevisions.set(op.code, [structuredClone(op)]);
    }
  }

  const warehouses = [
    { id: 'wh_products', name: 'Магазин «Продукты»', isAddress: true, gates: ['Ворота №1'] },
    { id: 'wh_kiosk', name: 'Ларёк №2', isAddress: false, gates: ['Рампа А'] },
    { id: 'wh_main', name: 'Центральный склад (Адресный)', isAddress: true, gates: ['Ворота №1', 'Ворота №2'] }
  ];

  const nomenclature = [
    {
      id: 'nom_milk',
      name: 'Молоко 3.2% Домик в деревне',
      characteristic: '1 л, тетрапак',
      hasCharacteristic: true,
      usesSeries: true,
      barcode: '4607001234567',
      rfidEpc: 'E200001722110144189054B1',
      defaultCell: 'CELL-A01',
      packages: [
        { id: 'pcs', name: 'шт (коэф. 1)', factor: 1 },
        { id: 'box12', name: 'короб (12 шт)', factor: 12 }
      ]
    },
    {
      id: 'nom_bread',
      name: 'Хлеб Бородинский',
      characteristic: 'нарезка 400г',
      hasCharacteristic: true,
      usesSeries: true,
      barcode: '4607002222222',
      rfidEpc: 'E200001722110144189054B2',
      defaultCell: 'CELL-A02',
      packages: [
        { id: 'pcs', name: 'шт (коэф. 1)', factor: 1 },
        { id: 'tray10', name: 'лоток (10 шт)', factor: 10 }
      ]
    },
    {
      id: 'nom_cheese',
      name: 'Сыр Российский',
      characteristic: 'фасовка 250г',
      hasCharacteristic: true,
      usesSeries: true,
      barcode: '4607003333333',
      rfidEpc: 'E200001722110144189054B3',
      defaultCell: 'CELL-B01',
      packages: [
        { id: 'pcs', name: 'шт (коэф. 1)', factor: 1 }
      ]
    },
    {
      id: 'nom_apples',
      name: 'Яблоки Гренни Смит',
      characteristic: '',
      hasCharacteristic: false,
      usesSeries: false,
      barcode: '4607004444444',
      rfidEpc: 'E200001722110144189054B4',
      defaultCell: 'CELL-C01',
      packages: [
        { id: 'kg', name: 'кг (коэф. 1)', factor: 1 },
        { id: 'crate15', name: 'ящик (15 кг)', factor: 15 }
      ]
    }
  ];

  // Stock balances per warehouse
  const stockBalances = {
    wh_products: [
      { itemId: 'nom_milk', qty: 12 },
      { itemId: 'nom_bread', qty: 20 },
      { itemId: 'nom_cheese', qty: 8 },
      { itemId: 'nom_apples', qty: 50 }
    ],
    wh_kiosk: [
      { itemId: 'nom_milk', qty: 6 },
      { itemId: 'nom_bread', qty: 10 }
    ],
    wh_main: [
      { itemId: 'nom_milk', qty: 120 },
      { itemId: 'nom_bread', qty: 80 },
      { itemId: 'nom_cheese', qty: 45 },
      { itemId: 'nom_apples', qty: 200 }
    ]
  };

  const groups = [
    { id: 'grp_warehouse', name: 'Кладовщики', operations: ['inventory', 'receipt', 'picking', 'transfer'] },
    { id: 'grp_retail', name: 'Сотрудники магазина', operations: ['inventory', 'picking'] },
    { id: 'grp_admin', name: 'Администраторы / Разработчики', operations: ['inventory', 'receipt', 'picking', 'transfer'] }
  ];

  const users = [
    {
      id: 'usr_1',
      login: 'ivanov',
      password: '1234',
      name: 'Иванов Алексей (Кладовщик)',
      badge: 'BADGE:USR-001',
      groupId: 'grp_warehouse',
      defaultWarehouseId: 'wh_products',
      active: true
    },
    {
      id: 'usr_2',
      login: 'petrov',
      password: '1234',
      name: 'Петров Сергей (Старший смены)',
      badge: 'BADGE:USR-002',
      groupId: 'grp_admin',
      defaultWarehouseId: 'wh_main',
      active: true
    },
    {
      id: 'usr_3',
      login: 'sidorova',
      password: '1234',
      name: 'Сидорова Мария (Магазин)',
      badge: 'BADGE:USR-003',
      groupId: 'grp_retail',
      defaultWarehouseId: 'wh_kiosk',
      active: true
    }
  ];

  const partners = [
    { id: 'prt_1', name: 'ООО «Вектор Ритейл»', inStopList: false, orderNumber: 'ЗК-000142', status: 'К отбору' },
    { id: 'prt_2', name: 'ИП Смирнова Е.А.', inStopList: false, orderNumber: 'ЗК-000143', status: 'К отбору' },
    { id: 'prt_3', name: 'ТД «Северный Альянс»', inStopList: false, orderNumber: 'ЗК-000144', status: 'Срочно' }
  ];

  const supplierOrders = [
    {
      id: 'po_101',
      number: 'ЗП-000401',
      supplier: 'АО «Молпром Поставка»',
      gate: 'Ворота №1',
      status: 'Ожидает приёмки',
      lines: [
        { itemId: 'nom_milk', plan: 24, fact: 0, batch: '', expiry: '', scannedKiz: [] },
        { itemId: 'nom_cheese', plan: 10, fact: 0, batch: '', expiry: '', scannedKiz: [] }
      ]
    },
    {
      id: 'po_102',
      number: 'ЗП-000402',
      supplier: 'ООО «Хлебный Двор»',
      gate: 'Ворота №2',
      status: 'Ожидает приёмки',
      lines: [
        { itemId: 'nom_bread', plan: 30, fact: 0, batch: '', expiry: '', scannedKiz: [] },
        { itemId: 'nom_apples', plan: 40, fact: 0, batch: '', expiry: '', scannedKiz: [] }
      ]
    }
  ];

  const pickingOrders = {
    prt_1: [
      { itemId: 'nom_milk', cell: 'CELL-A01', plan: 4, fact: 0 },
      { itemId: 'nom_bread', cell: 'CELL-A02', plan: 2, fact: 0 }
    ],
    prt_2: [
      { itemId: 'nom_cheese', cell: 'CELL-B01', plan: 3, fact: 0 },
      { itemId: 'nom_apples', cell: 'CELL-C01', plan: 5, fact: 0 }
    ],
    prt_3: [
      { itemId: 'nom_milk', cell: 'CELL-A01', plan: 6, fact: 0 }
    ]
  };

  // Runtime state (1C registers & documents)
  const tokens = new Map(); // token -> { userId, deviceId, createdAt }
  const sessions = new Map(); // sessionId -> session object
  const deviceSessions = new Map(); // `${userId}:${deviceId}` -> sessionId
  const documents = []; // Created 1C documents (ПересчетТоваров, ПриходныйОрдер, ОтборТоваров, Перемещение)
  const telemetry = {
    totalRequests: 0,
    totalScans: 0,
    scanErrors: 0,
    avgLatencyMs: 0,
    latencies: [],
    events: []
  };

  function recordTelemetry(type, detail, latencyMs = 12) {
    telemetry.totalRequests += 1;
    if (type === 'scan') telemetry.totalScans += 1;
    if (type === 'error') telemetry.scanErrors += 1;
    telemetry.latencies.push(latencyMs);
    if (telemetry.latencies.length > 200) telemetry.latencies.shift();
    telemetry.avgLatencyMs = Math.round(
      telemetry.latencies.reduce((a, b) => a + b, 0) / telemetry.latencies.length
    );
    telemetry.events.unshift({
      id: crypto.randomUUID().slice(0, 8),
      ts: new Date().toISOString(),
      type,
      detail,
      latencyMs
    });
    if (telemetry.events.length > 100) telemetry.events.pop();
  }

  function saveOperation(op) {
    const existing = operations.get(op.code);
    const nextVersion = existing ? (existing.version || 1) + 1 : 1;
    const saved = { ...structuredClone(op), version: nextVersion, updatedAt: new Date().toISOString() };
    operations.set(saved.code, saved);
    if (!operationRevisions.has(saved.code)) operationRevisions.set(saved.code, []);
    operationRevisions.get(saved.code).push(structuredClone(saved));
    // Ensure admin/warehouse groups have access to newly created custom operations
    for (const grp of groups) {
      if ((grp.id === 'grp_admin' || grp.id === 'grp_warehouse') && !grp.operations.includes(saved.code)) {
        grp.operations.push(saved.code);
      }
    }
    return saved;
  }

  function rollbackOperation(code, version) {
    const revs = operationRevisions.get(code) || [];
    const target = revs.find((r) => r.version === Number(version));
    if (!target) return null;
    const restored = structuredClone(target);
    operations.set(code, restored);
    return restored;
  }

  function findItemByBarcodeOrRfid(parsed) {
    if (!parsed || !parsed.valid) return null;
    if (parsed.type === 'rfid') {
      return nomenclature.find((n) => n.rfidEpc === parsed.epc) || null;
    }
    return nomenclature.find(
      (n) => n.barcode === parsed.ean13 || n.barcode === parsed.raw
    ) || null;
  }

  return {
    operations,
    operationRevisions,
    warehouses,
    nomenclature,
    stockBalances,
    groups,
    users,
    partners,
    supplierOrders,
    pickingOrders,
    tokens,
    sessions,
    deviceSessions,
    documents,
    telemetry,
    recordTelemetry,
    saveOperation,
    rollbackOperation,
    findItemByBarcodeOrRfid
  };
}
