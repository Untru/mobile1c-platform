import crypto from 'node:crypto';
import { parseBarcode } from './gs1.mjs';
import { compileLabel } from './labels.mjs';

/**
 * Ядро исполнения Server-Driven UI (аналог МП_ДвижокОпераций в 1С).
 * Поддерживает все 4 коробочные операции + произвольные кастомные операции из конструктора.
 */

export function createEngine(db) {
  function authenticate({ login, password, badge, deviceId = 'TSD-DEFAULT' }) {
    let user = null;
    if (badge) {
      const parsed = parseBarcode(badge);
      user = db.users.find((u) => u.active && u.badge === (parsed.badgeCode || badge));
    } else if (login) {
      user = db.users.find((u) => u.active && u.login === login && u.password === password);
    }

    if (!user) {
      db.recordTelemetry('error', `Неудачная авторизация (${login || badge || 'empty'})`);
      return { ok: false, error: 'Неверный логин, пароль или штрих-код бейджа' };
    }

    const token = crypto.randomUUID();
    db.tokens.set(token, { userId: user.id, deviceId, createdAt: Date.now() });

    const group = db.groups.find((g) => g.id === user.groupId);
    const allowedCodes = group ? group.operations : [];
    const allowedOperations = allowedCodes
      .map((code) => db.operations.get(code))
      .filter(Boolean)
      .map((op) => ({
        code: op.code,
        name: op.name,
        description: op.description,
        icon: op.icon || 'box',
        color: op.color || '#1B873F',
        version: op.version || 1
      }));

    const wh = db.warehouses.find((w) => w.id === user.defaultWarehouseId) || db.warehouses[0];
    db.recordTelemetry('auth', `Вход: ${user.name} (${deviceId})`);

    return {
      ok: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        login: user.login,
        badge: user.badge,
        warehouseId: wh.id,
        warehouseName: wh.name
      },
      operations: allowedOperations
    };
  }

  function verifyToken(token) {
    if (!token) return null;
    const entry = db.tokens.get(token);
    if (!entry) return null;
    const user = db.users.find((u) => u.id === entry.userId && u.active);
    if (!user) return null;
    return { user, deviceId: entry.deviceId };
  }

  function restoreSession(authCtx, deviceId) {
    const devId = deviceId || authCtx.deviceId;
    const key = `${authCtx.user.id}:${devId}`;
    const sessionId = db.deviceSessions.get(key);
    if (!sessionId || !db.sessions.has(sessionId)) {
      return { restored: false };
    }
    const session = db.sessions.get(sessionId);
    const screen = renderScreen(session);
    db.recordTelemetry('restore', `Восстановление сессии ${session.operationCode}/${session.formId} (${devId})`);
    return { ...screen, restored: true };
  }

  function startOperation(authCtx, { deviceId, operationCode }) {
    const op = db.operations.get(operationCode);
    if (!op) {
      return { error: `Операция не найдена: ${operationCode}` };
    }

    const devId = deviceId || authCtx.deviceId;
    const sessionId = crypto.randomUUID();
    const session = {
      sessionId,
      userId: authCtx.user.id,
      userName: authCtx.user.name,
      deviceId: devId,
      operationCode: op.code,
      formId: op.startForm,
      state: {
        invType: 'full',
        warehouseId: authCtx.user.defaultWarehouseId || db.warehouses[0].id,
        transferHint: 'Отсканируйте штрих-код товара, затем ячейку размещения (напр. CELL-A01).',
        transferItemLabel: '— не выбран —',
        recommendedCell: '—'
      },
      lastRequestId: null,
      lastResponse: null,
      updatedAt: new Date().toISOString()
    };

    db.sessions.set(sessionId, session);
    db.deviceSessions.set(`${authCtx.user.id}:${devId}`, sessionId);
    db.recordTelemetry('start', `Старт операции «${op.name}» (${authCtx.user.name})`);

    return renderScreen(session);
  }

  function handleFormEvent(authCtx, { sessionId, formId, event, payload = {}, requestId, ifNoneMatch }) {
    const t0 = Date.now();
    const session = db.sessions.get(sessionId);
    if (!session) {
      return { error: 'Сессия не найдена или завершена', requireRestart: true };
    }

    // Идемпотентность по requestId (защита от дублей при оффлайн-очереди)
    if (requestId && session.lastRequestId === requestId && session.lastResponse) {
      return session.lastResponse;
    }

    const op = db.operations.get(session.operationCode);
    if (!op) {
      return { error: 'Операция удалена', requireRestart: true };
    }

    // Применяем значения полей ввода с клиента
    if (payload.values && typeof payload.values === 'object') {
      Object.assign(session.state, payload.values);
    }

    const effects = {
      sound: null,
      vibrate: false,
      flash: null,
      tts: null,
      toast: null,
      error: null,
      printJob: null
    };

    if (event === 'back') {
      const formDef = (op.forms || []).find((f) => f.id === session.formId);
      const backTarget = formDef?.backAction || 'exit_to_menu';
      if (backTarget === 'exit_to_menu') {
        closeSession(session);
        return { action: 'exit_to_menu', effects };
      }
      session.formId = backTarget;
    } else if (event !== 'refresh') {
      // Исполнение бизнес-логики операции
      dispatchOperationLogic(session, op, event, payload, effects);
    }

    // Проверка выхода в меню из обработчика
    if (session.exitToMenu) {
      closeSession(session);
      const res = { action: 'exit_to_menu', effects };
      return res;
    }

    const screen = renderScreen(session, effects);
    const etag = computeEtag(screen);
    screen.etag = etag;

    if (event === 'refresh' && ifNoneMatch && ifNoneMatch === etag) {
      return { notModified: true, etag };
    }

    session.updatedAt = new Date().toISOString();
    session.lastRequestId = requestId || null;
    session.lastResponse = screen;

    const latency = Math.max(2, Date.now() - t0);
    db.recordTelemetry(
      effects.error ? 'error' : event === 'scan' ? 'scan' : 'event',
      `${op.code}/${session.formId} [${event}${payload.actionId ? ':' + payload.actionId : ''}]`,
      latency
    );

    return screen;
  }

  function closeSession(session) {
    db.sessions.delete(session.sessionId);
    db.deviceSessions.delete(`${session.userId}:${session.deviceId}`);
  }

  function dispatchOperationLogic(session, op, event, payload, effects) {
    const actionId = payload.actionId || '';

    // 1. ИНВЕНТАРИЗАЦИЯ
    if (op.code === 'inventory') {
      if (actionId === 'start_inventory') {
        const wh = db.warehouses.find((w) => w.id === session.state.warehouseId);
        if (!wh) {
          effects.error = 'Выберите склад для инвентаризации';
          effects.sound = 'error';
          effects.vibrate = true;
          effects.flash = 'red';
          return;
        }
        const balances = db.stockBalances[wh.id] || [];
        const lines = session.state.invType === 'full'
          ? balances.map((b) => ({ itemId: b.itemId, plan: b.qty, fact: 0, packageId: 'pcs' }))
          : [];
        const doc = {
          id: `INV-${String(db.documents.length + 1).padStart(4, '0')}`,
          type: 'ПересчетТоваров',
          warehouseId: wh.id,
          warehouseName: wh.name,
          mode: session.state.invType,
          status: 'В работе',
          author: session.userName,
          createdAt: new Date().toISOString(),
          lines
        };
        db.documents.unshift(doc);
        session.state.docId = doc.id;
        session.formId = 'inv_scan';
        effects.sound = 'ok';
        effects.toast = `Создан документ ${doc.id}`;
        return;
      }

      if (session.formId === 'inv_scan') {
        const doc = db.documents.find((d) => d.id === session.state.docId);
        if (event === 'scan' || actionId === 'manual_scan') {
          const rawCode = payload.scanData || session.state.manualBarcode || '';
          session.state.manualBarcode = '';
          const parsed = parseBarcode(rawCode);
          const item = db.findItemByBarcodeOrRfid(parsed);
          if (!item) {
            effects.error = `Номенклатура по коду "${rawCode}" не найдена`;
            effects.sound = 'error';
            effects.vibrate = true;
            effects.flash = 'red';
            return;
          }
          openInventoryQtyForm(session, doc, item);
          effects.sound = 'ok';
          effects.flash = 'green';
          return;
        }

        if (actionId === 'select_item_for_qty' && payload.selectedRow) {
          const item = db.nomenclature.find((n) => n.id === payload.selectedRow.itemId);
          if (item) {
            openInventoryQtyForm(session, doc, item);
          }
          return;
        }

        if (actionId === 'reset_line_fact' && payload.selectedRow && doc) {
          const line = doc.lines.find((l) => l.itemId === payload.selectedRow.itemId);
          if (line) {
            line.fact = 0;
            effects.sound = 'warn';
            effects.toast = `Факт сброшен: ${payload.selectedRow.nomenclature}`;
          }
          return;
        }

        if (actionId === 'finish_recount' && doc) {
          doc.status = 'Проведён';
          doc.completedAt = new Date().toISOString();
          effects.sound = 'ok';
          effects.flash = 'green';
          effects.toast = `Пересчёт ${doc.id} проведён в 1С!`;
          session.exitToMenu = true;
          return;
        }

        if (actionId === 'print_summary' && doc) {
          effects.printJob = {
            format: 'ZPL',
            raw: compileLabel({
              title: `Пересчет ${doc.id}`,
              subtitle: doc.warehouseName,
              barcode: doc.id,
              extra: `Строк: ${doc.lines.length}`,
              format: 'ZPL'
            })
          };
          effects.toast = `Этикетка ${doc.id} отправлена на принтер`;
          effects.sound = 'ok';
          return;
        }
      }

      if (session.formId === 'inv_qty') {
        if (actionId === 'cancel_qty') {
          session.formId = 'inv_scan';
          return;
        }
        if (actionId === 'save_qty') {
          const doc = db.documents.find((d) => d.id === session.state.docId);
          const item = db.nomenclature.find((n) => n.id === session.state.selectedItemId);
          if (doc && item) {
            const pkg = (item.packages || []).find((p) => p.id === session.state.packageId) || { factor: 1, id: 'pcs' };
            const qty = Number(session.state.qtyInput || 0) * pkg.factor;
            let line = doc.lines.find((l) => l.itemId === item.id);
            if (!line) {
              line = { itemId: item.id, plan: 0, fact: 0, packageId: pkg.id };
              doc.lines.push(line);
            }
            line.fact = qty;
            line.packageId = pkg.id;
            effects.sound = 'ok';
            effects.flash = 'green';
            effects.toast = `Сохранено: ${item.name} — ${qty}`;
          }
          session.formId = 'inv_scan';
          return;
        }
      }
      return;
    }

    // 2. ПРИЁМКА ОТ ПОСТАВЩИКА
    if (op.code === 'receipt') {
      if (actionId === 'open_receipt_order' && payload.selectedRow) {
        const po = db.supplierOrders.find((o) => o.id === payload.selectedRow.orderId);
        if (po) {
          session.state.orderId = po.id;
          session.state.receiptBanner = `${po.number} • ${po.supplier} (${po.gate})`;
          session.formId = 'rec_scan';
          effects.sound = 'ok';
        }
        return;
      }

      if (session.formId === 'rec_scan') {
        const po = db.supplierOrders.find((o) => o.id === session.state.orderId);
        if ((event === 'scan' || actionId === 'manual_scan') && po) {
          const rawCode = payload.scanData || session.state.manualBarcode || '';
          session.state.manualBarcode = '';
          const parsed = parseBarcode(rawCode);
          const item = db.findItemByBarcodeOrRfid(parsed);
          if (!item) {
            effects.error = `Товар по ШК "${rawCode}" не найден`;
            effects.sound = 'error';
            effects.vibrate = true;
            effects.flash = 'red';
            return;
          }
          const line = po.lines.find((l) => l.itemId === item.id);
          if (!line) {
            effects.error = `Товар «${item.name}» отсутствует в заказе ${po.number}`;
            effects.sound = 'error';
            effects.vibrate = true;
            effects.flash = 'red';
            return;
          }
          if (parsed.type === 'datamatrix_kiz') {
            if (line.scannedKiz.includes(parsed.raw)) {
              effects.error = `Дубль кода маркировки (КИЗ) «${parsed.serial}»!`;
              effects.sound = 'error';
              effects.vibrate = true;
              effects.flash = 'red';
              return;
            }
            session.state.pendingKiz = parsed.raw;
            if (parsed.batch) session.state.seriesBatch = parsed.batch;
            if (parsed.expiryDate) session.state.seriesExpiry = parsed.expiryDate;
          }
          openReceiptQtyForm(session, item, line);
          effects.sound = 'ok';
          effects.flash = 'green';
          return;
        }

        if (actionId === 'select_receipt_line' && payload.selectedRow && po) {
          const item = db.nomenclature.find((n) => n.id === payload.selectedRow.itemId);
          const line = po.lines.find((l) => l.itemId === payload.selectedRow.itemId);
          if (item && line) openReceiptQtyForm(session, item, line);
          return;
        }

        if (actionId === 'finish_receipt' && po) {
          po.status = 'Принят';
          const doc = {
            id: `REC-${String(db.documents.length + 1).padStart(4, '0')}`,
            type: 'ПриходныйОрдер',
            orderNumber: po.number,
            supplier: po.supplier,
            status: 'Проведён',
            author: session.userName,
            createdAt: new Date().toISOString(),
            lines: structuredClone(po.lines)
          };
          db.documents.unshift(doc);
          effects.sound = 'ok';
          effects.flash = 'green';
          effects.toast = `Приходный ордер ${doc.id} проведён!`;
          session.exitToMenu = true;
          return;
        }

        if (actionId === 'print_item_label' && po) {
          effects.printJob = {
            format: 'TSPL',
            raw: compileLabel({
              title: po.number,
              subtitle: po.supplier,
              barcode: po.number,
              extra: `Приемка: ${po.gate}`,
              format: 'TSPL'
            })
          };
          effects.toast = 'Этикетка приёмки отправлена на принтер (TSPL)';
          effects.sound = 'ok';
          return;
        }
      }

      if (session.formId === 'rec_qty') {
        if (actionId === 'cancel_rec_qty') {
          session.formId = 'rec_scan';
          return;
        }
        if (actionId === 'save_rec_qty') {
          const po = db.supplierOrders.find((o) => o.id === session.state.orderId);
          const line = po?.lines.find((l) => l.itemId === session.state.selectedItemId);
          const addQty = Number(session.state.qtyInput || 0);
          if (line) {
            if (op.settings?.forbidOverPlan && line.fact + addQty > line.plan) {
              effects.error = `Приёмка сверх плана запрещена (План: ${line.plan}, уже принято: ${line.fact})`;
              effects.sound = 'error';
              effects.vibrate = true;
              effects.flash = 'red';
              return;
            }
            line.fact += addQty;
            line.batch = session.state.seriesBatch || line.batch || `B-${new Date().toISOString().slice(0, 10)}`;
            line.expiry = session.state.seriesExpiry || line.expiry || '2027-06-30';
            if (session.state.pendingKiz) {
              line.scannedKiz.push(session.state.pendingKiz);
              session.state.pendingKiz = null;
            }
            effects.sound = 'ok';
            effects.flash = 'green';
            effects.toast = `Принято +${addQty} (Всего: ${line.fact}/${line.plan})`;
          }
          session.formId = 'rec_scan';
          return;
        }
      }
      return;
    }

    // 3. ОТБОР / ОТГРУЗКА (включая живой пример из видео: свайп влево -> Стоп-лист)
    if (op.code === 'picking') {
      if (actionId === 'send_to_stoplist' && payload.selectedRow) {
        const partner = db.partners.find((p) => p.id === payload.selectedRow.partnerId);
        if (partner) {
          partner.inStopList = true;
          effects.sound = 'warn';
          effects.vibrate = true;
          effects.toast = `Контрагент «${partner.name}» отправлен в стоп-лист!`;
        }
        return;
      }

      if (actionId === 'open_picking_order' && payload.selectedRow) {
        const partner = db.partners.find((p) => p.id === payload.selectedRow.partnerId);
        if (partner) {
          session.state.partnerId = partner.id;
          session.state.pickingBanner = `${partner.name} • ${partner.orderNumber}`;
          session.formId = 'pick_scan';
          const firstLine = (db.pickingOrders[partner.id] || [])[0];
          if (firstLine) {
            effects.tts = `Ячейка ${firstLine.cell}, отобрать ${firstLine.plan} штук`;
          }
          effects.sound = 'ok';
        }
        return;
      }

      if (session.formId === 'pick_scan') {
        const lines = db.pickingOrders[session.state.partnerId] || [];
        if (event === 'scan' || actionId === 'manual_scan') {
          const rawCode = payload.scanData || session.state.manualBarcode || '';
          session.state.manualBarcode = '';
          const parsed = parseBarcode(rawCode);
          const item = db.findItemByBarcodeOrRfid(parsed);
          const line = item && lines.find((l) => l.itemId === item.id);
          if (!line) {
            effects.error = `Товар "${rawCode}" не требуется в этом заказе`;
            effects.sound = 'error';
            effects.vibrate = true;
            effects.flash = 'red';
            return;
          }
          if (line.fact >= line.plan) {
            effects.error = `Позиция «${item.name}» уже полностью отобрана (${line.plan})`;
            effects.sound = 'warn';
            effects.flash = 'red';
            return;
          }
          line.fact += 1;
          effects.sound = 'ok';
          effects.flash = 'green';
          effects.toast = `Отобрано: ${item.name} (${line.fact}/${line.plan})`;
          return;
        }

        if (actionId === 'pick_one_unit' && payload.selectedRow) {
          const line = lines.find((l) => l.itemId === payload.selectedRow.itemId);
          if (line && line.fact < line.plan) {
            line.fact += 1;
            effects.sound = 'ok';
            effects.flash = 'green';
          }
          return;
        }

        if (actionId === 'finish_picking') {
          const partner = db.partners.find((p) => p.id === session.state.partnerId);
          const doc = {
            id: `PCK-${String(db.documents.length + 1).padStart(4, '0')}`,
            type: 'ОтборТоваров',
            partner: partner?.name || '',
            orderNumber: partner?.orderNumber || '',
            status: 'Отгружён',
            author: session.userName,
            createdAt: new Date().toISOString(),
            lines: structuredClone(lines)
          };
          db.documents.unshift(doc);
          if (partner) partner.status = 'Отобран';
          effects.sound = 'ok';
          effects.flash = 'green';
          effects.toast = `Отбор ${doc.id} завершён!`;
          session.exitToMenu = true;
          return;
        }

        if (actionId === 'print_shipping_label') {
          const partner = db.partners.find((p) => p.id === session.state.partnerId);
          effects.printJob = {
            format: 'ZPL',
            raw: compileLabel({
              title: partner?.name || 'Отгрузка',
              subtitle: partner?.orderNumber || '',
              barcode: partner?.orderNumber || 'SHIP-001',
              extra: `Сборщик: ${session.userName}`,
              format: 'ZPL'
            })
          };
          effects.toast = 'Транспортная этикетка отправлена на принтер';
          effects.sound = 'ok';
          return;
        }
      }
      return;
    }

    // 4. ПЕРЕМЕЩЕНИЕ / РАЗМЕЩЕНИЕ
    if (op.code === 'transfer') {
      if (event === 'scan' || actionId === 'manual_scan') {
        const rawCode = payload.scanData || session.state.manualBarcode || '';
        session.state.manualBarcode = '';
        const parsed = parseBarcode(rawCode);
        if (parsed.type === 'cell') {
          session.state.targetCell = parsed.cellCode;
          session.state.recommendedCell = `Подтверждена ячейка: ${parsed.cellCode}`;
          effects.sound = 'ok';
          effects.flash = 'green';
          return;
        }
        const item = db.findItemByBarcodeOrRfid(parsed);
        if (item) {
          session.state.transferItemId = item.id;
          session.state.transferItemLabel = `${item.name} (${item.characteristic || 'баз.'})`;
          session.state.recommendedCell = item.defaultCell;
          session.state.targetCell = item.defaultCell;
          effects.sound = 'ok';
          effects.flash = 'green';
          effects.tts = `Рекомендуемая ячейка ${item.defaultCell}`;
          return;
        }
        effects.error = `Не распознан ШК товара или ячейки: "${rawCode}"`;
        effects.sound = 'error';
        effects.vibrate = true;
        effects.flash = 'red';
        return;
      }

      if (actionId === 'confirm_transfer') {
        if (!session.state.transferItemId || !session.state.targetCell) {
          effects.error = 'Сначала отсканируйте товар и ячейку размещения';
          effects.sound = 'error';
          effects.vibrate = true;
          return;
        }
        const item = db.nomenclature.find((n) => n.id === session.state.transferItemId);
        const doc = {
          id: `TRF-${String(db.documents.length + 1).padStart(4, '0')}`,
          type: 'ПеремещениеТоваров',
          status: 'Проведён',
          author: session.userName,
          createdAt: new Date().toISOString(),
          lines: [{ itemId: item.id, itemName: item.name, targetCell: session.state.targetCell, qty: 1 }]
        };
        db.documents.unshift(doc);
        effects.sound = 'ok';
        effects.flash = 'green';
        effects.toast = `Товар размещён в ${session.state.targetCell} (${doc.id})`;
        session.state.transferItemId = null;
        session.state.transferItemLabel = '— не выбран —';
        session.state.recommendedCell = '—';
        return;
      }
      return;
    }

    // 5. КАСТОМНЫЕ ОПЕРАЦИИ, СОЗДАННЫЕ В КОНСТРУКТОРЕ
    if (event === 'scan') {
      effects.sound = 'ok';
      effects.flash = 'green';
      effects.toast = `Скан в кастомной операции: ${payload.scanData}`;
    } else if (payload.nextForm) {
      session.formId = payload.nextForm;
      effects.sound = 'ok';
    } else if (actionId) {
      effects.sound = 'ok';
      effects.toast = `Выполнено действие: ${actionId}`;
    }
  }

  function openInventoryQtyForm(session, doc, item) {
    const line = doc?.lines.find((l) => l.itemId === item.id);
    session.state.selectedItemId = item.id;
    session.state.selectedItemName = item.name;
    session.state.selectedItemChar = item.characteristic || '';
    session.state.selectedItemHasChar = Boolean(item.hasCharacteristic && item.characteristic);
    session.state.selectedItemPlan = `${line ? line.plan : 0} шт`;
    session.state.qtyInput = line ? line.fact : 1;
    session.state.packageId = line?.packageId || (item.packages?.[0]?.id || 'pcs');
    session.formId = 'inv_qty';
  }

  function openReceiptQtyForm(session, item, line) {
    session.state.selectedItemId = item.id;
    session.state.selectedItemName = item.name;
    session.state.selectedItemUsesSeries = Boolean(item.usesSeries);
    session.state.selectedItemPlan = `${line.plan} шт / Принято: ${line.fact} шт`;
    session.state.seriesBatch = session.state.seriesBatch || line.batch || '';
    session.state.seriesExpiry = session.state.seriesExpiry || line.expiry || '';
    session.state.qtyInput = Math.max(1, line.plan - line.fact);
    session.formId = 'rec_qty';
  }

  function renderScreen(session, effects = null) {
    const op = db.operations.get(session.operationCode);
    const formDef = (op?.forms || []).find((f) => f.id === session.formId) || op?.forms?.[0];
    if (!formDef) {
      return { sessionId: session.sessionId, formId: 'empty', title: 'Пустая форма', widgets: [] };
    }

    const renderedWidgets = (formDef.widgets || [])
      .filter((w) => isWidgetVisible(w, session.state))
      .map((w) => hydrateWidget(w, session));

    return {
      sessionId: session.sessionId,
      operationCode: op.code,
      operationVersion: op.version || 1,
      formId: formDef.id,
      title: formDef.title,
      backAction: formDef.backAction || 'exit_to_menu',
      contextMenu: formDef.contextMenu || [],
      widgets: renderedWidgets,
      effects: effects || { sound: null, vibrate: false, flash: null, error: null }
    };
  }

  function isWidgetVisible(widget, state) {
    if (!widget.visibleIf) return true;
    return Boolean(state[widget.visibleIf]);
  }

  function hydrateWidget(widget, session) {
    const out = structuredClone(widget);
    if (out.field && session.state[out.field] !== undefined) {
      out.text = String(session.state[out.field]);
    }
    if (out.id && session.state[out.id] !== undefined && ['toggle_segmented', 'dropdown', 'text_input', 'number_stepper'].includes(out.type)) {
      out.value = session.state[out.id];
    }
    if (out.type === 'dropdown' && out.dataSource) {
      out.items = resolveDropdown(out.dataSource, session);
      if (!out.value && out.items.length > 0) {
        out.value = out.items[0].key;
      }
    }
    if (out.type === 'dynamic_table' && out.dataSource) {
      out.rows = resolveDynamicTable(out.dataSource, session);
    }
    if (out.type === 'group' && Array.isArray(out.children)) {
      out.children = out.children
        .filter((c) => isWidgetVisible(c, session.state))
        .map((c) => hydrateWidget(c, session));
    }
    return out;
  }

  function resolveDropdown(source, session) {
    if (source === 'warehouses') {
      return db.warehouses.map((w) => ({ key: w.id, label: w.name }));
    }
    if (source === 'item_packages') {
      const item = db.nomenclature.find((n) => n.id === session.state.selectedItemId);
      return (item?.packages || [{ id: 'pcs', name: 'шт (коэф. 1)' }]).map((p) => ({ key: p.id, label: p.name }));
    }
    return [];
  }

  function resolveDynamicTable(source, session) {
    if (source === 'inventory_lines') {
      const doc = db.documents.find((d) => d.id === session.state.docId);
      if (!doc) return [];
      return doc.lines.map((l, idx) => {
        const item = db.nomenclature.find((n) => n.id === l.itemId);
        const status = l.fact === 0 ? 'neutral' : l.fact === l.plan ? 'match' : 'warn';
        return {
          rowKey: String(idx),
          itemId: l.itemId,
          nomenclature: item?.name || l.itemId,
          characteristic: item?.characteristic || '—',
          planLabel: `План: ${l.plan}`,
          factLabel: `Факт: ${l.fact}${l.fact === l.plan && l.plan > 0 ? ' ✓' : ''}`,
          status
        };
      });
    }

    if (source === 'supplier_orders') {
      return db.supplierOrders
        .filter((o) => o.status !== 'Принят')
        .map((o, idx) => {
          const totalPlan = o.lines.reduce((s, l) => s + l.plan, 0);
          const totalFact = o.lines.reduce((s, l) => s + l.fact, 0);
          return {
            rowKey: String(idx),
            orderId: o.id,
            supplier: o.supplier,
            orderNumber: o.number,
            progressLabel: `${totalFact} / ${totalPlan}`,
            gateLabel: o.gate,
            status: totalFact > 0 ? 'warn' : 'neutral'
          };
        });
    }

    if (source === 'receipt_lines') {
      const po = db.supplierOrders.find((o) => o.id === session.state.orderId);
      if (!po) return [];
      return po.lines.map((l, idx) => {
        const item = db.nomenclature.find((n) => n.id === l.itemId);
        const status = l.fact === 0 ? 'neutral' : l.fact === l.plan ? 'match' : 'warn';
        return {
          rowKey: String(idx),
          itemId: l.itemId,
          nomenclature: item?.name || l.itemId,
          seriesInfo: l.batch ? `Партия: ${l.batch} (${l.expiry})` : (item?.usesSeries ? 'Требуется серия' : 'Без серий'),
          planLabel: `План: ${l.plan}`,
          factLabel: `Принято: ${l.fact}`,
          status
        };
      });
    }

    if (source === 'picking_clients') {
      return db.partners
        .filter((p) => !p.inStopList && p.status !== 'Отобран')
        .map((p, idx) => {
          const lines = db.pickingOrders[p.id] || [];
          return {
            rowKey: String(idx),
            partnerId: p.id,
            partnerName: p.name,
            orderInfo: p.orderNumber,
            linesCount: `Строк: ${lines.length}`,
            statusLabel: p.status,
            status: p.status === 'Срочно' ? 'warn' : 'neutral'
          };
        });
    }

    if (source === 'picking_lines') {
      const lines = db.pickingOrders[session.state.partnerId] || [];
      return lines.map((l, idx) => {
        const item = db.nomenclature.find((n) => n.id === l.itemId);
        const status = l.fact === 0 ? 'neutral' : l.fact === l.plan ? 'match' : 'warn';
        return {
          rowKey: String(idx),
          itemId: l.itemId,
          nomenclature: item?.name || l.itemId,
          cellLabel: `Ячейка: ${l.cell}`,
          planLabel: `План: ${l.plan}`,
          factLabel: `Взято: ${l.fact}`,
          status
        };
      });
    }

    return [];
  }

  function computeEtag(obj) {
    const { effects: _ignore, etag: _ignoreEtag, ...stable } = obj;
    const hash = crypto.createHash('sha1').update(JSON.stringify(stable)).digest('hex').slice(0, 12);
    return `"${hash}"`;
  }

  return {
    authenticate,
    verifyToken,
    restoreSession,
    startOperation,
    handleFormEvent
  };
}
