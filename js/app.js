/* Force Lab — user interface. All processing happens in the browser. */
(function () {
  'use strict';
  const E = window.ForceEngine;
  const FV = window.ForceVideo;
  const $ = s => document.querySelector(s);
  const el = (tag, attrs, html) => { const e = document.createElement(tag); if (attrs) for (const k in attrs) { if (k === 'class') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); } if (html != null) e.innerHTML = html; return e; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FONT = '"Hanken Grotesk", system-ui, sans-serif';

  const TYPES = ['RES', 'AEL', 'CMJ', 'SJ', 'DJ', 'DL', 'IMTP', 'RJ', 'Other'];
  const PC = { release: '#7b61ff', freefall: '#a3a8b3', flight: '#a3a8b3', braking: '#e5484d', stick: '#12a594', hold: '#c9ccd2', unweight: '#7b61ff', propulsion: '#3e63dd', landing: '#8e4ec6', stab: '#12a594', impact: '#b4232a', reflex: '#f76b15', voluntary: '#ffb224' };
  const LIGHT = new Set(['hold', 'freefall', 'flight', 'voluntary']);
  const EVENT_NAMES = { onset: 'Onset', takeoff: 'Take-off', touchdown: 'Touchdown', contact: 'Contact', peakNegVelocity: 'Peak −v', minDisplacement: 'v = 0', lowestPoint: 'v = 0', landingLow: 'v = 0', stop90: '90% stop', peakForce: 'Peak F', impactPeak: 'Impact', activePeak: 'Active peak', stable: 'Stable', end: 'End', eccPeak: 'Ecc peak', releaseDip: 'Release dip', propPeak: 'Prop peak' };
  const MAJOR_EVENTS = new Set(['releaseDip', 'onset', 'takeoff', 'touchdown', 'contact', 'stop90', 'lowestPoint', 'minDisplacement', 'landingLow', 'stable', 'activePeak', 'end', 'peakForce']);
  const RAMP = ['#ffb224', '#f76b15', '#e5484d', '#c2298a', '#7b61ff', '#3e63dd', '#12a594', '#16181d'];
  const SERIES_COL = { F: '#16181d', L: '#4f6bed', R: '#d6409f', v: '#0b7285', s: '#5c940d', P: '#b08800' };
  const BM_TYPES = new Set(['CMJ', 'SJ', 'DJ', 'DL', 'RJ']);
  // direction of "better" for change colouring (1 higher better, -1 lower better)
  const DIR = { aelmRSI: 1, aelRelEccPeak: 1, aelRelPropPeak: 1, aelEccRFD: 1, aelTakeoffVelocity: 1, weighSDpct: -1, plateRattle: -1, landingAsymSettle: -1, brakingPerformanceIndex: 1, timeTo90Stop: -1, impactPhase: -1, brakingCentroid: -1, brakingCentroidPct: -1, timeToStabilisation: -1, stickOscillations: -1, reboundHeight: -1, steadinessSD: -1,
    brakingFrontLoad50: 1, brakingFrontLoad100: 1, peakActiveBW: 1, peakActiveBrakingForce: 1, activeBrakingRFD: 1, verticalStiffness: 1, stoppingDistance: -1, avgDeceleration: 1,
    jumpHeight: 1, jumpHeightFT: 1, mRSI: 1, RSI: 1, RSI_TOV: 1, relBrakingNetImpulse: 1, brakingImpulseShare: 1, forceCentroidPct: -1, lateSpikeRatio: -1, deltaVmaxVto: -1, eccDecelRFD: 1,
    contactTime: -1, timeToTakeoff: -1, peakPropulsivePower: 1, relPeakPropulsivePower: 1, relPeakPropulsiveForce: 1, peakForce: 1, netPeakForce: 1, relNetPeakForce: 1, RFD100: 1, RFD200: 1,
    top5RSI: 1, peakRSI: 1, avgContactTime: -1, avgJumpHeight: 1, springLikeCorrelation: 1, preJumpDip: -1 };

  const SETTINGS_KEY = 'forcelab.settings.v3';
  // ['#', heading, note] starts a section; otherwise [key, label, type, help]
  const SETTING_FIELDS = [
    ['#', 'Signal and plates', 'Applies to every test.'],
    ['filterHz', 'Low-pass filter (Hz)', 'number', '0 = off (raw data, as Hawkin and VALD). Otherwise 2nd-order Butterworth, dual pass (Winter 2009).'],
    ['offsetCorrect', 'Zero-offset correction from the flight phase', 'checkbox', 'Subtracts each plate\'s mean reading while nobody is on it (flight, 30 ms trimmed each end) from the whole trace. Corrects system mass and the free-fall acceleration for any plate zero error.'],
    ['leftPlate', 'Which plate is LEFT?', 'select:0=Plate 1 (FP1)|1=Plate 2 (FP2)', 'Asymmetry = (R − L)/max × 100 (VALD).'],
    ['sideNames', 'Side labels', 'select:LR=Left / Right|FR=Front / Rear', 'Front / Rear for split-stance catches.'],
    ['#', 'System weight (weighing)', 'Every acceleration is (F − system weight) / system mass, so this sets the accuracy of everything integrated.'],
    ['weighMethod', 'Weighing period', 'select:stillest=Quietest window before the movement|beforeOnset=Window ending at the start of movement|first=First window of the recording', 'Quietest window as McMahon et al. (2018). The window ending at the start of movement keeps the weighing right next to the jump; the first window matches systems that prompt the athlete to stand still first.'],
    ['weighWindow', 'Weighing window (s)', 'number', '1 s is standard (McMahon et al. 2018).'],
    ['#', 'Start of movement', 'Velocity and displacement are set to zero here, so the shift back must land in quiet standing.'],
    ['onsetDir', 'Search direction', 'select:backward=Backward from the movement (robust to sway)|forward=Forward from the weighing (Owen et al. 2014)', 'Backward: from the unweighting minimum (CMJ, drop) or propulsive peak (SJ) back to the last sample inside the band.'],
    ['onsetThrType', 'Threshold', 'select:sd=System weight ± k × SD|pct=System weight ± % of system weight|abs=System weight ± fixed force', '5 SD is the reference method (Owen et al. 2014); Pinto & Callaghan (2023) compare alternatives.'],
    ['onsetSD', 'k (× SD of weighing)', 'number', 'Used when the threshold is k × SD.'],
    ['onsetPct', '% of system weight', 'number', 'Used when the threshold is a % of system weight.'],
    ['onsetAbs', 'Fixed force (N)', 'number', 'Used when the threshold is a fixed force.'],
    ['onsetBackMs', 'Shift back (ms)', 'number', 'Moved this far earlier, where v = 0 and displacement = 0 (30 ms, Owen et al. 2014).'],
    ['#', 'Take-off and landing (flight detection)', ''],
    ['contactThreshold', 'Initial contact threshold (N)', 'number', 'Finds the flights before the Lake refinement; also the fixed threshold if Lake is off.'],
    ['useLake', 'Flight-noise threshold (Lake et al. 2018)', 'checkbox', 'Threshold = flight mean + k SD, from the trimmed flight. Recommended.'],
    ['lakeK', 'Flight threshold k (× SD)', 'number', '5 in Lake et al. (2018).'],
    ['lakeTrimMs', 'Flight trim (ms)', 'number', 'Trimmed from each end of the flight before the mean and SD (30 ms).'],
    ['minContactPeak', 'Minimum contact peak (N)', 'number', 'A burst in the air that never reaches this is plate ringing, not a contact.'],
    ['#', 'Numerical integration', ''],
    ['integMethod', 'Integration rule', 'select:trapezoid=Trapezoid (Chavda et al. 2018)|rectangle=Rectangle / forward Euler (Street et al. 2001)', 'Trapezoid is more accurate at the same sample rate; rectangle matches older spreadsheets.'],
    ['#', 'Countermovement jump', ''],
    ['cmjPhaseModel', 'Phase model', 'select:mcmahon=Unweighting, braking, propulsion (McMahon et al. 2018)|harry=Unloading, yielding, braking, propulsion (Harry et al. 2020)', 'Harry splits unweighting at minimum force into unloading and yielding.'],
    ['#', 'Squat jump', ''],
    ['sjCMTolPct', 'Countermovement tolerance (% SW)', 'number', '0 = flag any dip below the start-of-movement band (as Hawkin).'],
    ['#', 'Reflexive eccentric squat (RES)', 'Drop-landing protocol: feet leave the plate. Trials where they do not are still analysed and flagged.'],
    ['resIntegration', 'Primary integration', 'select:forward=Forward from quiet stance|reverse=Reverse from the final still second', 'The other direction is always run as a check (Baca 1999; Vanrenterghem et al. 2001).'],
    ['stopPct', 'Stop (% of peak velocity removed)', 'number', '90% by default: the braking phase is drawn to here.'],
    ['zeroTol', 'Lowest-point tolerance (m/s)', 'number', 'Lowest point = first v ≥ 0 after the stop; if velocity creeps just below zero, the first v ≥ −tolerance (capped at +0.5 s).'],
    ['brakeEnd', 'Braking phase ends at', 'select:low=Zero velocity (lowest point, Hawkin landing phase)|stop=The stop (% of velocity removed)', 'Where braking ends and the stick begins, on the chart and for the braking metrics (window shares, centroid, B1|B2, peaks, work, deceleration).'],
    ['impactWin', 'Impact window (ms)', 'number', 'Impact share: 0 to this (50 ms).'],
    ['reflexWin', 'Reflex window end (ms)', 'number', 'Reflex share: impact window to this (100 ms; Komi 2000; Taube et al. 2012).'],
    ['ttsBandPct', 'Stabilisation band (% SW)', 'number', 'Hawkin: within 5% of system weight…'],
    ['ttsHold', 'Stabilisation hold (s)', 'number', '…for at least 1 s.'],
    ['#', 'AEL jump fault checks', 'Each limit was set from one labelled bad trial against five good ones (Leo, 17 Dec 2026): adjust them as you collect more.'],
    ['aelSwayPct', 'Swaying: weighing SD limit (% of start weight)', 'number', 'Good trials 0.20–0.42%, dumbbells swaying 1.16%.'],
    ['aelEarlyMinPct', 'Early release: lowest unweighting force (% start)', 'number', 'Good 18–29%, early release 10%.'],
    ['aelEarlyPushPct', 'Early release: push before the dip (% above start)', 'number', 'Good up to 4%, early release 7%.'],
    ['aelRattleN', 'Vibration: rattle above 50 Hz (N)', 'number', 'Good 2–10 N, vibrating plate 17 N.'],
    ['aelLandAsymPct', 'Bad landing: asymmetry 0.3–1 s after landing (%)', 'number', 'Good 4–29%, bad landing 71%.'],
    ['#', '10/5 rebound and pogo', ''],
    ['rsiDef', 'RSI definition', 'select:ft=Flight time ÷ contact time (Hawkin)|jh=Jump height ÷ contact time (Flanagan & Comyns 2008)', 'Both are always exported; this one drives the 10/5 score.'],
    ['rjMaxContact', 'Longest contact counted (s)', 'number', 'Longer contacts are not rebounds.'],
    ['#', 'Drop jump and IMTP', ''],
    ['dropHeightCm', 'Box height for DJ / DL (cm)', 'number', 'Only used as Hawkin\'s last fallback.'],
    ['imtpOnsetBackMs', 'IMTP onset shift back (ms)', 'number', '0 = onset at weighing + 5 SD (Dos\'Santos et al. 2017).']
  ];
  const PHASE_KEYS = [['release', 'Release', 'Onset → feet leave the plate (unweighting)'], ['freefall', 'Free fall', 'Feet off the plate'], ['braking', 'Braking', 'Touchdown → zero velocity (eccentric deceleration)'], ['stick', 'Stick', '90% stop → stable (stabilisation)'], ['hold', 'Hold', 'Stable for the hold time']];

  const state = {
    trials: [], athletes: {}, current: null, tab: 'trial', yUnit: 'N',
    show: { F: true, L: false, R: false, v: true, s: false, P: false },
    settings: loadSettings(), picking: false,
    cmp: { type: null, align: 'touchdown', unit: 'BW', colour: 'condition', mean: true, metric: null, mode: 'condition', sel: [], ref: null, band: 'all', session: 'all', refAthlete: null, rel: false, condOff: [], condRef: null },
    tbl: { type: null, all: false }
  };
  let chart = null, cmpChart = null, idSeq = 1;

  function defaultSettings() {
    return { filterHz: 0, offsetCorrect: false, leftPlate: 0, sideNames: 'LR', weighMethod: 'stillest', weighWindow: 1,
      onsetDir: 'backward', onsetThrType: 'sd', onsetSD: 5, onsetPct: 2.5, onsetAbs: 20, onsetBackMs: 30,
      contactThreshold: 20, useLake: true, lakeK: 5, lakeTrimMs: 30, minContactPeak: 100, integMethod: 'trapezoid',
      cmjPhaseModel: 'mcmahon', sjCMTolPct: 0, resIntegration: 'forward', stopPct: 90, zeroTol: 0.02, brakeEnd: 'low',
      impactWin: 50, reflexWin: 100, ttsBandPct: 5, ttsHold: 1, rsiDef: 'ft', rjMaxContact: 1.0,
      imtpOnsetBackMs: 0, dropHeightCm: 0, aelSwayPct: 0.7, aelEarlyMinPct: 14, aelEarlyPushPct: 6, aelRattleN: 14, aelLandAsymPct: 50, phaseNames: Object.fromEntries(PHASE_KEYS.map(p => [p[0], p[1]])) };
  }
  function loadSettings() { try { const s = JSON.parse(localStorage.getItem(SETTINGS_KEY)); const d = defaultSettings(); if (s) { Object.assign(d, s); d.phaseNames = Object.assign(defaultSettings().phaseNames, s.phaseNames || {}); } return d; } catch (e) { return defaultSettings(); } }
  function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) { /* storage unavailable */ } }
  function engineOpts(extra) {
    const s = state.settings;
    return Object.assign({
      filterHz: +s.filterHz || 0, offsetCorrect: !!s.offsetCorrect, weighMethod: s.weighMethod, weighWindow: +s.weighWindow || 1,
      onsetDir: s.onsetDir, onsetThrType: s.onsetThrType, onsetSD: +s.onsetSD || 5, onsetPct: +s.onsetPct || 2.5, onsetAbs: +s.onsetAbs || 20,
      onsetBack: (+s.onsetBackMs || 0) / 1000, contactThreshold: +s.contactThreshold || 20, useLake: !!s.useLake, lakeK: +s.lakeK || 5,
      lakeTrim: (+s.lakeTrimMs >= 0 ? +s.lakeTrimMs : 30) / 1000, minContactPeak: +s.minContactPeak || 100, integMethod: s.integMethod,
      aelSwayPct: +s.aelSwayPct || 0.7, aelEarlyMinPct: +s.aelEarlyMinPct || 14, aelEarlyPushPct: +s.aelEarlyPushPct || 6, aelRattleN: +s.aelRattleN || 14, aelLandAsymPct: +s.aelLandAsymPct || 50,
      cmjPhaseModel: s.cmjPhaseModel, sjCMTolerance: (+s.sjCMTolPct || 0) / 100, resIntegration: s.resIntegration,
      stopPct: +s.stopPct || 90, zeroTol: +s.zeroTol >= 0 ? +s.zeroTol : 0.02, brakeEnd: s.brakeEnd, impactWin: +s.impactWin || 50, reflexWin: +s.reflexWin || 100,
      ttsBand: (+s.ttsBandPct || 5) / 100, ttsHold: +s.ttsHold || 1, rsiDef: s.rsiDef, rjMaxContact: +s.rjMaxContact || 1.0,
      imtpOnsetBack: (+s.imtpOnsetBackMs || 0) / 1000, dropHeight: (+s.dropHeightCm || 0) / 100 || null, leftPlate: +s.leftPlate || 0
    }, extra || {});
  }
  const sideL = () => state.settings.sideNames === 'FR' ? 'Front' : 'Left';
  const sideR = () => state.settings.sideNames === 'FR' ? 'Rear' : 'Right';
  const phaseName = p => (p.key && state.settings.phaseNames[p.key]) || p.name;

  /* ---------------- formatting ---------------- */
  function label(key) {
    const d = E.MD[key]; if (!d) return key;
    let l = d[0];
    if (state.settings.sideNames === 'FR') l = l.replace(/^Left/, 'Front').replace(/^Right/, 'Rear').replace(/^L\/R/, 'F/R').replace('(L − R)', '(F − R)');
    return l;
  }
  const unit = key => { const d = E.MD[key]; return d ? d[1] : ''; };
  const dp = key => { const d = E.MD[key]; return d ? d[2] : 2; };
  function num(key, val) { return E.display(key, val); }
  function fmt(key, val) {
    const v = num(key, val); if (v == null) return '–';
    return fmtN(v, dp(key));
  }
  const fmtN = (v, d) => { if (v == null || !isFinite(v)) return '–'; if (Math.abs(v) >= 10000) return Math.round(v).toLocaleString('en-GB'); const s = v.toFixed(d); return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s; };

  /* ---------------- files ---------------- */
  function handleFiles(files, cb) {
    const all = Array.from(files), vids = all.filter(f => FV.isVideo(f)), arr = all.filter(f => !FV.isVideo(f));
    let pending = arr.length;
    if (!pending) { if (vids.length) { setTab('trial'); FV.addFiles(vids); } return; }
    const done = () => { if (--pending === 0) { afterLoad(); if (vids.length) FV.addFiles(vids); if (cb) cb(); } };
    arr.forEach(f => {
      if (/\.dat$/i.test(f.name)) { toast(f.name + ': BioWare .dat is Kistler\'s raw binary. Export the trial as ASCII text from BioWare and drop the .txt.', 7000); return done(); }
      if (/\.(xlsx?|xls)$/i.test(f.name)) { toast(f.name + ': save the sheet as CSV first.'); return done(); }
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const rec = E.parseFile(rd.result, f.name);
          const meta = E.parseName(f.name);
          const t = { id: idSeq++, filename: f.name, rec, meta, include: true, override: {}, typeAuto: !meta.type };
          if (!meta.type) { const F = new Float64Array(rec.plates[0].fz.length); rec.plates.forEach(p => p.fz.forEach((x, i) => F[i] += x)); meta.type = E.classify(F, rec.fs); }
          if (state.trials.some(x => x.filename === f.name)) { toast(f.name + ' is already loaded.'); return done(); }
          state.trials.push(t);
          if (!state.athletes[meta.athlete]) state.athletes[meta.athlete] = { bm: null, auto: null };
          if (!state.current) state.current = t.id;
        } catch (err) { toast(f.name + ': ' + err.message, 6000); }
        done();
      };
      rd.onerror = () => { toast('Could not read ' + f.name); done(); };
      rd.readAsText(f);
    });
  }
  const condLoad = m => m.loadPct != null ? m.loadPct : 1e6;
  // recording session (date) from the file header, e.g. BioWare "Dec 14, 2026  11:34:52"
  function sessionOf(t) {
    if (t._sess) return t._sess;
    const d = new Date(String(t.rec.date || '').replace(/\s+/g, ' '));
    t._sess = isNaN(d) ? { key: '', label: '' } : { key: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), label: d.getDate() + ' ' + d.toLocaleString('en-GB', { month: 'short' }) };
    return t._sess;
  }
  // a session label is only needed when the same athlete did the same test on more than one day
  const multiSession = t => state.trials.some(x => x.meta.athlete === t.meta.athlete && x.meta.type === t.meta.type && sessionOf(x).key !== sessionOf(t).key);
  const multiAthlete = () => new Set(state.trials.map(t => t.meta.athlete)).size > 1;
  const condLabel = t => (t.meta.condition || '—') + (multiSession(t) && sessionOf(t).label ? ' · ' + sessionOf(t).label : '');
  const groupName = t => t.meta.athlete + ' · ' + condLabel(t);
  function sortTrials() {
    state.trials.sort((a, b) => {
      const A = a.meta, B = b.meta;
      return A.athlete.localeCompare(B.athlete) || TYPES.indexOf(A.type) - TYPES.indexOf(B.type) || sessionOf(a).key.localeCompare(sessionOf(b).key) || condLoad(A) - condLoad(B) || A.condition.localeCompare(B.condition) || (A.trial || 0) - (B.trial || 0);
    });
  }
  function afterLoad() { sortTrials(); analyseAll(); renderAll(); }
  async function loadDemo() {
    try {
      toast('Loading the demo session…', 8000);
      const man = await (await fetch('demo/manifest.json')).json();
      const files = await Promise.all(man.files.map(async f => { const r = await fetch('demo/' + encodeURIComponent(f)); if (!r.ok) throw new Error(f); return new File([await r.text()], f, { type: 'text/plain' }); }));
      const fresh = files.filter(f => !state.trials.some(t => t.filename === f.name));
      // demo videos: fetched after the force files, attached to their trial
      const addVideos = async () => {
        for (const v of man.videos || []) {
          const t = state.trials.find(x => x.meta.base === v.trial);
          if (!t || t.video) continue;
          try { const r = await fetch('demo/' + encodeURIComponent(v.file)); if (!r.ok) throw new Error(v.file); FV.addFiles([new File([await r.blob()], v.file, { type: 'video/mp4' })], { target: t, quiet: true }); }
          catch (e) { toast('Could not load the demo video ' + v.file + '.', 6000); }
        }
      };
      if (!fresh.length) { await addVideos(); return toast('The demo session is already loaded.'); }
      handleFiles(fresh, () => {
        const vt = (man.videos || [])[0] && state.trials.find(x => x.meta.base === man.videos[0].trial);
        const t = vt || state.trials.find(x => x.meta.type === 'RES' && /DROP/.test(x.meta.condition)) || state.trials.find(x => x.meta.type === 'RES');
        if (t) { state.current = t.id; setTab('trial'); renderSide(); }
        toast(man.note, 6000);
        addVideos();
      });
    } catch (e) { toast('Could not load the demo files. The demo works on the hosted page, not when index.html is opened straight from disk.', 7000); }
  }

  /* ---------------- analysis ---------------- */
  function analyseAll() {
    const bmList = {};
    state.trials.forEach(t => {
      const unloaded = BM_TYPES.has(t.meta.type) || (t.meta.type === 'RES' && t.meta.loadPct === 0);
      if (!unloaded) return;
      const r = E.analyse(t.rec, t.meta.type, engineOpts({ override: t.override }));
      if (!r.error && r.mass > 20) (bmList[t.meta.athlete] = bmList[t.meta.athlete] || []).push(r.mass);
    });
    for (const a in state.athletes) { const l = (bmList[a] || []).sort((x, y) => x - y); state.athletes[a].auto = l.length ? l[Math.floor(l.length / 2)] : null; }
    state.trials.forEach(reanalyse);
  }
  function reanalyse(t) {
    const A = state.athletes[t.meta.athlete] || {};
    t.result = E.analyse(t.rec, t.meta.type, engineOpts({ bodyMass: A.bm || A.auto || 0, override: t.override }));
  }
  const cur = () => state.trials.find(t => t.id === state.current);
  const ok = t => t.result && !t.result.error;
  const condKey = t => t.meta.type + '|' + groupName(t);
  function siblings(t) { return state.trials.filter(x => x.include && ok(x) && condKey(x) === condKey(t)); }
  function loadOf(t) { const M = t.result && t.result.metrics; if (M && M.externalLoadPct != null) return M.externalLoadPct; return t.meta.loadPct != null ? t.meta.loadPct : null; }
  // group trials by keyOf, order groups by sortVal (then name), colour by position or by colourOf
  function makeOrder(trials, keyOf, sortVal, colourOf) {
    const m = new Map();
    trials.forEach(t => { const k = keyOf(t); if (!m.has(k)) m.set(k, []); m.get(k).push(t); });
    const keys = [...m.keys()].sort((a, b) => { const va = sortVal(m.get(a)), vb = sortVal(m.get(b)); return (va == null ? 1e6 : va) - (vb == null ? 1e6 : vb) || a.localeCompare(b); });
    return { groups: m, keys, keyOf, colour: colourOf || (k => RAMP[Math.max(0, keys.indexOf(k)) % RAMP.length]) };
  }
  // a condition across tests carries its test ("AEL · Leo · 20") when Compare shows all tests
  const cmpCondKey = t => (state.cmp && state.cmp.type === '*' ? t.meta.type + ' · ' : '') + groupName(t);
  function conditionOrder(trials) { return makeOrder(trials, cmpCondKey, ts => mean(ts.map(loadOf))); }
  function mean(a) { const v = a.filter(x => x != null && isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; }
  function median(a) { const v = a.filter(x => x != null && isFinite(x)).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; }
  function stats(vals) {
    const v = vals.filter(x => x != null && isFinite(x)); const n = v.length; if (!n) return null;
    const m = v.reduce((a, b) => a + b, 0) / n; const s = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / (n - 1)) : null;
    const cv = s != null && Math.abs(m) > 1e-9 ? Math.abs(s / m * 100) : null;
    return { n, m, s, cv: cv != null && cv < 100 ? cv : null };
  }

  /* ---------------- sidebar ---------------- */
  function renderSide() {
    renderPickBar();
    const ath = $('#athletes'); ath.innerHTML = '';
    Object.keys(state.athletes).forEach(name => {
      const n = state.trials.filter(t => t.meta.athlete === name).length;
      if (!n) { delete state.athletes[name]; return; }
      const A = state.athletes[name];
      const box = el('div', { class: 'ath' });
      box.innerHTML = '<b>' + esc(name) + '</b><span class="n">' + n + ' trials</span>' +
        '<label for="bm-' + esc(name) + '">Body mass (kg)</label><input id="bm-' + esc(name) + '" type="number" step="0.1" min="0" value="' + (A.bm ? A.bm.toFixed(1) : '') + '" placeholder="' + (A.auto ? A.auto.toFixed(1) : 'kg') + '">' +
        '<span class="src">' + (A.bm ? 'Typed in' : A.auto ? 'Auto from unloaded trials' : 'Needed for external load and N/kg') + '</span>';
      box.querySelector('input').addEventListener('change', e => { const v = parseFloat(e.target.value); A.bm = v > 0 ? v : null; analyseAll(); renderAll(); });
      ath.appendChild(box);
    });
    const list = $('#trialList'); list.innerHTML = '';
    const groups = new Map();
    state.trials.forEach(t => { const k = t.meta.type + '|' + groupName(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
    groups.forEach(ts => {
      const m = ts[0].meta, key = (E.HEADLINE[m.type] || E.HEADLINE.Other)[0];
      const g = el('div', { class: 'tgroup' });
      g.innerHTML = '<h5><span><span class="badge">' + esc(m.type) + '</span>' + esc((multiAthlete() ? m.athlete + ' · ' : '') + condLabel(ts[0])) + '</span></h5>';
      const rows = el('div', { class: 'trows' });
      ts.forEach(t => {
        const r = t.result || {};
        const st = r.faults && r.faults.length ? '<span class="fault-tag" title="' + esc(r.faults.map(f => f[1]).join('. ')) + '">' + (r.faults.length > 1 ? r.faults.length + ' faults' : { sway: 'Sway', early: 'Early release', vibration: 'Vibration', landing: 'Landing' }[r.faults[0][0]] || 'Fault') + '</span>' : r.error ? '<span class="status err" title="' + esc(r.error) + '"></span>' : (r.warnings && r.warnings.length ? '<span class="status warn" title="' + esc(r.warnings.join(' ')) + '"></span>' : '');
        const kv = r.metrics && r.metrics[key] != null ? fmt(key, r.metrics[key]) + ' <small>' + esc(unit(key)) + '</small>' : '';
        const row = el('div', { class: 'trow' + (t.id === state.current ? ' active' : ''), title: t.meta.base });
        row.innerHTML = '<input type="checkbox" ' + (t.include ? 'checked' : '') + ' title="Include in Compare and Results" aria-label="Include ' + esc(t.meta.base) + '"><span class="nm">' + (t.meta.trial != null ? 'Trial ' + t.meta.trial : esc(t.meta.base)) + st + '</span><span class="kv">' + kv + '</span><button class="x" title="Remove" aria-label="Remove">×</button>';
        if (state.cmp.sel.includes(t.id)) row.classList.add('picked');
        row.addEventListener('click', e => {
          if (e.target.closest('input,button')) return;
          if (e.metaKey || e.ctrlKey || e.shiftKey) { e.preventDefault(); pickForCompare(t); return; }
          state.current = t.id; setTab('trial'); renderSide();
        });
        row.querySelector('input').addEventListener('change', e => { t.include = e.target.checked; renderSide(); if (state.tab !== 'trial') setTab(state.tab); else renderTrial(); });
        row.querySelector('.x').addEventListener('click', () => { state.trials = state.trials.filter(x => x !== t); state.cmp.sel = state.cmp.sel.filter(id => id !== t.id); if (state.current === t.id) state.current = state.trials[0] ? state.trials[0].id : null; analyseAll(); renderAll(); });
        rows.appendChild(row);
      });
      g.appendChild(rows);
      const sel = el('select', { 'aria-label': 'Test type for this group', title: 'Change test type for this group' });
      sel.innerHTML = TYPES.map(x => '<option' + (x === m.type ? ' selected' : '') + '>' + x + '</option>').join('');
      sel.addEventListener('change', e => { ts.forEach(t => { t.meta.type = e.target.value; t.override = {}; }); sortTrials(); analyseAll(); renderAll(); });
      g.querySelector('h5').appendChild(sel);
      list.appendChild(g);
    });
  }

  /* ---------------- trial view ---------------- */
  function renderTrial() {
    const t = cur();
    $('#empty').hidden = !!t; $('#trialView').hidden = !t;
    if (!t) { if (chart) { chart.destroy(); chart = null; } FV.layout(null); return; }
    const r = t.result, M = r.metrics;
    $('#trialTitle').textContent = t.meta.base;
    const chips = [];
    chips.push('<span class="chip dark">' + esc(E.TEST_NAMES[t.meta.type] || t.meta.type) + (t.typeAuto ? ' · detected' : '') + '</span>');
    if (t.meta.condition) chips.push('<span class="chip">' + esc(t.meta.condition) + '</span>');
    if (M.externalLoadPct != null) chips.push('<span class="chip yellow">Load ' + fmt('externalLoadPct', M.externalLoadPct) + '% BM · ' + fmt('externalLoad', M.externalLoad) + ' kg</span>');
    if (M.systemMass) chips.push('<span class="chip">System ' + fmt('systemMass', M.systemMass) + ' kg</span>');
    if (r.velocityMethod) chips.push('<span class="chip">' + esc(r.velocityMethod) + '</span>');
    chips.push('<span class="chip">' + t.rec.fs + ' Hz · ' + t.rec.plates.length + ' plate' + (t.rec.plates.length > 1 ? 's' : '') + '</span>');
    if (t.rec.date) chips.push('<span class="chip">' + esc(t.rec.date) + '</span>');
    $('#trialChips').innerHTML = chips.join('');
    const al = $('#alerts'); al.innerHTML = '';
    if (r.error) al.appendChild(el('div', { class: 'alert err' }, '<b>Could not analyse.</b> ' + esc(r.error) + ' Try another test type, check the trial, or set the onset by hand.'));
    (r.warnings || []).forEach(w => al.appendChild(el('div', { class: 'alert warn' }, esc(w))));
    (r.notes || []).forEach(w => al.appendChild(el('div', { class: 'alert note' }, esc(w))));
    if (t.override.onset != null) al.appendChild(el('div', { class: 'alert note' }, 'Onset placed by hand at ' + (t.override.onset / t.rec.fs).toFixed(3) + ' s.'));
    renderRibbon(t); renderHero(t); renderToggles(t); drawTrialChart(t); renderInsights(t); renderJumps(t); renderMetricGroups(t);
    $('#btnResetOnset').hidden = t.override.onset == null;
  }

  function ribbonSegments(r) {
    const ph = (r.phases || []).filter(p => p.i1 > p.i0).slice().sort((a, b) => a.i0 - b.i0);
    const segs = [];
    ph.forEach((p, i) => {
      const prev = segs[segs.length - 1];
      if (prev && p.i0 > prev.i1 + 3) {
        const isFlight = r.events.takeoff != null && r.events.touchdown != null && prev.i1 >= r.events.takeoff - 3 && p.i0 <= r.events.touchdown + 3;
        segs.push({ name: isFlight ? 'Flight' : '', cls: isFlight ? 'flight' : 'gap', i0: prev.i1, i1: p.i0 });
      }
      const s0 = prev ? Math.max(p.i0, prev.i1) : p.i0;
      if (p.i1 > s0) segs.push({ name: phaseName(p), cls: p.cls, i0: s0, i1: p.i1 });
    });
    return segs;
  }
  function renderRibbon(t) {
    const r = t.result, box = $('#ribbon'); box.innerHTML = '';
    if (r.error || t.meta.type === 'RJ') return;
    const segs = ribbonSegments(r); if (!segs.length) return;
    const fs = t.rec.fs, total = segs[segs.length - 1].i1 - segs[0].i0;
    box.innerHTML = segs.map(s => {
      const ms = Math.round((s.i1 - s.i0) / fs * 1000), w = Math.max(0.6, 100 * (s.i1 - s.i0) / total);
      const col = s.cls === 'gap' ? '#e4e4e0' : (PC[s.cls] || '#a3a8b3');
      return '<div class="seg' + (LIGHT.has(s.cls) || s.cls === 'gap' ? ' light' : '') + '" style="flex:' + w.toFixed(2) + ' 1 0;background:' + col + '" title="' + esc(s.name) + ' ' + ms + ' ms">' + (w > 7 ? '<b>' + esc(s.name) + '</b><span>' + ms + ' ms</span>' : '') + '</div>';
    }).join('');
  }

  function renderHero(t) {
    const r = t.result, M = r.metrics, box = $('#hero'); box.innerHTML = '';
    const keys = (E.HEADLINE[t.meta.type] || E.HEADLINE.Other).filter(k => M[k] != null && isFinite(M[k]));
    const sib = siblings(t);
    box.innerHTML = keys.map((k, i) => {
      let d = '';
      const vals = sib.map(x => x.result.metrics[k]).filter(v => v != null && isFinite(v));
      if (vals.length >= 2) {
        const m = mean(vals), delta = num(k, M[k]) - num(k, m), dir = DIR[k] || 0;
        const rel = Math.abs(delta) > Math.abs(num(k, m)) * 0.005;
        const cls = dir && rel ? (delta * dir > 0 ? 'good' : 'bad') : '';
        const sorted = vals.slice().sort((a, b) => dir < 0 ? a - b : b - a);
        const best = dir && sorted[0] === M[k] ? ' · best of ' + vals.length : '';
        d = '<div class="d ' + cls + '">' + (delta >= 0 ? '+' : '−') + fmtN(Math.abs(delta), dp(k)) + ' vs ' + esc(t.meta.condition || 'condition') + ' mean' + best + '</div>';
      }
      return '<div class="m' + (i === 0 ? ' key' : '') + '" title="' + esc(E.MD[k] ? E.MD[k][3] : '') + '"><div class="k">' + esc(label(k)) + '</div><div class="v">' + fmt(k, M[k]) + '<span class="u">' + esc(unit(k)) + '</span></div>' + d + '</div>';
    }).join('');
  }

  function renderToggles(t) {
    const tg = $('#seriesToggles'); tg.innerHTML = '';
    const two = t.rec.plates.length === 2, hasV = !!t.result.v;
    [['F', 'Total'], ['L', sideL()], ['R', sideR()], ['v', 'Velocity'], ['s', 'Displacement'], ['P', 'Power']].forEach(([k, lab]) => {
      if ((k === 'L' || k === 'R') && !two) return;
      if ('vsP'.includes(k) && !hasV) return;
      const b = el('button', { class: state.show[k] ? 'on' : '', 'aria-pressed': String(!!state.show[k]) }, '<i style="background:' + SERIES_COL[k] + '"></i>' + lab);
      b.addEventListener('click', () => { state.show[k] = !state.show[k]; renderToggles(t); drawTrialChart(t); });
      tg.appendChild(b);
    });
  }

  function yScaleFactor(r, u) { if (u === 'BW') return 1 / (r.SW || 1); if (u === 'NKG') return 1 / ((r.S && r.S.bodyMass) || r.mass || 1); return 1; }
  const yUnitLabel = u => u === 'BW' ? 'Force (× system weight)' : u === 'NKG' ? 'Force (N/kg body mass)' : 'Force (N)';
  const clean = a => Array.from(a, x => (x == null || !isFinite(x)) ? null : x);
  const axisBase = { stroke: '#6b7079', font: '12px ' + FONT, labelFont: '600 12.5px ' + FONT, grid: { stroke: '#eeeeea', width: 1 }, ticks: { stroke: '#e4e4e0', width: 1, size: 4 } };

  function drawTrialChart(t) {
    const r = t.result, wrap = $('#chart');
    if (chart) { chart.destroy(); chart = null; }
    wrap.innerHTML = '';
    FV.layout(t);
    if (!r || !r.F) { FV.after(t, null); return; }
    const fs = t.rec.fs, n = r.F.length, k = yScaleFactor(r, state.yUnit);
    const x = Array.from({ length: n }, (_, i) => i / fs);
    const yun = state.yUnit === 'N' ? 'N' : state.yUnit === 'BW' ? '×SW' : 'N/kg', ydp = state.yUnit === 'N' ? 0 : 2;
    const fv = (d, un) => (u, v) => v == null ? '–' : v.toFixed(d) + ' ' + un;
    const data = [x], series = [{ label: 'Time', value: (u, v) => v == null ? '–' : v.toFixed(3) + ' s' }];
    const add = (arr, o) => { data.push(arr); series.push(o); };
    add(clean(r.F.map(v => v * k)), { label: 'Total', stroke: SERIES_COL.F, width: 2, scale: 'y', show: state.show.F, value: fv(ydp, yun) });
    if (r.L) {
      add(clean(r.L.map(v => v * k)), { label: sideL(), stroke: SERIES_COL.L, width: 1.2, scale: 'y', show: state.show.L, value: fv(ydp, yun) });
      add(clean(r.R.map(v => v * k)), { label: sideR(), stroke: SERIES_COL.R, width: 1.2, scale: 'y', show: state.show.R, value: fv(ydp, yun) });
    }
    if (r.v) {
      add(clean(r.v), { label: 'Velocity', stroke: SERIES_COL.v, width: 1.6, dash: [6, 4], scale: 'v', show: state.show.v, value: fv(2, 'm/s') });
      add(clean(Array.from(r.s, x => x * 100)), { label: 'Displacement', stroke: SERIES_COL.s, width: 1.6, dash: [2, 3], scale: 's', show: state.show.s, value: fv(1, 'cm') });
      add(clean(Array.from(r.F, (f, i) => f * r.v[i])), { label: 'Power', stroke: SERIES_COL.P, width: 1.3, scale: 'P', show: state.show.P, value: fv(0, 'W') });
    }
    // invisible series whose hover readout is the phase under the cursor
    add(new Array(n).fill(0), { label: 'Phase', scale: 'ph', stroke: 'transparent', width: 0, points: { show: false }, value: (u, v, si, i) => phaseAt(r, i) });
    const evIdx = Object.values(r.events || {}).filter(v => v != null);
    let x0 = 0, x1 = n / fs;
    if (evIdx.length) { const lo = Math.min(...evIdx), hi = Math.max(...evIdx, ...(r.phases || []).map(p => p.i1)); x0 = Math.max(0, lo / fs - 0.35); x1 = Math.min(n / fs, hi / fs + 0.3); }
    if ((t.meta.type === 'RES' || t.meta.type === 'DL') && r.events.touchdown != null) {
      const hold = (r.phases || []).find(p => p.key === 'hold'), onset = r.events.onset != null ? r.events.onset : r.events.touchdown;
      x0 = Math.max(0, onset / fs - 0.2); x1 = Math.min(n / fs, (hold ? hold.i0 : (r.events.stable || r.events.touchdown + 0.6 * fs)) / fs + 0.35);
    }
    chart = new uPlot({
      width: Math.max(320, wrap.clientWidth || 900), height: 440,
      padding: [50, 8, 0, 0],
      scales: { x: { time: false, min: x0, max: x1 }, y: {}, v: {}, s: {}, P: {}, ph: { range: [0, 1] } },
      axes: [
        Object.assign({}, axisBase, { label: 'Time (s)' }),
        Object.assign({}, axisBase, { scale: 'y', label: yUnitLabel(state.yUnit), size: 62 }),
        Object.assign({}, axisBase, { scale: 'v', side: 1, label: 'Velocity (m/s)', grid: { show: false }, show: !!(state.show.v && r.v), size: 56, stroke: SERIES_COL.v })
      ],
      series, legend: { live: true },
      // with a video attached a plain drag scrubs it; Shift-drag still zooms
      cursor: { drag: { x: true, y: false }, points: { size: 7 }, sync: { key: 'fl-trial' }, bind: { mousedown: (u, targ, handler) => e => { if (FV.scrubbing(t) && !e.shiftKey) return; handler(e); } } },
      hooks: { drawClear: [u => drawPhases(u, r, fs)], draw: [u => drawEvents(u, r, fs, k)], setCursor: [u => FV.onCursor(t, u)], setScale: [(u, key) => { if (key === 'x') FV.onZoom(u); }] }
    }, data, wrap);
    FV.after(t, chart);
    chart.over.addEventListener('click', () => {
      if (!state.picking) return;
      const xv = chart.posToVal(chart.cursor.left, 'x');
      t.override = Object.assign({}, t.override, { onset: Math.max(0, Math.round(xv * fs)) });
      stopPicking(); reanalyse(t); renderSide(); renderTrial();
    });
  }
  function hexA(hex, a) { const n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; }
  // phase bands across the plot, with each phase named (and timed) in a strip along the top
  // label inside a box if it fits; returns false when it does not
  function labelInBox(c, txt, sub, x0, x1, y, col, px) {
    const pad = 5 * px, room = x1 - x0 - 2 * pad;
    c.font = '700 ' + (11.5 * px) + 'px ' + FONT;
    const full = sub ? txt + '  ' + sub : txt;
    const s = c.measureText(full).width <= room ? full : c.measureText(txt).width <= room ? txt : null;
    if (!s) return false;
    c.fillStyle = col; c.fillText(s, x0 + pad, y);
    return true;
  }
  function drawPhases(u, r, fs) {
    const c = u.ctx, { top, height, left, width } = u.bbox, px = devicePixelRatio;
    const H = 20 * px, gap = 4 * px;
    c.save();
    c.beginPath(); c.rect(left, top - H - gap - 22 * px, width, height + H + gap + 22 * px); c.clip();
    if (r.weighWin) {
      const a = u.valToPos(r.weighWin.s / fs, 'x', true), b = u.valToPos(r.weighWin.e / fs, 'x', true);
      c.fillStyle = 'rgba(22,24,29,.05)'; c.fillRect(a, top, b - a, height);
      c.fillStyle = '#e4e4e0'; c.fillRect(a, top - H - gap, b - a, H);
      c.textBaseline = 'middle'; labelInBox(c, 'Weighing', '', Math.max(a, left), Math.min(b, left + width), top - gap - H / 2, '#3b3f47', px);
    }
    c.textBaseline = 'middle';
    let lastOver = -1e9;
    ribbonSegments(r).forEach(s => {
      if (s.cls === 'gap') return;
      const a = u.valToPos(s.i0 / fs, 'x', true), b = u.valToPos(s.i1 / fs, 'x', true), col = PC[s.cls] || '#a3a8b3';
      c.fillStyle = hexA(col, s.cls === 'hold' ? 0.16 : 0.12); c.fillRect(a, top, Math.max(1, b - a), height);
      c.fillStyle = col; c.fillRect(a, top - H - gap, Math.max(1, b - a), H);
      c.fillStyle = '#ffffff'; c.fillRect(b - px * 0.5, top - H - gap, px, H);   // separator between phases
      const ms = Math.round((s.i1 - s.i0) / fs * 1000) + ' ms';
      if (!labelInBox(c, s.name, ms, Math.max(a, left), Math.min(b, left + width), top - gap - H / 2, LIGHT.has(s.cls) ? '#16181d' : '#ffffff', px) && b > left && a < left + width) {
        // too narrow: name it in the row above the strip, in the phase colour, with a tick down to its box
        c.font = '700 ' + (11.5 * px) + 'px ' + FONT;
        const txt = s.name + ' ' + ms, w = c.measureText(txt).width, x = Math.max(a, lastOver + 8 * px), y = top - H - gap - 11 * px;
        if (x + w <= left + width) {
          c.fillStyle = s.cls === 'hold' || s.cls === 'freefall' || s.cls === 'flight' ? '#6b7079' : col; c.fillText(txt, x, y);
          c.fillRect((a + b) / 2 - px / 2, y + 6 * px, px, 5 * px);
          lastOver = x + w;
        }
      }
    });
    // braking windows (impact / reflex / voluntary) as a labelled strip along the bottom of the braking phase
    const brake = (r.phases || []).find(p => p.key === 'braking'), WH = 16 * px;
    (r.windows || []).forEach(w => {
      const i1 = brake ? Math.min(w.i1, Math.max(brake.i1, w.i0)) : w.i1; if (i1 <= w.i0) return;
      const a = u.valToPos(w.i0 / fs, 'x', true), b = u.valToPos(i1 / fs, 'x', true);
      c.fillStyle = PC[w.key]; c.fillRect(a, top + height - WH, Math.max(1, b - a), WH);
      labelInBox(c, { impact: 'Impact', reflex: 'Reflex', voluntary: 'Voluntary' }[w.key], '', a, b, top + height - WH / 2, w.key === 'voluntary' ? '#16181d' : '#ffffff', px);
    });
    c.restore();
  }
  // system weight reference line only: the phases now carry the labels
  function drawEvents(u, r, fs, k) {
    const c = u.ctx, { left, width } = u.bbox, px = devicePixelRatio;
    if (!r.SW) return;
    c.save();
    const yp = u.valToPos(r.SW * k, 'y', true);
    c.setLineDash([3 * px, 4 * px]); c.strokeStyle = '#9a9ea6'; c.lineWidth = px;
    c.beginPath(); c.moveTo(left, yp); c.lineTo(left + width, yp); c.stroke();
    c.setLineDash([]); c.font = '600 ' + (11 * px) + 'px ' + FONT; c.fillStyle = '#6b7079'; c.textBaseline = 'bottom';
    c.fillText('System weight', left + width - c.measureText('System weight').width - 6 * px, yp - 3 * px);
    c.restore();
  }
  // phase name at a sample, for the hover readout
  function phaseAt(r, i) {
    if (i == null) return '–';
    const s = ribbonSegments(r).find(x => i >= x.i0 && i < x.i1);
    if (s && s.name) return s.name;
    if (r.weighWin && i >= r.weighWin.s && i < r.weighWin.e) return 'Weighing';
    return '–';
  }

  /* ---------------- insight panels ---------------- */
  function renderInsights(t) {
    const box = $('#insights'); box.innerHTML = '';
    const r = t.result; if (r.error) return;
    if ((t.meta.type === 'RES' || t.meta.type === 'DL') && r.events.touchdown != null && r.events.lowestPoint != null) {
      box.appendChild(brakingSignature(t)); box.appendChild(stickPanel(t));
    } else if (t.meta.type === 'CMJ' && r.events.minDisplacement != null) {
      box.appendChild(cmjStrategy(t)); box.appendChild(cmjJordan(t));
    }
  }
  function kpis(M, keys) { return '<div class="kpis">' + keys.filter(k => M[k] != null && isFinite(M[k])).map(k => '<div title="' + esc(E.MD[k] ? E.MD[k][3] : '') + '"><div class="k">' + esc(label(k)) + '</div><div class="v">' + fmt(k, M[k]) + '<span class="u">' + esc(unit(k)) + '</span></div></div>').join('') + '</div>'; }
  function selfCompare(t, key, lowerBetter, words) {
    const all = state.trials.filter(x => x.include && ok(x) && x.meta.athlete === t.meta.athlete && x.meta.type === t.meta.type).map(x => x.result.metrics[key]);
    const med = median(all), v = t.result.metrics[key];
    if (all.length < 3 || med == null || v == null) return '';
    const diff = (v - med) / Math.abs(med || 1);
    const better = lowerBetter ? diff < -0.05 : diff > 0.05, worse = lowerBetter ? diff > 0.05 : diff < -0.05;
    return '<span class="pill ' + (better ? 'good' : worse ? 'bad' : 'mid') + '">' + (better ? words[0] : worse ? words[2] : words[1]) + '</span> <span class="hint">vs your median of ' + all.length + ' ' + esc(t.meta.type) + ' trials</span>';
  }

  // SVG helpers
  function svgFrame(W, H, pad) { return { W, H, pad, iw: W - pad.l - pad.r, ih: H - pad.t - pad.b }; }
  const sx = (f, v, lo, hi) => f.pad.l + (v - lo) / (hi - lo || 1) * f.iw;
  const sy = (f, v, lo, hi) => f.pad.t + f.ih - (v - lo) / (hi - lo || 1) * f.ih;
  function niceTicks(lo, hi, n) { const span = hi - lo || 1, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0))), err = step0 / mag; const step = mag * (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1); const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10)); return out; }
  const T = (x, y, s, o) => '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '"' + (o || '') + '>' + esc(s) + '</text>';

  function brakingSignature(t) {
    const r = t.result, M = r.metrics, F = r.F, fs = t.rec.fs, SW = r.SW, td = r.events.touchdown, low = r.events.lowestPoint;
    const end = Math.min(F.length - 1, Math.max(low, td + Math.round(0.2 * fs)) + Math.round(0.04 * fs), td + Math.round(0.7 * fs));
    const st = td - Math.round(0.03 * fs);
    const f = svgFrame(560, 270, { l: 44, r: 46, t: 28, b: 36 });
    let fmax = 0; for (let i = st; i <= end; i++) fmax = Math.max(fmax, F[i] / SW);
    const yHi = Math.ceil(fmax * 2) / 2, xLo = (st - td) / fs * 1000, xHi = (end - td) / fs * 1000;
    const X = ms => sx(f, ms, xLo, xHi), Y = v => sy(f, v, 0, yHi), Yp = p => sy(f, p, 0, 100);
    let s = '<svg viewBox="0 0 ' + f.W + ' ' + f.H + '" role="img" aria-label="Force and cumulative braking impulse after touchdown" font-family=\'' + FONT + '\' font-size="13">';
    const brake = (r.phases || []).find(p => p.key === 'braking');
    (r.windows || []).forEach(w => {
      const a = X((w.i0 - td) / fs * 1000), b = X((Math.min(w.i1, end) - td) / fs * 1000); if (b <= a) return;
      s += '<rect x="' + a + '" y="' + f.pad.t + '" width="' + (b - a) + '" height="' + f.ih + '" fill="' + hexA(PC[w.key], .13) + '"/>';
      s += '<rect x="' + a + '" y="' + (f.pad.t - 8) + '" width="' + (b - a) + '" height="5" fill="' + PC[w.key] + '"/>';
      if (b - a > 46) s += T(a + 4, f.pad.t - 12, { impact: 'Impact', reflex: 'Reflex', voluntary: 'Voluntary' }[w.key], ' font-weight="700" fill="#3b3f47"');
    });
    niceTicks(0, yHi, 4).forEach(v => { s += '<line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#eeeeea"/>' + T(f.pad.l - 6, Y(v) + 4, v + '', ' text-anchor="end" fill="#6b7079"'); });
    [0, 25, 50, 75, 100].forEach(p => { s += T(f.W - f.pad.r + 6, Yp(p) + 4, p + '%', ' fill="#e5484d"'); });
    niceTicks(Math.max(0, xLo), xHi, 7).forEach(ms => { s += T(X(ms), f.H - f.pad.b + 16, ms + '', ' text-anchor="middle" fill="#6b7079"'); });
    s += T(f.pad.l + f.iw / 2, f.H - 4, 'ms after touchdown', ' text-anchor="middle" fill="#3b3f47" font-weight="600"');
    s += T(6, f.pad.t - 12, '×SW', ' fill="#3b3f47" font-weight="600"');
    s += '<line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(1) + '" y2="' + Y(1) + '" stroke="#9a9ea6" stroke-dasharray="3 4"/>';
    let p = '', q = '', cum = 0; const need = r.mass * Math.abs(M.contactVelocity);
    for (let i = st; i <= end; i++) {
      const xx = X((i - td) / fs * 1000).toFixed(1);
      p += (i === st ? 'M' : 'L') + xx + ' ' + Y(F[i] / SW).toFixed(1);
      if (i > td) cum += 0.5 * ((F[i - 1] - SW) + (F[i] - SW)) / fs;
      if (i >= td) q += (i === td ? 'M' : 'L') + xx + ' ' + Yp(Math.max(0, Math.min(105, 100 * cum / need))).toFixed(1);
    }
    s += '<path d="' + p + '" fill="none" stroke="#16181d" stroke-width="2"/>';
    s += '<path d="' + q + '" fill="none" stroke="#e5484d" stroke-width="2.2" stroke-dasharray="6 4"/>';
    const mark = (ms, txt, col, yb) => { if (ms == null || ms > xHi) return ''; const xx = X(ms), w = txt.length * 7.3 + 10, right = xx + 3 + w > f.W - f.pad.r, bx = right ? xx - 3 - w : xx + 3; return '<line x1="' + xx + '" x2="' + xx + '" y1="' + f.pad.t + '" y2="' + (f.pad.t + f.ih) + '" stroke="' + col + '" stroke-width="1.5"/>' + '<rect x="' + bx + '" y="' + (yb - 14) + '" width="' + w + '" height="19" rx="4" fill="' + col + '"/>' + T(bx + 5, yb, txt, ' fill="#fff" font-weight="700"'); };
    s += mark(M.brakingCentroid != null ? M.brakingCentroid * 1000 : null, 'centroid ' + fmt('brakingCentroid', M.brakingCentroid) + ' ms', '#16181d', f.pad.t + f.ih - 8);
    s += mark(M.timeTo90Stop != null ? M.timeTo90Stop * 1000 : null, '90% stop', '#e5484d', f.pad.t + 18);
    s += '</svg>';
    const shares = [['impact', M.shareImpact], ['reflex', M.shareReflex], ['voluntary', M.shareVoluntary]];
    const pos = shares.map(([k, v]) => [k, Math.max(0, v || 0)]); const tot = pos.reduce((a, b) => a + b[1], 0) || 1;
    const stack = '<div class="stack">' + pos.map(([k, v], i) => '<div style="width:' + (100 * v / tot) + '%;background:' + PC[k] + ';color:' + (k === 'voluntary' ? '#16181d' : '#fff') + '">' + (v / tot > 0.08 ? Math.round(shares[i][1]) + '%' : '') + '</div>').join('') + '</div>';
    const leg = '<div class="legend-row"><span><i style="background:' + PC.impact + '"></i>Impact 0–50 ms</span><span><i style="background:' + PC.reflex + '"></i>Reflex window 50–100 ms</span><span><i style="background:' + PC.voluntary + '"></i>Voluntary &gt; 100 ms</span><span><i style="background:#e5484d;height:3px"></i>Braking done (%)</span></div>';
    const d = el('section', { class: 'insight' });
    d.innerHTML = '<h3>Braking signature</h3><p class="sub">How fast the brakes go on after touchdown. Black line = force; dashed red = share of the stopping impulse (m·|v contact|) done so far.</p>' + s + stack + leg +
      kpis(M, ['brakingFrontLoad100', 'brakingCentroid', 'impactActiveRatio', 'timeToPeakActiveBraking', 'activeBrakingRFD', 'stoppingDistance']) +
      '<p class="verdict"><b>Brake timing:</b> ' + (selfCompare(t, 'brakingCentroid', true, ['Earlier than usual', 'Typical for you', 'Later than usual']) || 'load 3 or more catches to compare against your own median.') + '</p>';
    return d;
  }

  function stickPanel(t) {
    const r = t.result, M = r.metrics, F = r.F, fs = t.rec.fs, SW = r.SW;
    const brake = (r.phases || []).find(p => p.key === 'braking');
    const a0 = brake ? brake.i1 : r.events.lowestPoint, stable = r.events.stable;
    const b0 = Math.min(F.length - 1, (stable != null ? Math.max(stable, a0) : a0) + Math.round(0.6 * fs));
    const start = Math.max(0, a0 - Math.round(0.05 * fs));
    const f = svgFrame(560, 220, { l: 48, r: 12, t: 18, b: 36 });
    let dmax = 6; for (let i = start; i <= b0; i++) dmax = Math.max(dmax, Math.abs(100 * (F[i] - SW) / SW));
    const yHi = Math.min(60, Math.ceil(dmax / 5) * 5), band = state.settings.ttsBandPct || 5;
    const X = i => sx(f, (i - a0) / fs * 1000, (start - a0) / fs * 1000, (b0 - a0) / fs * 1000), Y = v => sy(f, v, -yHi, yHi);
    let s = '<svg viewBox="0 0 ' + f.W + ' ' + f.H + '" role="img" aria-label="Force deviation from system weight after the catch" font-family=\'' + FONT + '\' font-size="13">';
    s += '<rect x="' + f.pad.l + '" y="' + Y(band) + '" width="' + f.iw + '" height="' + (Y(-band) - Y(band)) + '" fill="' + hexA(PC.stick, .16) + '"/>';
    niceTicks(-yHi, yHi, 4).forEach(v => { s += '<line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + (v === 0 ? '#9a9ea6' : '#eeeeea') + '"' + (v === 0 ? ' stroke-dasharray="3 4"' : '') + '/>' + T(f.pad.l - 6, Y(v) + 4, (v > 0 ? '+' : '') + v + '%', ' text-anchor="end" fill="#6b7079"'); });
    let p = ''; for (let i = start; i <= b0; i++) p += (i === start ? 'M' : 'L') + X(i).toFixed(1) + ' ' + Y(Math.max(-yHi, Math.min(yHi, 100 * (F[i] - SW) / SW))).toFixed(1);
    s += '<path d="' + p + '" fill="none" stroke="#16181d" stroke-width="1.8"/>';
    if (stable != null && stable <= b0) { const xx = X(Math.max(stable, start)); s += '<line x1="' + xx + '" x2="' + xx + '" y1="' + f.pad.t + '" y2="' + (f.pad.t + f.ih) + '" stroke="' + PC.stick + '" stroke-width="2"/>' + T(xx + 5, f.pad.t + 12, 'stable', ' fill="' + PC.stick + '" font-weight="700"'); }
    niceTicks((start - a0) / fs * 1000, (b0 - a0) / fs * 1000, 6).forEach(ms => { s += T(X(a0 + ms / 1000 * fs), f.H - f.pad.b + 16, Math.round(ms) + '', ' text-anchor="middle" fill="#6b7079"'); });
    s += T(f.pad.l + f.iw / 2, f.H - 4, 'ms after ' + (state.settings.brakeEnd === 'stop' ? 'the stop' : 'zero velocity (lowest point)'), ' text-anchor="middle" fill="#3b3f47" font-weight="600"');
    s += '</svg>';
    const d = el('section', { class: 'insight' });
    d.innerHTML = '<h3>Stick</h3><p class="sub">"Be the statue": force around system weight after the catch. The band is ±' + band + '%; stable means staying inside it for ' + (state.settings.ttsHold || 1) + ' s (Hawkin).</p>' + s +
      kpis(M, ['timeToStabilisation', 'reboundHeight', 'stickOscillations', 'steadinessSD', 'stabilisationPhase']) +
      '<p class="verdict"><b>Stick:</b> ' + (selfCompare(t, 'timeToStabilisation', true, ['Quicker to settle than usual', 'Typical for you', 'Slower to settle than usual']) || 'load 3 or more catches to compare against your own median.') + '</p>';
    return d;
  }

  function cmjStrategy(t) {
    const r = t.result, M = r.metrics, F = r.F, fs = t.rec.fs, SW = r.SW, ev = r.events;
    const st = Math.max(0, ev.onset - Math.round(0.05 * fs)), end = Math.min(F.length - 1, ev.takeoff + Math.round(0.03 * fs));
    const f = svgFrame(560, 270, { l: 52, r: 12, t: 20, b: 36 });
    let fmax = 0; for (let i = st; i <= end; i++) fmax = Math.max(fmax, F[i]);
    const yHi = niceTicks(0, fmax * 1.05, 4).slice(-1)[0] || fmax;
    const X = i => sx(f, (i - st) / fs, 0, (end - st) / fs), Y = v => sy(f, v, 0, Math.max(yHi, fmax));
    let s = '<svg viewBox="0 0 ' + f.W + ' ' + f.H + '" role="img" aria-label="CMJ force with braking area shaded" font-family=\'' + FONT + '\' font-size="13">';
    niceTicks(0, Math.max(yHi, fmax), 4).forEach(v => { s += '<line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#eeeeea"/>' + T(f.pad.l - 6, Y(v) + 4, v + '', ' text-anchor="end" fill="#6b7079"'); });
    const area = (a, b, col) => { let d = 'M' + X(a) + ' ' + Y(SW); for (let i = a; i <= b; i++) d += 'L' + X(i).toFixed(1) + ' ' + Y(Math.max(SW, F[i])).toFixed(1); d += 'L' + X(b) + ' ' + Y(SW) + 'Z'; return '<path d="' + d + '" fill="' + col + '"/>'; };
    s += area(ev.peakNegVelocity, ev.minDisplacement, hexA('#3e63dd', .45)) + area(ev.minDisplacement, ev.takeoff, hexA('#3e63dd', .12));
    const late0 = ev.takeoff - Math.round(0.25 * (ev.takeoff - ev.onset));
    s += '<rect x="' + X(late0) + '" y="' + f.pad.t + '" width="' + (X(ev.takeoff) - X(late0)) + '" height="' + f.ih + '" fill="none" stroke="#e5484d" stroke-dasharray="4 4"/>' + T(X(late0) - 4, f.pad.t + 14, 'late 25%', ' fill="#e5484d" font-weight="700" text-anchor="end"');
    s += '<line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(SW) + '" y2="' + Y(SW) + '" stroke="#9a9ea6" stroke-dasharray="3 4"/>';
    let p = ''; for (let i = st; i <= end; i++) p += (i === st ? 'M' : 'L') + X(i).toFixed(1) + ' ' + Y(F[i]).toFixed(1);
    s += '<path d="' + p + '" fill="none" stroke="#16181d" stroke-width="2"/>';
    niceTicks(0, (end - st) / fs, 6).forEach(v => { s += T(X(st + v * fs), f.H - f.pad.b + 16, v.toFixed(1), ' text-anchor="middle" fill="#6b7079"'); });
    s += T(f.pad.l + f.iw / 2, f.H - 4, 's from 50 ms before onset', ' text-anchor="middle" fill="#3b3f47" font-weight="600"') + T(6, 12, 'N', ' fill="#3b3f47" font-weight="600"') + '</svg>';
    const d = el('section', { class: 'insight' });
    d.innerHTML = '<h3>Braking strategy</h3><p class="sub">After the Integrative Neuromuscular Sport Performance Lab (Matt Jordan) figure. Dark blue = braking net impulse; light blue = propulsion. "Optimal braking" puts force in early; "braking deficient" saves it for a late spike.</p>' + s +
      kpis(M, ['brakingImpulseShare', 'forceCentroidPct', 'lateSpikeRatio', 'eccDecelRFD', 'relBrakingNetImpulse', 'countermovementDepth']) +
      '<p class="verdict"><b>Pattern:</b> ' + (selfCompare(t, 'forceCentroidPct', true, ['Earlier force than usual', 'Typical for you', 'Later force than usual']) || 'load 3 or more CMJs to compare against your own median.') + '</p>';
    return d;
  }
  function cmjJordan(t) {
    const M = t.result.metrics;
    const d = el('section', { class: 'insight' });
    const asym = ['asymBrakingImpulse', 'asymPropulsiveImpulse', 'asymLandingImpulse'].filter(k => M[k] != null);
    d.innerHTML = '<h3>Stretch-shortening cycle profile</h3><p class="sub">The CMJ metrics Matt Jordan uses for SSC capacity and return to performance: net eccentric deceleration impulse, concentric impulse in the first 100 ms, Δ(Vmax − Vtakeoff) and phase-specific impulse asymmetry.</p>' +
      kpis(M, ['relBrakingNetImpulse', 'relConcImpulse100', 'deltaVmaxVto', 'eccConcMeanForceRatio', 'stiffness', 'relPeakPropulsivePower']) +
      (asym.length ? '<h3 style="margin-top:18px;font-size:15px">Phase impulse asymmetry</h3>' + asym.map(k => {
        const v = M[k], w = Math.min(50, Math.abs(v)) / 50 * 50;
        return '<div class="sig-row"><span>' + esc(label(k).replace('L/R ', '')) + '</span><div style="position:relative;height:22px;background:var(--plane);border-radius:6px"><div style="position:absolute;left:50%;top:0;bottom:0;width:2px;background:#16181d"></div><div style="position:absolute;top:4px;bottom:4px;border-radius:4px;background:' + (Math.abs(v) > 10 ? '#e5484d' : '#3e63dd') + ';' + (v >= 0 ? 'left:50%;width:' + w + '%' : 'right:50%;width:' + w + '%') + '"></div><span style="position:absolute;' + (v >= 0 ? 'right:6px' : 'left:6px') + ';top:2px;font-size:12px;font-weight:700">' + (v >= 0 ? sideR() + ' +' : sideL() + ' ') + fmtN(Math.abs(v), 1) + '%</span></div></div>';
      }).join('') : '');
    return d;
  }

  function renderJumps(t) {
    const box = $('#jumpsTable'); box.innerHTML = '';
    const j = t.result.jumps; if (!j) return;
    let h = '<section class="panel"><div class="panel-head"><h3>Every jump</h3></div><div class="table-scroll" style="border:none"><table class="data"><tr><th class="l">Jump</th><th>Contact (ms)</th><th>Flight (ms)</th><th>Height (cm)</th><th>RSI</th><th>Peak F (N)</th></tr>';
    j.forEach((x, i) => { h += '<tr><td class="l">' + (i + 1) + '</td><td>' + (x.ct * 1000).toFixed(0) + '</td><td>' + (x.ft * 1000).toFixed(0) + '</td><td>' + (x.jh * 100).toFixed(1) + '</td><td>' + x.rsi.toFixed(2) + '</td><td>' + x.pk.toFixed(0) + '</td></tr>'; });
    box.innerHTML = h + '</table></div></section>';
  }

  /* metric grouping */
  const GROUPS = [
    ['Load, weighing & data quality', /^(systemWeight|systemMass|weighSD|bodyMass|externalLoad|externalLoadPct|endWeightDiff|integrationAgreement|contactVelocityReverse|impulseCheck|boxHeight|onsetThreshold|flightOffset|feetLeftPlate|pdvForward|pdvReverse|velocityAtOnsetReverse)$/],
    ['Left / right', /^(left|right|asym|brakingLoadShareL|brakingOnsetLag)/],
    ['Release & free fall', /^(dropInitiationTime|minDropForce|flightTime|takeoffVelocity|pbvFFd|pbvFFdepth|pbvLoc|pbvDisp)$/],
    ['Jump outcome', /^(jumpHeight|jumpHeightFT|takeoffVelocity|jumpMomentum|peakVelocity|flightTime|mRSI|RSI|RSI_TOV|contactTime|dropHeight|contactVelocity|timeToTakeoff|preJumpDip|deltaVmaxVto)$/],
    ['Braking', /^(brakingPerformanceIndex|netBrakingImpulse90|contactVelocity|landingHeight|peakDownwardVelocity|impactPhase|timeTo90Stop|landingPerformanceIndex|peakForce|relPeakForce|peakForceBW|timeToPeakForce|avgImpactForce|relAvgImpactForce|impactImpulse|impactNetImpulse|relImpactNetImpulse|impactRFD|avgImpactVelocity|peakImpactPower|avgImpactPower|relPeakImpactPower|relAvgImpactPower|eccentricWork|relEccentricWork|stoppingDistance|stabilityDepth|verticalStiffness|netVerticalStiffness|avgDeceleration|peakDeceleration|impactPeak|timeToImpactPeak|peakActive|relPeakActive|timeToPeakActive|impactActiveRatio|activeBrakingRFD)/],
    ['Braking signature', /^(F50|F100|RFD50|RFD100|netImp50|netImp100|brakingFrontLoad50|brakingFrontLoad100|b1Impulse|b2Impulse|b1b2Index|share|brakingCentroid)/],
    ['Phases & timing', /^(unweightingPhase|unweightingPct|brakingPhase|brakingPct|propulsivePhase|propulsivePct|unweightingNetImpulse|unloadingPhase|yieldingPhase|yieldingNetImpulse|minForceUnweighting|pbvFFd|pbvFFdepth|pbvLoc|pbvDisp)$/],
    ['Braking (eccentric deceleration)', /^(peakNegVelocity|countermovementDepth|forceAtMinDisp|relForceAtMinDisp|stiffness|avgBraking|peakBraking|relAvgBraking|relPeakBraking|brakingImpulse|brakingNetImpulse|relBrakingNetImpulse|brakingRFD|eccDecelRFD|timeToPeakBrakingForce|springLikeCorrelation|impactPeak|timeToImpactPeak|brakingImpulseShare|forceCentroidPct|lateSpikeRatio|eccConcMeanForceRatio)/],
    ['Propulsion', /^(avgPropulsive|peakPropulsive|relAvgPropulsive|relPeakPropulsive|propulsiveImpulse|propulsiveNetImpulse|relPropulsiveNetImpulse|p1|p2|impulseRatio|positive|sj|concImpulse100|relConcImpulse100)/],
    ['Isometric', /^(netPeakForce|relNetPeakForce|lengthOfPull|peakRFD20|netF|relF|imp\d|netImp\d|F\d|RFD\d)/],
    ['Rebound jumps', /^(numberOfJumps|peakRSI|avgRSI|top|peakJumpHeight|avgJumpHeight|avgContactTime|avgFlightTime|totalContactTime|totalFlightTime)/],
    ['AEL: load, descent and release', /^(bodyWeightEnd|aelBodyMass|aelLoad|aelLoadPct|unweightMinForce|unweightMinPct|aelEcc|aelRelEcc|releaseDip|aelProp|aelRelProp|aelPeakRatio|aelTakeoffVelocity|aelmRSI|preDipPushPct)/],
    ['Trial checks', /^(weighSDpct|plateRattle|landingAsymSettle)$/],
    ['Landing & stick', /^(peakLandingForce|relPeakLandingForce|landing|avgLandingForce|timeToStabilisation|stabilisationPhase|steadinessSD|avgStabilisationForce|rebound|stickOscillations)/]
  ];
  function groupMetrics(type, keys) {
    const out = new Map(), used = new Set();
    const order = type === 'AEL' ? [3, 11, 13, 12, 0, 1] : type === 'RES' || type === 'DL' ? [4, 5, 13, 2, 0, 1] : type === 'IMTP' ? [9, 0, 1] : type === 'RJ' ? [10, 0] : [3, 7, 8, 6, 13, 0, 1];
    order.forEach(gi => { const [name, re] = GROUPS[gi]; const ks = keys.filter(k => !used.has(k) && re.test(k)); ks.forEach(k => used.add(k)); if (ks.length) out.set(name, ks); });
    const rest = keys.filter(k => !used.has(k)); if (rest.length) out.set('Other', rest);
    return out;
  }
  function renderMetricGroups(t) {
    const box = $('#metricGroups'); box.innerHTML = '';
    const M = t.result.metrics, keys = Object.keys(M).filter(k => M[k] != null && isFinite(M[k]));
    groupMetrics(t.meta.type, keys).forEach((ks, name) => {
      let h = '<h4>' + esc(name) + '</h4><table>';
      ks.forEach(k => { const d = E.MD[k]; const tip = d ? (d[3] || '') + (d[4] ? ' [' + d[4] + ']' : '') : ''; h += '<tr' + (tip ? ' title="' + esc(tip) + '"' : '') + '><td>' + esc(label(k)) + '</td><td class="val">' + fmt(k, M[k]) + '</td><td class="unit">' + esc(unit(k)) + '</td></tr>'; });
      box.appendChild(el('div', { class: 'mg' }, h + '</table>'));
    });
  }

  /* ---------------- compare ---------------- */
  const includedOf = type => state.trials.filter(t => t.include && (type === '*' || t.meta.type === type) && ok(t));
  const TYPE_LABEL = ty => ty === '*' ? 'All tests' : ty;
  const presentTypes = () => TYPES.filter(ty => state.trials.some(t => t.meta.type === ty));
  const ATH_COL = ['#16181d', '#e5484d', '#3e63dd', '#12a594', '#f76b15', '#7b61ff', '#c2298a', '#b08800'];
  const TRIAL_COL = ['#16181d', '#e5484d', '#3e63dd', '#12a594', '#f76b15', '#7b61ff', '#c2298a', '#b08800', '#0b7285', '#5c940d', '#ffb224', '#9a9ea6'];
  const athleteColour = name => ATH_COL[Math.max(0, [...new Set(state.trials.map(t => t.meta.athlete))].sort().indexOf(name)) % ATH_COL.length];
  // load band to the nearest 20% of body mass, using the measured load (BW, 20, 40, 60, 80…)
  const bandOf = t => { const l = loadOf(t); return l == null ? null : Math.max(0, Math.round(l / 20) * 20); };
  const bandLabel = b => +b === 0 ? 'Bodyweight' : '~' + b + '% BM';
  const modeIs = m => state.cmp.mode === m;

  function compareSet() {
    const type = state.cmp.type, all = type ? includedOf(type) : [];
    if (modeIs('trials')) {
      const ts = state.cmp.sel.filter(id => state.trials.some(t => t.id === id)).map(id => state.trials.find(t => t.id === id)).filter(t => (type === '*' || t.meta.type === type) && ok(t));
      const ids = ts.map(t => t.meta.base);
      return { trials: ts, order: makeOrder(ts, t => t.meta.base, g => ids.indexOf(g[0].meta.base), k => TRIAL_COL[Math.max(0, ids.indexOf(k)) % TRIAL_COL.length]) };
    }
    if (modeIs('athletes')) {
      let ts = all;
      if (state.cmp.session !== 'all') ts = ts.filter(t => sessionOf(t).key === state.cmp.session);
      const loadTrials = ts;
      if (state.cmp.band !== 'all') ts = ts.filter(t => bandOf(t) === +state.cmp.band);
      return { trials: ts, loadTrials, order: makeOrder(ts, t => t.meta.athlete, () => 0, athleteColour) };
    }
    const on = all.filter(t => !state.cmp.condOff.includes(cmpCondKey(t)));
    return { trials: on, order: conditionOrder(on) };
  }

  function renderCompare() {
    const types = presentTypes();
    const opts = (modeIs('trials') || modeIs('condition')) && types.length > 1 ? ['*', ...types] : types;
    if (!state.cmp.type || !opts.includes(state.cmp.type)) state.cmp.type = types[0] || null;
    $('#cmpType').innerHTML = opts.map(x => '<option value="' + x + '"' + (x === state.cmp.type ? ' selected' : '') + '>' + (x === '*' ? 'All tests' : x) + '</option>').join('');
    document.querySelectorAll('#cmpMode button').forEach(b => { const on = b.dataset.mode === state.cmp.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    document.querySelectorAll('#tab-compare [data-modes]').forEach(n => { n.hidden = !n.dataset.modes.split(' ').includes(state.cmp.mode); });
    const ofType = state.cmp.type ? includedOf(state.cmp.type) : [];
    // between-athlete filters
    const bands = [...new Set(ofType.map(bandOf).filter(b => b != null))].sort((x, y) => x - y);
    if (state.cmp.band !== 'all' && !bands.includes(+state.cmp.band)) state.cmp.band = bands.includes(0) ? 0 : 'all';
    $('#cmpBand').innerHTML = '<option value="all">All loads</option>' + bands.map(b => '<option value="' + b + '"' + (String(b) === String(state.cmp.band) ? ' selected' : '') + '>' + bandLabel(b) + '</option>').join('');
    const sess = [...new Map(ofType.map(t => [sessionOf(t).key, sessionOf(t).label])).entries()].filter(e => e[0]).sort();
    if (state.cmp.session !== 'all' && !sess.some(e => e[0] === state.cmp.session)) state.cmp.session = 'all';
    $('#cmpSession').innerHTML = '<option value="all">All sessions</option>' + sess.map(([k, l]) => '<option value="' + k + '"' + (k === state.cmp.session ? ' selected' : '') + '>' + esc(l) + '</option>').join('');
    if (modeIs('trials')) renderPicker();
    if (modeIs('condition')) renderCondPicker();
    const set = compareSet(), trials = set.trials, order = set.order;
    const evs = new Set(); trials.forEach(t => Object.keys(t.result.events).forEach(e => evs.add(e)));
    if (trials.length) [...evs].forEach(e => { if (!trials.every(t => t.result.events[e] != null)) evs.delete(e); });
    const pref = ['touchdown', 'contact', 'onset', 'takeoff', 'peakForce'];
    const evList = pref.filter(e => evs.has(e)).concat([...evs].filter(e => !pref.includes(e)));
    if (!evList.includes(state.cmp.align)) state.cmp.align = evList[0] || 'onset';
    $('#cmpAlign').innerHTML = evList.map(e => '<option value="' + e + '"' + (e === state.cmp.align ? ' selected' : '') + '>' + (EVENT_NAMES[e] || e) + '</option>').join('');
    $('#cmpUnit').value = state.cmp.unit; $('#cmpColour').value = state.cmp.colour; $('#cmpMean').checked = state.cmp.mean; $('#cmpRel').checked = state.cmp.rel;
    const keys = new Set(); (set.loadTrials || trials).forEach(t => Object.keys(t.result.metrics).forEach(k => { if (isFinite(t.result.metrics[k])) keys.add(k); }));
    const head = [...new Set((state.cmp.type === '*' ? [...new Set(trials.map(t => t.meta.type))] : [state.cmp.type]).flatMap(ty => E.HEADLINE[ty] || []))].filter(k => keys.has(k));
    if (!state.cmp.metric || !keys.has(state.cmp.metric)) state.cmp.metric = head[0] || [...keys][0];
    $('#cmpMetric').innerHTML = [...head, ...[...keys].filter(k => !head.includes(k)).sort((a, b) => label(a).localeCompare(label(b)))].map(k => '<option value="' + k + '"' + (k === state.cmp.metric ? ' selected' : '') + '>' + esc(label(k)) + (unit(k) ? ' (' + esc(unit(k)) + ')' : '') + '</option>').join('');
    drawCompareChart(trials, order);
    drawLoadResponse(set.loadTrials || trials, order);
    const catchy = trials.length ? trials.every(t => t.meta.type === 'RES' || t.meta.type === 'DL') : (state.cmp.type === 'RES' || state.cmp.type === 'DL');
    $('#catchMapPanel').hidden = !catchy; $('#sigPanel').hidden = !catchy;
    $('#sigTitle').textContent = 'Braking signature by ' + (modeIs('trials') ? 'trial' : modeIs('athletes') ? 'athlete' : 'condition');
    if (catchy) { drawCatchMap(trials, order); drawSigBars(trials, order); }
    const title = $('#cmpSumTitle');
    if (modeIs('trials')) { title.innerHTML = 'Trial by trial <span class="hint">Δ = difference from the reference trial</span>'; renderTrialDiff(trials, order); }
    else if (modeIs('athletes')) { title.innerHTML = 'Between athletes <span class="hint">mean ± SD (CV%) at ' + esc(state.cmp.band === 'all' ? 'all loads' : bandLabel(state.cmp.band)) + (state.cmp.session === 'all' ? '' : ', ' + esc(sessionLabelOf(state.cmp.session))) + '</span>'; renderAthleteTable(trials, order); }
    else { title.innerHTML = 'Condition summary <span class="hint">mean ± SD (CV%)</span>'; renderSummary(trials, order); }
  }
  const sessionLabelOf = key => { const t = state.trials.find(x => sessionOf(x).key === key); return t ? sessionOf(t).label : key; };

  // trial picker for "Pick trials": chips grouped by athlete · condition (· session)
  function renderPicker() {
    const box = $('#cmpPicker');
    const any = state.cmp.type === '*';
    const ts = state.trials.filter(t => (any || t.meta.type === state.cmp.type) && ok(t));
    if (!ts.length) { box.innerHTML = '<p class="hint">No trials of this test.</p>'; return; }
    const groups = new Map(); ts.forEach(t => { const k = (any ? t.meta.type + ' · ' : '') + groupName(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
    const sel = new Set(state.cmp.sel);
    box.innerHTML = [...groups.entries()].map(([g, list]) => {
      const allOn = list.every(t => sel.has(t.id));
      return '<div class="pick-row"><button class="pick-group' + (allOn ? ' on' : '') + '" data-group="' + esc(g) + '">' + esc(g) + '</button><span class="pick-chips">' +
        list.map(t => { const fl = t.result.faults && t.result.faults.length; return '<button class="chipbtn' + (sel.has(t.id) ? ' on' : '') + (fl ? ' faulty' : '') + '" data-id="' + t.id + '" title="' + esc(t.meta.base + (fl ? ' — ' + t.result.faults.map(f => f[1]).join('. ') : '')) + '">' + (t.meta.trial != null ? 'T' + t.meta.trial : esc(t.meta.base)) + (state.cmp.ref === t.id && sel.has(t.id) ? ' ★' : '') + '</button>'; }).join('') + '</span></div>';
    }).join('');
    box.querySelectorAll('.chipbtn').forEach(b => b.addEventListener('click', () => toggleSel(+b.dataset.id)));
    box.querySelectorAll('.pick-group').forEach(b => b.addEventListener('click', () => {
      const list = groups.get(b.dataset.group), allOn = list.every(t => state.cmp.sel.includes(t.id));
      if (allOn) state.cmp.sel = state.cmp.sel.filter(id => !list.some(t => t.id === id));
      else list.forEach(t => { if (!state.cmp.sel.includes(t.id)) state.cmp.sel.push(t.id); });
      renderCompare();
    }));
  }
  // Ctrl/⌘/Shift-click in the trial list: build a comparison of any trials, of any test
  function pickForCompare(t) {
    if (!ok(t)) return toast('That trial has an error, so it cannot be compared.');
    const i = state.cmp.sel.indexOf(t.id);
    if (i >= 0) state.cmp.sel.splice(i, 1); else state.cmp.sel.push(t.id);
    if (!state.cmp.sel.includes(state.cmp.ref)) state.cmp.ref = state.cmp.sel[0] || null;
    renderSide();
  }
  function renderPickBar() {
    const bar = $('#pickBar'); if (!bar) return;
    const sel = state.cmp.sel.map(id => state.trials.find(t => t.id === id)).filter(Boolean);
    bar.hidden = !sel.length;
    if (!sel.length) return;
    bar.innerHTML = '<span><b>' + sel.length + '</b> picked</span><button class="small primary" id="pickGo">Compare</button><button class="link" id="pickClear">Clear</button>';
    $('#pickGo').addEventListener('click', () => {
      const tys = [...new Set(sel.map(t => t.meta.type))];
      state.cmp.mode = 'trials'; state.cmp.type = tys.length > 1 ? '*' : tys[0];
      setTab('compare');
    });
    $('#pickClear').addEventListener('click', () => { state.cmp.sel = []; state.cmp.ref = null; renderSide(); if (state.tab === 'compare') renderCompare(); });
  }
  // "By condition": choose the conditions, and which one the others are measured against
  function renderCondPicker() {
    const box = $('#cmpCondPicker'); if (!box) return;
    const all = includedOf(state.cmp.type), order = conditionOrder(all), off = new Set(state.cmp.condOff);
    if (!order.keys.length) { box.innerHTML = '<p class="hint">No trials of this test.</p>'; return; }
    const onKeys = order.keys.filter(k => !off.has(k));
    if (!onKeys.includes(state.cmp.condRef)) state.cmp.condRef = onKeys[0] || null;
    box.innerHTML = '<div class="pick-chips">' + order.keys.map(k => '<button class="chipbtn' + (off.has(k) ? '' : ' on') + '" data-k="' + esc(k) + '" title="' + esc(off.has(k) ? 'Add to the comparison' : 'Leave out') + '">' + esc(k) + ' <span class="hint">n ' + order.groups.get(k).length + '</span>' + (k === state.cmp.condRef ? ' ★' : '') + '</button>').join('') + '</div>' +
      '<div class="cond-tools"><label>Compare against <select id="cmpCondRef">' + onKeys.map(k => '<option' + (k === state.cmp.condRef ? ' selected' : '') + '>' + esc(k) + '</option>').join('') + '</select></label>' +
      '<button class="link" id="condAll">All</button> · <button class="link" id="condNone">None</button></div>';
    box.querySelectorAll('.chipbtn').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.k, i = state.cmp.condOff.indexOf(k);
      if (i >= 0) state.cmp.condOff.splice(i, 1); else state.cmp.condOff.push(k);
      renderCompare();
    }));
    const r = $('#cmpCondRef'); if (r) r.addEventListener('change', e => { state.cmp.condRef = e.target.value; renderCompare(); });
    $('#condAll').addEventListener('click', () => { state.cmp.condOff = []; renderCompare(); });
    $('#condNone').addEventListener('click', () => { state.cmp.condOff = order.keys.slice(); renderCompare(); });
  }
  function toggleSel(id) {
    const i = state.cmp.sel.indexOf(id);
    if (i >= 0) state.cmp.sel.splice(i, 1); else state.cmp.sel.push(id);
    if (!state.cmp.sel.includes(state.cmp.ref)) state.cmp.ref = state.cmp.sel[0] || null;
    renderCompare();
  }
  function colourFor(t, order) {
    if (!modeIs('condition')) return order.colour(order.keyOf(t));
    if (state.cmp.colour === 'condition') return order.colour(cmpCondKey(t));
    if (state.cmp.colour === 'athlete') return athleteColour(t.meta.athlete);
    const keys = state.trials.map(x => x.meta.base);
    return RAMP[keys.indexOf(t.meta.base) % RAMP.length];
  }
  function drawCompareChart(trials, order) {
    const wrap = $('#cmpChart');
    if (cmpChart) { cmpChart.destroy(); cmpChart = null; }
    wrap.innerHTML = '';
    if (!trials.length) { wrap.innerHTML = '<p class="hint">' + (modeIs('trials') ? 'Pick trials above to compare them.' : 'No included, analysed trials of this type' + (modeIs('athletes') ? ' at this load and session' : '') + ' yet.') + '</p>'; return; }
    const fs = trials[0].rec.fs, pre = 0.4, post = state.cmp.type === 'IMTP' ? 1.5 : state.cmp.type === 'RJ' ? 4 : 1.0;
    const x = Array.from({ length: Math.round((pre + post) * fs) }, (_, i) => -pre + i / fs);
    const sample = t => { const r = t.result, e = r.events[state.cmp.align]; if (e == null) return null; const k = yScaleFactor(r, state.cmp.unit); return x.map(xx => { const i = e + Math.round(xx * t.rec.fs); return i >= 0 && i < r.F.length ? r.F[i] * k : null; }); };
    const data = [x], series = [{ label: 'Time' }];
    if (state.cmp.mean && !modeIs('trials') && (modeIs('athletes') || state.cmp.colour === 'condition')) {
      order.keys.forEach(k => {
        const arrs = order.groups.get(k).map(sample).filter(Boolean); if (!arrs.length) return;
        data.push(x.map((_, i) => mean(arrs.map(a => a[i])))); series.push({ label: k + ' (n=' + arrs.length + ')', stroke: order.colour(k), width: 2.4 });
      });
    } else trials.forEach(t => { const a = sample(t); if (!a) return; data.push(a); series.push({ label: t.meta.base + (modeIs('trials') && state.cmp.ref === t.id ? ' (ref)' : ''), stroke: colourFor(t, order), width: modeIs('trials') ? 2 : 1.5 }); });
    const yun = state.cmp.unit === 'BW' ? '× system weight' : state.cmp.unit === 'NKG' ? 'N/kg body mass' : 'N';
    cmpChart = new uPlot({
      width: Math.max(320, wrap.clientWidth || 900), height: 400, scales: { x: { time: false } },
      axes: [Object.assign({}, axisBase, { label: 's from ' + (EVENT_NAMES[state.cmp.align] || state.cmp.align) }), Object.assign({}, axisBase, { label: 'Force (' + yun + ')', size: 60 })],
      series, cursor: { drag: { x: true, y: false } },
      hooks: { draw: [u => { const c = u.ctx, xp = u.valToPos(0, 'x', true); c.save(); c.strokeStyle = '#16181d'; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(xp, u.bbox.top); c.lineTo(xp, u.bbox.top + u.bbox.height); c.stroke(); c.restore(); }] }
    }, data, wrap);
  }

  // enough decimals that neighbouring ticks never print the same number
  function tickDp(lo, hi, yd) { const t = niceTicks(lo, hi, 5), st = t.length > 1 ? Math.abs(t[1] - t[0]) : 0; return Math.max(Math.max(0, yd - 1), st > 0 ? Math.min(3, Math.max(0, -Math.floor(Math.log10(st) + 1e-9))) : 0); }
  function drawLoadResponse(trials, order) {
    const box = $('#cmpLoad'), k = state.cmp.metric; box.innerHTML = '';
    if (!k || !trials.length) { box.innerHTML = '<p>' + (modeIs('trials') ? 'Pick trials above.' : 'No trials.') + '</p>'; return; }
    const hasLoad = trials.some(t => loadOf(t) != null);
    const xOf = t => hasLoad ? loadOf(t) : t.result.metrics.systemMass;
    // groups: condition (condition mode), athlete × load band (athletes mode), trial (trials mode); lines join one athlete (and session)
    const gOf = modeIs('athletes') ? (t => t.meta.athlete + '|' + bandOf(t)) : modeIs('trials') ? (t => t.meta.base) : groupName;
    const lineOf = modeIs('athletes') ? (t => t.meta.athlete) : modeIs('trials') ? (t => t.meta.base) : (t => t.meta.athlete + '|' + sessionOf(t).key);
    const colOf = t => modeIs('condition') ? order.colour(groupName(t)) : modeIs('athletes') ? athleteColour(t.meta.athlete) : order.colour(order.keyOf(t));
    // optional: express each value as % of that athlete's (and session's) bodyweight mean
    const rel = state.cmp.rel && !modeIs('trials');
    const bwRef = {};
    if (rel) trials.forEach(t => { if (bandOf(t) === 0) { const key = lineOf(t); (bwRef[key] = bwRef[key] || []).push(num(k, t.result.metrics[k])); } });
    const yOf = t => { const v = num(k, t.result.metrics[k]); if (v == null || !isFinite(v)) return null; if (!rel) return v; const m = mean(bwRef[lineOf(t)] || []); return m ? 100 * v / m : null; };
    const pts = trials.map(t => ({ t, x: xOf(t), y: yOf(t), g: gOf(t), line: lineOf(t), col: colOf(t) })).filter(p => p.x != null && p.y != null && isFinite(p.y));
    if (pts.length < 2) { box.innerHTML = '<p>Needs at least two trials with this metric' + (rel ? ', and bodyweight trials for each athlete' : '') + (hasLoad ? '' : '. Enter body mass or put the load in the file name') + '.</p>'; return; }
    const f = svgFrame(560, 300, { l: 56, r: 16, t: 16, b: 42 });
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    let xLo = Math.min(...xs), xHi = Math.max(...xs), yLo = Math.min(...ys), yHi = Math.max(...ys);
    if (xHi - xLo < 10) { const c = (xHi + xLo) / 2; xLo = c - 10; xHi = c + 10; }   // all at one load: give the axis some width
    const xp = (xHi - xLo) * 0.08, yp = (yHi - yLo) * 0.15 || Math.abs(yHi) * 0.1 || 1; xLo -= xp; xHi += xp; yLo -= yp; yHi += yp;
    const X = v => sx(f, v, xLo, xHi), Y = v => sy(f, v, yLo, yHi), yd = rel ? 0 : dp(k);
    let s = '<svg viewBox="0 0 ' + f.W + ' ' + f.H + '" role="img" aria-label="Metric against load" font-family=\'' + FONT + '\' font-size="13">';
    niceTicks(yLo, yHi, 5).forEach(v => { s += '<line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#eeeeea"/>' + T(f.pad.l - 6, Y(v) + 4, fmtN(v, tickDp(yLo, yHi, yd)) + (rel ? '%' : ''), ' text-anchor="end" fill="#6b7079"'); });
    if (rel && yLo < 100 && yHi > 100) s += '<line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(100) + '" y2="' + Y(100) + '" stroke="#9a9ea6" stroke-dasharray="3 4"/>';
    niceTicks(xLo, xHi, 6).forEach(v => { s += T(X(v), f.H - f.pad.b + 16, fmtN(v, 0), ' text-anchor="middle" fill="#6b7079"'); });
    s += T(f.pad.l + f.iw / 2, f.H - 6, hasLoad ? 'External load (% body mass)' : 'System mass (kg)', ' text-anchor="middle" fill="#3b3f47" font-weight="600"');
    const gKeys = [...new Set(pts.map(p => p.g))];
    const means = gKeys.map(g => { const ps = pts.filter(p => p.g === g); const st = stats(ps.map(p => p.y)); return { g, x: mean(ps.map(p => p.x)), m: st.m, s: st.s, col: ps[0].col, line: ps[0].line, label: modeIs('athletes') ? ps[0].t.meta.athlete + ' · ' + bandLabel(bandOf(ps[0].t)) : g }; }).sort((a, b) => a.x - b.x);
    [...new Set(means.map(m => m.line))].forEach(line => {
      const ms = means.filter(m => m.line === line); if (ms.length < 2) return;
      s += '<path d="' + ms.map((m, i) => (i ? 'L' : 'M') + X(m.x) + ' ' + Y(m.m)).join(' ') + '" fill="none" stroke="' + (modeIs('athletes') ? ms[0].col : '#16181d') + '" stroke-width="1.8"/>';
    });
    pts.forEach(p => { s += '<circle cx="' + X(p.x) + '" cy="' + Y(p.y) + '" r="4" fill="' + p.col + '" fill-opacity=".45"><title>' + esc(p.t.meta.base) + ': ' + fmtN(p.y, yd) + (rel ? '%' : '') + '</title></circle>'; });
    means.forEach(m => {
      if (m.s != null) s += '<line x1="' + X(m.x) + '" x2="' + X(m.x) + '" y1="' + Y(m.m - m.s) + '" y2="' + Y(m.m + m.s) + '" stroke="#16181d" stroke-width="1.6"/>';
      s += '<circle cx="' + X(m.x) + '" cy="' + Y(m.m) + '" r="7" fill="' + m.col + '" stroke="#16181d" stroke-width="1.6"><title>' + esc(m.label) + ': ' + fmtN(m.m, yd) + (rel ? '%' : '') + (m.s != null ? ' ± ' + fmtN(m.s, yd) : '') + '</title></circle>';
      if (means.length <= 14) s += T(X(m.x) + 10, Y(m.m) - 8, fmtN(m.m, yd) + (rel ? '%' : ''), ' font-weight="700" fill="#16181d"');
    });
    const leg = modeIs('athletes') ? '<div class="legend-row">' + [...new Set(pts.map(p => p.t.meta.athlete))].map(n => '<span><i style="background:' + athleteColour(n) + '"></i>' + esc(n) + '</span>').join('') + '</div>' : '';
    box.innerHTML = s + '</svg>' + leg + '<p class="hint">' + (modeIs('trials') ? 'Dots: the picked trials. ' : 'Large dots: mean ± SD at each load' + (modeIs('athletes') ? ' for each athlete' : '') + '. Small dots: trials. Lines join one athlete' + (modeIs('athletes') ? '' : ' in one session') + '. ') + esc(label(k)) + (rel ? ', as % of the athlete\'s own bodyweight value (100% = their bodyweight catch), so athletes with different baselines can be compared.' : (unit(k) ? ' (' + esc(unit(k)) + ').' : '.')) + '</p>';
  }

  function drawCatchMap(trials, order) {
    const box = $('#catchMap'); box.innerHTML = '';
    const pts = trials.map(t => ({ t, x: num('stoppingDistance', t.result.metrics.stoppingDistance), y: num('timeTo90Stop', t.result.metrics.timeTo90Stop), g: order.keyOf(t) })).filter(p => p.x != null && p.y != null);
    if (pts.length < 2) { box.innerHTML = '<p>Needs at least two catches.</p>'; return; }
    const f = svgFrame(560, 300, { l: 52, r: 16, t: 22, b: 42 });
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    let xLo = Math.min(...xs), xHi = Math.max(...xs), yLo = Math.min(...ys), yHi = Math.max(...ys);
    const xp = (xHi - xLo) * 0.15 || 2, yp = (yHi - yLo) * 0.15 || 20; xLo = Math.max(0, xLo - xp); xHi += xp; yLo = Math.max(0, yLo - yp); yHi += yp;
    const X = v => sx(f, v, xLo, xHi), Y = v => sy(f, v, yLo, yHi);
    const mx = median(xs), my = median(ys);
    let s = '<svg viewBox="0 0 ' + f.W + ' ' + f.H + '" role="img" aria-label="Catch map" font-family=\'' + FONT + '\' font-size="13">';
    s += '<rect x="' + f.pad.l + '" y="' + Y(my) + '" width="' + (X(mx) - f.pad.l) + '" height="' + (f.pad.t + f.ih - Y(my)) + '" fill="' + hexA('#12a594', .08) + '"/>';
    s += '<rect x="' + X(mx) + '" y="' + f.pad.t + '" width="' + (f.W - f.pad.r - X(mx)) + '" height="' + (Y(my) - f.pad.t) + '" fill="' + hexA('#ffb224', .1) + '"/>';
    niceTicks(yLo, yHi, 5).forEach(v => { s += '<line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#eeeeea"/>' + T(f.pad.l - 6, Y(v) + 4, fmtN(v, 0), ' text-anchor="end" fill="#6b7079"'); });
    niceTicks(xLo, xHi, 6).forEach(v => { s += T(X(v), f.H - f.pad.b + 16, fmtN(v, 0), ' text-anchor="middle" fill="#6b7079"'); });
    s += '<line x1="' + X(mx) + '" x2="' + X(mx) + '" y1="' + f.pad.t + '" y2="' + (f.pad.t + f.ih) + '" stroke="#9a9ea6" stroke-dasharray="3 4"/><line x1="' + f.pad.l + '" x2="' + (f.W - f.pad.r) + '" y1="' + Y(my) + '" y2="' + Y(my) + '" stroke="#9a9ea6" stroke-dasharray="3 4"/>';
    s += T(f.pad.l + 8, f.pad.t + f.ih - 10, 'Deceleration: short and fast', ' fill="#0b6b62" font-weight="700"');
    s += T(f.W - f.pad.r - 8, f.pad.t + 14, 'Dissipating: long and soft', ' text-anchor="end" fill="#8a5300" font-weight="700"');
    pts.forEach(p => { s += '<circle cx="' + X(p.x) + '" cy="' + Y(p.y) + '" r="6.5" fill="' + colourFor(p.t, order) + '" stroke="#16181d" stroke-width="1.2"><title>' + esc(p.t.meta.base) + ': ' + fmtN(p.x, 1) + ' cm, ' + fmtN(p.y, 0) + ' ms</title></circle>'; });
    s += T(f.pad.l + f.iw / 2, f.H - 6, 'Stopping distance (cm)', ' text-anchor="middle" fill="#3b3f47" font-weight="600"') + T(8, 14, 'Time to 90% stop (ms)', ' fill="#3b3f47" font-weight="600"');
    const leg = '<div class="legend-row">' + order.keys.filter(k => pts.some(p => p.g === k)).map(k => '<span><i style="background:' + order.colour(k) + '"></i>' + esc(k) + '</span>').join('') + '</div>';
    box.innerHTML = s + '</svg>' + leg + '<p class="hint">Dashed lines are your medians. The labels follow Handford, Bright et al.\'s eccentric framework: deceleration eccentrics stop as quickly as possible with minimal displacement; dissipating eccentrics stop over a longer distance.</p>';
  }

  function drawSigBars(trials, order) {
    const box = $('#sigBars');
    const rows = order.keys.map(k => {
      const ts = order.groups.get(k).filter(t => t.result.metrics.shareImpact != null); if (!ts.length) return '';
      const sh = ['shareImpact', 'shareReflex', 'shareVoluntary'].map(m => mean(ts.map(t => t.result.metrics[m])));
      const pos = sh.map(v => Math.max(0, v)), tot = pos.reduce((a, b) => a + b, 0) || 1;
      return '<div class="sig-row"><span><i class="swatch" style="background:' + order.colour(k) + '"></i>' + esc(k) + (modeIs('trials') ? '' : ' <span class="hint">n=' + ts.length + '</span>') + '</span><div class="stack">' +
        ['impact', 'reflex', 'voluntary'].map((w, i) => '<div style="width:' + (100 * pos[i] / tot) + '%;background:' + PC[w] + ';color:' + (w === 'voluntary' ? '#16181d' : '#fff') + '">' + (pos[i] / tot > 0.07 ? Math.round(sh[i]) + '%' : '') + '</div>').join('') + '</div></div>';
    }).join('');
    box.innerHTML = rows ? rows + '<div class="legend-row" style="margin-top:8px"><span><i style="background:' + PC.impact + '"></i>Impact 0–50 ms</span><span><i style="background:' + PC.reflex + '"></i>Reflex window 50–100 ms</span><span><i style="background:' + PC.voluntary + '"></i>Voluntary &gt; 100 ms</span></div>' : '<p class="hint">No catches yet.</p>';
  }

  // "Pick trials": metrics down the side, one column per trial, Δ from the reference trial
  // signed difference text; a difference that rounds to zero shows as 0, with no sign or %
  function deltaText(d, base, k) {
    const half = 0.5 * Math.pow(10, -dp(k));
    if (Math.abs(d) < half) return '0';
    const pct = Math.abs(base) >= half && Math.abs(base) > 1e-9 ? 100 * d / Math.abs(base) : null;
    return (d >= 0 ? '+' : '−') + fmtN(Math.abs(d), dp(k)) + (pct != null ? ' (' + (pct >= 0 ? '+' : '−') + Math.abs(pct).toFixed(1) + '%)' : '');
  }
  const DESCRIPTORS = new Set(['systemMass', 'systemWeight', 'externalLoad', 'externalLoadPct', 'bodyMass']);   // describe the trial; no better/worse
  function renderTrialDiff(trials, order) {
    const box = $('#cmpSummary');
    if (!trials.length) { box.innerHTML = '<p class="hint">Pick trials above. The first one you pick is the reference; click a column header to change it.</p>'; return; }
    if (!trials.some(t => t.id === state.cmp.ref)) state.cmp.ref = trials[0].id;
    const ref = trials.find(t => t.id === state.cmp.ref);
    const keys = tableKeys(trials, false);
    if (state.cmp.metric && !keys.includes(state.cmp.metric)) keys.push(state.cmp.metric);
    let h = '<div class="table-scroll"><table class="data diff"><tr><th class="l">Metric</th>' + trials.map(t => '<th class="ref-pick' + (t === ref ? ' is-ref' : '') + '" data-id="' + t.id + '" title="' + (t === ref ? 'Reference trial' : 'Click to make this the reference') + '"><i class="swatch" style="background:' + colourFor(t, order) + '"></i>' + esc(t.meta.base) + '<br><span class="hint">' + (t === ref ? 'reference' : esc(sessionOf(t).label || '') + ' · set as ref') + '</span></th>').join('') + '</tr>';
    keys.forEach(k => {
      const rv = num(k, ref.result.metrics[k]);
      h += '<tr><td class="l" title="' + esc(E.MD[k] ? E.MD[k][3] : '') + '">' + esc(label(k)) + (unit(k) ? ' <span class="hint">' + esc(unit(k)) + '</span>' : '') + '</td>' + trials.map(t => {
        const v = num(k, t.result.metrics[k]); if (v == null) return '<td>–</td>';
        if (t === ref || rv == null) return '<td><b>' + fmtN(v, dp(k)) + '</b></td>';
        const d = v - rv, dir = DIR[k] || 0;
        const cls = dir && Math.abs(d) > 0.5 * Math.pow(10, -dp(k)) ? (d * dir > 0 ? 'good' : 'bad') : '';
        return '<td>' + fmtN(v, dp(k)) + '<br><span class="delta ' + cls + '">' + deltaText(d, rv, k) + '</span></td>';
      }).join('') + '</tr>';
    });
    box.innerHTML = h + '</table></div><p class="hint">Green = better, red = worse, for metrics with a clear "better" direction. Compare any difference with the trial-to-trial CV% in the condition summary before reading much into it.</p>';
    box.querySelectorAll('th.ref-pick').forEach(th => th.addEventListener('click', () => { state.cmp.ref = +th.dataset.id; renderCompare(); }));
  }

  // "Between athletes": one row per athlete; Δ and effect size against the reference athlete
  function renderAthleteTable(trials, order) {
    const box = $('#cmpSummary');
    if (!trials.length) { box.innerHTML = '<p class="hint">No trials at this load and session.</p>'; return; }
    if (!order.keys.includes(state.cmp.refAthlete)) state.cmp.refAthlete = order.keys[0];
    const refName = state.cmp.refAthlete;
    const keys = (E.HEADLINE[state.cmp.type] || []).slice();
    if (state.cmp.metric && !keys.includes(state.cmp.metric)) keys.push(state.cmp.metric);
    ['systemMass', 'externalLoadPct'].forEach(k => { if (trials.some(t => t.result.metrics[k] != null) && !keys.includes(k)) keys.unshift(k); });
    const st = (name, k) => stats(order.groups.get(name).map(t => num(k, t.result.metrics[k])));
    let h = '<div class="table-scroll"><table class="data"><tr><th class="l">Athlete</th><th>n</th>' + keys.map(k => '<th title="' + esc(E.MD[k] ? E.MD[k][3] : '') + '">' + esc(label(k)) + '<br><span class="hint">' + esc(unit(k)) + '</span></th>').join('') + '</tr>';
    order.keys.forEach(name => {
      const isRef = name === refName;
      h += '<tr><td class="l ref-ath" data-name="' + esc(name) + '" title="' + (isRef ? 'Reference athlete' : 'Click to make this the reference') + '"><i class="swatch" style="background:' + athleteColour(name) + '"></i><b>' + esc(name) + '</b><br><span class="hint">' + (isRef ? 'reference' : 'set as ref') + '</span></td><td>' + order.groups.get(name).length + '</td>' + keys.map(k => {
        const a = st(name, k); if (!a) return '<td>–</td>';
        const cv = a.cv != null && Math.abs(a.m) >= 0.5 * Math.pow(10, -dp(k)) ? a.cv : null;
        let cell = fmtN(a.m, dp(k)) + (a.s != null ? ' <span class="hint">± ' + fmtN(a.s, dp(k)) + (cv != null ? ' (' + cv.toFixed(1) + '%)' : '') + '</span>' : '');
        if (!isRef) {
          const b = st(refName, k);
          if (b) {
            const d = a.m - b.m, dir = DIR[k] || 0;
            let es = '';
            if (!DESCRIPTORS.has(k) && a.n > 1 && b.n > 1 && a.s != null && b.s != null && Math.abs(d) >= 0.5 * Math.pow(10, -dp(k))) { const sp = Math.sqrt(((a.n - 1) * a.s * a.s + (b.n - 1) * b.s * b.s) / (a.n + b.n - 2)); if (sp > 0) es = ' · d ' + (d / sp >= 0 ? '+' : '−') + Math.abs(d / sp).toFixed(2); }
            const cls = dir && Math.abs(d) > 0.5 * Math.pow(10, -dp(k)) ? (d * dir > 0 ? 'good' : 'bad') : '';
            cell += '<br><span class="delta ' + cls + '">' + deltaText(d, b.m, k) + es + '</span>';
          }
        }
        return '<td>' + cell + '</td>';
      }).join('') + '</tr>';
    });
    box.innerHTML = h + '</table></div><p class="hint">Δ = athlete mean − reference athlete mean. d = Cohen\'s d using the pooled within-athlete SD. With 2–3 trials each, treat it as descriptive. Set the load filter to compare like with like: loads are matched by measured % body mass, to the nearest 20%.</p>';
    box.querySelectorAll('td.ref-ath').forEach(td => td.addEventListener('click', () => { state.cmp.refAthlete = td.dataset.name; renderCompare(); }));
  }

  function renderSummary(trials, order) {
    const box = $('#cmpSummary');
    if (!trials.length) { box.innerHTML = ''; return; }
    const keys = [...new Set([...new Set(trials.map(t => t.meta.type))].flatMap(ty => E.HEADLINE[ty] || []))];
    if (state.cmp.metric && !keys.includes(state.cmp.metric)) keys.push(state.cmp.metric);
    ['externalLoadPct', 'aelLoadPct'].forEach(k => { if (trials.some(t => t.result.metrics[k] != null) && !keys.includes(k)) keys.unshift(k); });
    if (!order.keys.includes(state.cmp.condRef)) state.cmp.condRef = order.keys[0];
    const refK = order.keys.length > 1 ? state.cmp.condRef : null;
    const st = (g, k) => stats(order.groups.get(g).map(t => num(k, t.result.metrics[k])));
    let h = '<div class="table-scroll"><table class="data"><tr><th class="l">Athlete · condition</th><th>n</th>' + keys.map(k => '<th title="' + esc(E.MD[k] ? E.MD[k][3] : '') + '">' + esc(label(k)) + '<br><span class="hint">' + esc(unit(k)) + '</span></th>').join('') + '</tr>';
    order.keys.forEach(g => {
      const ts = order.groups.get(g);
      const isRef = g === refK;
      h += '<tr' + (isRef ? ' class="is-ref-row"' : '') + '><td class="l ref-cond" data-k="' + esc(g) + '" title="' + (isRef ? 'Reference condition' : 'Click to compare the others against this one') + '"><i class="swatch" style="background:' + order.colour(g) + '"></i>' + esc(g) + (isRef ? ' <span class="hint">reference</span>' : '') + '</td><td>' + ts.length + '</td>' + keys.map(k => {
        const a = st(g, k); if (!a) return '<td>–</td>';
        const cv = a.cv != null && Math.abs(a.m) >= 0.5 * Math.pow(10, -dp(k)) ? a.cv : null;   // no CV for a mean that rounds to 0
        let cell = fmtN(a.m, dp(k)) + (a.s != null ? ' <span class="hint">± ' + fmtN(a.s, dp(k)) + (cv != null ? ' (' + cv.toFixed(1) + '%)' : '') + '</span>' : '');
        const b = refK && !isRef ? st(refK, k) : null;
        if (b) {
          const d = a.m - b.m, dir = DIR[k] || 0;
          let es = '';
          if (!DESCRIPTORS.has(k) && a.n > 1 && b.n > 1 && a.s != null && b.s != null && Math.abs(d) >= 0.5 * Math.pow(10, -dp(k))) { const sp = Math.sqrt(((a.n - 1) * a.s * a.s + (b.n - 1) * b.s * b.s) / (a.n + b.n - 2)); if (sp > 0) es = ' · d ' + (d / sp).toFixed(2); }
          const cls = dir && Math.abs(d) > 0.5 * Math.pow(10, -dp(k)) ? (d * dir > 0 ? 'good' : 'bad') : '';
          cell += '<br><span class="delta ' + cls + '">' + deltaText(d, b.m, k) + es + '</span>';
        }
        return '<td>' + cell + '</td>';
      }).join('') + '</tr>';
    });
    box.innerHTML = h + '</table></div><p class="hint">CV% = SD / mean × 100 across trials. Δ = condition mean − reference mean; d = Cohen\'s d with the pooled within-condition SD. Click a condition to make it the reference. With 2–3 trials each, treat it as descriptive: a change needs to be bigger than the trial-to-trial noise to mean much.</p>';
    box.querySelectorAll('.ref-cond').forEach(td => td.addEventListener('click', () => { state.cmp.condRef = td.dataset.k; renderCompare(); }));
  }

  /* ---------------- results table + export ---------------- */
  function renderTable() {
    const types = presentTypes();
    if (!state.tbl.type || !types.includes(state.tbl.type)) state.tbl.type = types[0] || null;
    $('#tblType').innerHTML = types.map(x => '<option' + (x === state.tbl.type ? ' selected' : '') + '>' + x + '</option>').join('');
    $('#tblAll').checked = state.tbl.all;
    const box = $('#resultsTable');
    const trials = state.trials.filter(t => t.include && t.meta.type === state.tbl.type && t.result);
    if (!trials.length) { box.innerHTML = '<p class="hint" style="padding:14px">No trials.</p>'; return; }
    const keys = tableKeys(trials, state.tbl.all);
    let h = '<table class="data"><tr><th class="l">Trial</th><th class="l">Condition</th>' + keys.map(k => '<th title="' + esc(E.MD[k] ? E.MD[k][3] : '') + '">' + esc(label(k)) + '<br><span class="hint">' + esc(unit(k)) + '</span></th>').join('') + '</tr>';
    const best = {};
    keys.forEach(k => { const dir = DIR[k]; if (!dir) return; const v = trials.map(t => t.result.metrics[k]).filter(x => x != null && isFinite(x)); if (v.length > 1) best[k] = dir < 0 ? Math.min(...v) : Math.max(...v); });
    trials.forEach(t => {
      h += '<tr><td class="l">' + esc(t.meta.base) + (t.result.error ? ' ⚠' : '') + '</td><td class="l">' + esc(t.meta.condition) + '</td>' + keys.map(k => '<td' + (best[k] != null && t.result.metrics[k] === best[k] ? ' class="best"' : '') + '>' + fmt(k, t.result.metrics[k]) + '</td>').join('') + '</tr>';
    });
    box.innerHTML = h + '</table>';
  }
  function tableKeys(trials, all) {
    const keys = [], seen = new Set(), push = k => { if (!seen.has(k)) { seen.add(k); keys.push(k); } };
    if (all) { trials.forEach(t => Object.keys(t.result.metrics).forEach(push)); return keys; }
    const tys = [...new Set(trials.map(t => t.meta.type))];
    tys.forEach(ty => (E.HEADLINE[ty] || []).forEach(push));
    ['systemMass', 'externalLoadPct'].forEach(k => { if (trials.some(t => t.result.metrics[k] != null)) push(k); });
    const catchX = ['impactPhase', 'peakDownwardVelocity', 'flightTime', 'dropInitiationTime', 'stoppingDistance', 'avgDeceleration', 'shareImpact', 'shareReflex', 'shareVoluntary', 'impactActiveRatio', 'activeBrakingRFD', 'relImpactNetImpulse', 'eccentricWork', 'reboundHeight', 'stickOscillations', 'steadinessSD', 'brakingLoadShareL', 'asymImpactImpulse', 'integrationAgreement'];
    const extra = { RES: catchX, DL: catchX,
      AEL: ['aelLoad', 'timeToTakeoff', 'unweightMinPct', 'aelEccRFD', 'releaseDipPct', 'aelRelPropPeak', 'aelPeakRatio', 'peakLandingForce', 'landingAsymSettle', 'weighSDpct', 'plateRattle'],
      CMJ: ['jumpHeightFT', 'timeToTakeoff', 'lateSpikeRatio', 'eccDecelRFD', 'relConcImpulse100', 'eccConcMeanForceRatio', 'brakingPhase', 'propulsivePhase', 'countermovementDepth', 'peakPropulsivePower', 'relPeakPropulsivePower', 'stiffness', 'asymBrakingImpulse', 'asymPropulsiveImpulse', 'peakLandingForce', 'timeToStabilisation'],
      SJ: ['jumpHeightFT', 'takeoffVelocity', 'deltaVmaxVto', 'avgPropulsiveForce', 'propulsiveNetImpulse', 'relPeakPropulsivePower', 'sjRFD100', 'p1p2Index', 'peakLandingForce', 'timeToStabilisation'],
      DJ: ['RSI_TOV', 'flightTime', 'contactVelocity', 'brakingPhase', 'propulsivePhase', 'brakingNetImpulse', 'propulsiveNetImpulse', 'stiffness', 'impactPeak', 'peakLandingForce'],
      IMTP: ['F50', 'F100', 'F150', 'F250', 'RFD50', 'RFD150', 'RFD250', 'imp100', 'imp200', 'timeToPeakForce', 'peakRFD20'], RJ: ['avgRSI', 'top3RSI', 'top5JumpHeight', 'top5ContactTime'] };
    tys.flatMap(ty => extra[ty] || []).forEach(k => { if (trials.some(t => t.result.metrics[k] != null)) push(k); });
    return keys;
  }
  const csvCell = v => { if (v == null) return ''; const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function download(name, text, mime) { const blob = new Blob([text], { type: mime || 'text/csv;charset=utf-8' }); const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
  const stamp = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  function copyText(txt) { try { navigator.clipboard.writeText(txt).then(() => toast('Copied. Paste into Excel, Sheets or a text file.'), () => toast('Copy was blocked by the browser.')); } catch (e) { toast('Copy is not available here.'); } }
  function wideCSV() {
    const trials = state.trials.filter(t => t.include && t.result);
    if (!trials.length) return null;
    const keys = [], seen = new Set(); trials.forEach(t => Object.keys(t.result.metrics).forEach(k => { if (!seen.has(k)) { seen.add(k); keys.push(k); } }));
    const head = ['file', 'athlete', 'test', 'condition', 'trial', 'load_pct_from_name', 'status', 'velocity_method'].concat(keys.map(k => label(k) + (unit(k) ? ' (' + unit(k) + ')' : '')));
    const rows = [head.map(csvCell).join(',')];
    trials.forEach(t => rows.push([t.filename, t.meta.athlete, t.meta.type, t.meta.condition, t.meta.trial, t.meta.loadPct, t.result.error ? 'ERROR: ' + t.result.error : (t.result.warnings.length ? 'WARN: ' + t.result.warnings.join(' | ') : 'ok'), t.result.velocityMethod || ''].concat(keys.map(k => { const v = num(k, t.result.metrics[k]); return v == null ? '' : +v.toFixed(6); })).map(csvCell).join(',')));
    return rows.join('\n');
  }
  function exportWide(copy) { const c = wideCSV(); if (!c) return toast('No trials to export.'); if (copy) copyText(c); else download('forcelab_results_' + stamp() + '.csv', c); }
  function exportLong() {
    const trials = state.trials.filter(t => t.include && ok(t));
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
    ribbonSegments(r).forEach(p => { for (let i = p.i0; i <= p.i1 && i < ph.length; i++) ph[i] = p.name; });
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
    const src = chart.ctx.canvas, c = document.createElement('canvas'); c.width = src.width; c.height = src.height + 40 * devicePixelRatio;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 40 * devicePixelRatio);
    g.fillStyle = '#16181d'; g.font = '800 ' + (16 * devicePixelRatio) + 'px ' + FONT; g.fillText(cur().meta.base, 12 * devicePixelRatio, 26 * devicePixelRatio);
    const a = el('a', { href: c.toDataURL('image/png'), download: cur().meta.base + '.png' }); document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------------- methods ---------------- */
  function renderMethods() {
    const s = state.settings, pn = s.phaseNames;
    let h = '<h2>Methods</h2><p>Every trial is processed with the published procedures that Hawkin Dynamics and VALD ForceDecks are built on. Current settings are in <b>bold</b>. Metric names follow the Hawkin metric database where one exists; derived reflexive-eccentric metrics are marked as such.</p>' +
      '<h3>Reflexive squat phase model</h3><p>A reflexive eccentric squat is a <i>deceleration eccentric</i> in Handford, Bright et al.\'s framework: after impact, the body is brought to a stop as quickly as possible with minimal displacement (as opposed to a <i>dissipating</i> eccentric, a soft stop over a set distance, or a <i>rebound</i> eccentric, which reverses straight away).</p>' +
      '<div class="table-scroll" style="max-height:none;margin-bottom:12px"><table class="data phase-table"><tr><th class="l">Phase</th><th class="l">From → to</th><th class="l">What it reflects</th></tr>' +
      '<tr><td class="l"><i class="swatch" style="background:' + PC.release + '"></i>' + esc(pn.release) + '</td><td class="l">Onset (weight − 5 SD, −30 ms) → feet leave the plate</td><td class="l" style="white-space:normal">How fast the athlete gets out from under the load (the unweighting / pull-under)</td></tr>' +
      '<tr><td class="l"><i class="swatch" style="background:' + PC.freefall + '"></i>' + esc(pn.freefall) + '</td><td class="l">Take-off → touchdown (Lake threshold)</td><td class="l" style="white-space:normal">Sets the entry speed (contact velocity)</td></tr>' +
      '<tr><td class="l"><i class="swatch" style="background:' + PC.braking + '"></i>' + esc(pn.braking) + '</td><td class="l">Touchdown → ' + (s.brakeEnd === 'stop' ? s.stopPct + '% stop' : 'zero velocity (lowest point)') + '</td><td class="l" style="white-space:normal">Eccentric deceleration. Inside it: <b>impact</b> 0–50 ms, <b>reflex window</b> 50–100 ms, <b>voluntary</b> &gt; 100 ms</td></tr>' +
      '<tr><td class="l"><i class="swatch" style="background:' + PC.stick + '"></i>' + esc(pn.stick) + '</td><td class="l">' + (s.brakeEnd === 'stop' ? s.stopPct + '% stop' : 'Zero velocity') + ' → stable</td><td class="l" style="white-space:normal">Settling into the catch: "stick it", "be the statue"</td></tr>' +
      '<tr><td class="l"><i class="swatch" style="background:' + PC.hold + '"></i>' + esc(pn.hold) + '</td><td class="l">Stable for ' + s.ttsHold + ' s</td><td class="l" style="white-space:normal">Hawkin stabilisation criterion met</td></tr></table></div>' +
      '<p>By default the braking phase ends at <b>zero velocity</b>, the lowest point of the catch (Hawkin\'s landing phase), and the stick starts there. <i>Time to 90% stop</i> is still reported alongside it, because on real catches the centre of mass can creep into the bottom position, which makes the exact zero-velocity point drift. You can end the braking phase at the stop instead, and rename the phases, in Settings.</p>' +
      '<p><b>Latency windows.</b> Short- and medium-latency stretch reflexes appear roughly 30–80 ms after ground contact, and voluntary (long-latency) control from about 100–120 ms (Komi 2000; Taube et al. 2012). Allowing for electromechanical delay, braking force produced 50–100 ms after touchdown sits in the window where reflexes can contribute, and force from 0–50 ms reflects impact and pre-activation. These are <b>time windows, not proof of neural origin</b>; pair them with EMG to make that claim.</p>' +
      '<h3>Signal and events</h3><ul>' +
      '<li>Vertical force = sum of the plates. ' + sideL() + ' = Plate ' + (+s.leftPlate + 1) + '. Filter: <b>' + (+s.filterHz ? s.filterHz + ' Hz low-pass Butterworth, dual pass (Winter 2009)' : 'none (raw data, as Hawkin/VALD)') + '</b>.</li>' +
      '<li><b>System weight</b>: mean of the <b>' + ({ stillest: 'quietest ' + s.weighWindow + ' s before the movement', beforeOnset: s.weighWindow + ' s ending at the start of movement', first: 'first ' + s.weighWindow + ' s of the recording' }[s.weighMethod] || '') + '</b> (McMahon et al. 2018).' + (s.offsetCorrect ? ' The plate zero offset (mean force in flight) is <b>subtracted first</b>.' : '') + '</li>' +
      '<li><b>Start of movement</b>: searched <b>' + (s.onsetDir === 'forward' ? 'forward from the end of the weighing' : 'backward from the movement (unweighting minimum or propulsive peak)') + '</b> for the ' + (s.onsetDir === 'forward' ? 'first sample outside' : 'last sample inside') + ' system weight ± <b>' + ({ sd: s.onsetSD + ' SD', pct: s.onsetPct + '% of system weight', abs: s.onsetAbs + ' N' }[s.onsetThrType] || '') + '</b>, then <b>' + s.onsetBackMs + ' ms</b> earlier (Owen et al. 2014). Velocity and displacement are zero there.</li>' +
      '<li><b>Take-off / touchdown</b>: ' + (s.useLake ? 'flight-noise mean + <b>' + s.lakeK + ' SD</b> with <b>' + s.lakeTrimMs + ' ms</b> trimmed (Lake et al. 2018)' : 'fixed threshold of <b>' + s.contactThreshold + ' N</b>') + '. Contacts must reach ' + s.minContactPeak + ' N.</li>' +
      '<li><b>Velocity and displacement</b>: <b>' + (s.integMethod === 'rectangle' ? 'rectangle (forward Euler)' : 'trapezoid') + '</b> integration of net force / system mass (Moir 2008; Chavda et al. 2018). CMJ and SJ: forward from the start of movement. Reflexive squat: <b>' + (s.resIntegration === 'reverse' ? 'reverse from the final still second' : 'forward from quiet stance') + '</b>, with the other direction run as a check (Baca 1999; Vanrenterghem et al. 2001). Drop jumps and box landings use reverse integration (Hawkin 2025).</li>' +
      '<li><b>CMJ phases</b>: ' + (s.cmjPhaseModel === 'harry' ? '<b>unloading, yielding, braking, propulsion</b> (Harry et al. 2020)' : '<b>unweighting, braking, propulsion</b> (McMahon et al. 2018)') + '. <b>Free-fall index</b>: peak downward velocity / √(2g × displacement) (Kruczek et al. 2026); above 1 flags a processing error.</li>' +
      '<li><b>Reflexive squat events</b>: the stop = <b>' + s.stopPct + '%</b> of peak downward velocity removed; lowest point = first v ≥ 0 after the stop, or v ≥ −<b>' + s.zeroTol + ' m/s</b> if it creeps (capped at +0.5 s); braking metrics end at the <b>' + (s.brakeEnd === 'stop' ? 'stop' : 'lowest point') + '</b>.</li>' +
      '<li><b>10/5 RSI</b>: <b>' + (s.rsiDef === 'jh' ? 'jump height ÷ contact time (Flanagan & Comyns 2008)' : 'flight time ÷ contact time (Hawkin)') + '</b>, mean of the best 5.</li>' +
      '<li><b>Time to stabilisation</b>: force within ±<b>' + s.ttsBandPct + '%</b> of system weight for ≥ <b>' + s.ttsHold + ' s</b> (Hawkin).</li>' +
      '<li><b>Asymmetry</b>: (R − L)/max(R, L) × 100 (VALD).</li></ul>' +
      '<h3>Braking metrics drawn from coaches and researchers</h3><ul>' +
      '<li><b>Matt Jordan</b> (Integrative Neuromuscular Sport Performance Lab, Calgary): net eccentric deceleration impulse, concentric impulse 0–100 ms, Δ(Vmax − Vtakeoff), phase-specific impulse asymmetry, and the "optimal braking vs braking deficient" pattern, measured here as braking share of net impulse, force centroid and late spike ratio.</li>' +
      '<li><b>Stu McMillan</b>: reflexive eccentrics train a rapid, instinctive response to eccentric loading. Measured here through brake timing: braking done by 50/100 ms, braking centroid, impact window shares, and impact : active ratio.</li>' +
      '<li><b>Anthony Donskov</b>: stiffness, force absorption and control, "emergency brakes", "be the statue". Measured here as vertical stiffness, stopping distance, average/peak deceleration, eccentric work, time to stabilisation, rebound after the catch, force oscillations and post-catch steadiness.</li></ul>' +
      '<p>Metrics without a published source are derived directly from the same force, velocity and displacement data and should be reported as such. Their reliability has not yet been established: check it in your own data (ICC, CV%) before relying on them.</p>' +
      '<h3>AEL jump (dumbbells released at the bottom)</h3><ul>' +
      '<li><b>Masses</b>: start weight (athlete + dumbbells) from the quiet stance before the movement; body weight from the last still second, after the dumbbells have gone. Load = the difference.</li>' +
      '<li><b>No velocity integration</b>: the mass falls when the dumbbells leave the hands, and the force trace alone does not pin down when. On the pilot jumps, impulse and flight time agreed only if the mass changed 0.4–0.5 s before take-off, which no single release instant explains. So jump height and take-off velocity come from flight time (Linthorne 2001), and the descent and drive are described by force.</li>' +
      '<li><b>Events</b>: unweighting minimum; eccentric peak; <i>release dip</i>, the lowest force between the eccentric and propulsive peaks (20 Hz copy of the trace), taken as where the dumbbells leave; propulsive peak; take-off; landing against body weight.</li>' +
      '<li><b>Fault checks</b> (limits in Settings, each set from one labelled bad trial against five good ones, so treat them as a start): swaying = weighing SD over 0.7% of start weight; early release = unweighting minimum under 14% of start weight or a push over 6% above it before the dip; plate vibration = force above 50 Hz over 14 N SD from just before the eccentric peak to take-off; bad landing = mean |L − R| / (L + R) over 50% from 0.3 to 1.0 s after landing.</li></ul>' +
      '<h3>Video and joint angles</h3><ul>' +
      '<li><b>Matching</b>: a video you drop in is matched to the force file whose BioWare time stamp falls at the end of the video\'s recording time (iPhone creation date). Otherwise it goes on the trial you have open, with a warning if the times disagree.</li>' +
      '<li><b>Sync</b>: video time = force time + offset. Automatic: the onset of the loudest sound (2 ms RMS envelope, the first point within 15% of its rise) is taken as touchdown on the plate. Where a browser decodes AAC audio without trimming the encoder delay in the file\'s edit list, that delay is removed. Check it on the video; <i>Touchdown is here</i> and ±1 frame set it by hand. Sync can only be as precise as one frame (16.7 ms at 60 fps).</li>' +
      '<li><b>Frames</b>: every frame is decoded once, at the frame rate stored in the file, so scrubbing is frame-exact. Nothing is uploaded.</li>' +
      '<li><b>Joints</b>: MediaPipe Pose (BlazePose, Bazarevsky et al. 2020) gives 2D image positions of the shoulder, hip, knee, ankle, heel and toe on the side nearest the camera. A joint you drag to its true position replaces the tracked point on that frame; the correction is interpolated linearly between the frames you fix and held before the first and after the last. With no tracking, the joints you click are joined linearly between frames.</li>' +
      '<li><b>Filtering</b>: joint coordinates are low-pass filtered (2nd-order Butterworth, dual pass, 8 Hz by default; Winter 2009) before angles are calculated.</li>' +
      '<li><b>Angles</b>: knee flexion = 180° − hip–knee–ankle angle; hip flexion = 180° − shoulder–hip–knee angle; ankle dorsiflexion = 90° − angle between the ankle→knee line and the heel→toe line; trunk lean and shank angle = the hip→shoulder and ankle→knee lines from vertical, forward positive.</li>' +
      '<li><b>Limits</b>: these are 2D angles from one camera. They need the camera square to the movement and far enough away to keep perspective error small. Dark, loose clothing and dumbbells held at the sides hide the hip and knee: on the pilot video the tracker put the hip at the hand and dumbbell. Check and fix every frame you report, or use skin markers on the greater trochanter, lateral knee and lateral malleolus. The tracking has not been validated against marker-based motion capture here.</li></ul>' +
      '<h3>Validation</h3><p>Checked against synthetic force traces with known answers (1.5 N noise per plate, 1000 Hz). CMJ take-off velocity was within 0.8%, reflexive-squat contact velocity within 0.3%, time to 90% stop within 1 ms, and drop-jump drop height within 2%. Scripts are in <code>test/</code>.</p>' +
      '<h3>Metric dictionary</h3><div class="table-scroll" style="max-height:none"><table class="data"><tr><th class="l">Metric</th><th class="l">Unit</th><th class="l">Definition</th><th class="l">Source</th></tr>';
    Object.keys(E.MD).forEach(k => { const d = E.MD[k]; h += '<tr><td class="l">' + esc(label(k)) + '</td><td class="l">' + esc(d[1]) + '</td><td class="l" style="white-space:normal;min-width:300px">' + esc(d[3]) + '</td><td class="l" style="white-space:normal">' + esc(d[4]) + '</td></tr>'; });
    h += '</table></div><h3>References</h3><ol>' + E.REFERENCES.slice().sort().map(r => '<li>' + esc(r) + '</li>').join('') + '</ol>';
    $('#methods').innerHTML = h;
  }

  /* ---------------- settings dialog ---------------- */
  function openSettings() {
    const g = $('#setGrid'); g.innerHTML = '';
    SETTING_FIELDS.forEach(([k, lab, type, help]) => {
      if (k === '#') { g.appendChild(el('div', { class: 'set-sec' }, '<h4>' + lab + '</h4>' + (type ? '<p>' + type + '</p>' : ''))); return; }
      let inp;
      if (type === 'checkbox') inp = '<input type="checkbox" name="' + k + '"' + (state.settings[k] ? ' checked' : '') + '>';
      else if (type.startsWith('select:')) inp = '<select name="' + k + '">' + type.slice(7).split('|').map(o => { const [v, tx] = o.split('='); return '<option value="' + v + '"' + (String(state.settings[k]) === v ? ' selected' : '') + '>' + tx + '</option>'; }).join('') + '</select>';
      else inp = '<input type="number" step="any" name="' + k + '" value="' + state.settings[k] + '">';
      g.appendChild(el('label', null, '<span>' + lab + '</span>' + inp + '<small>' + help + '</small>'));
    });
    const p = $('#setPhases'); p.innerHTML = '';
    PHASE_KEYS.forEach(([k, def, help]) => p.appendChild(el('label', null, '<span><i class="swatch" style="background:' + PC[k] + '"></i>' + def + '</span><input type="text" name="ph_' + k + '" value="' + esc(state.settings.phaseNames[k] || def) + '"><small>' + help + '</small>')));
    $('#settingsDlg').showModal();
  }
  function applySettings() {
    const f = $('#settingsForm');
    SETTING_FIELDS.forEach(([k, , type]) => { if (k === '#') return; const inp = f.elements[k]; if (!inp) return; state.settings[k] = type === 'checkbox' ? inp.checked : type.startsWith('select:') ? (isNaN(+inp.value) ? inp.value : +inp.value) : parseFloat(inp.value); });
    PHASE_KEYS.forEach(([k, def]) => { const v = (f.elements['ph_' + k].value || '').trim(); state.settings.phaseNames[k] = v || def; });
    saveSettings(); analyseAll(); renderAll(); toast('Settings applied. Every trial was re-analysed.');
  }

  /* ---------------- misc ---------------- */
  let toastT;
  function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 3500); }
  function stopPicking() { state.picking = false; document.body.classList.remove('picking'); $('#btnSetOnset').classList.remove('on'); }
  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab));
    ({ compare: renderCompare, table: renderTable, methods: renderMethods, trial: renderTrial })[tab]();
  }
  function renderAll() { renderSide(); setTab(state.tab); }
  function step(d) { if (!state.trials.length) return; const i = state.trials.findIndex(t => t.id === state.current); const n = state.trials[(i + d + state.trials.length) % state.trials.length]; state.current = n.id; renderSide(); renderTrial(); }

  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => handleFiles(e.dataTransfer.files));
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => { e.preventDefault(); if (e.target.closest && e.target.closest('#drop')) return; if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });
  $('#fileInput').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#yUnit').addEventListener('change', e => { state.yUnit = e.target.value; drawTrialChart(cur()); });
  $('#btnSetOnset').addEventListener('click', () => { if (state.picking) return stopPicking(); state.picking = true; document.body.classList.add('picking'); $('#btnSetOnset').classList.add('on'); toast('Click the chart where the movement starts. Esc to cancel.'); });
  $('#btnResetOnset').addEventListener('click', () => { const t = cur(); if (!t) return; t.override = {}; reanalyse(t); renderSide(); renderTrial(); });
  $('#btnPng').addEventListener('click', exportPng);
  $('#btnSeries').addEventListener('click', exportSeries);
  $('#btnWide').addEventListener('click', () => exportWide(false));
  $('#btnCopy').addEventListener('click', () => exportWide(true));
  $('#btnLong').addEventListener('click', exportLong);
  $('#btnPrev').addEventListener('click', () => step(-1));
  $('#btnNext').addEventListener('click', () => step(1));
  $('#btnDemo').addEventListener('click', loadDemo);
  $('#btnDemoSide').addEventListener('click', loadDemo);
  $('#btnClear').addEventListener('click', () => { if (!state.trials.length) return; state.trials.forEach(t => FV.detach(t, true)); state.trials = []; state.athletes = {}; state.current = null; state.cmp.sel = []; state.cmp.ref = null; renderAll(); });
  $('#btnSettings').addEventListener('click', openSettings);
  $('#settingsForm').addEventListener('submit', applySettings);
  $('#btnDefaults').addEventListener('click', () => { state.settings = defaultSettings(); saveSettings(); $('#settingsDlg').close(); analyseAll(); renderAll(); toast('Defaults restored.'); });
  $('#cmpType').addEventListener('change', e => { state.cmp.type = e.target.value; state.cmp.metric = null; renderCompare(); });
  $('#cmpAlign').addEventListener('change', e => { state.cmp.align = e.target.value; renderCompare(); });
  $('#cmpUnit').addEventListener('change', e => { state.cmp.unit = e.target.value; renderCompare(); });
  $('#cmpColour').addEventListener('change', e => { state.cmp.colour = e.target.value; renderCompare(); });
  $('#cmpMean').addEventListener('change', e => { state.cmp.mean = e.target.checked; renderCompare(); });
  $('#cmpMetric').addEventListener('change', e => { state.cmp.metric = e.target.value; renderCompare(); });
  document.querySelectorAll('#cmpMode button').forEach(b => b.addEventListener('click', () => {
    state.cmp.mode = b.dataset.mode;
    if (state.cmp.mode === 'athletes' && state.cmp.type === '*') state.cmp.type = null;
    if (b.dataset.mode === 'trials' && !state.cmp.sel.length) { const t = cur(); if (t && ok(t)) { state.cmp.type = t.meta.type; state.cmp.sel = siblings(t).map(x => x.id); state.cmp.ref = t.id; } }
    renderCompare();
  }));
  $('#cmpBand').addEventListener('change', e => { state.cmp.band = e.target.value === 'all' ? 'all' : +e.target.value; renderCompare(); });
  $('#cmpSession').addEventListener('change', e => { state.cmp.session = e.target.value; renderCompare(); });
  $('#cmpRel').addEventListener('change', e => { state.cmp.rel = e.target.checked; renderCompare(); });
  $('#cmpClear').addEventListener('click', () => { state.cmp.sel = []; state.cmp.ref = null; renderCompare(); });
  $('#btnCompareThis').addEventListener('click', () => {
    const t = cur(); if (!t || !ok(t)) return;
    if (state.cmp.type !== t.meta.type) state.cmp.sel = state.cmp.sel.filter(id => { const x = state.trials.find(y => y.id === id); return x && x.meta.type === t.meta.type; });
    state.cmp.type = t.meta.type; state.cmp.mode = 'trials';
    if (!state.cmp.sel.includes(t.id)) state.cmp.sel.push(t.id);
    if (state.cmp.ref == null || !state.cmp.sel.includes(state.cmp.ref)) state.cmp.ref = t.id;
    toast(t.meta.base + ' added to the comparison (' + state.cmp.sel.length + ' picked).');
    setTab('compare');
  });
  $('#tblType').addEventListener('change', e => { state.tbl.type = e.target.value; renderTable(); });
  $('#tblAll').addEventListener('change', e => { state.tbl.all = e.target.checked; renderTable(); });
  document.querySelector('.brand').addEventListener('click', e => { e.preventDefault(); setTab('trial'); });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (state.tab === 'trial' && cur()) drawTrialChart(cur()); if (state.tab === 'compare') renderCompare(); }, 200); });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.picking) stopPicking();
    if (state.tab !== 'trial' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) || $('#settingsDlg').open) return;
    if (FV.keydown(cur(), e)) { e.preventDefault(); return; }
    if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1);
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (state.tab === 'trial' && cur()) drawTrialChart(cur()); });

  $('#videoInput').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f && cur()) FV.addFiles([f], { target: cur() }); else if (f) toast('Load the force file first, then add its video.'); });
  $('#btnAngles').addEventListener('click', () => FV.exportAngles(cur()));
  FV.init({
    cur, trials: () => state.trials, chart: () => chart, toast, download, axisBase: () => axisBase,
    eventName: k => EVENT_NAMES[k] || k,
    select: t => { state.current = t.id; renderSide(); setTab('trial'); },
    redraw: () => { if (state.tab === 'trial' && cur()) renderTrial(); }
  });

  renderAll();
  if (location.hash === '#demo') loadDemo();
  window.ForceLab = { state, handleFiles, analyseAll, renderAll };
})();
