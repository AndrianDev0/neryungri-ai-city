'use strict';

window.cityApiUrl = path => window.CITY_CONFIG?.mode === 'local'
  ? window.CityLocalReports.url(path)
  : `${(window.CITY_CONFIG?.apiBase || '').replace(/\/$/, '')}${path}`;

window.cityOpenHostedApp = () => {
  if (window.CITY_CONFIG?.mode === 'local') return false;
  const base = window.CITY_CONFIG?.apiBase;
  if (!base) return false;
  const destination = new URL(base);
  if (destination.protocol !== 'https:' || destination.origin === window.location.origin) return false;
  window.location.replace(destination.origin + '/');
  return true;
};

window.cityFetch = async (path, options = {}) => {
  if (window.CITY_CONFIG?.mode === 'local') return window.cityLocalFetch(path, options);
  const request = async headers => {
    const controller=new AbortController();
    const abort=()=>controller.abort();
    if(options.signal?.aborted)abort();
    options.signal?.addEventListener('abort',abort,{once:true});
    // Allow the free hosting to wake up, but do not leave a form blocked forever.
    const timer=setTimeout(abort,75000);
    try {return await fetch(cityApiUrl(path),{...options,headers,signal:controller.signal});}
    finally {clearTimeout(timer);options.signal?.removeEventListener('abort',abort);}
  };
  const headers = new Headers(options.headers || {});
  const method = (options.method || 'GET').toUpperCase();
  const editing = !['GET', 'HEAD'].includes(method);
  if (typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  let token = null;
  try { if (editing) token = sessionStorage.getItem('city-write-token'); } catch { /* The owner can still enter the code for this request. */ }
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let response = await request(headers);
  if (response.status === 401 && editing) {
    try { sessionStorage.removeItem('city-write-token'); } catch { /* Storage is optional. */ }
    token = window.prompt('Для изменения данных введите код владельца. Просматривать обращения можно без кода.');
    if (token?.trim()) {
      headers.set('Authorization', `Bearer ${token.trim()}`);
      response = await request(headers);
      if (response.ok) {
        try { sessionStorage.setItem('city-write-token', token.trim()); } catch { /* The write succeeded without saving the code. */ }
      }
    }
  }
  return response;
};
