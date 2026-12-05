const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Run application functions without browser wiring; these are state tests, not visual checks.
const source = fs.readFileSync(path.join(__dirname, '../static/app.js'), 'utf8')
  .split("document.addEventListener('click',event=>{")[0];

function harness() {
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {
      value: '', textContent: '', innerHTML: '', hidden: false, open: true,
      dataset: {}, reportValidity: () => true,
      disabled:false,isConnected:true,querySelectorAll:()=>[],
      setAttribute() {},removeAttribute() {},close(){this.open=false;},
    });
    return nodes.get(selector);
  };
  const context = vm.createContext({
    document: {querySelector: node, querySelectorAll: () => []},
    window: {}, setTimeout, clearTimeout,
    mapReports: reports => reports, splitSuggestions: () => {},
  });
  vm.runInContext(source, context);
  vm.runInContext(`state.meta={today:'2026-10-18',priorities:{normal:'Обычный'}};`, context);
  return {node, context, run: code => vm.runInContext(code, context)};
}

function deferredApi(h) {
  let resolve, reject;
  h.context.pendingApi = () => new Promise((yes, no) => { resolve = yes; reject = no; });
  h.run('api=pendingApi');
  return {resolve: value => resolve(value), reject: error => reject(error)};
}

const analysis = {category:'lighting',category_label:'Освещение',priority:'normal',reasons:[],review_required:false};

test('active filters stay named when collapsed and clear-all tracks the search', () => {
  const h=harness(), field=h.node('#category-filter');
  field.value='lighting';field.selectedOptions=[{textContent:'Освещение'}];
  h.run('updateFilterCount()');
  assert.match(h.node('#active-filters').innerHTML,/Убрать фильтр: Освещение/);
  field.value='';h.node('#search').value='фонарь';
  h.run('updateFilterCount()');
  assert.equal(h.node('#active-filters').hidden,true);
  assert.equal(h.node('#reset-filters').disabled,false);
  h.run('resetFilters(false)');
  assert.equal(h.node('#reset-filters').disabled,true);
});

