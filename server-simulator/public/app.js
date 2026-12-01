// Mobile1C Platform — Web 1C Constructor + Live Industrial TSD Emulator

const API_1C = '/hs/mobile_platform/v1';
const API_ADMIN = '/api/admin';

const state = {
  admin: null,
  selectedOpCode: 'inventory',
  selectedFormId: null,
  // TSD client state
  deviceId: 'TSD-WEB-01',
  token: localStorage.getItem('m1c_token') || null,
  user: JSON.parse(localStorage.getItem('m1c_user') || 'null'),
  operations: JSON.parse(localStorage.getItem('m1c_ops') || '[]'),
  screen: null,
  formValues: {},
  contextMenuOpen: false,
  wifiOnline: true,
  offlineQueue: [],
  refreshTimer: null,
  lastEtag: null
};

// ============================================================================
// INITIALIZATION
// ============================================================================
async function init() {
  bindTabs();
  bindConstructorActions();
  bindTsdControls();
  await refreshAdminState();
  await loadQrConfig();

  if (state.token) {
    await tryRestoreSession();
  } else {
    renderTsd();
  }
}

function bindTabs() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
      refreshAdminState();
    });
  });
}

// ============================================================================
// ADMIN / 1C CONSTRUCTOR
// ============================================================================
async function refreshAdminState() {
  const res = await fetch(`${API_ADMIN}/state`);
  state.admin = await res.json();
  renderConstructor();
  renderDocsAndTelemetry();
  renderUsers();
}

function getSelectedOp() {
  return state.admin?.operations.find((o) => o.code === state.selectedOpCode) || state.admin?.operations[0];
}

function renderConstructor() {
  const ops = state.admin?.operations || [];
  const opSelect = document.getElementById('opSelect');
  opSelect.innerHTML = ops.map((o) => `<option value="${o.code}">${o.name} (${o.code})</option>`).join('');
  if (ops.some((o) => o.code === state.selectedOpCode)) {
    opSelect.value = state.selectedOpCode;
  } else if (ops[0]) {
    state.selectedOpCode = ops[0].code;
  }

  const op = getSelectedOp();
  if (!op) return;
  document.getElementById('opVersionBadge').textContent = `v${op.version || 1}`;

  if (!state.selectedFormId || !op.forms.some((f) => f.id === state.selectedFormId)) {
    state.selectedFormId = op.forms[0]?.id || null;
  }

  const formList = document.getElementById('formList');
  formList.innerHTML = op.forms.map((f) => `
    <div class="list-item ${f.id === state.selectedFormId ? 'selected' : ''}" data-form="${f.id}">
      <span>${f.title} <small style="color:#667085">(${f.id})</small></span>
      <span class="pill">${(f.widgets || []).length}</span>
    </div>
  `).join('');

  formList.querySelectorAll('.list-item').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedFormId = el.dataset.form;
      renderConstructor();
    });
  });

  const form = op.forms.find((f) => f.id === state.selectedFormId);
  const widgetList = document.getElementById('widgetList');
  if (!form) {
    widgetList.innerHTML = '<div style="color:#667085">Нет форм</div>';
    return;
  }

  widgetList.innerHTML = (form.widgets || []).map((w, idx) => `
    <div class="list-item">
      <div>
        <strong>${w.type}</strong> — ${w.title || w.caption || w.text || w.placeholder || w.id}
        ${w.visibleIf ? `<span class="pill">visibleIf: ${w.visibleIf}</span>` : ''}
        ${w.swipeLeft ? `<span class="pill" style="background:#fde8e8;color:#c5221f">swipe: ${w.swipeLeft.title}</span>` : ''}
      </div>
      <div class="inline-row">
        <button class="btn btn-small btn-secondary" data-move-up="${idx}">↑</button>
        <button class="btn btn-small btn-secondary" data-move-down="${idx}">↓</button>
        <button class="btn btn-small btn-danger" data-del-widget="${idx}">×</button>
      </div>
    </div>
  `).join('');

  widgetList.querySelectorAll('[data-move-up]').forEach((b) => {
    b.addEventListener('click', () => {
      const i = Number(b.dataset.moveUp);
      if (i > 0) {
        [form.widgets[i - 1], form.widgets[i]] = [form.widgets[i], form.widgets[i - 1]];
        renderConstructor();
      }
    });
  });
  widgetList.querySelectorAll('[data-move-down]').forEach((b) => {
    b.addEventListener('click', () => {
      const i = Number(b.dataset.moveDown);
      if (i < form.widgets.length - 1) {
        [form.widgets[i + 1], form.widgets[i]] = [form.widgets[i], form.widgets[i + 1]];
        renderConstructor();
      }
    });
  });
  widgetList.querySelectorAll('[data-del-widget]').forEach((b) => {
    b.addEventListener('click', () => {
      form.widgets.splice(Number(b.dataset.delWidget), 1);
      renderConstructor();
    });
  });
}

