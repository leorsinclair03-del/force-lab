/* Force Lab — user interface. All processing happens in the browser. */
(function () {
  'use strict';
  const E = window.ForceEngine;
  const $ = s => document.querySelector(s);
  const el = (tag, attrs, html) => { const e = document.createElement(tag); if (attrs) for (const k in attrs) { if (k === 'class') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); } if (html != null) e.innerHTML = html; return e; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const TYPES = ['RES', 'CMJ', 'SJ', 'DJ', 'DL', 'IMTP', 'RJ', 'Other'];
  const PHASE_COL = { unweight: 'rgba(245,158,11,.17)', braking: 'rgba(239,68,68,.15)', propulsion: 'rgba(37,99,235,.13)', flight: 'rgba(100,116,139,.10)', landing: 'rgba(147,51,234,.12)', stab: 'rgba(16,185,129,.13)' };
  const EVENT_NAMES = { onset: 'Onset', takeoff: 'Take-off', touchdown: 'Touchdown', contact: 'Contact', peakNegVelocity: 'Peak −v', minDisplacement: 'v = 0', lowestPoint: 'v = 0', landingLow: 'v = 0', stop90: '90% stop', peakForce: 'Peak F', impactPeak: 'Impact', stable: 'Stable', end: 'End' };
  const PALETTE = ['#0d9488', '#e11d48', '#2563eb', '#d97706', '#7c3aed', '#059669', '#db2777', '#0891b2', '#65a30d', '#9333ea', '#ea580c', '#475569'];
  const BM_TYPES = new Set(['CMJ', 'SJ', 'DJ', 'DL', 'RJ']);

  const SETTINGS_KEY = 'forcelab.settings.v1';
  const SETTING_FIELDS = [
    ['filterHz', 'Low-pass filter (Hz)', 'number', '0 = off (Hawkin/VALD analyse raw 1000 Hz data). Butterworth 2nd order, dual pass (Winter 2009).'],
    ['weighWindow', 'Weighing window (s)', 'number', 'Quiet-stance period used for system weight. Default 1 s (McMahon et al. 2018).'],
    ['onsetSD', 'Onset threshold (× SD)', 'number', 'Movement starts when force leaves weight ± this many SD. Default 5 (Owen et al. 2014).'],
    ['onsetBackMs', 'Onset shift back (ms)', 'number', 'Then step back this many ms. Default 30 (Owen et al. 2014).'],
    ['contactThreshold', 'Initial contact threshold (N)', 'number', 'Used to find the flight before the Lake refinement. Default 20 N.'],
    ['useLake', 'Lake et al. (2018) flight threshold', 'checkbox', 'Take-off/touchdown at flight-noise mean + 5 SD. Recommended.'],
    ['ttsBandPct', 'Stabilisation band (% SW)', 'number', 'Hawkin: force within 5% of system weight…'],
    ['ttsHold', 'Stabilisation hold (s)', 'number', '…for at least 1 s.'],
    ['imtpOnsetBackMs', 'IMTP onset shift back (ms)', 'number', 'Default 0: onset at weighing + 5 SD (Dos\'Santos et al. 2017).'],
    ['dropHeightCm', 'Box height for DJ/DL (cm)', 'number', 'Only used if the athlete is not still at the end and did not land on the plate (Hawkin fallback 2).'],
    ['leftPlate', 'Which plate is LEFT?', 'select:0=Plate 1 (FP1)|1=Plate 2 (FP2)', 'Kistler FP1/FP2 order. Asymmetry = (R − L)/max(R, L) × 100.'],
    ['sideNames', 'Side labels', 'select:LR=Left / Right|FR=Front / Rear', 'Use Front/Rear for split-stance drop catches.']
  ];

  const state = {
    trials: [], athletes: {}, current: null, tab: 'trial', yUnit: 'N',
    show: { F: true, L: true, R: true, v: false, s: false, P: false },
    settings: loadSettings(), picking: false,
    cmp: { type: null, align: 'touchdown', unit: 'BW', colour: 'condition', mean: false, metric: null },
    tbl: { type: null, all: false }
  };
  let chart = null, cmpChart = null, loadChart = null, idSeq = 1;

  function defaultSettings() { return { filterHz: 0, weighWindow: 1, onsetSD: 5, onsetBackMs: 30, contactThreshold: 20, useLake: true, ttsBandPct: 5, ttsHold: 1, imtpOnsetBackMs: 0, dropHeightCm: 0, leftPlate: 0, sideNames: 'LR' }; }
  function loadSettings() { try { const s = JSON.parse(localStorage.getItem(SETTINGS_KEY)); return Object.assign(defaultSettings(), s || {}); } catch (e) { return defaultSettings(); } }
  function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) { /* storage unavailable */ } }
  function engineOpts(extra) {
    const s = state.settings;
    return Object.assign({
      filterHz: +s.filterHz || 0, weighWindow: +s.weighWindow || 1, onsetSD: +s.onsetSD || 5, onsetBack: (+s.onsetBackMs || 0) / 1000,
      contactThreshold: +s.contactThreshold || 20, useLake: !!s.useLake, ttsBand: (+s.ttsBandPct || 5) / 100, ttsHold: +s.ttsHold || 1,
      imtpOnsetBack: (+s.imtpOnsetBackMs || 0) / 1000, dropHeight: (+s.dropHeightCm || 0) / 100 || null, leftPlate: +s.leftPlate || 0
    }, extra || {});
  }
  const sideL = () => state.settings.sideNames === 'FR' ? 'Front' : 'Left';
  const sideR = () => state.settings.sideNames === 'FR' ? 'Rear' : 'Right';

  /* ---------------- formatting ---------------- */
  function label(key) {
    const d = E.MD[key]; if (!d) return key;
    let l = d[0];
    if (state.settings.sideNames === 'FR') l = l.replace(/^Left/, 'Front').replace(/^Right/, 'Rear').replace(/^L\/R/, 'F/R');
    return l;
  }
  function unit(key) { const d = E.MD[key]; return d ? d[1] : ''; }
  function fmt(key, val) {
    const v = E.display(key, val); if (v == null) return '–';
    const d = E.MD[key]; const dp = d ? d[2] : 2;
    const a = Math.abs(v);
    if (a >= 10000) return Math.round(v).toLocaleString('en-GB');
    return v.toFixed(dp);
  }
  function num(key, val) { const v = E.display(key, val); return v == null ? null : v; }

  /* ---------------- files ---------------- */
  function handleFiles(files) {
    const arr = Array.from(files);
    let pending = arr.length;
    if (!pending) return;
    arr.forEach(f => {
      if (/\.dat$/i.test(f.name)) { toast(f.name + ': BioWare .dat is Kistler\'s raw binary format. Export the trial as ASCII text from BioWare (File → Export) and drop the .txt here.', 7000); if (--pending === 0) afterLoad(); return; }
      if (/\.(xlsx?|xls)$/i.test(f.name)) { toast(f.name + ': save the sheet as CSV first.'); if (--pending === 0) afterLoad(); return; }
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const rec = E.parseFile(rd.result, f.name);
          const meta = E.parseName(f.name);
          const t = { id: idSeq++, filename: f.name, rec, meta, include: true, override: {}, typeAuto: !meta.type };
          if (!meta.type) { let F = new Float64Array(rec.plates[0].fz.length); rec.plates.forEach(p => p.fz.forEach((x, i) => F[i] += x)); meta.type = E.classify(F, rec.fs); }
          state.trials.push(t);
          if (!state.athletes[meta.athlete]) state.athletes[meta.athlete] = { bm: null, auto: null };
          if (!state.current) state.current = t.id;
        } catch (err) { toast(f.name + ': ' + err.message, 6000); }
        if (--pending === 0) afterLoad();
      };
      rd.onerror = () => { toast('Could not read ' + f.name); if (--pending === 0) afterLoad(); };
      rd.readAsText(f);
    });
  }
  function afterLoad() {
    state.trials.sort((a, b) => (a.meta.athlete + a.meta.type + a.meta.condition + String(a.meta.trial).padStart(3, '0')).localeCompare(b.meta.athlete + b.meta.type + b.meta.condition + String(b.meta.trial).padStart(3, '0')));
    analyseAll(); renderAll();
  }

  /* ---------------- analysis ---------------- */
  function analyseAll() {
    // pass 1: system mass of unloaded trials -> athlete body mass
    const bmList = {};
    state.trials.forEach(t => {
      const unloaded = BM_TYPES.has(t.meta.type) || (t.meta.type === 'RES' && t.meta.loadPct === 0);
      if (!unloaded) return;
      const r = E.analyse(t.rec, t.meta.type, engineOpts({ override: t.override }));
      if (!r.error && r.mass > 20) (bmList[t.meta.athlete] = bmList[t.meta.athlete] || []).push(r.mass);
    });
    for (const a in state.athletes) {
      const l = (bmList[a] || []).sort((x, y) => x - y);
      state.athletes[a].auto = l.length ? l[Math.floor(l.length / 2)] : null;
    }
    // pass 2: full analysis with athlete body mass
    state.trials.forEach(t => {
      const A = state.athletes[t.meta.athlete] || {};
      const bm = A.bm || A.auto || 0;
      t.result = E.analyse(t.rec, t.meta.type, engineOpts({ bodyMass: bm, override: t.override }));
    });
  }
  function reanalyse(t) {
    const A = state.athletes[t.meta.athlete] || {};
    t.result = E.analyse(t.rec, t.meta.type, engineOpts({ bodyMass: A.bm || A.auto || 0, override: t.override }));
  }
  const cur = () => state.trials.find(t => t.id === state.current);

  /* ---------------- sidebar ---------------- */
  function renderSide() {
    const ath = $('#athletes'); ath.innerHTML = '';
    Object.keys(state.athletes).forEach(name => {
      if (!state.trials.some(t => t.meta.athlete === name)) { delete state.athletes[name]; return; }
      const A = state.athletes[name];
      const box = el('div', { class: 'ath' });
      box.innerHTML = '<div class="row"><b>' + esc(name) + '</b><span class="muted small">' + state.trials.filter(t => t.meta.athlete === name).length + ' trials</span></div>' +
        '<div class="row"><span class="small">Body mass (kg)</span><input type="number" step="0.1" min="0" value="' + (A.bm ? A.bm.toFixed(1) : '') + '" placeholder="' + (A.auto ? A.auto.toFixed(1) : 'kg') + '"></div>' +
        '<span class="muted small">' + (A.bm ? 'Typed in' : A.auto ? 'Auto: median of unloaded trials' : 'Needed for external load and N/kg') + '</span>';
      box.querySelector('input').addEventListener('change', e => { const v = parseFloat(e.target.value); A.bm = v > 0 ? v : null; analyseAll(); renderAll(); });
      ath.appendChild(box);
    });
    const list = $('#trialList'); list.innerHTML = '';
    state.trials.forEach(t => {
      const r = t.result || {};
      const it = el('div', { class: 'trial-item' + (t.id === state.current ? ' active' : '') });
      const status = r.error ? '<span class="dot-err" title="' + esc(r.error) + '"></span>' : (r.warnings && r.warnings.length ? '<span class="dot-warn" title="' + esc(r.warnings.join(' ')) + '"></span>' : '');
      it.innerHTML = '<input type="checkbox" ' + (t.include ? 'checked' : '') + ' title="Include in Compare and Results table">' +
        '<span class="name">' + esc(t.meta.base) + '</span><button class="x" title="Remove">×</button>' +
        '<div class="meta"><span class="badge ' + t.meta.type + '">' + t.meta.type + '</span>' + status +
        '<select title="Test type">' + TYPES.map(x => '<option' + (x === t.meta.type ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>' +
        '<span>' + esc(t.meta.condition || '') + (t.meta.trial != null ? ' · T' + t.meta.trial : '') + '</span></div>';
      it.addEventListener('click', e => { if (e.target.closest('select,input,button')) return; state.current = t.id; state.tab = 'trial'; renderAll(); });
      it.querySelector('input').addEventListener('change', e => { t.include = e.target.checked; renderCompare(); renderTable(); });
      it.querySelector('.x').addEventListener('click', () => { state.trials = state.trials.filter(x => x !== t); if (state.current === t.id) state.current = state.trials[0] ? state.trials[0].id : null; analyseAll(); renderAll(); });
      it.querySelector('select').addEventListener('change', e => { t.meta.type = e.target.value; t.override = {}; analyseAll(); renderAll(); });
      list.appendChild(it);
    });
  }

  /* ---------------- trial view ---------------- */
  function renderTrial() {
    const t = cur();
    $('#empty').hidden = !!t; $('#trialView').hidden = !t;
    if (!t) { if (chart) { chart.destroy(); chart = null; } return; }
    const r = t.result;
    $('#trialTitle').textContent = t.meta.base;
    const A = state.athletes[t.meta.athlete] || {};
    $('#trialSub').innerHTML = esc(E.TEST_NAMES[t.meta.type] || t.meta.type) + (t.typeAuto ? ' <span class="small">(detected from trace)</span>' : '') +
      ' · ' + esc(t.rec.source) + ' · ' + t.rec.fs + ' Hz · ' + t.rec.plates.length + ' plate' + (t.rec.plates.length > 1 ? 's' : '') +
      (r.velocityMethod ? ' · ' + esc(r.velocityMethod) : '') + (t.rec.date ? ' · ' + esc(t.rec.date) : '');
    // alerts
    const al = $('#alerts'); al.innerHTML = '';
    if (r.error) al.appendChild(el('div', { class: 'alert err' }, '<b>Could not analyse:</b> ' + esc(r.error) + ' Try another test type, check the trial, or set the onset by hand.'));
    (r.warnings || []).forEach(w => al.appendChild(el('div', { class: 'alert warn' }, esc(w))));
    (r.notes || []).forEach(w => al.appendChild(el('div', { class: 'alert note' }, esc(w))));
    if (t.override.onset != null) al.appendChild(el('div', { class: 'alert note' }, 'Onset placed by hand at ' + (t.override.onset / t.rec.fs).toFixed(3) + ' s.'));
    // cards
    const cards = $('#cards'); cards.innerHTML = '';
    (E.HEADLINE[t.meta.type] || E.HEADLINE.Other).forEach(k => {
      if (!(k in r.metrics)) return;
      const c = el('div', { class: 'card', title: (E.MD[k] ? E.MD[k][3] + (E.MD[k][4] ? ' — ' + E.MD[k][4] : '') : '') });
      c.innerHTML = '<div class="k">' + esc(label(k)) + '</div><div class="v">' + fmt(k, r.metrics[k]) + '<span class="u">' + esc(unit(k)) + '</span></div>';
      cards.appendChild(c);
    });
    renderToggles(t);
    drawTrialChart(t);
    renderBraking(t);
    renderJumps(t);
    renderMetricGroups(t);
    $('#btnResetOnset').hidden = t.override.onset == null;
  }

  function renderToggles(t) {
    const tg = $('#seriesToggles'); tg.innerHTML = '';
    const opts = [['F', 'Total'], ['L', sideL()], ['R', sideR()], ['v', 'Velocity'], ['s', 'Displacement'], ['P', 'Power']];
    const two = t.rec.plates.length === 2, hasV = !!t.result.v;
    opts.forEach(([k, lab]) => {
      if ((k === 'L' || k === 'R') && !two) return;
      if ((k === 'v' || k === 's' || k === 'P') && !hasV) return;
      const b = el('button', { class: state.show[k] ? 'on' : '' }, lab);
      b.addEventListener('click', () => { state.show[k] = !state.show[k]; renderToggles(t); drawTrialChart(t); });
      tg.appendChild(b);
    });
  }

  function yScaleFactor(r, unitSel) {
    if (unitSel === 'BW') return 1 / (r.SW || 1);
    if (unitSel === 'NKG') { const bm = (r.S && r.S.bodyMass) || r.mass || 1; return 1 / bm; }
    return 1;
  }
  const yUnitLabel = u => u === 'BW' ? 'Force (× system weight)' : u === 'NKG' ? 'Force (N/kg body mass)' : 'Force (N)';
  const clean = a => Array.from(a, x => (x == null || !isFinite(x)) ? null : x);

  function drawTrialChart(t) {
    const r = t.result, wrap = $('#chart');
    if (chart) { chart.destroy(); chart = null; }
    wrap.innerHTML = '';
    if (!r || !r.F) return;
    const fs = t.rec.fs, n = r.F.length;
    const x = Array.from({ length: n }, (_, i) => i / fs);
    const k = yScaleFactor(r, state.yUnit);
    const data = [x], series = [{ label: 'Time (s)', value: (u, v) => v == null ? '–' : v.toFixed(3) }];
    const add = (arr, opt) => { data.push(arr); series.push(opt); };
    const fmtV = (dp, un) => (u, v) => v == null ? '–' : v.toFixed(dp) + ' ' + un;
    const yun = state.yUnit === 'N' ? 'N' : state.yUnit === 'BW' ? '×SW' : 'N/kg';
    const ydp = state.yUnit === 'N' ? 0 : 2;
    add(clean(r.F.map(v => v * k)), { label: 'Total', stroke: '#0f172a', width: 1.6, scale: 'y', show: state.show.F, value: fmtV(ydp, yun) });
    if (r.L) {
      add(clean(r.L.map(v => v * k)), { label: sideL(), stroke: '#2563eb', width: 1, scale: 'y', show: state.show.L, value: fmtV(ydp, yun) });
      add(clean(r.R.map(v => v * k)), { label: sideR(), stroke: '#e11d48', width: 1, scale: 'y', show: state.show.R, value: fmtV(ydp, yun) });
    }
    if (r.v) {
      add(clean(r.v), { label: 'Velocity', stroke: '#0d9488', width: 1.4, dash: [6, 3], scale: 'v', show: state.show.v, value: fmtV(2, 'm/s') });
      add(clean(r.s ? Array.from(r.s, x => x * 100) : []), { label: 'Displacement', stroke: '#65a30d', width: 1.4, dash: [2, 3], scale: 's', show: state.show.s, value: fmtV(1, 'cm') });
      add(clean(Array.from(r.F, (f, i) => f * r.v[i])), { label: 'Power', stroke: '#d97706', width: 1.2, scale: 'P', show: state.show.P, value: fmtV(0, 'W') });
    }
    // initial zoom
    const ev = r.events || {};
    const evIdx = Object.values(ev).filter(v => v != null);
    let x0 = 0, x1 = n / fs;
    if (evIdx.length) {
      const lo = Math.min(...evIdx, r.weighWin ? r.weighWin.e : Infinity), hi = Math.max(...evIdx);
      x0 = Math.max(0, lo / fs - 0.4); x1 = Math.min(n / fs, hi / fs + 0.5);
    }
    const width = Math.max(320, wrap.clientWidth || 900);
    const opts = {
      width, height: 430,
      scales: { x: { time: false, min: x0, max: x1 }, y: {}, v: {}, s: {}, P: {} },
      axes: [
        { label: 'Time (s)', stroke: '#475569', grid: { stroke: '#f1f5f9' } },
        { scale: 'y', label: yUnitLabel(state.yUnit), stroke: '#475569', grid: { stroke: '#eef2f7' }, size: 60 },
        { scale: 'v', side: 1, label: 'Velocity (m/s)', stroke: '#0d9488', grid: { show: false }, show: state.show.v && !!r.v, size: 55 },
        { scale: 's', side: 1, label: 'Displacement (cm)', stroke: '#65a30d', grid: { show: false }, show: state.show.s && !!r.v && !state.show.v, size: 55 }
      ],
      series,
      cursor: { drag: { x: true, y: false }, sync: { key: 'trial' } },
      legend: { live: true },
      hooks: {
        drawClear: [u => drawPhases(u, r, fs)],
        draw: [u => drawEvents(u, r, fs, k)]
      }
    };
    chart = new uPlot(opts, data, wrap);
    chart.over.addEventListener('click', () => {
      if (!state.picking) return;
      const xv = chart.posToVal(chart.cursor.left, 'x');
      t.override = Object.assign({}, t.override, { onset: Math.max(0, Math.round(xv * fs)) });
      state.picking = false; document.body.classList.remove('picking'); $('#btnSetOnset').classList.remove('on');
      reanalyse(t); renderAll();
    });
  }

  function drawPhases(u, r, fs) {
    const c = u.ctx, { top, height } = u.bbox;
    c.save();
    if (r.weighWin) {
      const a = u.valToPos(r.weighWin.s / fs, 'x', true), b = u.valToPos(r.weighWin.e / fs, 'x', true);
      c.fillStyle = 'rgba(148,163,184,.12)'; c.fillRect(a, top, b - a, height);
      c.fillStyle = '#64748b'; c.font = (11 * devicePixelRatio) + 'px system-ui'; c.fillText(r.weighWin.label || 'Weighing', a + 4 * devicePixelRatio, top + 14 * devicePixelRatio);
    }
    (r.phases || []).forEach(p => {
      const a = u.valToPos(p.i0 / fs, 'x', true), b = u.valToPos(p.i1 / fs, 'x', true);
      c.fillStyle = PHASE_COL[p.cls] || 'rgba(0,0,0,.05)'; c.fillRect(a, top, Math.max(1, b - a), height);
      if (b - a > 40 * devicePixelRatio) { c.fillStyle = '#334155'; c.font = (11 * devicePixelRatio) + 'px system-ui'; c.fillText(p.name, a + 4 * devicePixelRatio, top + 28 * devicePixelRatio); }
    });
    c.restore();
  }
  function drawEvents(u, r, fs, k) {
    const c = u.ctx, { top, height } = u.bbox;
    c.save(); c.font = (10.5 * devicePixelRatio) + 'px system-ui';
    const seen = {};
    Object.entries(r.events || {}).sort((a, b) => a[1] - b[1]).forEach(([name, idx]) => {
      if (idx == null) return;
      const xp = u.valToPos(idx / fs, 'x', true);
      if (xp < u.bbox.left || xp > u.bbox.left + u.bbox.width) return;
      c.strokeStyle = name === 'onset' ? '#0f172a' : '#94a3b8'; c.lineWidth = devicePixelRatio; c.setLineDash([4 * devicePixelRatio, 3 * devicePixelRatio]);
      c.beginPath(); c.moveTo(xp, top); c.lineTo(xp, top + height); c.stroke();
      if (seen.last != null && Math.abs(xp - seen.last) < 12 * devicePixelRatio) return; // avoid stacked labels
      seen.last = xp;
      c.fillStyle = '#334155'; c.save(); c.translate(xp + 3 * devicePixelRatio, top + height - 6 * devicePixelRatio);
      c.rotate(-Math.PI / 2); c.fillText(EVENT_NAMES[name] || name, 0, 8 * devicePixelRatio); c.restore();
    });
    // system weight line
    if (r.SW) {
      const yp = u.valToPos(r.SW * k, 'y', true);
      c.setLineDash([2 * devicePixelRatio, 3 * devicePixelRatio]); c.strokeStyle = '#94a3b8';
      c.beginPath(); c.moveTo(u.bbox.left, yp); c.lineTo(u.bbox.left + u.bbox.width, yp); c.stroke();
    }
    c.restore();
  }

  /* Reflexive eccentric braking profile: how much of the stopping impulse is done by 50/100 ms */
  function renderBraking(t) {
    const r = t.result, M = r.metrics, box = $('#braking');
    box.innerHTML = '';
    if (!(t.meta.type === 'RES' || t.meta.type === 'DL') || M.contactVelocity == null || r.error) return;
    const F = r.F, fs = t.rec.fs, td = r.events.touchdown, low = r.events.lowestPoint;
    if (td == null || low == null) return;
    const need = r.mass * Math.abs(M.contactVelocity);
    const span = Math.min(low - td, Math.round(0.6 * fs));
    // cumulative net impulse curve (sparkline)
    const pts = []; let cum = 0;
    for (let i = td + 1; i <= td + span; i++) { cum += 0.5 * ((F[i - 1] - r.SW) + (F[i] - r.SW)) / fs; pts.push(Math.max(0, Math.min(1.05, cum / need))); }
    const W = 560, Hh = 90;
    const path = pts.map((p, i) => (i ? 'L' : 'M') + (i / pts.length * W).toFixed(1) + ' ' + (Hh - p * (Hh - 6)).toFixed(1)).join(' ');
    const xAt = ms => (ms / 1000 * fs / pts.length * W);
    const mk = (ms, txt) => ms / 1000 * fs <= pts.length ? '<line x1="' + xAt(ms) + '" x2="' + xAt(ms) + '" y1="0" y2="' + Hh + '" stroke="#0f172a" stroke-dasharray="3 3"/><text x="' + (xAt(ms) + 3) + '" y="12" font-size="11" fill="#0f172a">' + txt + '</text>' : '';
    box.innerHTML = '<h4 style="margin:0">Braking profile <span class="muted small">share of the stopping impulse (m·|v contact|) applied since touchdown</span></h4>' +
      '<svg viewBox="0 0 ' + W + ' ' + (Hh + 16) + '" width="100%" style="max-width:720px;display:block;margin-top:6px" role="img" aria-label="Cumulative braking impulse after touchdown">' +
      '<rect x="0" y="0" width="' + W + '" height="' + Hh + '" fill="#f8fafc"/>' +
      '<line x1="0" x2="' + W + '" y1="6" y2="6" stroke="#cbd5e1"/><text x="' + (W - 4) + '" y="18" font-size="10" text-anchor="end" fill="#64748b">100% (stopped)</text>' +
      '<path d="' + path + '" fill="none" stroke="#e11d48" stroke-width="2.2"/>' +
      mk(50, '50 ms') + mk(100, '100 ms') + (M.timeTo90Stop ? mk(M.timeTo90Stop * 1000, '90% stop') : '') +
      '<text x="0" y="' + (Hh + 13) + '" font-size="10" fill="#64748b">touchdown</text><text x="' + W + '" y="' + (Hh + 13) + '" font-size="10" text-anchor="end" fill="#64748b">+' + Math.round(span / fs * 1000) + ' ms</text></svg>' +
      '<p class="small muted" style="margin:6px 0 0">Done by 50 ms: <b>' + fmt('brakingFrontLoad50', M.brakingFrontLoad50) + '%</b> · by 100 ms: <b>' + fmt('brakingFrontLoad100', M.brakingFrontLoad100) + '%</b> · B1|B2: <b>' + fmt('b1b2Index', M.b1b2Index) + '</b>. A steeper early rise means the brakes went on sooner (the "emergency brakes" / "stick it" intent of reflexive eccentrics).</p>';
  }

  function renderJumps(t) {
    const box = $('#jumpsTable'); box.innerHTML = '';
    const j = t.result.jumps; if (!j) return;
    let h = '<div class="table-scroll" style="margin-bottom:14px"><table class="data"><tr><th class="l">Jump</th><th>Contact (ms)</th><th>Flight (ms)</th><th>Height (cm)</th><th>RSI</th><th>Peak F (N)</th></tr>';
    j.forEach((x, i) => { h += '<tr><td class="l">' + (i + 1) + '</td><td>' + (x.ct * 1000).toFixed(0) + '</td><td>' + (x.ft * 1000).toFixed(0) + '</td><td>' + (x.jh * 100).toFixed(1) + '</td><td>' + x.rsi.toFixed(2) + '</td><td>' + x.pk.toFixed(0) + '</td></tr>'; });
    box.innerHTML = h + '</table></div>';
  }

  /* metric grouping */
  const GROUPS = [
    ['Load, weighing & data quality', /^(systemWeight|systemMass|weighSD|bodyMass|externalLoad|externalLoadPct|endWeightDiff|integrationAgreement|contactVelocityReverse|impulseCheck|boxHeight)$/],
    ['Left / right', /^(left|right|asym)/],
    ['Drop', /^(dropInitiationTime|minDropForce|flightTime|takeoffVelocity)$/],
    ['Jump outcome', /^(jumpHeight|jumpHeightFT|takeoffVelocity|jumpMomentum|peakVelocity|flightTime|mRSI|RSI|RSI_TOV|contactTime|dropHeight|contactVelocity|timeToTakeoff|preJumpDip)$/],
    ['Catch / braking (reflexive eccentric)', /^(contactVelocity|landingHeight|peakDownwardVelocity|impactPhase|timeTo90Stop|landingPerformanceIndex|peakForce|relPeakForce|peakForceBW|timeToPeakForce|avgImpactForce|relAvgImpactForce|impactImpulse|impactNetImpulse|relImpactNetImpulse|impactRFD|avgImpactVelocity|peakImpactPower|avgImpactPower|relPeakImpactPower|relAvgImpactPower|eccentricWork|relEccentricWork|stoppingDistance|stabilityDepth|verticalStiffness|avgDeceleration|peakDeceleration|impactPeak|timeToImpactPeak)$/],
    ['Early braking (0–100 ms)', /^(F50|F100|RFD50|RFD100|netImp50|netImp100|brakingFrontLoad50|brakingFrontLoad100|b1Impulse|b2Impulse|b1b2Index)$/],
    ['Phases & timing', /^(unweightingPhase|unweightingPct|brakingPhase|brakingPct|propulsivePhase|propulsivePct|unweightingNetImpulse)$/],
    ['Braking', /^(peakNegVelocity|countermovementDepth|forceAtMinDisp|relForceAtMinDisp|stiffness|avgBraking|peakBraking|relAvgBraking|relPeakBraking|brakingImpulse|brakingNetImpulse|relBrakingNetImpulse|brakingRFD|timeToPeakBrakingForce|springLikeCorrelation|impactPeak|timeToImpactPeak)/],
    ['Propulsion', /^(avgPropulsive|peakPropulsive|relAvgPropulsive|relPeakPropulsive|propulsiveImpulse|propulsiveNetImpulse|relPropulsiveNetImpulse|p1|p2|impulseRatio|positive|sj)/],
    ['Isometric', /^(netPeakForce|relNetPeakForce|lengthOfPull|peakRFD20|netF|relF|imp\d|netImp\d|F\d|RFD\d)/],
    ['Rebound jumps', /^(numberOfJumps|peakRSI|avgRSI|top|peakJumpHeight|avgJumpHeight|avgContactTime|avgFlightTime|totalContactTime|totalFlightTime)/],
    ['Landing & stabilisation', /^(peakLandingForce|relPeakLandingForce|landing|avgLandingForce|timeToStabilisation|stabilisationPhase|steadinessSD|avgStabilisationForce)/]
  ];
  function groupMetrics(type, keys) {
    const out = new Map(); const used = new Set();
    const order = type === 'RES' || type === 'DL' ? [0, 2, 4, 5, 11, 1] : type === 'IMTP' ? [0, 9, 1] : type === 'RJ' ? [0, 10] : [0, 3, 6, 7, 8, 11, 1];
    order.forEach(gi => {
      const [name, re] = GROUPS[gi];
      const ks = keys.filter(k => !used.has(k) && re.test(k));
      ks.forEach(k => used.add(k)); if (ks.length) out.set(name, ks);
    });
    const rest = keys.filter(k => !used.has(k)); if (rest.length) out.set('Other', rest);
    return out;
  }
  function renderMetricGroups(t) {
    const box = $('#metricGroups'); box.innerHTML = '';
    const M = t.result.metrics; const keys = Object.keys(M).filter(k => M[k] != null && isFinite(M[k]));
    groupMetrics(t.meta.type, keys).forEach((ks, name) => {
      const g = el('div', { class: 'mg' });
      let h = '<h4>' + esc(name) + '</h4><table>';
      ks.forEach(k => {
        const d = E.MD[k]; const tip = d ? (d[3] || '') + (d[4] ? ' [' + d[4] + ']' : '') : '';
        h += '<tr' + (tip ? ' title="' + esc(tip) + '"' : '') + '><td>' + esc(label(k)) + '</td><td class="val">' + fmt(k, M[k]) + '</td><td class="unit">' + esc(unit(k)) + '</td></tr>';
      });
      g.innerHTML = h + '</table>'; box.appendChild(g);
    });
  }

  /* ---------------- compare ---------------- */
  function includedOf(type) { return state.trials.filter(t => t.include && t.meta.type === type && t.result && !t.result.error); }
  function presentTypes() { return TYPES.filter(ty => state.trials.some(t => t.meta.type === ty)); }
  function renderCompare() {
    const types = presentTypes();
    const sel = $('#cmpType');
    if (!state.cmp.type || !types.includes(state.cmp.type)) state.cmp.type = types[0] || null;
    sel.innerHTML = types.map(x => '<option' + (x === state.cmp.type ? ' selected' : '') + '>' + x + '</option>').join('');
    const trials = state.cmp.type ? includedOf(state.cmp.type) : [];
    // alignment options from events present
    const evs = new Set(); trials.forEach(t => Object.keys(t.result.events).forEach(e => evs.add(e)));
    const pref = ['touchdown', 'contact', 'onset', 'takeoff', 'peakForce'];
    const evList = pref.filter(e => evs.has(e)).concat([...evs].filter(e => !pref.includes(e)));
    if (!evList.includes(state.cmp.align)) state.cmp.align = evList[0] || 'onset';
    $('#cmpAlign').innerHTML = evList.map(e => '<option value="' + e + '"' + (e === state.cmp.align ? ' selected' : '') + '>' + (EVENT_NAMES[e] || e) + '</option>').join('');
    $('#cmpUnit').value = state.cmp.unit; $('#cmpColour').value = state.cmp.colour; $('#cmpMean').checked = state.cmp.mean;
    drawCompareChart(trials);
    renderSummary(trials);
    // metric list for load-response
    const keys = new Set(); trials.forEach(t => Object.keys(t.result.metrics).forEach(k => { if (isFinite(t.result.metrics[k])) keys.add(k); }));
    const head = (E.HEADLINE[state.cmp.type] || []).filter(k => keys.has(k));
    if (!state.cmp.metric || !keys.has(state.cmp.metric)) state.cmp.metric = head[0] || [...keys][0];
    $('#cmpMetric').innerHTML = [...head, ...[...keys].filter(k => !head.includes(k)).sort((a, b) => label(a).localeCompare(label(b)))].map(k => '<option value="' + k + '"' + (k === state.cmp.metric ? ' selected' : '') + '>' + esc(label(k)) + (unit(k) ? ' (' + esc(unit(k)) + ')' : '') + '</option>').join('');
    drawLoadChart(trials);
  }
  function colourKey(t) { return state.cmp.colour === 'trial' ? t.meta.base : state.cmp.colour === 'athlete' ? t.meta.athlete : t.meta.athlete + ' · ' + (t.meta.condition || '—'); }

  function drawCompareChart(trials) {
    const wrap = $('#cmpChart');
    if (cmpChart) { cmpChart.destroy(); cmpChart = null; }
    wrap.innerHTML = '';
    if (!trials.length) { wrap.innerHTML = '<p class="muted">No included, analysed trials of this type yet.</p>'; return; }
    const fs = trials[0].rec.fs, pre = 0.5, post = state.cmp.type === 'IMTP' ? 1.5 : state.cmp.type === 'RJ' ? 4 : 1.2;
    const nPts = Math.round((pre + post) * fs);
    const x = Array.from({ length: nPts }, (_, i) => -pre + i / fs);
    const groups = new Map();
    trials.forEach(t => { const k = colourKey(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
    const keys = [...groups.keys()]; const col = k => PALETTE[keys.indexOf(k) % PALETTE.length];
    const sample = t => {
      const r = t.result, e = r.events[state.cmp.align]; if (e == null) return null;
      const k = yScaleFactor(r, state.cmp.unit), tfs = t.rec.fs;
      return x.map(xx => { const i = e + Math.round(xx * tfs); return i >= 0 && i < r.F.length ? r.F[i] * k : null; });
    };
    const data = [x], series = [{ label: 'Time from ' + (EVENT_NAMES[state.cmp.align] || state.cmp.align) + ' (s)' }];
    if (state.cmp.mean) {
      keys.forEach(k => {
        const arrs = groups.get(k).map(sample).filter(Boolean); if (!arrs.length) return;
        const m = x.map((_, i) => { const v = arrs.map(a => a[i]).filter(v => v != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; });
        data.push(m); series.push({ label: k + ' (n=' + arrs.length + ')', stroke: col(k), width: 2 });
      });
    } else {
      trials.forEach(t => { const a = sample(t); if (!a) return; data.push(a); series.push({ label: t.meta.base, stroke: col(colourKey(t)), width: 1.3 }); });
    }
    const yun = state.cmp.unit === 'BW' ? '× system weight' : state.cmp.unit === 'NKG' ? 'N/kg body mass' : 'N';
    cmpChart = new uPlot({
      width: Math.max(320, wrap.clientWidth - 20 || 900), height: 380,
      scales: { x: { time: false } },
      axes: [{ label: 'Time from ' + (EVENT_NAMES[state.cmp.align] || state.cmp.align) + ' (s)', grid: { stroke: '#f1f5f9' } }, { label: 'Force (' + yun + ')', size: 60, grid: { stroke: '#eef2f7' } }],
      series, cursor: { drag: { x: true, y: false } },
      hooks: { draw: [u => { const c = u.ctx, xp = u.valToPos(0, 'x', true); c.save(); c.strokeStyle = '#0f172a'; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(xp, u.bbox.top); c.lineTo(xp, u.bbox.top + u.bbox.height); c.stroke(); c.restore(); }] }
    }, data, wrap);
  }

  function stats(vals) {
    const v = vals.filter(x => x != null && isFinite(x)); const n = v.length; if (!n) return null;
    const m = v.reduce((a, b) => a + b, 0) / n; const s = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / (n - 1)) : null;
    return { n, m, s, cv: s != null && m ? Math.abs(s / m * 100) : null };
  }
  function renderSummary(trials) {
    const box = $('#cmpSummary');
    if (!trials.length) { box.innerHTML = ''; return; }
    const keys = (E.HEADLINE[state.cmp.type] || []).slice();
    if (state.cmp.metric && !keys.includes(state.cmp.metric)) keys.push(state.cmp.metric);
    ['externalLoadPct', 'systemMass'].forEach(k => { if (trials.some(t => t.result.metrics[k] != null) && !keys.includes(k)) keys.unshift(k); });
    const groups = new Map();
    trials.forEach(t => { const k = t.meta.athlete + ' · ' + (t.meta.condition || '—'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
    let h = '<div class="table-scroll"><table class="data"><tr><th class="l">Athlete · condition</th><th>n</th>' + keys.map(k => '<th title="' + esc(E.MD[k] ? E.MD[k][3] : '') + '">' + esc(label(k)) + '<br><span class="muted">' + esc(unit(k)) + '</span></th>').join('') + '</tr>';
    groups.forEach((ts, g) => {
      h += '<tr><td class="l">' + esc(g) + '</td><td>' + ts.length + '</td>' + keys.map(k => {
        const st = stats(ts.map(t => num(k, t.result.metrics[k]))); if (!st) return '<td>–</td>';
        const dp = E.MD[k] ? E.MD[k][2] : 2;
        return '<td>' + st.m.toFixed(dp) + (st.s != null ? ' ± ' + st.s.toFixed(dp) + ' <span class="muted">(' + st.cv.toFixed(1) + '%)</span>' : '') + '</td>';
      }).join('') + '</tr>';
    });
    box.innerHTML = h + '</table></div><p class="muted small">CV% = SD / mean × 100 across trials (within-session variability). Use it to judge whether a change between conditions or sessions is bigger than the trial-to-trial noise.</p>';
  }

  function drawLoadChart(trials) {
    const wrap = $('#cmpLoad');
    if (loadChart) { loadChart.destroy(); loadChart = null; }
    wrap.innerHTML = '';
    const k = state.cmp.metric; if (!k || !trials.length) return;
    const hasLoad = trials.some(t => t.result.metrics.externalLoadPct != null);
    const xKey = hasLoad ? 'externalLoadPct' : 'systemMass';
    const pts = trials.map(t => ({ x: t.result.metrics[xKey], y: num(k, t.result.metrics[k]), a: t.meta.athlete })).filter(p => p.x != null && p.y != null && isFinite(p.x) && isFinite(p.y));
    if (pts.length < 2) { wrap.innerHTML = '<p class="muted">Needs at least two trials with a value for this metric' + (hasLoad ? '' : ' (enter athlete body mass to see external load)') + '.</p>'; return; }
    const ath = [...new Set(pts.map(p => p.a))];
    const xs = [...new Set(pts.map(p => +p.x.toFixed(3)))].sort((a, b) => a - b);
    const data = [xs], series = [{ label: hasLoad ? 'External load (%BM)' : 'System mass (kg)' }];
    ath.forEach((a, i) => {
      const ys = xs.map(x => { const m = pts.filter(p => p.a === a && Math.abs(p.x - x) < 1e-3); return m.length ? m.reduce((s, p) => s + p.y, 0) / m.length : null; });
      data.push(ys); series.push({ label: a, stroke: PALETTE[i % PALETTE.length], width: 1.5, spanGaps: true, points: { show: true, size: 9, fill: PALETTE[i % PALETTE.length] } });
    });
    loadChart = new uPlot({
      width: Math.max(320, wrap.clientWidth - 20 || 900), height: 300, scales: { x: { time: false } },
      axes: [{ label: hasLoad ? 'External load (% body mass)' : 'System mass (kg)', grid: { stroke: '#f1f5f9' } }, { label: label(k) + (unit(k) ? ' (' + unit(k) + ')' : ''), size: 70, grid: { stroke: '#eef2f7' } }],
      series, cursor: { drag: { x: false, y: false } }
    }, data, wrap);
    wrap.appendChild(el('p', { class: 'muted small' }, 'Points are the mean of trials at each load. Body mass comes from the athlete box on the left.'));
  }

  /* ---------------- results table + export ---------------- */
  function renderTable() {
    const types = presentTypes();
    if (!state.tbl.type || !types.includes(state.tbl.type)) state.tbl.type = types[0] || null;
    $('#tblType').innerHTML = types.map(x => '<option' + (x === state.tbl.type ? ' selected' : '') + '>' + x + '</option>').join('');
    $('#tblAll').checked = state.tbl.all;
    const box = $('#resultsTable');
    const trials = state.trials.filter(t => t.include && t.meta.type === state.tbl.type && t.result);
    if (!trials.length) { box.innerHTML = '<p class="muted" style="padding:12px">No trials.</p>'; return; }
    const keys = tableKeys(trials, state.tbl.all);
    let h = '<table class="data"><tr><th class="l">Trial</th><th class="l">Athlete</th><th class="l">Condition</th><th>#</th>' + keys.map(k => '<th title="' + esc(E.MD[k] ? E.MD[k][3] : '') + '">' + esc(label(k)) + '<br><span class="muted">' + esc(unit(k)) + '</span></th>').join('') + '</tr>';
    trials.forEach(t => {
      h += '<tr><td class="l">' + esc(t.meta.base) + (t.result.error ? ' ⚠' : '') + '</td><td class="l">' + esc(t.meta.athlete) + '</td><td class="l">' + esc(t.meta.condition) + '</td><td>' + (t.meta.trial != null ? t.meta.trial : '') + '</td>' + keys.map(k => '<td>' + fmt(k, t.result.metrics[k]) + '</td>').join('') + '</tr>';
    });
    box.innerHTML = h + '</table>';
  }
  function tableKeys(trials, all) {
    const keys = []; const seen = new Set();
    const push = k => { if (!seen.has(k)) { seen.add(k); keys.push(k); } };
    if (!all) { (E.HEADLINE[trials[0].meta.type] || []).forEach(push); ['systemMass', 'externalLoadPct'].forEach(k => { if (trials.some(t => t.result.metrics[k] != null)) push(k); }); }
    trials.forEach(t => Object.keys(t.result.metrics).forEach(k => { if (all) push(k); }));
    if (!all) {
      const extra = { RES: ['contactVelocity', 'peakDownwardVelocity', 'flightTime', 'dropInitiationTime', 'stoppingDistance', 'avgDeceleration', 'impactNetImpulse', 'avgImpactForce', 'RFD50', 'RFD100', 'eccentricWork', 'steadinessSD', 'asymPeakForce', 'asymImpactImpulse', 'integrationAgreement'],
        CMJ: ['jumpHeightFT', 'takeoffVelocity', 'brakingPhase', 'propulsivePhase', 'avgBrakingForce', 'peakBrakingForce', 'brakingRFD', 'avgPropulsiveForce', 'propulsiveNetImpulse', 'peakPropulsivePower', 'relPeakPropulsivePower', 'stiffness', 'impulseRatio', 'peakLandingForce', 'timeToStabilisation'],
        SJ: ['jumpHeightFT', 'takeoffVelocity', 'avgPropulsiveForce', 'propulsiveNetImpulse', 'relPeakPropulsivePower', 'sjRFD100', 'p1p2Index', 'peakLandingForce', 'timeToStabilisation'],
        DJ: ['RSI_TOV', 'flightTime', 'contactVelocity', 'brakingPhase', 'propulsivePhase', 'brakingNetImpulse', 'propulsiveNetImpulse', 'stiffness', 'impactPeak', 'peakLandingForce'],
        IMTP: ['F50', 'F100', 'F150', 'F250', 'RFD50', 'RFD150', 'RFD250', 'imp100', 'imp200', 'timeToPeakForce', 'peakRFD20'], RJ: ['avgRSI', 'top3RSI', 'top5JumpHeight', 'top5ContactTime'], DL: [] };
      if (trials[0].meta.type === 'DL') extra.DL = extra.RES;
      (extra[trials[0].meta.type] || []).forEach(k => { if (trials.some(t => t.result.metrics[k] != null)) push(k); });
    }
    return keys;
  }
  function csvCell(v) { if (v == null) return ''; const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/csv;charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const stamp = () => new Date().toISOString().slice(0, 10);
  function exportWide(copy) {
    const trials = state.trials.filter(t => t.include && t.result);
    if (!trials.length) return toast('No trials to export.');
    const keys = []; const seen = new Set();
    trials.forEach(t => Object.keys(t.result.metrics).forEach(k => { if (!seen.has(k)) { seen.add(k); keys.push(k); } }));
    const head = ['file', 'athlete', 'test', 'condition', 'trial', 'load_pct_from_name', 'status', 'velocity_method'].concat(keys.map(k => label(k) + (unit(k) ? ' (' + unit(k) + ')' : '')));
    const rows = [head.map(csvCell).join(',')];
    trials.forEach(t => rows.push([t.filename, t.meta.athlete, t.meta.type, t.meta.condition, t.meta.trial, t.meta.loadPct, t.result.error ? 'ERROR: ' + t.result.error : (t.result.warnings.length ? 'WARN: ' + t.result.warnings.join(' | ') : 'ok'), t.result.velocityMethod || ''].concat(keys.map(k => { const v = num(k, t.result.metrics[k]); return v == null ? '' : +v.toFixed(6); })).map(csvCell).join(',')));
    if (copy === true) return copyText(rows.join('\n'));
    download('forcelab_results_' + stamp() + '.csv', rows.join('\n'));
  }
  function copyText(txt) {
    try { navigator.clipboard.writeText(txt).then(() => toast('Copied. Paste into Excel, Sheets or a text file.'), () => toast('Copy was blocked by the browser.')); }
    catch (e) { toast('Copy is not available here.'); }
  }
  function exportLong() {
    const trials = state.trials.filter(t => t.include && t.result && !t.result.error);
    if (!trials.length) return toast('No trials to export.');
    const rows = ['file,athlete,test,condition,trial,metric_key,metric,unit,value'];
    trials.forEach(t => Object.keys(t.result.metrics).forEach(k => { const v = num(k, t.result.metrics[k]); if (v == null) return; rows.push([t.filename, t.meta.athlete, t.meta.type, t.meta.condition, t.meta.trial, k, label(k), unit(k), +v.toFixed(6)].map(csvCell).join(',')); }));
    download('forcelab_long_' + stamp() + '.csv', rows.join('\n'));
  }
  function exportSeries() {
    const t = cur(); if (!t || !t.result.F) return;
    const r = t.result, fs = t.rec.fs;
    const head = ['time_s', 'force_total_N'].concat(r.L ? ['force_' + sideL().toLowerCase() + '_N', 'force_' + sideR().toLowerCase() + '_N'] : []).concat(r.v ? ['velocity_m_s', 'displacement_m', 'power_W'] : []).concat(['phase']);
    const ph = new Array(r.F.length).fill('');
    (r.phases || []).forEach(p => { for (let i = p.i0; i <= p.i1 && i < ph.length; i++) ph[i] = p.name; });
    const rows = [head.join(',')];
    for (let i = 0; i < r.F.length; i++) {
      const row = [(i / fs).toFixed(4), r.F[i].toFixed(3)];
      if (r.L) row.push(r.L[i].toFixed(3), r.R[i].toFixed(3));
      if (r.v) row.push(isFinite(r.v[i]) ? r.v[i].toFixed(5) : '', isFinite(r.s[i]) ? r.s[i].toFixed(5) : '', isFinite(r.v[i]) ? (r.F[i] * r.v[i]).toFixed(2) : '');
      row.push(csvCell(ph[i])); rows.push(row.join(','));
    }
    download(t.meta.base + '_timeseries.csv', rows.join('\n'));
  }
  function exportPng() {
    if (!chart) return;
    const src = chart.ctx.canvas; const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0);
    g.fillStyle = '#0f172a'; g.font = (13 * devicePixelRatio) + 'px system-ui'; g.fillText(cur().meta.base, 70 * devicePixelRatio, 16 * devicePixelRatio);
    const a = el('a', { href: c.toDataURL('image/png'), download: cur().meta.base + '.png' }); document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------------- methods ---------------- */
  function renderMethods() {
    const s = state.settings;
    let h = '<h2>Methods</h2><p>Every trial is processed with the procedures below, the published methods that Hawkin Dynamics and VALD ForceDecks are built on. Current settings are shown in <b>bold</b>. Metric names follow the Hawkin metric database so results can be compared with their software.</p>' +
      '<h3>Signal</h3><ul><li>Vertical force = sum of all plates; ' + sideL() + ' = Plate ' + (+s.leftPlate + 1) + ', ' + sideR() + ' = the other plate.</li><li>Filter: <b>' + (+s.filterHz ? s.filterHz + ' Hz low-pass Butterworth, 2nd order, dual pass, cut-off ÷ 0.802 (Winter 2009)' : 'none (raw data, as Hawkin/VALD)') + '</b>.</li></ul>' +
      '<h3>Events</h3><ol>' +
      '<li><b>System weight</b>: mean force over the quietest <b>' + s.weighWindow + ' s</b> window before the movement (latest window within 1.5× of the lowest SD). Mass = weight / 9.81 (McMahon et al. 2018; Chavda et al. 2018).</li>' +
      '<li><b>Onset</b>: first sample outside weight ± <b>' + s.onsetSD + ' SD</b>, then <b>' + s.onsetBackMs + ' ms</b> earlier (Owen et al. 2014). Can be placed by hand.</li>' +
      '<li><b>Take-off / touchdown</b>: flights found below ' + s.contactThreshold + ' N, then the threshold is reset to the flight-noise mean + 5 SD with 30 ms trimmed from each end (' + (s.useLake ? '<b>on</b>' : '<b>off</b>') + ', Lake et al. 2018). Contacts under 10 ms are treated as noise.</li>' +
      '<li><b>Velocity and displacement</b>: forward trapezoid integration of (F − weight)/mass from onset, with v = 0 at onset (Moir 2008; Chavda et al. 2018). Drop jumps and box drop landings use <b>reverse integration</b> from a still final second (Baca 1999; Hawkin 2025). Fallbacks are flight time, then box height.</li>' +
      '<li><b>Time to stabilisation</b>: touchdown to the start of ≥ <b>' + s.ttsHold + ' s</b> with force within ± <b>' + s.ttsBandPct + '%</b> of system weight (Hawkin Dynamics).</li></ol>' +
      '<h3>Reflexive eccentric drop catch (RES)</h3><p>The athlete stands still on the plates, with or without load, drops (feet leave the plate), and catches as fast as possible ("emergency brakes", "stick it", "be the statue"). Phases:</p><ul>' +
      '<li><b>Drop initiation</b>: onset → feet leave the plate. <b>Free fall</b>: flight. If the feet never leave, the catch starts at peak downward velocity.</li>' +
      '<li><b>Impact / braking</b>: touchdown → COM velocity = 0 (Hawkin "landing phase"). <b>Time to 90% stop</b> is also given because the v = 0 point is reached slowly and is sensitive to tiny integration drift. In testing on synthetic data with a known answer, time to 90% stop was within 1 ms, while the v = 0 point drifted by tens of ms.</li>' +
      '<li><b>Stabilisation</b>: lowest point → time to stabilisation.</li>' +
      '<li><b>Load</b>: external load = system mass − athlete body mass. Body mass is typed in the athlete box or taken automatically as the median system mass of that athlete\'s unloaded trials (CMJ, SJ, DJ, DL, RJ, or files with <code>BW</code> in the name).</li>' +
      '<li><b>Quality checks</b>: contact velocity is also calculated by reverse integration from the final still second (agreement < 0.05–0.10 m/s = good), the impact net impulse is checked against m·|v contact|, and start vs end weight are compared.</li></ul>' +
      '<p>Reflexive-eccentric-specific metrics (not in Hawkin/VALD) are marked with no reference in the dictionary below: <i>time to 90% stop, braking done by 50/100 ms, B1|B2 index, average and peak deceleration, stopping distance, eccentric work, post-catch steadiness</i>. They come straight from the same force, velocity and displacement data. Report them as derived metrics.</p>' +
      '<h3>Asymmetry</h3><p>(R − L) / max(R, L) × 100. Positive values mean the ' + sideR().toLowerCase() + ' side is higher (VALD convention).</p>' +
      '<h3>Validation</h3><p>The engine was checked against synthetic force traces with known answers (1.5 N noise per plate, 1000 Hz):</p><ul><li>CMJ: take-off velocity within 0.8%, braking and propulsive net impulse within 0.5%, phase durations within 2 ms.</li><li>Drop catch: contact velocity within 0.3%, stopping distance within 0.9%, time to 90% stop within 1 ms.</li><li>Drop jump with reverse integration: drop height within 2%, take-off velocity within 0.4%.</li></ul><p>The remaining differences are the expected threshold effects of the published methods. The test scripts are in the <code>test/</code> folder.</p>' +
      '<h3>Metric dictionary</h3><div class="table-scroll" style="max-height:none"><table class="data"><tr><th class="l">Metric</th><th class="l">Unit</th><th class="l">Definition</th><th class="l">Source</th></tr>';
    Object.keys(E.MD).forEach(k => { const d = E.MD[k]; h += '<tr><td class="l">' + esc(label(k)) + '</td><td class="l">' + esc(d[1]) + '</td><td class="l" style="white-space:normal;min-width:280px">' + esc(d[3]) + '</td><td class="l">' + esc(d[4]) + '</td></tr>'; });
    h += '</table></div><h3>References</h3><ol>' + E.REFERENCES.map(r => '<li>' + esc(r) + '</li>').join('') + '</ol>';
    $('#methods').innerHTML = h;
  }

  /* ---------------- settings dialog ---------------- */
  function openSettings() {
    const g = $('#setGrid'); g.innerHTML = '';
    SETTING_FIELDS.forEach(([k, lab, type, help]) => {
      const l = el('label');
      let inp;
      if (type === 'checkbox') inp = '<input type="checkbox" name="' + k + '"' + (state.settings[k] ? ' checked' : '') + '>';
      else if (type.startsWith('select:')) inp = '<select name="' + k + '">' + type.slice(7).split('|').map(o => { const [v, t] = o.split('='); return '<option value="' + v + '"' + (String(state.settings[k]) === v ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select>';
      else inp = '<input type="number" step="any" name="' + k + '" value="' + state.settings[k] + '">';
      l.innerHTML = '<span>' + lab + '</span>' + inp + '<small>' + help + '</small>';
      g.appendChild(l);
    });
    $('#settingsDlg').showModal();
  }
  function applySettings() {
    const f = $('#settingsForm');
    SETTING_FIELDS.forEach(([k, , type]) => {
      const inp = f.elements[k]; if (!inp) return;
      state.settings[k] = type === 'checkbox' ? inp.checked : type.startsWith('select:') ? (isNaN(+inp.value) ? inp.value : +inp.value) : parseFloat(inp.value);
    });
    saveSettings(); analyseAll(); renderAll(); toast('Settings applied and all trials re-analysed.');
  }

  /* ---------------- misc ---------------- */
  let toastT;
  function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 3500); }
  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab));
    if (tab === 'compare') renderCompare();
    if (tab === 'table') renderTable();
    if (tab === 'methods') renderMethods();
    if (tab === 'trial') renderTrial();
  }
  function renderAll() { renderSide(); setTab(state.tab); }

  // wiring
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => handleFiles(e.dataTransfer.files));
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });
  $('#fileInput').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#yUnit').addEventListener('change', e => { state.yUnit = e.target.value; renderTrial(); });
  $('#btnSetOnset').addEventListener('click', () => { state.picking = !state.picking; document.body.classList.toggle('picking', state.picking); $('#btnSetOnset').classList.toggle('on', state.picking); if (state.picking) toast('Click on the chart where the movement starts.'); });
  $('#btnResetOnset').addEventListener('click', () => { const t = cur(); if (!t) return; t.override = {}; reanalyse(t); renderAll(); });
  $('#btnPng').addEventListener('click', exportPng);
  $('#btnSeries').addEventListener('click', exportSeries);
  $('#btnWide').addEventListener('click', () => exportWide());
  $('#btnCopy').addEventListener('click', () => exportWide(true));
  $('#btnLong').addEventListener('click', exportLong);
  $('#btnClear').addEventListener('click', () => { if (!state.trials.length) return; state.trials = []; state.athletes = {}; state.current = null; renderAll(); });
  $('#btnSettings').addEventListener('click', openSettings);
  $('#settingsForm').addEventListener('submit', applySettings);
  $('#btnDefaults').addEventListener('click', () => { state.settings = defaultSettings(); saveSettings(); $('#settingsDlg').close(); analyseAll(); renderAll(); toast('Defaults restored.'); });
  $('#cmpType').addEventListener('change', e => { state.cmp.type = e.target.value; state.cmp.metric = null; renderCompare(); });
  $('#cmpAlign').addEventListener('change', e => { state.cmp.align = e.target.value; renderCompare(); });
  $('#cmpUnit').addEventListener('change', e => { state.cmp.unit = e.target.value; renderCompare(); });
  $('#cmpColour').addEventListener('change', e => { state.cmp.colour = e.target.value; renderCompare(); });
  $('#cmpMean').addEventListener('change', e => { state.cmp.mean = e.target.checked; renderCompare(); });
  $('#cmpMetric').addEventListener('change', e => { state.cmp.metric = e.target.value; renderCompare(); });
  $('#tblType').addEventListener('change', e => { state.tbl.type = e.target.value; renderTable(); });
  $('#tblAll').addEventListener('change', e => { state.tbl.all = e.target.checked; renderTable(); });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (state.tab === 'trial') renderTrial(); if (state.tab === 'compare') renderCompare(); }, 200); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && state.picking) { state.picking = false; document.body.classList.remove('picking'); $('#btnSetOnset').classList.remove('on'); } });

  renderAll();
  window.ForceLab = { state, handleFiles, analyseAll, renderAll }; // for debugging / testing
})();
