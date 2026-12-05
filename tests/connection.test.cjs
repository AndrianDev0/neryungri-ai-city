const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../static/connection.js'), 'utf8');

function client(statuses = [200]) {
  const calls = [];
  const context = {
    Headers, URL, AbortController, setTimeout, clearTimeout,
    CITY_CONFIG: {apiBase: 'https://city.example'},
    sessionStorage: {getItem: () => 'owner-code', removeItem() {}, setItem() {}},
    prompt: () => 'replacement-code',
    fetch: async (url, options) => {
      calls.push({url, headers: new Headers(options.headers)});
      const status = statuses.shift() || 200;
      return {status, ok: status === 200};
    },
  };
  context.window = context;
  vm.runInNewContext(source, context);
  return {request: context.cityFetch, calls, context};
}

test('public reads remain simple CORS requests even after owner login', async () => {
  const {request, calls} = client();
  await request('/api/meta');
  assert.equal(calls[0].url, 'https://city.example/api/meta');
  assert.equal(calls[0].headers.has('Content-Type'), false);
  assert.equal(calls[0].headers.has('Authorization'), false);
});

test('a stalled request is aborted and never retried automatically', async () => {
  const {request,context}=client();
  let abortTimer,attempts=0;
  context.setTimeout=callback=>{abortTimer=callback;return 1;};
  context.clearTimeout=()=>{};
  context.fetch=(url,options)=>{attempts++;return new Promise((resolve,reject)=>{
    options.signal.addEventListener('abort',()=>reject(new Error('Timed out')));
  });};
  const pending=request('/api/reports',{method:'POST',body:'{}'});
  abortTimer();
  await assert.rejects(pending,/Timed out/);
  assert.equal(attempts,1);
});

test('writes keep JSON and owner authentication, including retry', async () => {
  const {request, calls} = client([401, 200]);
  await request('/api/reports', {method: 'POST', body: '{"text":"test"}'});
  assert.equal(calls[0].headers.get('Content-Type'), 'application/json');
  assert.equal(calls[0].headers.get('Authorization'), 'Bearer owner-code');
  assert.equal(calls[1].headers.get('Authorization'), 'Bearer replacement-code');
});

test('blocked Pages startup can open the same app at its configured server', () => {
  const {context} = client();
  let destination;
  context.location = {origin: 'https://owner.github.io', replace: url => { destination = url; }};
  assert.equal(context.cityOpenHostedApp(), true);
  assert.equal(destination, 'https://city.example/');
});

test('direct server and local app never enter a redirect loop', () => {
  const {context} = client();
  context.location = {origin: 'https://city.example', replace: () => assert.fail('unexpected redirect')};
  assert.equal(context.cityOpenHostedApp(), false);
  context.CITY_CONFIG.apiBase = '';
  assert.equal(context.cityOpenHostedApp(), false);
});

test('blocked session storage does not prevent an authenticated write', async () => {
  const {request, calls, context} = client([401, 200]);
  context.sessionStorage = {
    getItem() { throw new Error('Storage blocked'); },
    removeItem() { throw new Error('Storage blocked'); },
    setItem() { throw new Error('Storage blocked'); },
  };
  const response = await request('/api/reports', {method: 'POST', body: '{"text":"test"}'});
  assert.equal(response.ok, true);
  assert.equal(calls[0].headers.has('Authorization'), false);
  assert.equal(calls[1].headers.get('Authorization'), 'Bearer replacement-code');
});
