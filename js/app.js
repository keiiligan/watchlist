/* Rendering and events. All data enters the DOM escaped. */
{
  const W = window.WL;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const SVC = { netflix: 'Netflix', disney: 'Disney+', hbo: 'HBO Max' };
  const K = { prefs: 'wl.prefs.v1', marks: 'wl.marks.v1', recent: 'wl.recent.v1', key: 'wl.tmdbKey', series: 'wl.series.v1', keyCard: 'wl.keycard.dismissed' };

  const TITLES = W.TITLES || [];
  const MCU = W.MCU || [];
  const RUNS = W.RUNS || [];
  const byId = {};
  TITLES.forEach((t) => { byId[t.id] = t; });
  RUNS.forEach((r) => { byId[r.id] = r; });
  MCU.forEach((m) => { byId['mcu:' + m.id] = Object.assign({}, m, { id: 'mcu:' + m.id, mcuId: m.id, type: m.type || 'movie', audience: 'kei', moods: ['epic'] }); });

  const prefs = Object.assign({ who: 'together', time: 'movie', mood: '' }, W.loadJSON(K.prefs, {}));
  const state = {
    prefs,
    marks: W.loadJSON(K.marks, {}),
    recent: W.loadJSON(K.recent, []),
    showSeries: W.loadJSON(K.series, false) === true,
    key: String(W.loadJSON(K.key, '') || ''),
    avail: {},
    picks: [],
    repicks: 0,
  };
  if (!state.marks || typeof state.marks !== 'object' || Array.isArray(state.marks)) state.marks = {};
  if (!Array.isArray(state.recent)) state.recent = [];

  let tmdb = null;
  const initTmdb = () => { tmdb = state.key ? W.createTmdb({ key: state.key, debounce: true }) : null; };

  /* ---------- small helpers ---------- */
  const runtimeText = (t) => {
    if (t.type === 'tv') {
      const bits = [];
      if (t.seasons) bits.push(t.seasons + (t.seasons > 1 ? ' seasons' : ' season'));
      if (t.episodes) bits.push(t.episodes + ' eps');
      if (t.status === 'ended') bits.push('finished');
      else if (t.status) bits.push('ongoing');
      return bits.join(', ');
    }
    if (!t.runtime) return '';
    const h = Math.floor(t.runtime / 60), m = t.runtime % 60;
    return (h ? h + 'h ' : '') + (m ? m + 'm' : '');
  };
  const liveServices = (t) => state.avail[t.id];
  const serviceKey = (t) => {
    const live = liveServices(t);
    if (Array.isArray(live)) {
      if (!live.length) return 'none';
      return live.indexOf(t.service) !== -1 ? t.service : live[0];
    }
    return t.service || 'none';
  };
  const badgeHTML = (t) => {
    const s = serviceKey(t);
    return `<span class="badge ${s}" data-badge="${esc(t.id)}">${s === 'none' ? 'Not on your apps now' : esc(SVC[s])}</span>`;
  };
  const coverHTML = (t, extraTag) => `
    <div class="cover${tmdb ? ' loading' : ''}" data-pid="${esc(t.id)}" style="--h:${W.hue(t.id)}">
      ${badgeHTML(t)}${extraTag || (t.extreme ? '<span class="tag">Extreme</span>' : '')}
      <div class="cover-t">${esc(t.title)}</div><div class="cover-y">${esc(t.year)}</div>
    </div>`;

  /* ---------- posters + live availability ---------- */
  const lookupTitle = (t) => (t.lookup ? t.lookup : t.type === 'run' ? Object.assign({}, t, { type: 'movie' }) : t);
  const hydrated = {};
  function hydrate(id) {
    if (!tmdb || hydrated[id]) return;
    const t = byId[id];
    if (!t) return;
    hydrated[id] = true;
    const q = lookupTitle(t);
    tmdb.poster(q, 'w500').then((url) => {
      $$(`.cover[data-pid="${CSS.escape(id)}"]`).forEach((c) => {
        c.classList.remove('loading');
        if (!url || c.querySelector('img')) return;
        const img = new Image();
        img.alt = '';
        img.decoding = 'async';
        img.onload = () => img.classList.add('on');
        img.onerror = () => img.remove();
        img.src = url;
        c.appendChild(img);
      });
      checkStatus();
    });
    tmdb.services(q).then((list) => {
      if (list === null) { checkStatus(); return; }
      state.avail[id] = list;
      $$(`[data-badge="${CSS.escape(id)}"]`).forEach((b) => { b.outerHTML = badgeHTML(t); });
      if (!list.length && state.picks.some((p) => p.id === id) && state.repicks < 3) {
        state.repicks++;
        renderPicks(false);
      }
      checkStatus();
    });
  }
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); hydrate(e.target.dataset.pid); } }), { rootMargin: '300px' })
    : null;
  function watchCovers(root) {
    if (!tmdb) return;
    $$('.cover[data-pid]', root).forEach((c) => (io ? io.observe(c) : hydrate(c.dataset.pid)));
  }

  let bannerShown = '';
  function checkStatus() {
    if (!tmdb) return;
    const b = $('#banner');
    if (tmdb.status === 'badkey' && bannerShown !== 'badkey') {
      bannerShown = 'badkey';
      b.innerHTML = 'That TMDB key didn\'t work, so you\'re seeing designed covers. <button class="link-btn" type="button" data-open-settings>Check the key</button>';
      b.hidden = false;
      $$('.cover.loading').forEach((c) => c.classList.remove('loading'));
    } else if (tmdb.status === 'offline' && !bannerShown) {
      bannerShown = 'offline';
      b.textContent = 'Can\'t reach TMDB right now. Posters and live streaming labels will come back when you\'re online.';
      b.hidden = false;
      $$('.cover.loading').forEach((c) => c.classList.remove('loading'));
    }
  }

  /* ---------- MCU ---------- */
  function mcu() {
    const entries = MCU.map((m) => byId['mcu:' + m.id]);
    const marks = {};
    for (const k in state.marks) if (k.indexOf('mcu:') === 0) marks[k] = state.marks[k];
    return W.mcuState(entries, W.SEEN || [], marks, state.showSeries);
  }
  function runPick() {
    const s = mcu();
    if (!s.nextId) return null;
    const next = byId[s.nextId];
    const idx = s.items.findIndex((i) => i.entry.id === s.nextId);
    const after = s.items.slice(idx + 1).filter((i) => i.entry.kind === 'film' && !i.done).slice(0, 2).map((i) => i.entry.title);
    return Object.assign({}, next, {
      type: 'run', id: next.id, shelves: ['mcu'], moods: ['epic'], audience: 'kei',
      why: 'Next in your Marvel run.' + (after.length ? ' Follow it with ' + after.join(' and ') + ' and that is the weekend sorted.' : ''),
    });
  }

  /* ---------- Tonight ---------- */
  function poolFor() {
    const list = TITLES.concat(RUNS);
    if (state.prefs.time === 'weekend' && state.prefs.who === 'me') {
      const r = runPick();
      if (r && (!state.prefs.mood || state.prefs.mood === 'epic')) list.push(r);
    }
    return W.eligible(list, state.prefs, state.marks, state.avail);
  }
  function ticketHTML(t, i) {
    const live = liveServices(t);
    return `<button class="ticket deal-in" type="button" data-open="${esc(t.id)}" style="--i:${i}">
      ${coverHTML(t)}
      <div class="ticket-main">
        <div class="ticket-admit"><span>Admit ${state.prefs.who === 'together' ? 'two' : 'one'}</span><span>No. ${String(i + 1).padStart(2, '0')}</span></div>
        <h3>${esc(t.title)}</h3>
        <div class="meta">${esc(t.year)}${runtimeText(t) ? ' &middot; ' + esc(runtimeText(t)) : ''}${t.extreme ? ' &middot; <span class="tag light">Extreme</span>' : ''}${t.seenBy === 'wenard' ? ' &middot; Wenard\'s seen it' : ''}</div>
        <p class="why">${esc(t.why)}</p>
      </div>
    </button>`;
  }
  function renderPicks(fresh) {
    const pool = poolFor();
    const box = $('#tickets');
    if (!pool.length) {
      box.innerHTML = `<div class="empty"><strong>Nothing on the programme</strong>${esc(W.emptyHint(state.prefs, TITLES, state.marks))}</div>`;
      $('#reroll').hidden = true;
      state.picks = [];
      return;
    }
    $('#reroll').hidden = pool.length <= 3;
    if (fresh) state.repicks = 0;
    const keep = fresh ? [] : state.picks.filter((p) => pool.some((x) => x.id === p.id));
    const rest = W.pickThree(pool.filter((p) => !keep.some((k) => k.id === p.id)), state.recent).slice(0, 3 - keep.length);
    state.picks = keep.concat(rest).slice(0, 3);
    state.recent = state.picks.map((p) => p.id).concat(state.recent.filter((id) => !state.picks.some((p) => p.id === id))).slice(0, 9);
    W.saveJSON(K.recent, state.recent);
    box.innerHTML = state.picks.map(ticketHTML).join('');
    watchCovers(box);
  }

  function renderControls() {
    $$('#who input').forEach((i) => { i.checked = i.value === state.prefs.who; });
    $$('#time input').forEach((i) => { i.checked = i.value === state.prefs.time; });
    const moods = [{ id: '', label: 'Any' }].concat(W.MOODS || []);
    $('#moodRow').innerHTML = moods.map((m) => `<label><input type="radio" name="mood" value="${esc(m.id)}"${m.id === state.prefs.mood ? ' checked' : ''}><span>${esc(m.label)}</span></label>`).join('');
  }

  /* ---------- Shelves ---------- */
  function cardHTML(t, opts) {
    opts = opts || {};
    const cls = ['card'];
    if (opts.done) cls.push('done');
    if (opts.next) cls.push('next');
    if (opts.side) cls.push('side');
    const meta = [String(t.year)];
    if (runtimeText(t)) meta.push(runtimeText(t));
    return `<li><button class="${cls.join(' ')}" type="button" data-open="${esc(t.id)}">
      ${coverHTML(t, opts.side ? '<span class="tag">Side quest</span>' : null)}
      ${opts.next ? '<span class="next-flag">Next up</span>' : ''}
      <span class="card-t">${esc(t.title)}</span>
      <span class="card-m">${esc(meta.join(' · '))}</span>
    </button></li>`;
  }
  function shelfHTML(sh, inner, tools, extra) {
    return `<section class="shelf" id="shelf-${esc(sh.id)}" aria-labelledby="h-${esc(sh.id)}">
      <div class="shelf-head">
        <div><h2 id="h-${esc(sh.id)}">${esc(sh.label)}</h2>${sh.blurb ? `<p class="shelf-blurb">${esc(sh.blurb)}</p>` : ''}</div>
        <div class="mcu-tools">${tools || ''}<div class="arrows">
          <button class="icon-btn" type="button" data-scroll="-1" aria-label="Scroll ${esc(sh.label)} left"><svg aria-hidden="true"><use href="#i-left"/></svg></button>
          <button class="icon-btn" type="button" data-scroll="1" aria-label="Scroll ${esc(sh.label)} right"><svg aria-hidden="true"><use href="#i-right"/></svg></button>
        </div></div>
      </div>${extra || ''}
      <ul class="row" tabindex="0" aria-label="${esc(sh.label)}">${inner}</ul>
    </section>`;
  }
  function renderShelves() {
    const out = [];
    (W.SHELVES || []).forEach((sh) => {
      if (sh.id === 'mcu') {
        if (state.prefs.who !== 'me') return;
        const s = mcu();
        const films = s.items.filter((i) => i.entry.kind === 'film');
        const doneN = films.filter((i) => i.done).length;
        const items = s.items.map((i) => cardHTML(i.entry, { done: i.done, next: i.entry.id === s.nextId, side: i.entry.kind !== 'film' })).join('');
        const tools = `<label class="switch"><input type="checkbox" id="seriesToggle"${state.showSeries ? ' checked' : ''}>Show side quests</label>`;
        const extra = `<p class="mcu-progress"><b>${doneN} of ${films.length}</b> films seen${s.nextId ? '. Next up: <b>' + esc(byId[s.nextId].title) + '</b>' : '. You finished the run.'}</p>`;
        out.push(shelfHTML(sh, items, tools, extra));
        return;
      }
      const list = TITLES.filter((t) => t.shelves.indexOf(sh.id) !== -1 && !state.marks[t.id] && (state.prefs.who === 'me' || t.audience === 'both'));
      if (!list.length) return;
      out.push(shelfHTML(sh, list.map((t) => cardHTML(t)).join('')));
    });
    $('#shelves').innerHTML = out.join('');
    watchCovers($('#shelves'));
    const nx = $('#shelf-mcu .card.next');
    if (nx) {
      const row = nx.closest('.row');
      row.scrollLeft = Math.max(0, nx.closest('li').offsetLeft - row.offsetLeft - nx.closest('li').offsetWidth);
    }
  }

  /* ---------- Detail sheet ---------- */
  const lbSearch = (t) => 'https://letterboxd.com/search/' + encodeURIComponent(t.title + ' ' + t.year) + '/';
  const SVC_URL = { netflix: (q) => 'https://www.netflix.com/search?q=' + encodeURIComponent(q), disney: () => 'https://www.disneyplus.com/', hbo: () => 'https://www.hbomax.com/' };
  const jwSearch = (t) => 'https://www.justwatch.com/ph/search?q=' + encodeURIComponent(t.title);
  function openDetail(id) {
    const t = state.picks.find((p) => p.id === id) || byId[id];
    if (!t) return;
    const live = liveServices(t);
    let where;
    if (Array.isArray(live)) where = live.length ? 'Streaming on ' + live.map((s) => SVC[s]).join(', ') + ' in the Philippines right now' : 'Not on Netflix, Disney+ or HBO Max in the Philippines right now';
    else if (t.service && t.service !== 'none') where = 'Listed on ' + SVC[t.service] + (tmdb ? ' (checking live...)' : ' as of November 2026');
    else where = 'Not on your services';
    const who = t.audience === 'both' ? 'Good for both of you' : 'For Kei';
    const mark = state.marks[t.id];
    const isMcu = id.indexOf('mcu:') === 0;
    const mcuDone = isMcu && mcu().items.some((i) => i.entry.id === id && i.done && !mark);
    $('#sheetBody').innerHTML = `
      <div class="sheet-head"><span></span><button class="icon-btn" type="button" data-close aria-label="Close"><svg aria-hidden="true"><use href="#i-x"/></svg></button></div>
      <div class="detail">
        ${coverHTML(t)}
        <div>
          <h2 id="sheetTitle">${esc(t.title)}</h2>
          <div class="meta">${esc(t.year)}${runtimeText(t) ? ' · ' + esc(runtimeText(t)) : ''}${t.type === 'tv' ? ' · Series' : ''}</div>
          ${t.extreme ? '<span class="tag">Extreme</span>' : ''}
        </div>
      </div>
      ${t.why ? `<p class="why">${esc(t.why)}</p>` : ''}
      ${t.warning ? `<p class="warn">Heads-up: ${esc(t.warning)}</p>` : ''}
      <ul class="facts">
        <li><b>Where</b><span>${esc(where)}</span></li>
        ${isMcu ? (t.note ? `<li><b>Note</b><span>${esc(t.note)}</span></li>` : '') : `<li><b>Who</b><span>${esc(who)}${t.seenBy === 'wenard' ? '. Wenard\'s seen this one.' : ''}</span></li>`}
      </ul>
      <div class="links">
        ${serviceKey(t) !== 'none' && SVC_URL[serviceKey(t)] ? `<a href="${esc(SVC_URL[serviceKey(t)]((t.lookup || t).title))}" target="_blank" rel="noopener">${serviceKey(t) === 'netflix' ? 'Search on Netflix' : 'Open ' + esc(SVC[serviceKey(t)])} <svg aria-hidden="true"><use href="#i-ext"/></svg></a>` : ''}
        <a href="${esc(jwSearch(t))}" target="_blank" rel="noopener">Where to watch in PH <svg aria-hidden="true"><use href="#i-ext"/></svg></a>
        <a href="${esc(lbSearch(t))}" target="_blank" rel="noopener">Find on Letterboxd <svg aria-hidden="true"><use href="#i-ext"/></svg></a>
      </div>
      <div class="row-btns">
        ${mark || mcuDone
          ? (mark ? `<button class="btn btn-quiet" type="button" data-unmark="${esc(t.id)}">Undo: ${mark === 'watched' ? 'watched' : 'not interested'}</button>` : '<p class="hint">Already in your diary.</p>')
          : `<button class="btn btn-bulb" type="button" data-mark="watched" data-id="${esc(t.id)}"><svg aria-hidden="true"><use href="#i-check"/></svg>Mark watched</button>
             ${isMcu ? '' : `<button class="btn btn-quiet" type="button" data-mark="nope" data-id="${esc(t.id)}">Not interested</button>`}`}
      </div>`;
    const d = $('#sheet');
    if (!d.open) d.showModal();
    watchCovers($('#sheetBody'));
    hydrate(t.id);
  }

  /* ---------- Marks ---------- */
  let toastTimer = null;
  function toast(msg, undoId) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>${undoId ? `<button class="btn btn-stock" type="button" data-unmark="${esc(undoId)}">Undo</button>` : ''}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }
  function setMark(id, val) {
    if (val) state.marks[id] = val; else delete state.marks[id];
    W.saveJSON(K.marks, state.marks);
    renderAll(false);
  }

  function renderAll(fresh) {
    renderPicks(fresh);
    renderShelves();
    $('#syncOut').value = W.encodeMarks(state.marks);
  }

  /* ---------- Settings ---------- */
  function saveKey(v) {
    v = String(v || '').trim();
    state.key = v;
    W.saveJSON(K.key, v);
    if (tmdb && tmdb.dispose) tmdb.dispose();
    bannerShown = '';
    $('#banner').hidden = true;
    for (const k in hydrated) delete hydrated[k];
    state.avail = {};
    initTmdb();
    $('#keycard').hidden = true;
    renderKeyStatus();
    renderAll(false);
  }
  function renderKeyStatus() {
    $('#keyStatus').textContent = state.key ? 'A key is saved on this device.' : 'No key yet, so you\'re seeing designed covers.';
    $('#keySet').value = state.key;
    $('#removeKey').hidden = !state.key;
  }

  /* ---------- Events ---------- */
  document.addEventListener('change', (e) => {
    const n = e.target.name;
    if (n === 'who' || n === 'time' || n === 'mood') {
      state.prefs[n] = e.target.value;
      W.saveJSON(K.prefs, state.prefs);
      renderPicks(true);
      if (n === 'who') renderShelves();
    } else if (e.target.id === 'seriesToggle') {
      state.showSeries = e.target.checked;
      W.saveJSON(K.series, state.showSeries);
      renderShelves();
    }
  });
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, [data-open]');
    if (!t) return;
    if (t.dataset.open) return openDetail(t.dataset.open);
    if (t.id === 'reroll') return renderPicks(true);
    if (t.hasAttribute('data-close')) return t.closest('dialog').close();
    if (t.hasAttribute('data-open-settings') || t.id === 'openSettings') { renderKeyStatus(); $('#settings').showModal(); return; }
    if (t.dataset.mark) {
      const id = t.dataset.id;
      const title = (byId[id] || {}).title || 'Title';
      setMark(id, t.dataset.mark);
      $('#sheet').close();
      return toast(t.dataset.mark === 'watched' ? title + ' marked watched' : 'You won\'t see ' + title + ' again', id);
    }
    if (t.dataset.unmark) {
      setMark(t.dataset.unmark, null);
      if ($('#sheet').open) openDetail(t.dataset.unmark);
      $('#toast').hidden = true;
      return;
    }
    if (t.dataset.scroll) {
      const row = t.closest('.shelf').querySelector('.row');
      return row.scrollBy({ left: Number(t.dataset.scroll) * row.clientWidth * 0.85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    if (t.id === 'dismissKey') { W.saveJSON(K.keyCard, true); $('#keycard').hidden = true; return; }
    if (t.id === 'removeKey') { saveKey(''); return toast('Key removed from this device'); }
    if (t.id === 'copySync') {
      const v = $('#syncOut').value;
      const done = () => toast('Sync code copied');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(done, () => { $('#syncOut').select(); toast('Select and copy the code'); });
      else { $('#syncOut').select(); toast('Select and copy the code'); }
      return;
    }
    if (t.id === 'clearMarks') { state.marks = {}; W.saveJSON(K.marks, {}); renderAll(true); return toast('All marks cleared'); }
    if (t.id === 'clearCache') {
      if (tmdb && tmdb.dispose) tmdb.dispose();
      try { localStorage.removeItem('wl.cache.v1'); } catch (err) { /* ignore */ }
      saveKey(state.key);
      return toast('Refreshing posters and streaming info');
    }
  });
  // Click on the backdrop closes dialogs
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
  $('#keyformSet').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#keySet').value; if (v.trim()) { saveKey(v); toast('Key saved'); } });
  $('#syncForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = W.decodeMarks($('#syncIn').value);
    if (!r.ok) { $('#syncErr').textContent = r.error; return; }
    $('#syncErr').textContent = '';
    const n = Object.keys(r.marks).filter((k) => !state.marks[k]).length;
    Object.assign(state.marks, r.marks);
    W.saveJSON(K.marks, state.marks);
    $('#syncIn').value = '';
    renderAll(false);
    toast(n ? 'Added ' + n + (n === 1 ? ' mark' : ' marks') + ' from the other phone' : 'Already in sync');
  });
  // Arrow keys scroll a focused shelf row
  document.addEventListener('keydown', (e) => {
    const row = e.target.classList && e.target.classList.contains('row') ? e.target : null;
    if (!row || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    row.scrollBy({ left: (e.key === 'ArrowRight' ? 1 : -1) * row.clientWidth * 0.85, behavior: 'smooth' });
  });

  /* ---------- Boot ---------- */
  let storageOk = false;
  try { localStorage.setItem('wl.probe', '1'); localStorage.removeItem('wl.probe'); storageOk = true; } catch (err) { storageOk = false; }
  if (!storageOk) {
    bannerShown = 'storage';
    $('#banner').textContent = 'This browser is not letting the page save anything, so marks and your TMDB key will be forgotten when you close it. Private browsing often causes this.';
    $('#banner').hidden = false;
  }
  initTmdb();
  if (!state.key && W.loadJSON(K.keyCard, false) !== true) $('#keycard').hidden = false;
  renderControls();
  renderKeyStatus();
  renderAll(true);
}
