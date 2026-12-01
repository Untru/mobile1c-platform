/**
 * GS1-128 / DataMatrix («Честный ЗНАК») & Standard Barcode Parser
 * Поддерживает EAN-13, Code128, QR, ячейки (CELL-*), бейджи (BADGE:*) и коды маркировки GS1 DataMatrix.
 */

export function parseBarcode(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) {
    return { valid: false, type: 'empty', raw };
  }

  if (raw.startsWith('BADGE:')) {
    return { valid: true, type: 'badge', raw, badgeCode: raw };
  }

  if (raw.startsWith('CELL-') || /^[A-Z]-\d{2}-\d{2}$/i.test(raw)) {
    return { valid: true, type: 'cell', raw, cellCode: raw.toUpperCase() };
  }

  if (raw.startsWith('EPC:') || /^[0-9A-F]{24}$/i.test(raw)) {
    return { valid: true, type: 'rfid', raw, epc: raw.replace(/^EPC:/i, '').toUpperCase() };
  }

  // GS1 DataMatrix («Честный ЗНАК»): 01<14-digit GTIN>21<serial>\u001d91... или (01)...(21)...
  const gs1Parenthesized = raw.match(/^\(01\)(\d{14})\(21\)([^\(]+)/);
  if (gs1Parenthesized) {
    const gtin = gs1Parenthesized[1];
    const serial = gs1Parenthesized[2];
    const expiryMatch = raw.match(/\(17\)(\d{6})/);
    const batchMatch = raw.match(/\(10\)([^\(]+)/);
    return {
      valid: true,
      type: 'datamatrix_kiz',
      raw,
      gtin,
      ean13: gtin.startsWith('0') ? gtin.slice(1) : gtin,
      serial,
      expiryDate: expiryMatch ? formatGs1Date(expiryMatch[1]) : null,
      batch: batchMatch ? batchMatch[1] : null
    };
  }

  const gs1Raw = raw.match(/^01(\d{14})21([^\u001d]{4,20})/);
  if (gs1Raw) {
    const gtin = gs1Raw[1];
    const serial = gs1Raw[2];
    return {
      valid: true,
      type: 'datamatrix_kiz',
      raw,
      gtin,
      ean13: gtin.startsWith('0') ? gtin.slice(1) : gtin,
      serial,
      expiryDate: null,
      batch: null
    };
  }

  // EAN-13 / EAN-8
  if (/^\d{8}$|^\d{13}$/.test(raw)) {
    return { valid: true, type: 'ean', raw, ean13: raw };
  }

  return { valid: true, type: 'code128', raw, ean13: raw };
}

function formatGs1Date(yymmdd) {
  const yy = yymmdd.slice(0, 2);
  const mm = yymmdd.slice(2, 4);
  const dd = yymmdd.slice(4, 6);
  return `20${yy}-${mm}-${dd}`;
}
