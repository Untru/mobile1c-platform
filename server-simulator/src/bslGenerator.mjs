/**
 * Генератор BSL-кода общего модуля МП_ОтладкаОпераций
 * для пошаговой отладки операций в Конфигураторе 1С:Предприятие 8.3.
 */

export function generateBslDebugModule(operation) {
  const lines = [
    '// ============================================================================',
    `// Автоматически сгенерировано конструктором Mobile1C Platform`,
    `// Операция: ${operation.name} (Код: ${operation.code}, Версия: ${operation.version || 1})`,
    '// Вставьте этот код в общий модуль МП_ОтладкаОпераций в Конфигураторе 1С.',
    '// ============================================================================',
    '',
    'Процедура ВыполнитьОбработчикОтладки(КодОперации, ИмяОбработчика, Контекст) Экспорт',
    '\tИсполнитель = Контекст.Исполнитель;',
    '\tСессия = Контекст.Параметры;',
    '\tВыбраннаяСтрока = Контекст.ВыбраннаяСтрока;',
    '\tСканДанные = Контекст.СканДанные;',
    ''
  ];

  const handlers = [];
  handlers.push({
    name: 'ПередНачаломОперации',
    code: operation.beforeStartBsl || `Сессия.Вставить("Склад", Исполнитель.СкладПоУмолчанию);\nКонтекст.СледующаяФорма = "${operation.startForm}";`
  });

  for (const form of operation.forms || []) {
    handlers.push({
      name: `${form.id}_ПриОткрытии`,
      code: form.onOpenBsl || `// Инициализация формы "${form.title}"`
    });
    handlers.push({
      name: `${form.id}_ПриСканировании`,
      code: form.onScanBsl || `// Обработка СканДанные на форме "${form.title}"\nЕсли Не ЗначениеЗаполнено(СканДанные) Тогда\n\tКонтекст.Ошибка = "Пустой штрих-код";\nКонецЕсли;`
    });
    for (const w of form.widgets || []) {
      if (w.actionId) {
        handlers.push({
          name: `${form.id}_${w.actionId}`,
          code: w.handlerBsl || `// Обработчик действия "${w.actionId}" (${w.title || w.id})`
        });
      }
      if (w.swipeLeft?.actionId) {
        handlers.push({
          name: `${form.id}_${w.swipeLeft.actionId}`,
          code: w.swipeLeft.handlerBsl || `// Обработчик свайпа влево "${w.swipeLeft.title}"\n// Доступна переменная ВыбраннаяСтрока`
        });
      }
    }
  }

  handlers.forEach((h, idx) => {
    const kw = idx === 0 ? 'Если' : 'ИначеЕсли';
    lines.push(`\t${kw} ИмяОбработчика = "${h.name}" Тогда`);
    lines.push('\t\t// <-- Поставьте точку останова здесь');
    for (const codeLine of h.code.split('\n')) {
      lines.push(`\t\t${codeLine}`);
    }
  });

  if (handlers.length > 0) {
    lines.push('\tКонецЕсли;');
  }
  lines.push('КонецПроцедуры');
  return lines.join('\n');
}