function bindConstructorActions() {
  document.getElementById('opSelect').addEventListener('change', (e) => {
    state.selectedOpCode = e.target.value;
    state.selectedFormId = null;
    renderConstructor();
  });

  document.getElementById('btnAddWidget').addEventListener('click', () => {
    const op = getSelectedOp();
    const form = op?.forms.find((f) => f.id === state.selectedFormId);
    if (!form) return;
    const type = document.getElementById('newWidgetType').value;
    const id = `w_${Date.now().toString(36)}`;
    const defaults = {
      banner: { type, id, severity: 'info', text: 'Новая подсказка для кладовщика' },
      label: { type, id, caption: 'Доп. поле', text: 'Значение из 1С', bold: true },
      toggle_segmented: { type, id, caption: 'Переключатель', value: 'a', options: [{ key: 'a', label: 'ВАРИАНТ А' }, { key: 'b', label: 'ВАРИАНТ Б' }] },
      dropdown: { type, id, caption: 'Склад', dataSource: 'warehouses' },
      text_input: { type, id, placeholder: 'Введите значение...', scanIcon: true },
      number_stepper: { type, id, caption: 'Количество', min: 0, max: 999, step: 1, value: 1 },
      button: { type, id, title: 'НОВОЕ ДЕЙСТВИЕ', style: 'primary', actionId: `custom_${id}` }
    };
    form.widgets.push(defaults[type]);
    renderConstructor();
  });

  document.getElementById('btnAddForm').addEventListener('click', () => {
    const op = getSelectedOp();
    if (!op) return;
    const id = `form_${op.forms.length + 1}`;
    op.forms.push({ id, title: `Экран ${op.forms.length + 1}`, backAction: 'exit_to_menu', widgets: [] });
    state.selectedFormId = id;
    renderConstructor();
  });

  document.getElementById('btnNewOp').addEventListener('click', async () => {
    const code = `custom_${Date.now().toString(36).slice(-4)}`;
    const newOp = {
      code,
      name: `Кастомная операция (${code})`,
      description: 'Создана в визуальном конструкторе',
      color: '#0B57D0',
      startForm: 'step_1',
      forms: [
        {
          id: 'step_1',
          title: 'Рабочее место',
          backAction: 'exit_to_menu',
          widgets: [
            { type: 'banner', id: 'b1', severity: 'info', text: 'Отсканируйте штрих-код или нажмите кнопку.' },
            { type: 'button', id: 'btn1', title: 'ВЫПОЛНИТЬ', style: 'primary', actionId: 'custom_exec', pinnedBottom: true }
          ]
        }
      ]
    };
    await fetch(`${API_ADMIN}/operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newOp)
    });
    state.selectedOpCode = code;
    await refreshAdminState();
    showToast('Новая операция создана и доступна на ТСД');
  });

  document.getElementById('btnSaveOp').addEventListener('click', async () => {
    const op = getSelectedOp();
    if (!op) return;
    await fetch(`${API_ADMIN}/operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(op)
    });
    await refreshAdminState();
    if (state.screen && state.screen.operationCode === op.code) {
      await sendTsdEvent('refresh');
    }
    showToast(`Операция «${op.name}» сохранена и мгновенно обновлена на ТСД!`);
  });

  document.getElementById('btnRollbackOp').addEventListener('click', async () => {
    const op = getSelectedOp();
    if (!op || (op.version || 1) <= 1) {
      showToast('Нет предыдущей версии для отката', true);
      return;
    }
    await fetch(`${API_ADMIN}/operations/${op.code}/rollback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: op.version - 1 })
    });
    await refreshAdminState();
    showToast(`Откат к версии v${op.version - 1} выполнен`);
  });

  document.getElementById('btnGenBsl').addEventListener('click', async () => {
    const op = getSelectedOp();
    if (!op) return;
    const res = await fetch(`${API_ADMIN}/operations/${op.code}/bsl`);
    const data = await res.json();
    document.getElementById('bslOutput').textContent = data.bsl;
    document.getElementById('bslOutputCard').style.display = 'block';
  });

  document.getElementById('btnCloseBsl').addEventListener('click', () => {
    document.getElementById('bslOutputCard').style.display = 'none';
  });

  document.getElementById('btnExportJson').addEventListener('click', () => {
    const op = getSelectedOp();
    if (!op) return;
    const blob = new Blob([JSON.stringify(op, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${op.code}.json`;
    a.click();
  });

  document.getElementById('btnResetStopList').addEventListener('click', async () => {
    await fetch(`${API_ADMIN}/partners/reset-stoplist`, { method: 'POST' });
    await refreshAdminState();
    showToast('Стоп-лист контрагентов сброшен');
  });

  document.getElementById('btnCompileLabel').addEventListener('click', async () => {
    const res = await fetch(`${API_ADMIN}/labels/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: document.getElementById('lblTitle').value,
        subtitle: document.getElementById('lblSub').value,
        barcode: document.getElementById('lblBarcode').value,
        format: document.getElementById('lblFormat').value
      })
    });
    const data = await res.json();
    document.getElementById('lblOutput').textContent = data.raw;
  });

  document.getElementById('btnParseGs1').addEventListener('click', async () => {
    const res = await fetch(`${API_ADMIN}/barcode/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: document.getElementById('gs1Input').value })
    });
    const data = await res.json();
    document.getElementById('gs1Output').textContent = JSON.stringify(data, null, 2);
  });
}

