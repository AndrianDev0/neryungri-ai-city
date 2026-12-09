/* Standalone GitHub Pages storage. Each write gets the latest IndexedDB snapshot
   inside a read/write transaction, so two open tabs cannot overwrite one another. */
(() => {
  'use strict';
  const fields = ['text','address','lat','lon','category','created_at','status','priority','demo',
    'reference','problem_id','recurrence_of','resolved_at','repair_confirmed','resolution_note','priority_note',
    'assignee','due_date','bundle_id','source_text'];
  const importFields = fields.slice(0, 6);
  const localFields = ['address','lat','lon'];
  const editable = [...localFields,'assignee','due_date','status','priority','category','repair_confirmed','resolution_note','priority_note'];
  const urls = new Map();
  let dbPromise;
  let latest;
  const stamp = () => new Date().toISOString();
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), {status}); };
  const requireThat = (ok, message) => { if (!ok) fail(message); };

  function initial() {
    return {reports: structuredClone(window.CITY_SEED.reports), events: [], photos: [],
      nextReport: Math.max(0, ...window.CITY_SEED.reports.map(r => r.id)) + 1, nextPhoto: 1};
  }
  function database() {
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const open = indexedDB.open('neryungri-ai-city-reports', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('city');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    }).catch(error => { dbPromise = undefined; throw error; });
    return dbPromise;
  }
  async function access(write, operation) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('city', write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('city');
      const get = store.get('state');
      let state, result, failure;
      get.onsuccess = () => {
        try {
          state = get.result || initial();
          result = operation(state);
          if (write) store.put(state, 'state');
        } catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = () => { latest = state; resolve(result); };
      tx.onabort = tx.onerror = () => reject(failure || tx.error || new Error('Не удалось сохранить данные в браузере.'));
    });
  }
  function rows(state, dataset) {
    requireThat(['demo','user'].includes(dataset), 'Неизвестный набор обращений.');
    const selected = state.reports.filter(r => Boolean(r.demo) === (dataset === 'demo'));
    const counts = new Map();
    for (const r of selected) counts.set(r.problem_id, 1 + (counts.get(r.problem_id) || 0));
    return selected.map(r => serialize(r, counts.get(r.problem_id)))
      .sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  }
  function serialize(r, count) {
    const meta = window.CITY_SEED.meta;
    const ref = id => (r.demo ? 'Д-' : 'Н-') + String(id).padStart(3, '0');
    const ns = r.lat >= 56.668 ? 'Север' : r.lat < 56.655 ? 'Юг' : 'Центр';
    const ew = r.lon < 124.707 ? 'запад' : r.lon >= 124.723 ? 'восток' : 'середина';
    return {...r, reference:ref(r.id), problem_reference:ref(r.problem_id), problem_report_count:count,
      zone:r.lat == null ? 'Место не указано' : ns + ' / ' + ew, category_label:meta.categories[r.category],
      status_label:meta.statuses[r.status], priority_label:meta.priorities[r.priority]};
  }
  function report(state,id) {
    return state.reports.find(r => r.id === Number(id)) || fail('Обращение не найдено.',404);
  }
  const group = (state,r) => state.reports.filter(other => other.problem_id === r.problem_id);
  const linked = (state,r) => state.reports.some(other => other.recurrence_of === r.problem_id);
  function event(state,r,action,changes) {
    state.events.push({report_id:r.id, id:state.events.length+1, created_at:stamp(), action, changes});
  }
  function change(state,r,values,action) {
    const changes = {};
    for (const [k,v] of Object.entries(values)) if (r[k] !== v) {
      changes[k] = {before:r[k] ?? null, after:v};
      r[k] = v;
    }
    if (Object.keys(changes).length) event(state,r,action,changes);
  }
  function coord(p) {
    requireThat((p.lat == null) === (p.lon == null),'Укажите обе координаты.');
    if (p.lat != null) requireThat(Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
      p.lat >= 56.50 && p.lat <= 56.80 && p.lon >= 124.45 && p.lon <= 124.95,'Выберите точку в пределах Нерюнгри.');
  }
  function checkedDate(value) {
    if (!value) return stamp();
    let str = String(value).trim();
    requireThat(/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.test(str),'Проверьте дату обращения.');
    if (str.length === 10) str += 'T00:00:00';
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(str)) str += '+09:00';
    const ms = Date.parse(str);
    requireThat(Number.isFinite(ms) && ms <= Date.now()+300000,'Проверьте дату обращения.');
    return new Date(ms).toISOString();
  }
  function insert(state,p) {
    const text = String(p.text ?? '').trim(), address = String(p.address ?? '').trim();
    requireThat(text.length >= 5 && text.length <= 4000, 'Введите от 5 до 4000 символов.');
    requireThat(address.length <= 300, 'Сократите адрес до 300 символов.');
    coord(p);
    if (p.category) requireThat(Object.hasOwn(window.CITY_SEED.meta.categories,p.category),'Неизвестная тема.');
    const created = checkedDate(p.created_at);
    const analysis = window.CityLocalAnalysis.analyze(text);
    if (p.category) analysis.category_confirmed = true;
    const id = state.nextReport++;
    const r = {id, text,address, lat:p.lat ?? null, lon:p.lon ?? null, category:p.category || analysis.category,
      priority:analysis.priority,status:'new',created_at:created,demo:false,analysis,problem_id:id,recurrence_of:null,
      resolved_at:null,repair_confirmed:false,resolution_note:'',priority_note:'',assignee:'',due_date:null,bundle_id:null,source_text:''};
    state.reports.push(r);
    return r;
  }
  function patch(state,r,p) {
    requireThat(Object.keys(p).length && Object.keys(p).every(k => editable.includes(k)),'Проверьте поля карточки.');
    const meta = window.CITY_SEED.meta;
    for (const [k,allowed] of [['category',meta.categories],['priority',meta.priorities],['status',meta.statuses]])
      if (k in p) requireThat(Object.hasOwn(allowed,p[k]),'Проверьте тему, статус и приоритет.');
    for (const [k,max] of [['address',300],['assignee',150],['resolution_note',1000],['priority_note',500]])
      if (k in p) { requireThat(typeof p[k]==='string' && p[k].length<=max,'Слишком длинное или пустое значение.');p[k]=p[k].trim(); }
    if ('repair_confirmed' in p) requireThat(typeof p.repair_confirmed==='boolean','Проверьте подтверждение ремонта.');
    if (p.due_date != null) requireThat(/^\d{4}-\d\d-\d\d$/.test(p.due_date) && Number.isFinite(Date.parse(p.due_date)),'Проверьте плановый срок.');
    requireThat(('lat' in p) === ('lon' in p),'Укажите обе координаты.');
    coord(p);
    const status = p.status ?? r.status, confirmed = p.repair_confirmed ?? r.repair_confirmed;
    const note = p.resolution_note ?? r.resolution_note;
    if (linked(state,r) && (status !== 'resolved' || !confirmed)) fail('Сначала снимите связь с повторной поломкой.',409);
    if (p.category && p.category !== r.category && (linked(state,r) || r.recurrence_of)) fail('Сначала снимите связь повторной поломки.',409);
    requireThat(!confirmed || (status === 'resolved' && note.trim()),'Для подтверждения ремонта выберите «Решено» и опишите результат проверки.');
    if (status !== 'resolved') Object.assign(p,{resolved_at:null,repair_confirmed:false,resolution_note:''});
    else if (p.status && (r.status !== status || !r.resolved_at)) p.resolved_at = stamp();
    if (p.priority && r.priority !== p.priority && !p.priority_note) p.priority_note='Приоритет изменён вручную.';
    const shared = Object.fromEntries(Object.entries(p).filter(([k])=>!localFields.includes(k)));
    const members = group(state,r);
    for (const member of members) change(state,member,member.id===r.id ? p : shared,'Изменение карточки');
    return serialize(r,members.length);
  }
  function relation(state,r,p) {
    const target = report(state,report(state,p.target_id).problem_id);
    requireThat(r.demo===target.demo && r.category===target.category, 'Связывайте обращения одной темы из одного набора.');
    requireThat(r.problem_id!==target.id && group(state,r).length===1 && !r.recurrence_of && !linked(state,r),'У обращения уже есть связь.');
    if (p.kind==='recurrence') {
      requireThat(target.repair_confirmed && target.resolved_at && target.status==='resolved','Сначала подтвердите предыдущий ремонт.');
      requireThat(Date.parse(r.created_at)>Date.parse(target.resolved_at),'Новое обращение должно быть датировано позже ремонта.');
      change(state,r,{recurrence_of:target.id},'Связь: повтор после ремонта');
    } else {
      requireThat(p.kind==='duplicate' && target.status!=='resolved' && r.status!=='resolved','Дубли связываются до закрытия проблемы.');
      if (target.recurrence_of) requireThat(Date.parse(r.created_at)>Date.parse(report(state,target.recurrence_of).resolved_at),'Обращение получено до ремонта.');
      const rank=['normal','medium','high'];
      const priority=rank[Math.max(rank.indexOf(r.priority),rank.indexOf(target.priority))];
      change(state,r,{problem_id:target.id,status:target.status,recurrence_of:target.recurrence_of,assignee:target.assignee,due_date:target.due_date},'Связь: дубль');
      for (const member of group(state,target)) change(state,member,{priority,priority_note:'Сохранён наибольший приоритет связанных обращений.'},'Связь: дубль');
    }
    return {linked:true};
  }
  function removeRelation(state,r) {
    if (r.problem_id!==r.id) change(state,r,{problem_id:r.id,recurrence_of:null},'Связь снята');
    else if (r.recurrence_of) for (const member of group(state,r)) change(state,member,{recurrence_of:null},'Связь снята');
    else fail('Нет связи для снятия.');
    return {unlinked:true};
  }
  function similar(state,r) {
    const matches=[];
    if (r.lat!=null) for (const x of rows(state,r.demo?'demo':'user')) {
      if(x.id===r.id || x.category!==r.category || x.lat==null) continue;
      const rad=Math.PI/180;
      const distance=6371000*rad*Math.hypot(x.lat-r.lat,(x.lon-r.lon)*Math.cos(r.lat*rad));
      if(distance<120 && Math.abs(Date.parse(x.created_at)-Date.parse(r.created_at))<=604800000)
        matches.push({reference:x.reference,id:x.id,distance_m:Math.round(distance)});
    }
    return {matches};
  }
  function importCsv(state, source) {
    const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    requireThat(text.length <= 2000000, 'Слишком большой файл.');
    const separator = text.split('\n')[0].match(/[,;\t]/)?.[0] || ',';
    let quoted = false, cell = '', row = [], header, imported = 0;
    for (let i = 0; i <= text.length; i++) {
      const ch = text[i] ?? '\n';
      if (ch === '"') {
        if (quoted && text[i+1] === '"') { cell += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && (ch === separator || ch === '\n')) {
        row.push(cell.trim());
        cell = '';
        if (ch === separator) continue;
        const values = row;
        row = [];
        if (values.every(v => !v)) continue;
        if (!header) {
          header = values;
          requireThat(header.includes('text') && new Set(header).size === header.length, 'Проверьте заголовок CSV и столбец text.');
          continue;
        }
        requireThat(values.length === header.length, 'Число полей в строке отличается от заголовка.');
        requireThat(++imported <= 500, 'За один раз можно добавить до 500 обращений.');
        const item = Object.fromEntries(header.map((k,j) => [k,values[j]]));
        requireThat(!/^(true|1)$/i.test(item.demo || ''), 'Учебные обращения нельзя переносить в добавленные.');
        for (const key of ['lat','lon']) item[key] = item[key] ? Number(item[key]) : null;
        insert(state, item);
      } else cell += ch;
    }
    requireThat(!quoted && imported, 'Проверьте кавычки и наличие обращений в CSV.');
    return {imported};
  }

  function url(path) {
    const target = new URL(path, location.origin);
    if (target.pathname.startsWith('/api/photos/')) {
      const photo = latest?.photos.find(x => x.id === Number(target.pathname.split('/').pop()));
      if (!photo) return '';
      if (!urls.has(path)) urls.set(path, URL.createObjectURL(photo.blob));
      return urls.get(path);
    }
    const template = target.pathname === '/api/template.csv';
    const keys = template ? importFields : fields;
    const lines = [keys.join(';')];
    if (!template && latest) {
      for (const item of rows(latest,target.searchParams.get('dataset'))) {
        lines.push(keys.map(key => {
          let value = String(item[key] ?? '');
          if (/^\s*[=+@-]/.test(value)) value = "'" + value;
          return '"' + value.replaceAll('"','""') + '"';
        }).join(';'));
      }
    }
    if (urls.has(path)) URL.revokeObjectURL(urls.get(path));
    const blob = new Blob(['\uFEFF',lines.join('\r\n')], {type:'text/csv;charset=utf-8'});
    urls.set(path, URL.createObjectURL(blob));
    return urls.get(path);
  }

  async function compressPhoto(file) {
    requireThat(file.size <= 5*1024*1024 && ['image/jpeg','image/webp','image/png'].includes(file.type), 'Выберите JPEG, PNG или WebP до 5 МБ.');
    const image = await createImageBitmap(file).catch(() => fail('Не удалось прочитать изображение.'));
    try {
      requireThat(image.width * image.height <= 20000000, 'Снимок больше 20 мегапикселей.');
      const factor = Math.min(1,2400/Math.max(image.width,image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(image.width * factor));
      canvas.height = Math.max(1,Math.round(image.height * factor));
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.88));
      requireThat(blob, 'Выберите другой снимок.');
      return blob;
    } finally { image.close(); }
  }

  async function handle(target, options) {
    const path = target.pathname;
    const method = options.method || 'GET';
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : {};
    const photo = method === 'POST' && path.endsWith('/photos') ? await compressPhoto(options.body) : null;
    return access(method !== 'GET', state => {
      if (path === '/api/reports' && method === 'GET') return {reports:rows(state,target.searchParams.get('dataset') || 'demo')};
      if (path === '/api/reports' && method === 'POST') return serialize(insert(state,body),1);
      if (path === '/api/import') return importCsv(state,body.csv);
      if (path === '/api/reports/split') {
        const bundle = state.nextReport;
        const reports = body.parts.map((part,i) => {
          const r = insert(state,{...body,text:part.text,category:body.categories[i]});
          r.source_text = body.text;
          r.bundle_id = bundle;
          return serialize(r,1);
        });
        return {reports};
      }
      const [, , route, id, action, photoId] = path.split('/');
      const r = report(state,id);
      if (route === 'similar') return similar(state,r);
      if (action === 'relation') return method === 'DELETE' ? removeRelation(state,r) : relation(state,r,body);
      if (action === 'history') return {events:state.events.filter(x => x.report_id === r.id).reverse()};
      if (action === 'photos') {
        const photos = state.photos.filter(x => x.report_id === r.id);
        if (method === 'GET') return {photos:photos.map(({blob,...info}) => info)};
        if (method === 'DELETE') {
          const item = photos.find(x => x.id === Number(photoId));
          requireThat(item,'Фото не найдено.');
          state.photos.splice(state.photos.indexOf(item),1);
          const key = '/api/photos/' + item.id;
          if (urls.has(key)) URL.revokeObjectURL(urls.get(key));
          urls.delete(key);
          event(state,r,'Фото удалено',{photo:{before:item.id,after:null}});
          return {deleted:true};
        }
        const phase = target.searchParams.get('phase');
        requireThat(photo && ['before','after'].includes(phase) && photos.length < 12, 'Можно добавить до 12 снимков.');
        const item = {id:state.nextPhoto++,report_id:r.id,phase,created_at:stamp()};
        state.photos.push({...item,blob:photo});
        event(state,r,'Фото добавлено',{photo:{before:null,after:item.id}});
        return item;
      }
      if (method === 'PATCH') return patch(state,r,body);
      fail('Неизвестный запрос.',404);
    });
  }
  window.CityLocalReports = {handle, url, list:dataset => access(false,state => rows(state,dataset))};
})();