test('500 reports render in batches while filtering searches all records', () => {
  const h=harness();
  h.run(`state.loading=false;state.reports=Array.from({length:500},(_,id)=>({
    id,reference:'R'+id,text:'report '+id,created_at:'2026-10-10',lat:null,priority:'normal'
  }));renderReports();`);
  const rows=()=> (h.node('#report-list').innerHTML.match(/data-report="/g)||[]).length;
  assert.equal(rows(),30);
  assert.equal(h.node('#registry-list').innerHTML,'');
  h.run('listLimit+=30;renderReports()');
  assert.equal(rows(),60);
  h.node('#search').value='R499';
  h.run('renderReports()');
  assert.equal(rows(),1);
  assert.match(h.node('#report-list').innerHTML,/R499/);
});

test('mobile start offers a map without requesting the SDK', async () => {
  const h=harness();
  h.context.window.matchMedia=()=>({matches:true});
  h.node('#map-view').classList={add(){}};
  await h.run('initMap()');
  assert.match(h.node('#map-notice').innerHTML,/Загрузить карту/);
});

test('a late analysis does not replace a changed report or manual category', async () => {
  for (const field of ['#new-text', '#new-category']) {
    const h = harness(), api = deferredApi(h);
    h.node('#new-text').value = 'Не работает фонарь';
    const pending = h.run('analyzeText()');
    h.node(field).value = field === '#new-text' ? 'На дороге большая яма' : 'roads';
    api.resolve(analysis);
    await pending;
    assert.notEqual(h.node('#new-category').value, 'lighting');
    assert.equal(h.node('#analysis-result').innerHTML, '');
    assert.equal(h.node('#analyze-button').disabled, false);
  }
});

test('closing the form ignores late analysis, while a current result is shown', async () => {
  for (const open of [false, true]) {
    const h = harness(), api = deferredApi(h);
    h.node('#new-text').value = 'Не работает фонарь';
    const pending = h.run('analyzeText()');
    h.node('#new-dialog').open = open;
    api.resolve(analysis);
    await pending;
    assert.equal(h.node('#new-category').value, open ? 'lighting' : '');
  }
});

test('loading a dataset removes old counts and markers and exposes a failed load', async () => {
  const h = harness(), api = deferredApi(h);
  let removed = 0;
  h.context.mapStub = {removeChild: () => removed++};
  h.run(`state.view='analytics';state.reports=[{id:1}];cityMap=mapStub;state.markers.set(1,{entity:{}});`);
  const pending = h.run('loadReports()');
  assert.equal(removed, 1);
  assert.equal(h.run('state.reports.length'), 0);
  assert.equal(h.node('#stat-total').textContent, '…');
  assert.match(h.node('#analytics-content').innerHTML, /Загружаем/);
  api.reject(new Error('Offline'));
  await pending;
  assert.equal(h.run('state.failed'), true);
  assert.match(h.node('#analytics-content').innerHTML, /Не удалось загрузить данные/);
});

test('analytics waits for reports instead of combining datasets', async () => {
  const h = harness();
  h.context.unexpectedApi = () => assert.fail('analytics fetched while reports were unavailable');
  h.run('api=unexpectedApi');
  await h.run('loadAnalytics()');
  assert.match(h.node('#analytics-content').innerHTML, /Загружаем/);
  h.run('state.loading=false;state.failed=true');
  await h.run('loadAnalytics()');
  assert.match(h.node('#analytics-content').innerHTML, /Не удалось загрузить данные/);
});

test('saving one card does not close another card opened while waiting', async () => {
  const h = harness(), api = deferredApi(h);
  const field = {disabled:false,isConnected:true,dataset:{}};
  const submittedForm = {querySelectorAll: () => [field]};
  h.node('#report-dialog').querySelectorAll=()=>[field];
  const drafts = new Map([[1,{status:'in_progress'}]]);
  let closed = false;
  h.node('#report-dialog').close = () => { closed = true; };
  h.context.detailDrafts = drafts;
  h.context.rememberDetail = () => {};
  h.context.eventStub = {preventDefault() {}, currentTarget:submittedForm};
  h.run('loadReports=async()=>{};showToast=()=>{}');
  const pending = h.run('saveDetail(eventStub,1)');
  assert.equal(field.disabled, true);
  // A new form for another card is now in the document.
  assert.notEqual(h.node('#detail-form'), submittedForm);
  api.resolve({id:1,status:'in_progress'});
  await pending;
  assert.equal(closed, false);
  assert.equal(field.disabled, false);
  assert.equal(drafts.has(1), false);
});

test('new report sends once, freezes fields and restores them after a failure', async () => {
  const h=harness(), api=deferredApi(h);
  h.context.eventStub={preventDefault(){}};
  h.node('#new-text').value='Не работает фонарь';
  const controls=[h.node('#new-text'),h.node('#save-report')];
  h.node('#new-dialog').querySelectorAll=()=>controls;
  const pending=h.run('saveNew(eventStub)');
  assert.equal(controls[0].disabled,true);
  assert.equal(h.node('#new-dialog').dataset.saving,'true');
  await h.run('saveNew(eventStub)');
  // If a second request were sent, the first promise would never settle.
  api.reject(new Error('Offline'));
  await pending;
  assert.equal(h.node('#new-dialog').open,true);
  assert.equal(h.node('#new-text').value,'Не работает фонарь');
  assert.equal(h.node('#new-error').textContent,'Offline');
  assert.equal(controls[0].disabled,false);
  assert.equal(h.node('#save-report').disabled,false);
  assert.equal(h.node('#new-dialog').dataset.saving,undefined);
});

test('dialog lock preserves intentionally disabled fields and releases finished analysis', () => {
  const h=harness();
  const button=h.node('#analyze-button'),field=h.node('#new-text');
  field.disabled=true;
  h.node('#new-dialog').querySelectorAll=()=>[button,field];
  h.run("busy($('#analyze-button'),true,'Анализ…');var unlock=lockDialog($('#new-dialog'));");
  h.run("busy($('#analyze-button'),false);unlock();");
  assert.equal(button.disabled,false);
  assert.equal(field.disabled,true);
});

test('saving invalidates analysis so it cannot change the submitted category', async () => {
  const h=harness();
  let analyzeResolve,saveResolve;
  h.context.pendingApi=path=>new Promise(resolve=>{if(path==='/api/analyze')analyzeResolve=resolve;else saveResolve=resolve;});
  h.run('api=pendingApi;switchDataset=()=>{};showToast=()=>{}');
  h.node('#new-text').value='Не работает фонарь';
  h.context.eventStub={preventDefault(){}};
  const analysisPending=h.run('analyzeText()');
  const savePending=h.run('saveNew(eventStub)');
  analyzeResolve(analysis);await analysisPending;
  assert.equal(h.node('#new-category').value,'');
  saveResolve({reference:'Н-019'});await savePending;
  assert.equal(h.node('#new-dialog').open,false);
});

test('location picker opens at city center when only one coordinate is filled', async () => {
  const h = harness();
  h.context.window.addEventListener = () => {};
  h.node('#location-dialog').showModal = () => {};
  const locations = [];
  h.context.CityMaps = {
    ready: async () => {},
    create: () => ({onClick() {},setLocation: value => locations.push(value)}),
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../static/workflow.js'), 'utf8'),h.context);
  for (const values of [{lat:56.66,lon:null},{lat:null,lon:124.71}]) {
    h.context.coordinates = values;
    h.run('detailValues=()=>coordinates');
    await h.run('openEditLocation()');
    assert.deepEqual(Array.from(locations.at(-1).center),[124.715,56.662]);
    assert.equal(h.node('#edit-map-error').hidden, true);
  }
});