function renderDocsAndTelemetry() {
  const t = state.admin?.telemetry;
  if (!t) return;
  document.getElementById('kpiGrid').innerHTML = `
    <div class="kpi-card"><div class="kpi-val">${t.totalRequests}</div><div class="kpi-lbl">HTTP-запросов</div></div>
    <div class="kpi-card"><div class="kpi-val">${t.totalScans}</div><div class="kpi-lbl">Сканирований ШК/RFID</div></div>
    <div class="kpi-card"><div class="kpi-val">${t.scanErrors}</div><div class="kpi-lbl">Ошибок</div></div>
    <div class="kpi-card"><div class="kpi-val">${t.avgLatencyMs} мс</div><div class="kpi-lbl">Средний отклик</div></div>
  `;

  const docs = state.admin.documents || [];
  document.getElementById('docsTable').innerHTML = docs.length === 0
    ? '<div style="color:#667085;font-size:13px">Документов пока нет. Выполните операцию на эмуляторе ТСД справа.</div>'
    : `<table class="data-table">
        <thead><tr><th>Номер</th><th>Тип документа 1С</th><th>Статус</th><th>Автор</th><th>Строк</th></tr></thead>
        <tbody>
          ${docs.map((d) => `<tr><td><strong>${d.id}</strong></td><td>${d.type}</td><td><span class="pill">${d.status}</span></td><td>${d.author}</td><td>${d.lines?.length || 0}</td></tr>`).join('')}
        </tbody>
      </table>`;

  document.getElementById('telemetryLog').innerHTML = (t.events || [])
    .map((e) => `<div>[${e.ts.slice(11, 19)}] <strong>${e.type}</strong> ${e.detail} (${e.latencyMs}ms)</div>`)
    .join('');
}

