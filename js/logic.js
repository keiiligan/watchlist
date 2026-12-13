/* Pure logic: filtering, picking, MCU progress, mark sync, safe storage. */
(function (root) {
  'use strict';
  var WL = (root.WL = root.WL || {});

  function normalize(s) {
    return String(s == null ? '' : s)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9぀-ヿ㐀-鿿가-힯]+/g, ' ')
      .trim();
  }

  function matchesTime(t, time) {
    if (time === 'movie') return t.type === 'movie';
    if (time === 'episode') return t.type === 'tv';
    if (time === 'weekend') return t.type === 'tv' || t.type === 'run';
    return true;
  }

  // avail: {[id]: string[] | null}; [] = confirmed not on any of the three services right now.
  function eligible(titles, f, marks, avail) {
    marks = marks || {};
    return titles.filter(function (t) {
      if (f.who === 'together' && t.audience !== 'both') return false;
      if (!matchesTime(t, f.time)) return false;
      if (f.mood && (t.moods || []).indexOf(f.mood) === -1) return false;
      if (marks[t.id]) return false;
      if (avail && Array.isArray(avail[t.id]) && avail[t.id].length === 0) return false;
      return true;
    });
  }

  function shuffle(arr, rand) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function pickThree(pool, recent, rand) {
    rand = rand || Math.random;
    var seen = {};
    (recent || []).forEach(function (id) { seen[id] = true; });
    var fresh = shuffle(pool.filter(function (t) { return !seen[t.id]; }), rand);
    var stale = shuffle(pool.filter(function (t) { return seen[t.id]; }), rand);
    return fresh.concat(stale).slice(0, 3);
  }

  var TIME_LABEL = { movie: 'a movie', episode: 'an episode or two', weekend: 'a whole weekend' };

  function emptyHint(f, titles, marks) {
    if (f.mood && eligible(titles, { who: f.who, time: f.time }, marks).length)
      return 'Nothing left for that mood with ' + TIME_LABEL[f.time] + '. Try a different mood, or clear it.';
    var times = ['movie', 'episode', 'weekend'].filter(function (x) { return x !== f.time; });
    for (var i = 0; i < times.length; i++) {
      if (eligible(titles, { who: f.who, time: times[i], mood: f.mood }, marks).length)
        return 'Nothing left for ' + TIME_LABEL[f.time] + ' in this mood. Try ' + TIME_LABEL[times[i]] + ' instead.';
    }
    if (f.who === 'together' && eligible(titles, { who: 'me', time: f.time, mood: f.mood }, marks).length)
      return 'Nothing left for the two of you here. Switch to Just me, or try another mood.';
    return 'You have worked through everything here. Clear some marks in Settings to see them again.';
  }

  function mcuState(entries, seenTitles, marks, showSeries) {
    marks = marks || {};
    var seen = {};
    (seenTitles || []).forEach(function (s) { seen[normalize(s)] = true; });
    var items = entries
      .filter(function (e) { return showSeries || e.kind === 'film'; })
      .map(function (e) {
        return { entry: e, done: !!seen[normalize(e.title)] || marks[e.id] === 'watched' };
      });
    var next = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it.done && it.entry.kind === 'film' && it.entry.service !== 'none') { next = it.entry.id; break; }
    }
    return { items: items, nextId: next };
  }

  function b64encode(str) {
    return root.btoa(unescape(encodeURIComponent(str)));
  }
  function b64decode(str) {
    return decodeURIComponent(escape(root.atob(str)));
  }

  function encodeMarks(marks) {
    return 'WL1:' + b64encode(JSON.stringify(marks || {}));
  }

  function decodeMarks(code) {
    var bad = { ok: false, error: "That code didn't work. Copy the whole thing, starting with WL1:" };
    code = String(code || '').trim();
    if (code.indexOf('WL1:') !== 0) return bad;
    try {
      var obj = JSON.parse(b64decode(code.slice(4)));
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return bad;
      var out = {};
      for (var k in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
        if (obj[k] !== 'watched' && obj[k] !== 'nope') return bad;
        out[k] = obj[k];
      }
      return { ok: true, marks: out };
    } catch (e) {
      return bad;
    }
  }

  function defaultStore() {
    try { return root.localStorage || null; } catch (e) { return null; }
  }

  function loadJSON(key, fallback, store) {
    if (store === undefined) store = defaultStore();
    try {
      if (!store) return fallback;
      var raw = store.getItem(key);
      if (raw == null) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function saveJSON(key, value, store) {
    if (store === undefined) store = defaultStore();
    try { if (store) store.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full or blocked */ }
  }

  function hue(id) {
    var h = 0;
    for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return h % 360;
  }

  var api = { normalize: normalize, eligible: eligible, pickThree: pickThree, emptyHint: emptyHint,
    mcuState: mcuState, encodeMarks: encodeMarks, decodeMarks: decodeMarks,
    loadJSON: loadJSON, saveJSON: saveJSON, hue: hue };
  for (var k in api) WL[k] = api[k];
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
