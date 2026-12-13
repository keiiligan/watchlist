/* TMDB client: resolves titles, posters and live Philippine streaming providers. Caches 7 days. */
(function (root) {
  'use strict';
  var WL = (root.WL = root.WL || {});
  var L = WL.normalize ? WL : (typeof require !== 'undefined' ? require('./logic.js') : WL);

  var BASE = 'https://api.themoviedb.org/3';
  var IMG = 'https://image.tmdb.org/t/p/';
  var CACHE_KEY = 'wl.cache.v1';
  var TTL = 7 * 864e5;
  var MAX_INFLIGHT = 4;

  function yearOf(r) {
    var d = r.release_date || r.first_air_date || '';
    var y = parseInt(d.slice(0, 4), 10);
    return isNaN(y) ? null : y;
  }

  function bestMatch(results, q) {
    var want = L.normalize(q.title);
    var best = null, bestScore = -1;
    (results || []).forEach(function (r) {
      var y = yearOf(r);
      if (y == null || Math.abs(y - q.year) > 1) return;
      var names = [r.title, r.original_title, r.name, r.original_name].filter(Boolean).map(L.normalize);
      var exact = names.indexOf(want) !== -1;
      var close = !exact && want.length >= 4 && names.some(function (n) {
        return n.length >= 4 && (n.indexOf(want) === 0 || want.indexOf(n) === 0);
      });
      if (!exact && !close) return;
      var score = (exact ? 4 : 1) + (y === q.year ? 2 : 0) + Math.min(1, (r.popularity || 0) / 1000);
      if (score > bestScore) { best = r; bestScore = score; }
    });
    return best;
  }

  function mapServices(flatrate) {
    var out = [];
    (flatrate || []).forEach(function (p) {
      var n = String(p.provider_name || '').toLowerCase();
      var s = n.indexOf('netflix') !== -1 ? 'netflix'
        : n.indexOf('disney') !== -1 ? 'disney'
        : (n.indexOf('hbo') !== -1 || n === 'max') ? 'hbo' : null;
      if (s && out.indexOf(s) === -1) out.push(s);
    });
    return out;
  }

  function createTmdb(opts) {
    var key = opts.key;
    var fetchFn = opts.fetchFn || (root.fetch && root.fetch.bind(root));
    var store = opts.store;
    var now = opts.now || Date.now;
    var cache = L.loadJSON(CACHE_KEY, {}, store);
    if (!cache || typeof cache !== 'object') cache = {};
    var inflight = {};
    var active = 0, queue = [];
    var saveTimer = null;
    var api = { status: 'ok' };

    function cget(k) {
      var e = cache[k];
      return e && now() - e.t < TTL ? e : null;
    }
    function cset(k, v) {
      cache[k] = { v: v, t: now() };
      if (saveTimer) return;
      var flush = function () { saveTimer = null; L.saveJSON(CACHE_KEY, cache, store); };
      if (root.setTimeout && opts.debounce) saveTimer = root.setTimeout(flush, 400);
      else flush();
    }

    function slot(fn) {
      return new Promise(function (resolve) {
        var run = function () {
          active++;
          fn().then(resolve, function () { resolve(null); }).then(function () {
            active--;
            if (queue.length) queue.shift()();
          });
        };
        if (active < MAX_INFLIGHT) run(); else queue.push(run);
      });
    }

    function get(path, params) {
      if (api.status === 'badkey' || !key || !fetchFn) return Promise.resolve(null);
      var qs = 'api_key=' + encodeURIComponent(key);
      for (var p in params) qs += '&' + p + '=' + encodeURIComponent(params[p]);
      return slot(function () {
        if (api.status === 'badkey') return Promise.resolve(null);
        return fetchFn(BASE + path + '?' + qs).then(function (res) {
          if (res.status === 401) { api.status = 'badkey'; return null; }
          if (!res.ok) return null;
          api.status = 'ok';
          return res.json();
        }, function () {
          if (api.status !== 'badkey') api.status = 'offline';
          return null;
        });
      });
    }

    function once(k, fn) {
      var hit = cget(k);
      if (hit) return Promise.resolve(hit.v);
      if (inflight[k]) return inflight[k];
      inflight[k] = fn().then(function (v) {
        delete inflight[k];
        if (v !== undefined) cset(k, v);
        return v === undefined ? null : v;
      });
      return inflight[k];
    }

    // Returns {id, poster} or null. undefined from inner fn = don't cache (error).
    function info(t) {
      if (t.tmdb_id) {
        return once('info:' + t.type + ':' + t.tmdb_id, function () {
          return get('/' + t.type + '/' + t.tmdb_id, {}).then(function (d) {
            return d ? { id: t.tmdb_id, poster: d.poster_path || null } : undefined;
          });
        });
      }
      var yr = t.tmdbYear || t.year;
      var q = { title: t.title, year: yr, type: t.type };
      var k = 'search:' + t.type + ':' + L.normalize(t.title) + ':' + yr;
      return once(k, function () {
        var params = { query: t.title, include_adult: 'false' };
        params[t.type === 'tv' ? 'first_air_date_year' : 'year'] = yr;
        return get('/search/' + (t.type === 'tv' ? 'tv' : 'movie'), params).then(function (d) {
          if (!d) return undefined;
          var m = bestMatch(d.results, q);
          if (!m) {
            // retry without year filter, still enforcing +-1 year in bestMatch
            var p2 = { query: t.title, include_adult: 'false' };
            return get('/search/' + (t.type === 'tv' ? 'tv' : 'movie'), p2).then(function (d2) {
              if (!d2) return undefined;
              var m2 = bestMatch(d2.results, q);
              return m2 ? { id: m2.id, poster: m2.poster_path || null } : { id: null, poster: null };
            });
          }
          return { id: m.id, poster: m.poster_path || null };
        });
      });
    }

    api.dispose = function () {
      if (saveTimer && root.clearTimeout) root.clearTimeout(saveTimer);
      saveTimer = null;
      api.status = 'badkey';
    };

    api.resolve = function (t) {
      return info(t).then(function (i) { return i && i.id ? i.id : null; });
    };

    api.poster = function (t, size) {
      return info(t).then(function (i) {
        return i && i.poster ? IMG + (size || 'w342') + i.poster : null;
      });
    };

    api.services = function (t) {
      return api.resolve(t).then(function (id) {
        if (!id) return null;
        return once('prov:' + t.type + ':' + id, function () {
          return get('/' + t.type + '/' + id + '/watch/providers', {}).then(function (d) {
            if (!d) return undefined;
            var ph = d.results && d.results.PH;
            return mapServices(ph && ph.flatrate);
          });
        });
      });
    };

    return api;
  }

  var out = { createTmdb: createTmdb, bestMatch: bestMatch, mapServices: mapServices };
  for (var k in out) WL[k] = out[k];
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
})(typeof window !== 'undefined' ? window : globalThis);