function renderUsers() {
  const users = state.admin?.users || [];
  document.getElementById('usersTable').innerHTML = `
    <table class="data-table">
      <thead><tr><th>Сотрудник</th><th>Логин</th><th>Бейдж</th><th>Действие</th></tr></thead>
      <tbody>
        ${users.map((u) => `
          <tr>
            <td><strong>${u.name}</strong></td>
            <td>${u.login} / ${u.password}</td>
            <td><code>${u.badge}</code></td>
            <td><button class="btn btn-small btn-primary" onclick="simulateScan('${u.badge}')">Войти по бейджу</button></td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

async function loadQrConfig() {
  const res = await fetch(`${API_1C}/config/qr`);
  const data = await res.json();
  document.getElementById('qrConfigBox').textContent = JSON.stringify(data, null, 2);
}

// ============================================================================
// TSD EMULATOR CLIENT (SDUI RENDERER + OFFLINE QUEUE + CRASH RECOVERY)
// ============================================================================
function bindTsdControls() {
  document.getElementById('btnThemeToggle').addEventListener('click', (e) => {
    const dev = document.getElementById('tsdDevice');
    dev.classList.toggle('dark');
    e.target.textContent = dev.classList.contains('dark') ? 'Тема: Тёмная' : 'Тема: Светлая';
  });

  document.getElementById('btnWifiToggle').addEventListener('click', async (e) => {
    state.wifiOnline = !state.wifiOnline;
    e.target.textContent = state.wifiOnline ? 'Wi-Fi: Online' : 'Wi-Fi: Offline';
    e.target.className = `btn btn-small ${state.wifiOnline ? 'btn-primary' : 'btn-danger'}`;
    if (state.wifiOnline && state.offlineQueue.length > 0) {
      showToast(`Синхронизация оффлайн-очереди (${state.offlineQueue.length})...`);
      while (state.offlineQueue.length > 0) {
        const queued = state.offlineQueue.shift();
        await sendTsdEvent(queued.event, queued.payload, queued.requestId);
      }
      showToast('Оффлайн-очередь синхронизирована!');
    }
    renderTsd();
  });

  document.getElementById('btnKillApp').addEventListener('click', async () => {
    state.screen = null;
    renderTsd();
    showToast('Приложение аварийно закрыто. Перезапуск...', true);
    setTimeout(async () => {
      await tryRestoreSession();
    }, 700);
  });

  document.querySelectorAll('.chip[data-scan]').forEach((chip) => {
    chip.addEventListener('click', () => simulateScan(chip.dataset.scan));
  });
}

window.simulateScan = async function simulateScan(code) {
  if (!state.token && code.startsWith('BADGE:')) {
    await loginTsd({ badge: code });
    return;
  }
  if (!state.token) {
    showToast('Сначала авторизуйтесь на ТСД (или отсканируйте бейдж)', true);
    return;
  }
  if (!state.screen) {
    showToast('Откройте операцию перед сканированием товара', true);
    return;
  }
  await sendTsdEvent('scan', { scanData: code });
};

async function loginTsd(credentials) {
  const res = await fetch(`${API_1C}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...credentials, deviceId: state.deviceId })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    triggerEffects({ sound: 'error', flash: 'red', error: data.error || 'Ошибка входа' });
    return;
  }
  state.token = data.token;
  state.user = data.user;
  state.operations = data.operations;
  localStorage.setItem('m1c_token', state.token);
  localStorage.setItem('m1c_user', JSON.stringify(state.user));
  localStorage.setItem('m1c_ops', JSON.stringify(state.operations));
  triggerEffects({ sound: 'ok', flash: 'green', toast: `Добро пожаловать, ${data.user.name}` });
  await tryRestoreSession();
  refreshAdminState();
}

async function tryRestoreSession() {
  const res = await fetch(`${API_1C}/session/restore?deviceId=${encodeURIComponent(state.deviceId)}`, {
    headers: { Authorization: `Bearer ${state.token}` }
  });
  if (res.status === 401) {
    logoutTsd();
    return;
  }
  const data = await res.json();
  if (data.restored) {
    state.screen = data;
    syncFormValuesFromScreen(data);
    showToast('Сессия восстановлена на том же экране!');
  } else {
    state.screen = null;
  }
  renderTsd();
}

function logoutTsd() {
  state.token = null;
  state.user = null;
  state.screen = null;
  localStorage.removeItem('m1c_token');
  localStorage.removeItem('m1c_user');
  renderTsd();
}

async function startTsdOperation(operationCode) {
  const res = await fetch(`${API_1C}/operation/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}` },
    body: JSON.stringify({ deviceId: state.deviceId, operationCode })
  });
  const data = await res.json();
  state.screen = data;
  state.contextMenuOpen = false;
  syncFormValuesFromScreen(data);
  renderTsd();
  refreshAdminState();
}

async function sendTsdEvent(event, payload = {}, existingReqId = null) {
  if (!state.screen) return;
  const requestId = existingReqId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  if (!state.wifiOnline && event !== 'refresh') {
    state.offlineQueue.push({ event, payload: { ...payload, values: { ...state.formValues } }, requestId });
    triggerEffects({ sound: 'warn', toast: `Оффлайн: событие в очереди (${state.offlineQueue.length})` });
    renderTsd();
    return;
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${state.token}`
  };
  if (event === 'refresh' && state.lastEtag) {
    headers['If-None-Match'] = state.lastEtag;
  }

  const res = await fetch(`${API_1C}/form/event`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionId: state.screen.sessionId,
      formId: state.screen.formId,
      event,
      requestId,
      payload: { ...payload, values: { ...state.formValues } }
    })
  });

  if (res.status === 304) return;
  const data = await res.json();
  if (data.etag) state.lastEtag = data.etag;
  if (data.effects) triggerEffects(data.effects);

  if (data.action === 'exit_to_menu' || data.requireRestart) {
    state.screen = null;
    state.contextMenuOpen = false;
  } else {
    state.screen = data;
    state.contextMenuOpen = false;
    syncFormValuesFromScreen(data);
  }
  renderTsd();
  refreshAdminState();
}

