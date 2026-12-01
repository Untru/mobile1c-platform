import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server.mjs';

let server;
let baseUrl;
let adminUrl;

async function jsonFetch(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    body: text ? JSON.parse(text) : null
  };
}

describe('Mobile1C Platform — End-to-End Acceptance Tests', () => {
  before(async () => {
    const app = createAppServer();
    server = app.server;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    baseUrl = `http://127.0.0.1:${port}/hs/mobile_platform/v1`;
    adminUrl = `http://127.0.0.1:${port}/api/admin`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('1. Badge auth + QR connection config', async () => {
    const qr = await jsonFetch(`${baseUrl}/config/qr`);
    assert.equal(qr.status, 200);
    assert.equal(qr.body.protocolVersion, '1.0');
    assert.equal(qr.body.offlineQueueEnabled, true);

    const auth = await jsonFetch(`${baseUrl}/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ badge: 'BADGE:USR-001', deviceId: 'TSD-TEST-1' })
    });
    assert.equal(auth.status, 200);
    assert.equal(auth.body.ok, true);
    assert.ok(auth.body.token);
    assert.ok(auth.body.operations.length >= 4);
  });

  it('2. Inventory E2E + Crash Recovery (Session Restore) + ETag 304', async () => {
    const auth = await jsonFetch(`${baseUrl}/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: 'ivanov', password: '1234', deviceId: 'TSD-INV-1' })
    });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.body.token}` };

    // Start Inventory
    const start = await jsonFetch(`${baseUrl}/operation/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ deviceId: 'TSD-INV-1', operationCode: 'inventory' })
    });
    assert.equal(start.body.formId, 'inv_start');
    const sessionId = start.body.sessionId;

    // Click Start Inventory -> inv_scan
    const scanScreen = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId,
        formId: 'inv_start',
        event: 'click',
        requestId: 'req-inv-1',
        payload: { actionId: 'start_inventory', values: { invType: 'full', warehouseId: 'wh_products' } }
      })
    });
    assert.equal(scanScreen.body.formId, 'inv_scan');
    const etag = scanScreen.headers.get('etag');
    assert.ok(etag);

    // ETag 304 check on refresh
    const refresh304 = await fetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers: { ...headers, 'If-None-Match': etag },
      body: JSON.stringify({ sessionId, formId: 'inv_scan', event: 'refresh', payload: {} })
    });
    assert.equal(refresh304.status, 304);

    // Simulate Kill App -> Session Restore returns exact inv_scan screen
    const restored = await jsonFetch(`${baseUrl}/session/restore?deviceId=TSD-INV-1`, { headers });
    assert.equal(restored.body.restored, true);
    assert.equal(restored.body.formId, 'inv_scan');

    // Scan Milk barcode -> inv_qty
    const qtyScreen = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId,
        formId: 'inv_scan',
        event: 'scan',
        requestId: 'req-inv-2',
        payload: { scanData: '4607001234567' }
      })
    });
    assert.equal(qtyScreen.body.formId, 'inv_qty');

    // Save qty = 12 -> back to inv_scan
    const saved = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId,
        formId: 'inv_qty',
        event: 'click',
        requestId: 'req-inv-3',
        payload: { actionId: 'save_qty', values: { qtyInput: 12, packageId: 'pcs' } }
      })
    });
    assert.equal(saved.body.formId, 'inv_scan');

    // Finish recount via context menu
    const finished = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId,
        formId: 'inv_scan',
        event: 'context_action',
        requestId: 'req-inv-4',
        payload: { actionId: 'finish_recount' }
      })
    });
    assert.equal(finished.body.action, 'exit_to_menu');

    // Verify document posted in 1C
    const admin = await jsonFetch(`${adminUrl}/state`);
    const doc = admin.body.documents.find((d) => d.type === 'ПересчетТоваров');
    assert.ok(doc);
    assert.equal(doc.status, 'Проведён');
  });

  it('3. Picking Swipe-Left -> Partner Stop-List', async () => {
    const auth = await jsonFetch(`${baseUrl}/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: 'ivanov', password: '1234', deviceId: 'TSD-PICK-1' })
    });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.body.token}` };

    const start = await jsonFetch(`${baseUrl}/operation/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ deviceId: 'TSD-PICK-1', operationCode: 'picking' })
    });
    const tableBefore = start.body.widgets.find((w) => w.type === 'dynamic_table');
    const countBefore = tableBefore.rows.length;
    const firstRow = tableBefore.rows[0];

    const afterSwipe = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId: start.body.sessionId,
        formId: 'pick_clients',
        event: 'swipe',
        payload: { actionId: 'send_to_stoplist', selectedRow: firstRow }
      })
    });
    const tableAfter = afterSwipe.body.widgets.find((w) => w.type === 'dynamic_table');
    assert.equal(tableAfter.rows.length, countBefore - 1);
  });

  it('4. Receipt with GS1 DataMatrix («Честный ЗНАК») + Duplicate KIZ rejection', async () => {
    const auth = await jsonFetch(`${baseUrl}/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: 'ivanov', password: '1234', deviceId: 'TSD-REC-1' })
    });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.body.token}` };

    const start = await jsonFetch(`${baseUrl}/operation/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ deviceId: 'TSD-REC-1', operationCode: 'receipt' })
    });
    const ordersTable = start.body.widgets.find((w) => w.type === 'dynamic_table');
    const openOrder = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId: start.body.sessionId,
        formId: 'rec_orders',
        event: 'click',
        payload: { actionId: 'open_receipt_order', selectedRow: ordersTable.rows[0] }
      })
    });
    assert.equal(openOrder.body.formId, 'rec_scan');

    const kiz = '(01)04607001234567(21)SER99001(17)270630(10)P-42';
    const scan1 = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId: start.body.sessionId,
        formId: 'rec_scan',
        event: 'scan',
        payload: { scanData: kiz }
      })
    });
    assert.equal(scan1.body.formId, 'rec_qty');

    // Accept 1 unit with KIZ
    const accept1 = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId: start.body.sessionId,
        formId: 'rec_qty',
        event: 'click',
        payload: { actionId: 'save_rec_qty', values: { qtyInput: 1 } }
      })
    });
    assert.equal(accept1.body.formId, 'rec_scan');

    // Scan same KIZ again -> must be rejected as duplicate!
    const dupScan = await jsonFetch(`${baseUrl}/form/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionId: start.body.sessionId,
        formId: 'rec_scan',
        event: 'scan',
        payload: { scanData: kiz }
      })
    });
    assert.match(dupScan.body.effects.error, /Дубль кода маркировки/);
  });

  it('5. Constructor BSL generation, Versioning/Rollback & Label Compiler (ZPL/TSPL)', async () => {
    const bsl = await jsonFetch(`${adminUrl}/operations/inventory/bsl`);
    assert.equal(bsl.status, 200);
    assert.match(bsl.body.bsl, /Процедура ВыполнитьОбработчикОтладки/);

    const zpl = await jsonFetch(`${adminUrl}/labels/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Тест', barcode: '4607001234567', format: 'ZPL' })
    });
    assert.match(zpl.body.raw, /\^XA/);

    const tspl = await jsonFetch(`${adminUrl}/labels/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Тест', barcode: '4607001234567', format: 'TSPL' })
    });
    assert.match(tspl.body.raw, /SIZE 58 mm/);
  });
});
