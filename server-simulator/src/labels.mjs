/**
 * Унифицированный компилятор шаблонов этикеток (ZPL / TSPL / ESC-POS)
 * Решает проблему несовместимости разных производителей принтеров этикеток.
 */

export function compileLabel({ title, subtitle = '', barcode = '4607001234567', extra = '', format = 'ZPL' }) {
  const fmt = String(format || 'ZPL').toUpperCase();
  const safeTitle = sanitize(title);
  const safeSub = sanitize(subtitle);
  const safeExtra = sanitize(extra);
  const safeBarcode = sanitize(barcode);

  if (fmt === 'TSPL') {
    return [
      'SIZE 58 mm, 40 mm',
      'GAP 2 mm, 0 mm',
      'DIRECTION 1',
      'CLS',
      `TEXT 20,20,"3",0,1,1,"${safeTitle}"`,
      safeSub ? `TEXT 20,58,"2",0,1,1,"${safeSub}"` : '',
      `BARCODE 20,95,"128",70,1,0,2,2,"${safeBarcode}"`,
      safeExtra ? `TEXT 20,200,"2",0,1,1,"${safeExtra}"` : '',
      'PRINT 1,1'
    ].filter(Boolean).join('\n');
  }

  if (fmt === 'ESC-POS') {
    return [
      '[ESC @] (INIT)',
      '[ESC a 1] (ALIGN CENTER)',
      `[BOLD ON] ${safeTitle} [BOLD OFF]`,
      safeSub ? safeSub : '',
      `[GS k 73] BARCODE128: ${safeBarcode}`,
      safeExtra ? safeExtra : '',
      '[GS V 66 0] (CUT)'
    ].filter(Boolean).join('\n');
  }

  // Default: ZPL (Zebra Programming Language)
  return [
    '^XA',
    '^CI28',
    '^PW464',
    '^LL320',
    `^FO24,20^A0N,30,30^FD${safeTitle}^FS`,
    safeSub ? `^FO24,60^A0N,22,22^FD${safeSub}^FS` : '',
    `^FO24,100^BY2,3,80^BCN,80,Y,N,N^FD${safeBarcode}^FS`,
    safeExtra ? `^FO24,220^A0N,22,22^FD${safeExtra}^FS` : '',
    '^XZ'
  ].filter(Boolean).join('\n');
}

function sanitize(v) {
  return String(v || '').replace(/[\r\n"^]/g, ' ').trim().slice(0, 64);
}