function syncFormValuesFromScreen(screen) {
  state.formValues = {};
  const walk = (widgets) => {
    for (const w of widgets || []) {
      if (w.id && w.value !== undefined) state.formValues[w.id] = w.value;
      if (w.children) walk(w.children);
    }
  };
  walk(screen.widgets);
}

function renderTsd() {
  const root = document.getElementById('tsdScreen');
  const wifiBadge = state.wifiOnline
    ? `<span style="color:#4ade80;font-size:11px">● WiFi</span>`
    : `<span style="color:#f87171;font-size:11px">● OFF (${state.offlineQueue.length})</span>`;

  // 1. Экран авторизации
  if (!state.token) {
    root.innerHTML = `
      <div class="tsd-topbar"><div class="tsd-topbar-title">Mobile1C ТСД</div>${wifiBadge}</div>
      <div class="tsd-body" style="justify-content:center">
        <div class="tsd-banner">Войдите по логину/паролю или отсканируйте бейдж сотрудника.</div>
        <input id="tsdLogin" class="tsd-input" value="ivanov" placeholder="Логин" />
        <input id="tsdPass" class="tsd-input" type="password" value="1234" placeholder="Пароль / PIN" />
        <button id="tsdBtnLogin" class="tsd-cta primary">ВОЙТИ</button>
      </div>
    `;
    document.getElementById('tsdBtnLogin').addEventListener('click', () => {
      loginTsd({
        login: document.getElementById('tsdLogin').value,
        password: document.getElementById('tsdPass').value
      });
    });
    return;
  }

  // 2. Главное меню операций
  if (!state.screen) {
    root.innerHTML = `
      <div class="tsd-topbar">
        <div class="tsd-topbar-title">${state.user?.name || 'Меню'}</div>
        ${wifiBadge}
        <button class="tsd-icon-btn" id="tsdLogout" title="Выйти">⎋</button>
      </div>
      <div class="tsd-body">
        ${(state.operations || []).map((op) => `
          <button class="tsd-cta primary" style="background:${op.color || '#1b873f'};text-align:left;padding:14px 16px" data-start-op="${op.code}">
            <div>${op.name}</div>
            <div style="font-size:11px;font-weight:400;opacity:.9;margin-top:3px">${op.description || ''}</div>
          </button>
        `).join('')}
      </div>
    `;
    document.getElementById('tsdLogout').addEventListener('click', logoutTsd);
    root.querySelectorAll('[data-start-op]').forEach((btn) => {
      btn.addEventListener('click', () => startTsdOperation(btn.dataset.startOp));
    });
    return;
  }

  // 3. Рендеринг SDUI-формы
  const s = state.screen;
  const pinnedWidgets = [];
  const bodyWidgets = [];
  for (const w of s.widgets || []) {
    if (w.pinnedBottom) pinnedWidgets.push(w);
    else bodyWidgets.push(w);
  }

  root.innerHTML = `
    <div class="tsd-topbar">
      <button class="tsd-icon-btn" id="tsdBack">←</button>
      <div class="tsd-topbar-title">${s.title}</div>
      ${wifiBadge}
      ${(s.contextMenu?.length > 0) ? '<button class="tsd-icon-btn" id="tsdMenuBtn">⋮</button>' : ''}
    </div>
    ${state.contextMenuOpen ? `
      <div class="tsd-context-menu">
        ${s.contextMenu.map((m) => `<button data-ctx="${m.id}">${m.title}</button>`).join('')}
      </div>
    ` : ''}
    <div class="tsd-body" id="tsdBody"></div>
    ${pinnedWidgets.length > 0 ? '<div class="tsd-bottom" id="tsdBottom"></div>' : ''}
  `;

  document.getElementById('tsdBack').addEventListener('click', () => sendTsdEvent('back'));
  const menuBtn = document.getElementById('tsdMenuBtn');
  if (menuBtn) {
    menuBtn.addEventListener('click', () => {
      state.contextMenuOpen = !state.contextMenuOpen;
      renderTsd();
    });
  }
  root.querySelectorAll('[data-ctx]').forEach((b) => {
    b.addEventListener('click', () => sendTsdEvent('context_action', { actionId: b.dataset.ctx }));
  });

  const bodyEl = document.getElementById('tsdBody');
  bodyWidgets.forEach((w) => bodyEl.appendChild(createWidgetEl(w)));

  if (pinnedWidgets.length > 0) {
    const bottomEl = document.getElementById('tsdBottom');
    pinnedWidgets.forEach((w) => bottomEl.appendChild(createWidgetEl(w)));
  }
}

