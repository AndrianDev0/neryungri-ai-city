'use strict';

window.CityLocalAnalysis = (() => {
  let indices;

  function scoresFor(text) {
    const model = window.CITY_MODEL;
    if (!indices) indices = new Map(model.terms.map((term, i) => [term, i]));
    const counts = new Map();
    for (const word of text.split(/\s+/u).filter(Boolean)) {
      const padded = Array.from(' ' + word + ' ');
      for (let size = 3; size <= 5; size++) {
        const last = Math.max(0, padded.length - size);
        for (let start = 0; start <= last; start++) {
          const index = indices.get(padded.slice(start, start + size).join(''));
          if (index !== undefined) counts.set(index, (counts.get(index) || 0) + 1);
        }
        if (padded.length <= size) break;
      }
    }
    let squaredNorm = 0;
    counts.forEach((count, i) => {
      const weight = (1 + Math.log(count)) * model.idf[i];
      counts.set(i, weight);
      squaredNorm += weight * weight;
    });
    const norm = Math.sqrt(squaredNorm) || 1;
    const logits = model.weights.map((row, i) => {
      let sum = model.intercept[i];
      counts.forEach((weight, j) => { sum += row[j] * weight / norm; });
      return sum;
    });
    const max = Math.max(...logits);
    const exponentials = logits.map(score => Math.exp(score - max));
    const total = exponentials.reduce((sum, value) => sum + value, 0);
    return model.classes.map((category, i) => ({category, probability: exponentials[i] / total}))
      .sort((a, b) => b.probability - a.probability);
  }

  // JavaScript's \b and \w do not recognise Cyrillic; use Unicode letter classes.
  const clauseBreak = /[.!?;\n]+|(?<![\p{L}\p{N}_])(?:но|а)(?![\p{L}\p{N}_])|\s+и\s+(?=переполн|не\s+работ|открыт|провод|фонар|люк)/u;
  const repaired = /(?<!не\s)(?:уже\s+)?(?:закрыли|закрыт[\p{L}\p{N}_]*|устранили|устранен[\p{L}\p{N}_]*|починили|исправили|убрали)|проблема\s+решена/u;
  const hazards = [
    /открыт[\p{L}\p{N}_]*\s+люк|люк[\p{L}\p{N}_]*\s+открыт/u,
    /провод[^.!?\n]{0,30}(земл|оборван)|оборван[\p{L}\p{N}_]*\s+(?:электрическ[\p{L}\p{N}_]*\s+)?провод/u,
    /искрит|сосульк|угроз[^.!?\n]{0,15}жизн/u,
    /провал[^.!?\n]{0,20}(дорог|асфальт)|(дорог|асфальт)[^.!?\n]{0,20}провал/u
  ];

  function analyze(input) {
    if (typeof input !== 'string' || Array.from(input.trim()).length < 5 || Array.from(input).length > 4000) {
      throw new Error('Опишите проблему текстом от 5 до 4000 символов.');
    }
    const text = input.trim().toLowerCase().replace(/ё/g, 'е');
    const [first, second] = scoresFor(text);
    const uncertain = first.probability < .32 || first.probability - second.probability < .07;
    const category = uncertain ? 'other' : first.category;
    const clauses = text.split(clauseBreak).map(part => part.trim());
    const active = clauses.filter(part => !repaired.test(part)).join('. ')
      .replace(/(?<![\p{L}\p{N}_])не\s+искрит(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])люк\s+не\s+открыт[\p{L}\p{N}_]*/gu, '');
    let priority = 'normal';
    const reasons = [];
    if (hazards.some(pattern => pattern.test(active))) {
      priority = 'high';
      reasons.push('В тексте есть признаки возможной опасности. Приоритет должен подтвердить специалист.');
    } else if (/не\s+пройти|не\s+проехать|затоп|переполн|переход|недел|скольз|гололед/u.test(active)) {
      priority = 'medium';
      reasons.push('По описанию проблема может требовать скорого решения. Уточните, насколько она срочная.');
    } else {
      reasons.push('По описанию сайт не заметил признаков опасности. Чтобы убедиться, что место безопасно, нужна проверка.');
    }
    if (clauses.some(part => repaired.test(part))) {
      reasons.push('В сообщении сказано, что проблему уже решили. Проверьте результат, прежде чем менять статус.');
    }
    const labels = window.CITY_MODEL.labels;
    const suggestions = new Map();
    for (const part of clauses) {
      if (part.length < 5 || repaired.test(part)) continue;
      const best = part === text ? first : scoresFor(part)[0];
      if (best.category === 'other' || best.probability < .40 || suggestions.has(best.category)) continue;
      suggestions.set(best.category, {category: best.category, label: labels[best.category],
        text: part[0].toUpperCase() + part.slice(1)});
    }
    return {category, category_label: labels[category], priority, review_required: uncertain || suggestions.size > 1,
      suggestions: suggestions.size > 1 ? Array.from(suggestions.values()) : [], reasons,
      method: 'TF-IDF + логистическая регрессия',
      training_source: 'Учебные примеры; качество на реальных обращениях не измерено'};
  }

  // Day numbers in Neryungri (UTC+9), independent of the visitor's time zone.
  const dayMs = 86400000;
  const localDay = ms => Math.floor((ms + 9 * 3600000) / dayMs);
  const isoDay = number => new Date(number * dayMs).toISOString().slice(0, 10);
  const countOf = (map, key) => map.get(key) || 0;
  const increment = (map, key) => map.set(key, countOf(map, key) + 1);
  function roundEven(value, digits) {
    const scale = 10 ** digits, scaled = value * scale, whole = Math.floor(scaled);
    return (scaled - whole === .5 ? whole + whole % 2 : Math.round(scaled)) / scale;
  }

  function evaluate(daily, today, coverage, completed) {
    if (coverage < 56 || completed < 60) return {available: false,
      note: 'Для проверки точности нужны 56 дней полной истории и не менее 60 обращений. Если за день нет записей, сайт считает, что обращений было ноль. Если часть обращений пропущена, расчёт будет неточным.'};
    function sum(start, end) {
      let total = 0;
      for (let day = start; day < end; day++) total += countOf(daily, day);
      return total;
    }
    const windows = [];
    for (let start = today - 28; start < today; start += 7) {
      windows.push({start: isoDay(start), end: isoDay(start + 6), expected: sum(start - 28, start) / 4,
        previous_week: sum(start - 7, start), actual: sum(start, start + 7)});
    }
    const error = key => roundEven(windows.reduce((total, w) => total + Math.abs(w[key] - w.actual), 0) / 4, 2);
    return {available: true, windows, mae: error('expected'), previous_week_mae: error('previous_week'),
      note: 'Сравниваем прогноз с числом обращений за четыре завершённые недели, включая дубли. Для каждой недели расчёт использует только более ранние данные. Если за день нет записей, сайт считает, что обращений было ноль. Если часть обращений пропущена, расчёт будет неточным. Точность на будущих обращениях пока не проверена.'};
  }

  function analytics(reports) {
    const today = localDay(Date.now()), currentDate = isoDay(today);
    const daily = new Map(), categories = new Map(), recentCategories = new Map(), recentZones = new Map();
    const zones = new Set(), sectors = new Map(), groupSizes = new Map();
    let earliest = today, completed = 0, roots = 0, open = 0, overdue = 0, repeated = 0;
    for (const report of reports) {
      const day = localDay(Date.parse(report.created_at));
      increment(daily, day);
      increment(categories, report.category);
      increment(groupSizes, report.problem_id);
      zones.add(report.zone);
      if (day >= today || !Number.isFinite(day)) continue;
      completed++;
      earliest = Math.min(earliest, day);
      if (day >= today - 28) {
        increment(recentCategories, report.category);
        increment(recentZones, report.zone);
      }
    }
    for (const r of reports) {
      if (r.id !== r.problem_id) continue;
      roots++;
      if (!sectors.has(r.zone)) sectors.set(r.zone, {zone:r.zone, problems:0, reports:0, recurrences:0, open:0});
      const sector = sectors.get(r.zone);
      sector.problems++;
      sector.reports += groupSizes.get(r.id);
      if (r.recurrence_of != null) { repeated++; sector.recurrences++; }
      if (r.status !== 'resolved') {
        open++; sector.open++;
        if (r.due_date && r.due_date < currentDate) overdue++;
      }
    }
    const days = Array.from({length:14}, (_, i) => {
      const day = today - 13 + i;
      return {date:isoDay(day), count:countOf(daily, day)};
    });
    const coverage = today - earliest;
    const available = coverage >= 28 && completed >= 30;
    const evaluation = evaluate(daily, today, coverage, completed);
    const labels = Object.entries(window.CITY_MODEL.labels);
    return {days, coverage_days:coverage, problems:roots, open_problems:open, overdue_problems:overdue,
      duplicate_reports:reports.length - roots, recurrences:repeated,
      sectors:Array.from(sectors.keys()).sort().map(key => sectors.get(key)),
      forecasts:available ? labels.map(([category, label]) => ({category, label, expected:roundEven(countOf(recentCategories, category) / 4, 1)})) : [],
      sector_forecasts:available ? Array.from(zones).sort().map(zone => ({zone, expected:roundEven(countOf(recentZones, zone) / 4, 1)})) : [],
      evaluation, categories:labels.map(([category, label]) => ({category, label, count:countOf(categories, category)})),
      forecast_method:'Среднее число обращений за четыре недели',
      forecast_note:'Расчёт использует 28 завершённых дней и не оценивает вероятность аварии. ' +
        (evaluation.available ? 'Ошибка на прошлых данных показана ниже. Точность на будущих обращениях пока не проверена.' : 'Для проверки точности пока недостаточно истории.')};
  }
  return {analyze, analytics};
})();
