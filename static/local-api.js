'use strict';

window.cityLocalFetch = async (path, options = {}) => {
  const url = new URL(path, location.origin);
  const dataset = url.searchParams.get('dataset') || 'demo';
  try {
    options.signal?.throwIfAborted();
    switch (url.pathname) {
      case '/api/meta': {
        const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
        return Response.json({...window.CITY_SEED.meta, today});
      }
      case '/api/map-config':
        return Response.json({provider: 'yandex', api_key: window.CITY_CONFIG.mapKey});
      case '/api/health':
        return Response.json({status: 'ok'});
      case '/api/analyze':
        return Response.json(window.CityLocalAnalysis.analyze(JSON.parse(options.body).text));
      case '/api/analytics': {
        const rows = await window.CityLocalReports.list(dataset);
        return Response.json(window.CityLocalAnalysis.analytics(rows));
      }
      default:
        return Response.json(await window.CityLocalReports.handle(url, options));
    }
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    const message = error.status ? error.message : 'Проверьте доступ к хранилищу браузера и свободное место.';
    return Response.json({detail: message}, {status: error.status || 500});
  }
};