function createWidgetEl(w) {
  const wrap = document.createElement('div');
  wrap.style.width = '100%';

  if (w.type === 'banner') {
    wrap.innerHTML = `<div class="tsd-banner">${w.text || ''}</div>`;
  } else if (w.type === 'label') {
    const caption = w.caption && !w.hideCaption ? `<div style="font-size:12px;color:#667085;margin-bottom:2px">${w.caption}</div>` : '';
    const bg = w.bgColor ? `background:${w.bgColor};padding:10px 12px;border-radius:10px;color:#101828;` : '';
    const fw = w.bold ? 'font-weight:800;' : '';
    const fs = w.fontSize ? `font-size:${w.fontSize}px;` : 'font-size:15px;';
    wrap.innerHTML = `${caption}<div style="${bg}${fw}${fs}">${w.text || ''}</div>`;
  } else if (w.type === 'toggle_segmented') {
    wrap.innerHTML = `
      ${w.caption ? `<div style="font-size:12px;font-weight:700;margin-bottom:4px">${w.caption}</div>` : ''}
      <div class="tsd-toggle">
        ${(w.options || []).map((o) => `<button class="${state.formValues[w.id] === o.key ? 'active' : ''}" data-opt="${o.key}">${o.label}</button>`).join('')}
      </div>
    `;
    wrap.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        state.formValues[w.id] = b.dataset.opt;
        renderTsd();
      });
    });
  } else if (w.type === 'dropdown') {
    wrap.innerHTML = `
      ${w.caption ? `<div style="font-size:12px;font-weight:700;margin-bottom:4px">${w.caption}</div>` : ''}
      <select class="tsd-select">
        ${(w.items || []).map((it) => `<option value="${it.key}" ${state.formValues[w.id] === it.key ? 'selected' : ''}>${it.label}</option>`).join('')}
      </select>
    `;
    wrap.querySelector('select').addEventListener('change', (e) => {
      state.formValues[w.id] = e.target.value;
    });
  } else if (w.type === 'text_input') {
    wrap.innerHTML = `
      ${w.caption ? `<div style="font-size:12px;font-weight:700;margin-bottom:4px">${w.caption}</div>` : ''}
      <div class="inline-row">
        <input class="tsd-input" value="${state.formValues[w.id] || ''}" placeholder="${w.placeholder || ''}" />
        ${w.scanIcon ? '<button class="btn btn-primary" style="min-height:52px">OK</button>' : ''}
      </div>
    `;
    const inp = wrap.querySelector('input');
    inp.addEventListener('input', (e) => { state.formValues[w.id] = e.target.value; });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && w.actionId) sendTsdEvent('click', { actionId: w.actionId });
    });
    const okBtn = wrap.querySelector('button');
    if (okBtn) okBtn.addEventListener('click', () => sendTsdEvent('click', { actionId: w.actionId || 'manual_scan' }));
  } else if (w.type === 'number_stepper') {
    const val = Number(state.formValues[w.id] ?? w.value ?? 0);
    state.formValues[w.id] = val;
    wrap.innerHTML = `
      ${w.caption ? `<div style="font-size:12px;font-weight:700;margin-bottom:4px">${w.caption}</div>` : ''}
      <div class="tsd-stepper">
        <button data-step="-1">−</button>
        <input type="number" value="${val}" />
        <button data-step="1">+</button>
      </div>
    `;
    const inp = wrap.querySelector('input');
    inp.addEventListener('input', (e) => { state.formValues[w.id] = Number(e.target.value || 0); });
    wrap.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        const next = Math.max(w.min ?? 0, Number(state.formValues[w.id] || 0) + Number(b.dataset.step));
        state.formValues[w.id] = next;
        inp.value = next;
      });
    });
  } else if (w.type === 'dynamic_table') {
    const cols = w.columns || [];
    const leftFields = cols[0]?.fields || ['nomenclature', 'characteristic'];
    const rightFields = cols[1]?.fields || ['planLabel', 'factLabel'];
    wrap.innerHTML = (w.rows || []).length === 0
      ? '<div class="tsd-banner">Список пуст. Отсканируйте штрих-код товара.</div>'
      : (w.rows || []).map((r, idx) => `
        <div class="tsd-row ${r.status || ''}" style="margin-bottom:8px">
          <div class="tsd-row-main" data-row-idx="${idx}">
            <div class="tsd-row-left">
              <div class="tsd-row-title">${r[leftFields[0]] || ''}</div>
              <div class="tsd-row-sub">${r[leftFields[1]] || ''}</div>
            </div>
            <div class="tsd-row-right">
              <div>${r[rightFields[0]] || ''}</div>
              <div>${r[rightFields[1]] || ''}</div>
            </div>
          </div>
          ${w.swipeLeft ? `<button class="tsd-swipe-btn" style="background:${w.swipeLeft.bgColor};color:${w.swipeLeft.textColor}" data-swipe-idx="${idx}">${w.swipeLeft.title}</button>` : ''}
        </div>
      `).join('');

    wrap.querySelectorAll('[data-row-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const row = w.rows[Number(el.dataset.rowIdx)];
        if (w.onRowClick) sendTsdEvent('click', { actionId: w.onRowClick, selectedRow: row });
      });
    });
    wrap.querySelectorAll('[data-swipe-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const row = w.rows[Number(el.dataset.swipeIdx)];
        sendTsdEvent('swipe', { actionId: w.swipeLeft.actionId, selectedRow: row });
      });
    });
  } else if (w.type === 'group') {
    wrap.style.display = 'flex';
    wrap.style.gap = '8px';
    wrap.style.flexDirection = w.orientation === 'horizontal' ? 'row' : 'column';
    (w.children || []).forEach((ch) => wrap.appendChild(createWidgetEl(ch)));
  } else if (w.type === 'button') {
    wrap.innerHTML = `<button class="tsd-cta ${w.style || 'primary'}">${w.title}</button>`;
    wrap.querySelector('button').addEventListener('click', () => {
      sendTsdEvent('click', { actionId: w.actionId });
    });
  }

  return wrap;
}

// ============================================================================
// HARDWARE FEEDBACK (FLASH, BEEP, TOAST, TTS)
// ============================================================================
function triggerEffects(effects) {
  if (!effects) return;
  if (effects.flash) {
    const el = document.getElementById('tsdFlash');
    el.className = `tsd-flash ${effects.flash}`;
    setTimeout(() => { el.className = 'tsd-flash'; }, 260);
  }
  if (effects.sound) playBeep(effects.sound === 'error' ? 220 : 880, effects.sound === 'error' ? 220 : 90);
  if (effects.error) showToast(effects.error, true);
  else if (effects.toast) showToast(effects.toast, false);
  if (effects.tts && 'speechSynthesis' in window) {
    try {
      const u = new SpeechSynthesisUtterance(effects.tts);
      u.lang = 'ru-RU';
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }
}

function showToast(msg, isError = false) {
  const el = document.getElementById('tsdToast');
  el.textContent = msg;
  el.className = `tsd-toast${isError ? ' error' : ''}`;
  el.style.display = 'block';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = 'none'; }, 2800);
}

function playBeep(freq, durationMs) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); ctx.close(); }, durationMs);
  } catch (_) {}
}

init();
