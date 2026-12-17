/* Leo's Force Lab — analysis engine
 * Pure functions, no DOM. Runs in the browser and in Node (for testing).
 * Methods follow the published procedures used by Hawkin Dynamics and VALD:
 *   Bodyweight: 1 s quiet stance mean (McMahon et al. 2018; Chavda et al. 2018)
 *   Onset: bodyweight ± 5 SD, then 30 ms earlier (Owen et al. 2014)
 *   Take-off / touchdown: flight-noise threshold, mean + 5 SD of trimmed flight (Lake et al. 2018)
 *   Integration: forward trapezoid of net force / mass, v0 = 0 at onset (Moir 2008; Chavda 2018)
 *   Drop jump / drop landing: reverse integration from final still second (Baca 1999; Hawkin 2025)
 *   Time to stabilisation: force within 5% of system weight for >= 1 s (Hawkin Dynamics)
 *   IMTP: onset at 5 SD of weighing (Dos'Santos et al. 2017; Comfort et al. 2019)
 */
(function (root) {
  'use strict';
  const G = 9.81;

  const DEFAULTS = {
    aelSwayPct: 0.7, aelEarlyMinPct: 14, aelEarlyPushPct: 6, aelRattleN: 14, aelLandAsymPct: 50,
    g: G,
    weighWindow: 1.0,        // s
    onsetSD: 5,              // SD multiplier
    onsetBack: 0.030,        // s (Owen et al. 2014)
    contactThreshold: 20,    // N, initial flight detection
    minContact: 0.010,       // s, contacts shorter than this are noise
    minFlight: 0.015,        // s
    minContactPeak: 100,     // N, a contact must reach this force to count (filters flight-phase bumps)
    lakeTrim: 0.030,         // s trimmed from each end of the flight before mean+5SD
    useLake: true,
    ttsBand: 0.05,           // fraction of system weight
    ttsHold: 1.0,            // s
    imtpOnsetBack: 0.0,      // s
    sjCMTolerance: 0.0,      // fraction BW dip allowed before flagging a countermovement (Hawkin: any dip flagged)
    filterHz: 0,             // 0 = off. Low-pass Butterworth, dual pass
    dropHeight: null,        // m, user box height for DJ / DL (fallback method)
    leftPlate: 0,            // index of the plate treated as Left
    // ---- method choices (Settings) ----
    weighMethod: 'stillest', // 'stillest' = quietest window before the movement; 'first' = first window of the file; 'beforeOnset' = window ending at the start of movement
    onsetDir: 'backward',    // 'backward' = from the movement back to the last sample inside the band; 'forward' = first sample outside after weighing (Owen et al. 2014)
    onsetThrType: 'sd',      // 'sd' = SW ± k·SD; 'pct' = SW ± % of SW; 'abs' = SW ± N
    onsetPct: 2.5,           // % of system weight
    onsetAbs: 20,            // N
    lakeK: 5,                // SD multiplier for the flight threshold (Lake et al. 2018)
    offsetCorrect: false,    // subtract the plate's unloaded (flight) reading from the whole trace
    integMethod: 'trapezoid',// 'trapezoid' or 'rectangle' (forward Euler)
    cmjPhaseModel: 'mcmahon',// 'mcmahon' (unweighting, braking, propulsion) or 'harry' (unloading, yielding, braking, propulsion)
    resIntegration: 'forward', // 'forward' from quiet stance or 'reverse' from the final still second
    stopPct: 90,             // % of peak downward velocity removed for the "stop" event
    zeroTol: 0.02,           // m/s: lowest point = first sample with v >= -zeroTol after the stop
    brakeEnd: 'low',         // braking-window metrics end at the lowest point ('low') or at the stop ('stop')
    impactWin: 50,           // ms
    reflexWin: 100,          // ms
    rsiDef: 'ft',            // 10/5 and pogo RSI: 'ft' = flight time / contact time (Hawkin); 'jh' = jump height / contact time (Flanagan & Comyns 2008)
    rjMaxContact: 1.0        // s, longer contacts are not rebounds
  };

  /* ------------------------------------------------------------------ */
  /* Parsing                                                             */
  /* ------------------------------------------------------------------ */

  function parseFile(text, filename) {
    text = text.replace(/\r/g, '');
    if (/^BioWare/i.test(text.trim().slice(0, 40))) return parseBioWare(text, filename);
    return parseGeneric(text, filename);
  }

  function parseBioWare(text, filename) {
    const lines = text.split('\n');
    let fs = 1000, devices = [], hdrIdx = -1, date = '';
    for (let i = 0; i < Math.min(lines.length, 60); i++) {
      const L = lines[i];
      if (/^Rate \(Hz\)/i.test(L)) fs = parseFloat(L.split('\t')[1]) || fs;
      if (/^Device:/i.test(L)) devices = L.split('\t').slice(1).map(s => s.trim()).filter(Boolean);
      if (/^Date\t/i.test(L)) date = L.split('\t')[1].trim();
      if (/^abs time/i.test(L)) { hdrIdx = i; break; }
    }
    if (hdrIdx < 0) throw new Error('BioWare file: could not find the "abs time" header row.');
    const cols = lines[hdrIdx].split('\t').map(s => s.trim());
    const start = hdrIdx + 2; // skip unit row
    const rows = [];
    for (let i = start; i < lines.length; i++) {
      const L = lines[i]; if (!L.trim()) continue;
      const p = L.split('\t'); if (p.length < cols.length - 1) continue;
      rows.push(p.map(Number));
    }
    const n = rows.length;
    const time = new Float64Array(n);
    for (let i = 0; i < n; i++) time[i] = rows[i][0];
    // group columns into plates using the Device row (device names align with columns 1..)
    const plates = [];
    const plateNames = [];
    for (let c = 1; c < cols.length; c++) {
      const dev = devices[c - 1] || ('Plate ' + Math.ceil(c / 3));
      const name = dev.split(' ')[0];
      let pi = plateNames.indexOf(name);
      if (pi < 0) { plateNames.push(name); plates.push({ name, fx: null, fy: null, fz: null }); pi = plates.length - 1; }
      const key = cols[c].toLowerCase();
      if (key === 'fx' || key === 'fy' || key === 'fz') {
        const arr = new Float64Array(n);
        for (let i = 0; i < n; i++) arr[i] = rows[i][c];
        plates[pi][key] = arr;
      }
    }
    const usable = plates.filter(p => p.fz);
    if (!usable.length) throw new Error('BioWare file: no Fz columns found.');
    return { fs, time, plates: usable, source: 'Kistler BioWare export', date, filename };
  }

  function parseGeneric(text, filename) {
    const lines = text.split('\n').filter(l => l.trim().length);
    const delim = guessDelim(lines.slice(0, 50));
    const split = l => l.split(delim).map(s => s.trim().replace(/^"|"$/g, ''));
    // header = last non-numeric row before the first run of numeric rows
    let firstNum = -1;
    for (let i = 0; i < lines.length; i++) {
      const p = split(lines[i]);
      if (p.length >= 1 && p.every(x => x !== '' && isFinite(Number(x)))) {
        // need a few consecutive numeric rows
        let ok = true;
        for (let k = 1; k < 4 && i + k < lines.length; k++) { const q = split(lines[i + k]); if (!q.every(x => x !== '' && isFinite(Number(x)))) { ok = false; break; } }
        if (ok) { firstNum = i; break; }
      }
    }
    if (firstNum < 0) throw new Error('Could not find numeric data in ' + filename);
    let header = null;
    for (let i = firstNum - 1; i >= 0; i--) { const p = split(lines[i]); if (p.length >= split(lines[firstNum]).length && p.some(x => /[a-z]/i.test(x))) { header = p; break; } }
    const ncol = split(lines[firstNum]).length;
    if (!header) header = Array.from({ length: ncol }, (_, i) => 'col' + (i + 1));
    const rows = [];
    for (let i = firstNum; i < lines.length; i++) { const p = split(lines[i]); if (p.length >= ncol) rows.push(p.slice(0, ncol).map(Number)); }
    const n = rows.length;
    const col = c => { const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = rows[i][c]; return a; };
    const H = header.map(h => h.toLowerCase());
    let tIdx = H.findIndex(h => /time|^t$|^s$|sec/.test(h));
    let fs = 1000, time;
    if (tIdx >= 0) {
      time = col(tIdx);
      const dt = (time[Math.min(n - 1, 100)] - time[0]) / Math.min(n - 1, 100);
      if (dt > 0) fs = Math.round(1 / dt);
      if (time[1] - time[0] > 0.5) { fs = Math.round(1000 / (time[1] - time[0])); time = time.map(x => x / 1000); } // ms
    } else { time = new Float64Array(n).map((_, i) => i / fs); }
    // force columns
    const plates = [];
    const isLeft = h => /(^|[^a-z])(left|l)([^a-z]|$)|left/.test(h);
    const isRight = h => /(^|[^a-z])(right|r)([^a-z]|$)|right/.test(h);
    const forceLike = h => /fz|z|force|vertical|grf|newton|\(n\)|left|right|combined|total/.test(h) && !/fx|fy|cop|mx|my|mz|time/.test(h);
    const cand = H.map((h, i) => ({ h, i })).filter(o => o.i !== tIdx && forceLike(o.h));
    const L = cand.find(o => isLeft(o.h)); const R = cand.find(o => isRight(o.h) && (!L || o.i !== L.i));
    if (L && R) {
      plates.push({ name: header[L.i], fz: col(L.i) });
      plates.push({ name: header[R.i], fz: col(R.i) });
    } else if (cand.length) {
      // BioWare-like repeated Fz columns or single total
      const fzc = cand.filter(o => /fz/.test(o.h));
      const use = fzc.length ? fzc : [cand.find(o => /combined|total/.test(o.h)) || cand[0]];
      use.forEach((o, k) => plates.push({ name: header[o.i] + (use.length > 1 ? ' ' + (k + 1) : ''), fz: col(o.i) }));
    } else {
      // fall back: every non-time column is a force channel
      H.forEach((h, i) => { if (i !== tIdx) plates.push({ name: header[i], fz: col(i) }); });
    }
    return { fs, time, plates, source: 'Text/CSV (' + (delim === '\t' ? 'tab' : delim) + ' delimited)', date: '', filename };
  }

  function guessDelim(lines) {
    const c = d => lines.reduce((a, l) => a + (l.split(d).length - 1), 0);
    const opts = ['\t', ',', ';', ' '];
    let best = '\t', bv = -1;
    for (const d of opts) { const v = c(d); if (v > bv) { bv = v; best = d; } }
    return best;
  }

  /* ------------------------------------------------------------------ */
  /* Filename → metadata and test type                                   */
  /* ------------------------------------------------------------------ */

  const TEST_KEYS = [
    { type: 'RES', re: /^(res|re|reflex|reflexive|rec|catch|dropcatch|drc|drop)$/i },
    { type: 'AEL', re: /^(ael|aelcmj|aej|aelj)$/i },
    { type: 'CMJ', re: /^(cmj|cmja|cmjas|countermovement)$/i },
    { type: 'SJ', re: /^(sj|squatjump)$/i },
    { type: 'DJ', re: /^(dj|dropjump|rsi)$/i },
    { type: 'DL', re: /^(dl|droplanding|land|landing)$/i },
    { type: 'IMTP', re: /^(imtp|iso|isometric|ibsq|isq|midthigh)$/i },
    { type: 'RJ', re: /^(rj|105|10-5|hop|hops|pogo|pogos|multi|rebound)$/i }
  ];

  function parseName(filename) {
    const base = filename.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/^[0-9a-f]{8}-/, '');
    const tok = base.split(/[_\-\s]+/).filter(Boolean);
    let type = null, testTok = -1;
    tok.forEach((t, i) => { if (type) return; for (const k of TEST_KEYS) if (k.re.test(t)) { type = k.type; testTok = i; break; } });
    let trial = null;
    if (tok.length && /^\d{1,2}$/.test(tok[tok.length - 1]) && tok.length - 1 !== testTok) trial = parseInt(tok[tok.length - 1], 10);
    const athlete = testTok > 0 ? tok.slice(0, testTok).join(' ') : (tok[0] || 'Athlete');
    const condTok = tok.filter((t, i) => i > Math.max(testTok, 0) && !(trial !== null && i === tok.length - 1));
    let condition = condTok.join(' ') || (type ? 'Standard' : '');
    let loadPct = null;
    for (const t of condTok) { if (/^bw$/i.test(t)) loadPct = 0; else if (/^\d+(\.\d+)?%?$/.test(t)) loadPct = parseFloat(t); }
    // a reflexive squat with no condition in the name (e.g. Leo_DROP_2) is a bodyweight trial
    if (type === 'RES' && !condTok.length) { condition = 'BW'; loadPct = 0; }
    return { base, athlete, type, condition, trial, loadPct };
  }

  /* Signal-based fallback when the filename does not say the test */
  function classify(F, fs) {
    const n = F.length;
    const S = DEFAULTS;
    const fl = findFlights(F, fs, S.contactThreshold, S.minFlight, S.minContact);
    const startsOff = mean(F, 0, Math.min(n, Math.round(0.2 * fs))) < S.contactThreshold;
    if (startsOff) {
      const realFl = fl.filter(f => f.s > 0);
      return realFl.length && realFl[0].e < n ? 'DJ' : 'DL';
    }
    if (fl.length >= 3) return 'RJ';
    if (!fl.length) return 'IMTP';
    const first = fl[0];
    const ft = (first.e - first.s) / fs;
    if (ft > 0.2 && n - fl[fl.length - 1].e > fs) { const w0 = mean(F, 0, Math.min(n, fs)), w1 = mean(F, n - fs, n); if (w1 < 0.95 * w0) return 'AEL'; }
    const w = weigh(F, fs, Math.max(10, first.s - Math.round(0.6 * fs)), 1.0);
    const pre = F.slice(Math.max(0, first.s - Math.round(0.6 * fs)), first.s);
    let mn = Infinity, mx = -Infinity; for (const x of pre) { if (x < mn) mn = x; if (x > mx) mx = x; }
    if (ft < 0.2 && mx < w.mean * 1.3) return 'RES';
    if (mn < w.mean * 0.8) return 'CMJ';
    return 'SJ';
  }

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */
  function mean(a, s, e) { s = s || 0; e = e == null ? a.length : e; let m = 0; for (let i = s; i < e; i++) m += a[i]; return m / Math.max(1, e - s); }
  function sd(a, s, e) { const m = mean(a, s, e); let v = 0; for (let i = s; i < e; i++) v += (a[i] - m) * (a[i] - m); return Math.sqrt(v / Math.max(1, e - s - 1)); }
  function maxIdx(a, s, e) { let bi = s, bv = -Infinity; for (let i = s; i < e; i++) if (a[i] > bv) { bv = a[i]; bi = i; } return bi; }
  function minIdx(a, s, e) { let bi = s, bv = Infinity; for (let i = s; i < e; i++) if (a[i] < bv) { bv = a[i]; bi = i; } return bi; }
  function trapz(a, s, e, dt) { let x = 0; for (let i = s + 1; i <= e && i < a.length; i++) x += 0.5 * (a[i - 1] + a[i]) * dt; return x; }
  function trapzFn(f, s, e, dt) { let x = 0; for (let i = s + 1; i <= e; i++) x += 0.5 * (f(i - 1) + f(i)) * dt; return x; }
  function asym(L, R) { if (L == null || R == null) return null; const m = Math.max(Math.abs(L), Math.abs(R)); return m ? (R - L) / m * 100 : 0; }

  /* 2nd-order Butterworth low-pass, run forward and backward (zero lag, 4th order).
     Cut-off corrected for the double pass (Winter 2009): fc / 0.802. */
  function butterLowpass(x, fs, fc) {
    if (!fc || fc <= 0 || fc >= fs / 2) return Float64Array.from(x);
    const fcc = fc / 0.802;
    const wc = Math.tan(Math.PI * fcc / fs);
    const k1 = Math.SQRT2 * wc, k2 = wc * wc;
    const a0 = k2 / (1 + k1 + k2), a1 = 2 * a0, a2 = a0;
    const k3 = 2 * a0 / k2;
    const b1 = -2 * a0 + k3, b2 = 1 - 2 * a0 - k3;
    const pad = Math.min(x.length - 1, Math.round(fs * 0.5));
    const n = x.length;
    const ext = new Float64Array(n + 2 * pad);
    for (let i = 0; i < pad; i++) ext[i] = 2 * x[0] - x[pad - i];
    for (let i = 0; i < n; i++) ext[pad + i] = x[i];
    for (let i = 0; i < pad; i++) ext[pad + n + i] = 2 * x[n - 1] - x[n - 2 - i];
    const run = (inp) => {
      const out = new Float64Array(inp.length);
      out[0] = inp[0]; out[1] = inp[1];
      for (let i = 2; i < inp.length; i++) out[i] = a0 * inp[i] + a1 * inp[i - 1] + a2 * inp[i - 2] + b1 * out[i - 1] + b2 * out[i - 2];
      return out;
    };
    let y = run(ext); y.reverse(); y = run(y); y.reverse();
    return y.slice(pad, pad + n);
  }

  /* Flights: runs where F < thr. Contacts shorter than minContact are treated as noise inside a flight. */
  function findFlights(F, fs, thr, minFlight, minContact, minPeak) {
    const n = F.length, out = [];
    let i = 0;
    while (i < n) {
      if (F[i] < thr) {
        let j = i; while (j < n && F[j] < thr) j++;
        out.push({ s: i, e: j }); i = j;
      } else i++;
    }
    // merge flights separated by contacts that are too short (< minContact) or too weak (peak < minContactPeak):
    // small bumps during flight (plate ringing, a brushed foot) are not ground contacts
    const merged = [];
    for (const f of out) {
      const last = merged[merged.length - 1];
      let weak = false;
      if (last) { let pk = -Infinity; for (let i = last.e; i < f.s; i++) if (F[i] > pk) pk = F[i]; weak = pk < (minPeak || DEFAULTS.minContactPeak || 100); }
      if (last && ((f.s - last.e) < minContact * fs || weak)) last.e = f.e; else merged.push({ s: f.s, e: f.e });
    }
    return merged.filter(f => (f.e - f.s) >= minFlight * fs);
  }

  /* Lake et al. (2018): threshold = mean + 5 SD of the flight, trimmed at both ends */
  function lakeThreshold(F, fs, fl, trim, k) {
    if (!fl.length) return null;
    const longest = fl.reduce((a, b) => (b.e - b.s) > (a.e - a.s) ? b : a);
    let t = Math.round(trim * fs);
    let s = longest.s + t, e = longest.e - t;
    if (e - s < 15) { const len = longest.e - longest.s; s = longest.s + Math.floor(len * 0.25); e = longest.e - Math.floor(len * 0.25); }
    if (e - s < 5) return null;
    return mean(F, s, e) + (k || 5) * sd(F, s, e);
  }

  /* Quiet-stance weighing: scan 1 s windows before `endLimit`, take the lowest SD,
     then prefer the latest window that is as still (SD within 1.5x of the minimum or +1 N). */
  function weigh(F, fs, endLimit, win) {
    const w = Math.round(win * fs);
    endLimit = Math.max(2, Math.min(F.length, Math.round(endLimit)));
    if (endLimit <= w) { return { s: 0, e: endLimit, mean: mean(F, 0, endLimit), sd: sd(F, 0, endLimit), short: true }; }
    const step = Math.max(1, Math.round(fs * 0.01));
    const cands = [];
    for (let s = 0; s + w <= endLimit; s += step) cands.push({ s, e: s + w, sd: sd(F, s, s + w) });
    const minSD = Math.min(...cands.map(c => c.sd));
    const ok = cands.filter(c => c.sd <= Math.max(1.5 * minSD, minSD + 1));
    const c = ok[ok.length - 1];
    return { s: c.s, e: c.e, mean: mean(F, c.s, c.e), sd: c.sd };
  }

  function weighEnd(F, fs, win) {
    const w = Math.round(win * fs), n = F.length;
    return { s: n - w, e: n, mean: mean(F, n - w, n), sd: sd(F, n - w, n) };
  }

  /* Owen et al. (2014): first sample outside SW ± 5 SD after the weighing window, minus 30 ms */
  function onsetForward(F, fs, wgh, k, back, limit) {
    const thr = k * wgh.sd;
    for (let i = wgh.e; i < limit; i++) {
      if (Math.abs(F[i] - wgh.mean) > thr) return { raw: i, idx: Math.max(0, i - Math.round(back * fs)) };
    }
    return null;
  }

  /* Forward integration from rest at i0 (v = 0, s = 0 at the start of movement).
     'trapezoid' (default; Chavda et al. 2018) or 'rectangle' (forward Euler; Street et al. 2001; Owen et al. 2014). */
  function integrateForward(F, fs, SW, m, i0, i1, g, method) {
    const n = F.length, dt = 1 / fs, rect = method === 'rectangle';
    const v = new Float64Array(n).fill(NaN), s = new Float64Array(n).fill(NaN);
    v[i0] = 0; s[i0] = 0;
    for (let i = i0 + 1; i < i1; i++) {
      const a0 = (F[i - 1] - SW) / m, a1 = (F[i] - SW) / m;
      v[i] = rect ? v[i - 1] + a1 * dt : v[i - 1] + 0.5 * (a0 + a1) * dt;
      s[i] = rect ? s[i - 1] + v[i] * dt : s[i - 1] + 0.5 * (v[i - 1] + v[i]) * dt;
    }
    return { v, s };
  }

  /* Threshold band around system weight for the start of movement */
  function onsetBand(S, w) {
    if (S.onsetThrType === 'pct') return (S.onsetPct || 2.5) / 100 * w.mean;
    if (S.onsetThrType === 'abs') return S.onsetAbs || 20;
    return (S.onsetSD || 5) * Math.max(w.sd, 0.5);
  }

  /* Start of movement. Forward (Owen et al. 2014): the first sample outside SW ± band after the weighing window.
     Backward: from the anchor (a point that is certainly in the movement, e.g. the unweighting minimum or the
     propulsive peak) back to the last sample inside the band, so sway between the weighing and the movement
     cannot trigger an early onset. Either way the start is then moved back by onsetBack (30 ms; Owen et al. 2014),
     and velocity and displacement are set to zero there. */
  function findOnset(F, fs, w, S, anchor) {
    const band = onsetBand(S, w), back = Math.round((S.onsetBack || 0) * fs);
    let raw = -1;
    if (S.onsetDir === 'forward') { for (let i = w.e; i < anchor; i++) if (Math.abs(F[i] - w.mean) > band) { raw = i; break; } }
    else { let j = anchor; while (j > 0 && Math.abs(F[j] - w.mean) > band) j--; raw = j + 1; }
    if (raw < 0) return null;
    return { raw, idx: Math.max(0, raw - back), band };
  }

  /* Weighing + start of movement together, honouring the weighing method:
     'stillest'    quietest window before endLimit (latest of the near-quietest; McMahon et al. 2018),
     'first'       the first window of the recording (as most commercial systems prompt for),
     'beforeOnset' the window that ends where the movement starts (re-found once with the new weight). */
  function weighAndOnset(ctx, endLimit, anchor, label) {
    const { F, fs, S } = ctx;
    let w;
    if (S.weighMethod === 'first') { const e = Math.min(F.length, Math.round(S.weighWindow * fs)); w = { s: 0, e, mean: mean(F, 0, e), sd: sd(F, 0, e) }; }
    else w = weigh(F, fs, endLimit, S.weighWindow);
    let on = findOnset(F, fs, w, S, anchor);
    if (on && S.weighMethod === 'beforeOnset') {
      const e = on.raw, st = Math.max(0, e - Math.round(S.weighWindow * fs));
      if (e - st >= Math.round(0.2 * fs)) { w = { s: st, e, mean: mean(F, st, e), sd: sd(F, st, e), short: e - st < Math.round(S.weighWindow * fs) }; on = findOnset(F, fs, w, S, anchor); }
    }
    setWeigh(ctx, w, label);
    if (S.override && S.override.onset != null) on = { idx: S.override.onset, raw: S.override.onset };
    if (on) { ctx.onsetBandN = on.band; ctx.metrics.onsetThreshold = on.band; }
    return on;
  }

  /* Plate zero offset from a flight phase: the mean reading while nobody is on the plate, trimmed at both ends.
     Subtracting it corrects the system weight, mass and free-fall acceleration for any plate zero error. */
  function flightOffset(F, fs, S) {
    const fl = findFlights(F, fs, S.contactThreshold, S.minFlight, S.minContact, S.minContactPeak).filter(f => f.s > 0 && f.e < F.length);
    if (!fl.length) return null;
    const f = fl.reduce((a, b) => (b.e - b.s) > (a.e - a.s) ? b : a), t = Math.round(S.lakeTrim * fs);
    let s = f.s + t, e = f.e - t;
    if (e - s < Math.round(0.02 * fs)) return null;
    return { s, e };
  }

  /* Reverse integration from a still final period (v = 0 at the end). Displacement set to 0 at the end. */
  function integrateReverse(F, fs, SW, m, i0, iEnd, method) {
    const n = F.length, dt = 1 / fs, rect = method === 'rectangle';
    const v = new Float64Array(n).fill(NaN), s = new Float64Array(n).fill(NaN);
    v[iEnd] = 0; s[iEnd] = 0;
    for (let i = iEnd - 1; i >= i0; i--) {
      const a0 = (F[i] - SW) / m, a1 = (F[i + 1] - SW) / m;
      v[i] = rect ? v[i + 1] - a1 * dt : v[i + 1] - 0.5 * (a0 + a1) * dt;
      s[i] = rect ? s[i + 1] - v[i + 1] * dt : s[i + 1] - 0.5 * (v[i] + v[i + 1]) * dt;
    }
    return { v, s };
  }

  function firstIdx(from, to, fn) { for (let i = from; i < to; i++) if (fn(i)) return i; return -1; }

  /* ------------------------------------------------------------------ */
  /* Shared phase statistics                                             */
  /* ------------------------------------------------------------------ */
  function phaseStats(ctx, i0, i1) {
    const { F, L, R, v, fs, SW } = ctx;
    if (i0 == null || i1 == null || i1 <= i0) return null;
    const dt = 1 / fs;
    let pk = -Infinity, pkI = i0, sumF = 0, sumV = 0, pPk = 0, sumP = 0, pkL = -Infinity, pkR = -Infinity;
    for (let i = i0; i <= i1; i++) {
      if (F[i] > pk) { pk = F[i]; pkI = i; }
      sumF += F[i];
      const vv = v ? v[i] : NaN; sumV += vv;
      const P = F[i] * vv; sumP += P; if (Math.abs(P) > Math.abs(pPk)) pPk = P;
      if (L) { if (L[i] > pkL) pkL = L[i]; if (R[i] > pkR) pkR = R[i]; }
    }
    const nS = i1 - i0 + 1;
    const out = {
      dur: (i1 - i0) / fs, avgF: sumF / nS, peakF: pk, peakFIdx: pkI,
      imp: trapz(F, i0, i1, dt), netImp: trapzFn(i => F[i] - SW, i0, i1, dt),
      avgV: sumV / nS, avgP: sumP / nS, peakP: pPk
    };
    if (L) {
      out.avgL = mean(L, i0, i1 + 1); out.avgR = mean(R, i0, i1 + 1);
      out.pkL = pkL; out.pkR = pkR;
      out.impL = trapz(L, i0, i1, dt); out.impR = trapz(R, i0, i1, dt);
      out.fAtPkL = L[pkI]; out.fAtPkR = R[pkI];
    }
    return out;
  }

  /* Time to stabilisation (Hawkin): from touchdown to the start of >= hold s with |F - SW| <= band*SW */
  function timeToStab(F, fs, SW, td, band, hold) {
    const n = F.length, H = Math.round(hold * fs), lim = band * SW;
    let run = 0;
    for (let i = td; i < n; i++) {
      if (Math.abs(F[i] - SW) <= lim) { run++; if (run >= H) { const start = i - H + 1; return { idx: start, tts: (start - td) / fs, steadySD: sd(F, start, start + H) }; } }
      else run = 0;
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Main entry                                                          */
  /* ------------------------------------------------------------------ */
  function analyse(rec, type, opts) {
    const S = Object.assign({}, DEFAULTS, opts || {});
    const fs = rec.fs, n = rec.plates[0].fz.length, g = S.g;
    // combined & per-side vertical force
    let F = new Float64Array(n);
    rec.plates.forEach(p => { for (let i = 0; i < n; i++) F[i] += p.fz[i]; });
    let L = null, R = null;
    if (rec.plates.length === 2) {
      const li = S.leftPlate === 1 ? 1 : 0;
      L = Float64Array.from(rec.plates[li].fz); R = Float64Array.from(rec.plates[1 - li].fz);
    }
    if (S.filterHz > 0) { F = butterLowpass(F, fs, S.filterHz); if (L) { L = butterLowpass(L, fs, S.filterHz); R = butterLowpass(R, fs, S.filterHz); } }
    const t = Float64Array.from({ length: n }, (_, i) => i / fs);
    const ctx = { F, L, R, fs, g, S, n, t, warnings: [], events: {}, phases: [], metrics: {}, notes: [] };
    // optional zero-offset correction from the flight phase (each plate corrected by its own unloaded reading)
    if (S.offsetCorrect) {
      const win = flightOffset(F, fs, S);
      if (win) {
        const off = mean(F, win.s, win.e);
        for (let i = 0; i < n; i++) F[i] -= off;
        if (L) { const oL = mean(L, win.s, win.e), oR = mean(R, win.s, win.e); for (let i = 0; i < n; i++) { L[i] -= oL; R[i] -= oR; } }
        ctx.metrics.flightOffset = off; ctx.offsetWin = win;
        ctx.notes.push('Plate zero offset of ' + off.toFixed(1) + ' N (mean force in flight, ' + (win.s / fs).toFixed(3) + '–' + (win.e / fs).toFixed(3) + ' s) subtracted from the whole trace.');
      } else ctx.notes.push('Offset correction is on, but no flight of at least 20 ms (after trimming) was found, so no offset was subtracted.');
    }
    type = type || classify(F, fs);
    ctx.type = type;
    try {
      ({ AEL: anAEL, CMJ: anCMJ, SJ: anSJ, DJ: anDJ, RES: anCatch, DL: anCatch, IMTP: anIMTP, RJ: anRJ }[type] || anFree)(ctx);
    } catch (err) {
      ctx.error = err.message || String(err);
    }
    return ctx;
  }

  /* Flight detection with Lake refinement; returns flights + threshold used */
  function detectFlights(ctx) {
    const { F, fs, S } = ctx;
    let thr = S.contactThreshold;
    let fl = findFlights(F, fs, thr, S.minFlight, S.minContact, S.minContactPeak);
    if (S.useLake && fl.length) {
      const lt = lakeThreshold(F, fs, fl, S.lakeTrim, S.lakeK);
      if (lt != null && isFinite(lt) && lt < S.contactThreshold * 2.5) {
        thr = lt;
        const fl2 = findFlights(F, fs, thr, S.minFlight, S.minContact, S.minContactPeak);
        if (fl2.length) fl = fl2;
      }
    }
    ctx.flightThreshold = thr;
    return fl;
  }

  function setWeigh(ctx, w, label) {
    ctx.SW = w.mean; ctx.SWsd = w.sd; ctx.mass = w.mean / ctx.g;
    ctx.weighWin = { s: w.s, e: w.e, label: label || 'Weighing' };
    ctx.metrics.systemWeight = w.mean; ctx.metrics.systemMass = ctx.mass; ctx.metrics.weighSD = w.sd;
    if (w.short) ctx.warnings.push('Less than ' + ctx.S.weighWindow + ' s of quiet standing before the movement; weighing used what was available.');
    if (w.sd > Math.max(10, 0.015 * w.mean)) ctx.warnings.push('Weighing period was not very still (SD ' + w.sd.toFixed(1) + ' N). Onset and integration may be less accurate.');
  }

  function bodyMassFor(ctx) { return ctx.S.bodyMass && ctx.S.bodyMass > 0 ? ctx.S.bodyMass : ctx.mass; }

  /* Landing after a flight (CMJ, SJ, DJ): Hawkin landing metrics */
  function landingBlock(ctx, td, v) {
    const { F, fs, SW, mass, g, S, n } = ctx;
    const M = ctx.metrics;
    if (td == null || td >= n - 5) return;
    ctx.events.touchdown = td;
    const vtd = v ? v[td] : NaN;
    let lpEnd = -1;
    if (v && isFinite(vtd)) lpEnd = firstIdx(td + 1, n, i => v[i] >= 0);
    const tts = timeToStab(F, fs, SW, td, S.ttsBand, S.ttsHold);
    const endSearch = lpEnd > 0 ? lpEnd : Math.min(n - 1, td + Math.round(0.5 * fs));
    const pk = maxIdx(F, td, endSearch + 1);
    M.peakLandingForce = F[pk];
    M.relPeakLandingForce = F[pk] / SW;
    if (ctx.L) { M.leftPeakLandingForce = ctx.L[pk]; M.rightPeakLandingForce = ctx.R[pk]; M.asymPeakLandingForce = asym(ctx.L[pk], ctx.R[pk]); }
    if (isFinite(vtd)) {
      M.landingVelocity = vtd;
      M.landingHeight = vtd * vtd / (2 * g);
    }
    if (lpEnd > 0) {
      ctx.events.landingLow = lpEnd;
      ctx.phases.push({ name: 'Landing', i0: td, i1: lpEnd, cls: 'landing' });
      const ps = phaseStats(ctx, td, lpEnd);
      M.landingPhase = (lpEnd - td) / fs;
      M.avgLandingForce = ps.avgF;
      M.landingPerformanceIndex = M.landingHeight / M.landingPhase;
      const disp = ctx.s ? Math.abs(ctx.s[lpEnd] - ctx.s[td]) : NaN;
      M.landingDisplacement = disp;
      M.landingStiffness = disp > 0 ? F[pk] / disp : null;
      if (ctx.L) { M.leftAvgLandingForce = ps.avgL; M.rightAvgLandingForce = ps.avgR; M.asymAvgLandingForce = asym(ps.avgL, ps.avgR); M.asymLandingImpulse = asym(ps.impL, ps.impR); }
    }
    if (tts) {
      M.timeToStabilisation = tts.tts; M.steadinessSD = tts.steadySD; ctx.events.stable = tts.idx;
      const s0 = lpEnd > 0 ? lpEnd : td;
      if (tts.idx > s0 + 2) ctx.phases.push({ name: 'Stabilisation', i0: s0, i1: tts.idx, cls: 'stick' });
    }
    else ctx.warnings.push('Time to stabilisation not reached (needs ' + S.ttsHold + ' s within ±' + (S.ttsBand * 100) + '% of system weight).');
  }

  /* ---------------- CMJ (McMahon et al. 2018; Hawkin metric database) ---------------- */
  function anCMJ(ctx) {
    const { F, fs, S, n, g } = ctx;
    const fl = detectFlights(ctx);
    if (!fl.length) throw new Error('No flight phase found: check the trial or test type.');
    const flight = fl.find(f => f.s > fs * 0.3) || fl[0];
    const to = flight.s, td = flight.e < n ? flight.e : null;
    // anchor for the backward onset search: the unweighting minimum before take-off
    const fMinI = minIdx(F, Math.round(0.3 * fs), Math.max(Math.round(0.3 * fs) + 1, to - Math.round(0.05 * fs)));
    const on = weighAndOnset(ctx, Math.min(fMinI, to) - Math.round(0.3 * fs), fMinI, 'Quiet stance');
    const SW = ctx.SW, m = ctx.mass;
    if (!on) throw new Error('Could not find movement onset.');
    const i0 = on.idx;
    const { v, s } = integrateForward(F, fs, SW, m, i0, n, g, S.integMethod);
    ctx.v = v; ctx.s = s;
    Object.assign(ctx.events, { onset: i0, takeoff: to });
    // peak negative velocity = end of unweighting
    const pnv = minIdx(v, i0, to);
    const zero = firstIdx(pnv + 1, to, i => v[i] >= 0);
    const M = ctx.metrics;
    const vto = v[to];
    M.takeoffVelocity = vto;
    M.jumpHeight = vto > 0 ? vto * vto / (2 * g) : 0;
    M.jumpMomentum = m * vto;
    M.peakVelocity = v[maxIdx(v, i0, to + 1)];
    M.flightTime = td ? (td - to) / fs : null;
    M.jumpHeightFT = td ? g * Math.pow((td - to) / fs, 2) / 8 : null;
    M.timeToTakeoff = (to - i0) / fs;
    M.mRSI = M.jumpHeight / M.timeToTakeoff;
    if (v[pnv] > -0.02 || zero < 0) {
      ctx.warnings.push('No clear countermovement found: this looks like a squat jump.');
    }
    if (zero > 0) {
      ctx.events.peakNegVelocity = pnv; ctx.events.minDisplacement = zero;
      if (S.cmjPhaseModel === 'harry') {
        // Harry et al. (2020; 2021): unloading (onset → minimum force), yielding (minimum force → force back to SW,
        // i.e. peak negative velocity), braking (→ v = 0) and propulsion (→ take-off)
        const fmin = minIdx(F, i0, pnv + 1);
        ctx.events.minForce = fmin;
        ctx.phases.push({ name: 'Unloading', i0, i1: fmin, cls: 'unweight' });
        ctx.phases.push({ name: 'Yielding', i0: fmin, i1: pnv, cls: 'release' });
        M.unloadingPhase = (fmin - i0) / fs; M.yieldingPhase = (pnv - fmin) / fs;
        M.yieldingNetImpulse = trapzFn(k => F[k] - SW, fmin, pnv, 1 / fs);
        M.minForceUnweighting = F[fmin];
      } else ctx.phases.push({ name: 'Unweighting', i0, i1: pnv, cls: 'unweight' });
      ctx.phases.push({ name: 'Braking', i0: pnv, i1: zero, cls: 'braking' });
      ctx.phases.push({ name: 'Propulsion', i0: zero, i1: to, cls: 'propulsion' });
      const ttt = to - i0;
      M.unweightingPhase = (pnv - i0) / fs; M.unweightingPct = 100 * (pnv - i0) / ttt;
      M.brakingPhase = (zero - pnv) / fs; M.brakingPct = 100 * (zero - pnv) / ttt;
      M.propulsivePhase = (to - zero) / fs; M.propulsivePct = 100 * (to - zero) / ttt;
      M.peakNegVelocity = v[pnv];
      M.countermovementDepth = s[zero];
      freeFallIndex(ctx, v[pnv], Math.abs(s[pnv]), Math.abs(s[zero]));
      M.forceAtMinDisp = F[zero]; M.relForceAtMinDisp = F[zero] / bodyMassFor(ctx);
      M.stiffness = Math.abs(s[zero]) > 0 ? F[zero] / Math.abs(s[zero]) : null;
      const um = phaseStats(ctx, i0, pnv);
      M.unweightingNetImpulse = um.netImp;
      const b = phaseStats(ctx, pnv, zero);
      brakingMetrics(ctx, b, pnv, zero, '');
      const p = phaseStats(ctx, zero, to);
      propulsiveMetrics(ctx, p, zero, to);
      M.impulseRatio = p.netImp / b.netImp;
      // Jordan et al. (2015, 2018, 2022) / Harper et al. (2020) eccentric-deceleration and concentric metrics
      const bpk = maxIdx(F, pnv, zero + 1);
      M.eccDecelRFD = (F[bpk] - F[pnv]) / Math.max(1 / fs, (bpk - pnv) / fs);
      const i100c = Math.min(to, zero + Math.round(0.1 * fs));
      M.concImpulse100 = trapzFn(i => F[i] - SW, zero, i100c, 1 / fs); M.relConcImpulse100 = M.concImpulse100 / bodyMassFor(ctx);
      M.deltaVmaxVto = M.peakVelocity - vto;
      M.eccConcMeanForceRatio = 100 * b.avgF / p.avgF;
      // braking strategy (Jordan lab "optimal braking" vs "braking deficient"): how much of the positive
      // net impulse is produced in braking, where the force sits in time, and whether force arrives as a late spike
      M.brakingImpulseShare = 100 * b.netImp / (b.netImp + p.netImp);
      let wsum = 0, tsum = 0;
      for (let i = pnv; i <= to; i++) { const w = Math.max(0, F[i] - SW); wsum += w; tsum += w * (i - pnv); }
      if (wsum > 0) M.forceCentroidPct = 100 * (tsum / wsum) / (to - pnv);
      const late0 = to - Math.round(0.25 * (to - i0));
      M.lateSpikeRatio = F[maxIdx(F, late0, to)] / b.avgF;
      M.positiveNetImpulse = trapzFn(i => Math.max(0, F[i] - SW), i0, to, 1 / fs);
      M.positiveImpulse = trapzFn(i => F[i] > SW ? F[i] : 0, i0, to, 1 / fs);
    }
    landingBlock(ctx, td, v);
  }

  /* ---------------- AEL countermovement jump: dumbbells held on the way down, released at the bottom ----------------
     Mass changes when the dumbbells leave the hands, and the force trace alone does not say exactly when, so no
     velocity is integrated: jump height comes from flight time, and the descent and drive are described by force. */
  function anAEL(ctx) {
    const { F, fs, S, n, g } = ctx, M = ctx.metrics;
    const fl = detectFlights(ctx);
    if (!fl.length) throw new Error('No flight phase found: check the trial or test type.');
    const flight = fl.find(f => f.s > fs * 0.3) || fl[0];
    const to = flight.s, td = flight.e < n ? flight.e : null;
    const um = minIdx(F, Math.round(0.3 * fs), Math.max(Math.round(0.3 * fs) + 1, to - Math.round(0.05 * fs)));
    const on = weighAndOnset(ctx, um - Math.round(0.3 * fs), um, 'Quiet stance with the dumbbells');
    if (!on) throw new Error('Could not find movement onset.');
    const i0 = on.idx, SW = ctx.SW;
    // body weight: standing still without the dumbbells at the end
    const we = weighEnd(F, fs, 1.0), BW = we.mean, mb = BW / g;
    M.bodyWeightEnd = BW; M.aelBodyMass = mb; M.aelLoad = (SW - BW) / g; M.aelLoadPct = 100 * (SW - BW) / BW;
    if (!(BW < 0.97 * SW)) ctx.warnings.push('The weight at the end is not lower than at the start, so the dumbbells did not leave the plate: is this an AEL trial?');
    if (we.sd > Math.max(10, 0.015 * BW)) ctx.warnings.push('Not standing still in the final second (SD ' + we.sd.toFixed(1) + ' N), so body mass and the dumbbell load are less accurate.');
    Object.assign(ctx.events, { onset: i0, takeoff: to, minForce: um });
    // peaks on a 20 Hz copy: eccentric peak, the release dip, propulsive peak
    const Fl = butterLowpass(F, fs, 20), prom = 0.04 * SW, pk = [];
    for (let i = um + 2; i < to - 2; i++) {
      if (!(Fl[i] >= Fl[i - 1] && Fl[i] > Fl[i + 1] && Fl[i] > SW)) continue;
      let lo = Fl[i], j = i; while (j > um && Fl[j] <= Fl[i]) { lo = Math.min(lo, Fl[j]); j--; }
      let lo2 = Fl[i], k = i; while (k < to && Fl[k] <= Fl[i]) { lo2 = Math.min(lo2, Fl[k]); k++; }
      if (Fl[i] - Math.max(lo, lo2) >= prom || (k >= to && Fl[i] - lo >= prom)) pk.push(i);
    }
    const back = firstIdx(um, to, i => F[i] >= SW);
    let p1 = null, p2 = null, dip = null;
    if (pk.length >= 2) { p2 = pk[pk.length - 1]; p1 = pk[pk.length - 2]; dip = minIdx(Fl, p1, p2 + 1); }
    else if (pk.length === 1) p1 = pk[0];
    M.unweightMinForce = F[um]; M.unweightMinPct = 100 * F[um] / SW;
    M.timeToTakeoff = (to - i0) / fs;
    const ft = td ? (td - to) / fs : null;
    M.flightTime = ft; M.jumpHeightFT = ft ? g * ft * ft / 8 : null;
    M.aelTakeoffVelocity = ft ? g * ft / 2 : null;
    M.aelmRSI = ft ? M.jumpHeightFT / M.timeToTakeoff : null;
    if (back > 0) ctx.phases.push({ name: 'Unweighting', i0, i1: back, cls: 'unweight' });
    if (p1 != null) {
      const ep = dip != null ? maxIdx(F, um, dip + 1) : p1;
      ctx.events.eccPeak = ep;
      M.aelEccPeak = F[ep]; M.aelRelEccPeak = F[ep] / ctx.mass;
      M.aelEccRFD = (F[ep] - F[um]) / Math.max(1 / fs, (ep - um) / fs);
      M.aelEccPeakTime = (to - ep) / fs;
    }
    if (dip != null) {
      ctx.events.releaseDip = dip;
      const pp = maxIdx(F, dip, to);
      ctx.events.propPeak = pp;
      M.releaseDipForce = F[dip]; M.releaseDipPct = 100 * F[dip] / SW; M.releaseDipTime = (to - dip) / fs;
      M.aelPropPeak = F[pp]; M.aelRelPropPeak = F[pp] / mb;
      M.aelPeakRatio = 100 * M.aelEccPeak / M.aelPropPeak;
      if (back > 0 && back < dip) ctx.phases.push({ name: 'Braking', i0: back, i1: dip, cls: 'braking' });
      ctx.phases.push({ name: 'Propulsion', i0: dip, i1: to, cls: 'propulsion' });
    } else {
      ctx.warnings.push('No release dip between an eccentric and a propulsive force peak: the dumbbells may have left the hands early or late. Check the trial.');
      if (back > 0) ctx.phases.push({ name: 'Braking and propulsion', i0: back, i1: to, cls: 'braking' });
    }
    if (td != null) ctx.phases.push({ name: 'Flight', i0: to, i1: td, cls: 'flight' });
    // landing against body weight (the dumbbells are gone)
    const keepSW = ctx.SW, keepM = ctx.mass;
    ctx.SW = BW; ctx.mass = mb;
    landingBlock(ctx, td, null);
    ctx.SW = keepSW; ctx.mass = keepM;
    if (td != null && ctx.L) {
      const a = Math.min(n, td + Math.round(0.3 * fs)), b = Math.min(n, td + Math.round(1.0 * fs));
      let s = 0, c = 0; for (let i = a; i < b; i++) { const tot = ctx.L[i] + ctx.R[i]; if (tot > 50) { s += Math.abs(ctx.L[i] - ctx.R[i]) / tot; c++; } }
      if (c) M.landingAsymSettle = 100 * s / c;
    }
    // fault checks, each tuned on one labelled bad AEL trial against five good ones (Leo, Dec 2026); thresholds in DEFAULTS
    M.weighSDpct = 100 * ctx.SWsd / SW;
    if (p1 != null) {
      const pkI = ctx.events.eccPeak, a = Math.max(0, pkI - Math.round(0.1 * fs)), b = to - Math.round(0.02 * fs);
      const Fh = butterLowpass(F, fs, 50); let s2 = 0, c2 = 0; const mres = (() => { let m = 0; for (let i = a; i < b; i++) m += F[i] - Fh[i]; return m / Math.max(1, b - a); })();
      for (let i = a; i < b; i++) { const r = F[i] - Fh[i] - mres; s2 += r * r; c2++; }
      M.plateRattle = Math.sqrt(s2 / Math.max(1, c2 - 1));
    }
    let preMax = -Infinity; for (let i = i0; i < um; i++) if (F[i] > preMax) preMax = F[i];
    M.preDipPushPct = 100 * (preMax / SW - 1);
    const faults = ctx.faults = [];
    if (M.weighSDpct > S.aelSwayPct) faults.push(['sway', 'Dumbbells or body moving before the jump (weighing SD ' + M.weighSDpct.toFixed(2) + '% of start weight, limit ' + S.aelSwayPct + '%)']);
    if (M.unweightMinPct < S.aelEarlyMinPct || M.preDipPushPct > S.aelEarlyPushPct) faults.push(['early', 'Dumbbells released early? ' + (M.unweightMinPct < S.aelEarlyMinPct ? 'Force fell to ' + M.unweightMinPct.toFixed(0) + '% of start weight in the unweighting (limit ' + S.aelEarlyMinPct + '%)' : '') + (M.unweightMinPct < S.aelEarlyMinPct && M.preDipPushPct > S.aelEarlyPushPct ? ', after ' : '') + (M.preDipPushPct > S.aelEarlyPushPct ? 'a ' + M.preDipPushPct.toFixed(0) + '% push above start weight before the dip (limit ' + S.aelEarlyPushPct + '%)' : '')]);
    if (M.plateRattle > S.aelRattleN) faults.push(['vibration', 'Plate vibrating during the drive (' + M.plateRattle.toFixed(1) + ' N above 50 Hz, limit ' + S.aelRattleN + ' N): dumbbells touching the plate?']);
    if (M.landingAsymSettle > S.aelLandAsymPct) faults.push(['landing', 'Uneven landing: one plate carried most of the weight (' + M.landingAsymSettle.toFixed(0) + '% mean asymmetry 0.3–1.0 s after landing, limit ' + S.aelLandAsymPct + '%)']);
    faults.forEach(f => ctx.warnings.push('Fault check: ' + f[1] + '.'));
  }

  function brakingMetrics(ctx, b, i0, i1, pre) {
    const M = ctx.metrics, bm = bodyMassFor(ctx);
    M[pre + 'avgBrakingForce'] = b.avgF; M[pre + 'peakBrakingForce'] = b.peakF;
    M[pre + 'relAvgBrakingForce'] = b.avgF / bm; M[pre + 'relPeakBrakingForce'] = b.peakF / bm;
    M[pre + 'brakingImpulse'] = b.imp; M[pre + 'brakingNetImpulse'] = b.netImp; M[pre + 'relBrakingNetImpulse'] = b.netImp / bm;
    M[pre + 'brakingRFD'] = (ctx.F[i1] - ctx.F[i0]) / ((i1 - i0) / ctx.fs);
    M[pre + 'avgBrakingVelocity'] = b.avgV; M[pre + 'avgBrakingPower'] = Math.abs(b.avgP); M[pre + 'peakBrakingPower'] = Math.abs(b.peakP);
    M[pre + 'relAvgBrakingPower'] = Math.abs(b.avgP) / bm; M[pre + 'relPeakBrakingPower'] = Math.abs(b.peakP) / bm;
    if (ctx.L) {
      M[pre + 'leftAvgBrakingForce'] = b.avgL; M[pre + 'rightAvgBrakingForce'] = b.avgR; M[pre + 'asymAvgBrakingForce'] = asym(b.avgL, b.avgR);
      M[pre + 'asymBrakingImpulse'] = asym(b.impL, b.impR); M[pre + 'asymPeakBrakingForce'] = asym(b.fAtPkL, b.fAtPkR);
    }
  }

  function propulsiveMetrics(ctx, p, i0, i1) {
    const M = ctx.metrics, bm = bodyMassFor(ctx), fs = ctx.fs, F = ctx.F, SW = ctx.SW;
    M.avgPropulsiveForce = p.avgF; M.peakPropulsiveForce = p.peakF;
    M.relAvgPropulsiveForce = p.avgF / bm; M.relPeakPropulsiveForce = p.peakF / bm;
    M.propulsiveImpulse = p.imp; M.propulsiveNetImpulse = p.netImp; M.relPropulsiveNetImpulse = p.netImp / bm;
    M.avgPropulsiveVelocity = p.avgV;
    M.avgPropulsivePower = p.avgP; M.peakPropulsivePower = p.peakP;
    M.relAvgPropulsivePower = p.avgP / bm; M.relPeakPropulsivePower = p.peakP / bm;
    const mid = Math.round((i0 + i1) / 2);
    M.p1PropulsiveImpulse = trapzFn(i => F[i] - SW, i0, mid, 1 / fs);
    M.p2PropulsiveImpulse = trapzFn(i => F[i] - SW, mid, i1, 1 / fs);
    M.p1p2Index = M.p2PropulsiveImpulse / M.p1PropulsiveImpulse;
    if (ctx.L) {
      M.leftAvgPropulsiveForce = p.avgL; M.rightAvgPropulsiveForce = p.avgR; M.asymAvgPropulsiveForce = asym(p.avgL, p.avgR);
      M.asymPropulsiveImpulse = asym(p.impL, p.impR); M.asymPeakPropulsiveForce = asym(p.fAtPkL, p.fAtPkR);
    }
  }

  /* ---------------- Squat jump ---------------- */
  function anSJ(ctx) {
    const { F, fs, S, n, g } = ctx;
    const fl = detectFlights(ctx);
    if (!fl.length) throw new Error('No flight phase found.');
    const flight = fl.find(f => f.s > fs * 0.3) || fl[0];
    const to = flight.s, td = flight.e < n ? flight.e : null;
    // weigh before the propulsive rise: end limit = start of the rise toward peak force
    const pkI = maxIdx(F, Math.max(0, to - Math.round(1.0 * fs)), to);
    // backward search anchors on the propulsive peak; a countermovement dip is caught by the check below
    const on = weighAndOnset(ctx, pkI - Math.round(0.25 * fs), pkI, 'Squat hold');
    const w = { sd: ctx.SWsd };
    const SW = ctx.SW, m = ctx.mass;
    if (!on) throw new Error('Could not find movement onset.');
    const i0 = on.idx;
    const { v, s } = integrateForward(F, fs, SW, m, i0, n, g, S.integMethod);
    ctx.v = v; ctx.s = s;
    Object.assign(ctx.events, { onset: i0, takeoff: to });
    const M = ctx.metrics;
    // countermovement check (Hawkin flags any dip below SW - 5SD before propulsion)
    const minF = F[minIdx(F, i0, pkI)];
    const dip = SW - minF;
    M.preJumpDip = Math.max(0, dip) / SW * 100;
    if (dip > Math.max(ctx.onsetBandN || S.onsetSD * w.sd, S.sjCMTolerance * SW)) ctx.warnings.push('Countermovement detected before the squat jump (dip of ' + dip.toFixed(0) + ' N, ' + (dip / SW * 100).toFixed(1) + '% BW). Hawkin and VALD would flag this trial.');
    const vto = v[to];
    M.takeoffVelocity = vto; M.jumpHeight = vto > 0 ? vto * vto / (2 * g) : 0; M.jumpMomentum = m * vto;
    M.peakVelocity = v[maxIdx(v, i0, to + 1)];
    M.flightTime = td ? (td - to) / fs : null; M.jumpHeightFT = td ? g * Math.pow((td - to) / fs, 2) / 8 : null;
    M.timeToTakeoff = (to - i0) / fs; M.mRSI = M.jumpHeight / M.timeToTakeoff;
    M.deltaVmaxVto = M.peakVelocity - vto;
    ctx.phases.push({ name: 'Propulsion', i0, i1: to, cls: 'propulsion' });
    const p = phaseStats(ctx, i0, to);
    M.propulsivePhase = (to - i0) / fs;
    propulsiveMetrics(ctx, p, i0, to);
    // early RFD from onset (useful for SJ: Hawkin reports force/impulse; RFD bands are standard in the literature)
    rfdBands(ctx, i0, [50, 100, 200], 'sj');
    landingBlock(ctx, td, v);
  }

  function rfdBands(ctx, i0, bands, pre) {
    const { F, fs, SW } = ctx, M = ctx.metrics;
    for (const b of bands) {
      const i = i0 + Math.round(b / 1000 * fs);
      if (i >= F.length) continue;
      M[pre + 'F' + b] = F[i];
      M[pre + 'RFD' + b] = (F[i] - F[i0]) / (b / 1000);
      M[pre + 'NetImp' + b] = trapzFn(k => F[k] - SW, i0, i, 1 / fs);
    }
  }

  /* ---------------- Drop jump (reverse integration; Baca 1999, Hawkin 2025) ---------------- */
  function anDJ(ctx) {
    const { F, fs, S, n, g } = ctx;
    const fl = detectFlights(ctx);
    const startsOff = fl.length && fl[0].s === 0;
    if (!startsOff) throw new Error('Drop jump should start with the athlete off the plate (on the box).');
    const contact = fl[0].e;
    const fl2 = fl.find(f => f.s > contact);
    if (!fl2) throw new Error('No flight after the contact: did the athlete jump?');
    const to = fl2.s, td = fl2.e < n ? fl2.e : null;
    const M = ctx.metrics;
    Object.assign(ctx.events, { contact, takeoff: to });
    // bodyweight + velocity
    const we = weighEnd(F, fs, S.weighWindow);
    const still = td && we.sd < Math.max(10, 0.015 * we.mean) && we.mean > 200;
    let method, v, s;
    if (S.bodyMass > 0 && !still) { ctx.SW = S.bodyMass * g; ctx.SWsd = 0; ctx.mass = S.bodyMass; }
    else setWeigh(ctx, we, 'Final still second');
    ctx.metrics.systemWeight = ctx.SW; ctx.metrics.systemMass = ctx.mass;
    const SW = ctx.SW, m = ctx.mass;
    if (still) {
      method = 'Reverse integration (final still second)';
      ({ v, s } = integrateReverse(F, fs, SW, m, 0, n - 1, S.integMethod));
      for (let i = 0; i < contact; i++) { v[i] = NaN; s[i] = NaN; }
    } else if (td) {
      method = 'Flight-time method';
      const ft = (td - to) / fs; const vto = g * ft / 2;
      v = new Float64Array(n).fill(NaN); s = new Float64Array(n).fill(NaN);
      v[to] = vto; s[to] = 0;
      for (let i = to - 1; i >= contact; i--) { v[i] = v[i + 1] - 0.5 * ((F[i] - SW) + (F[i + 1] - SW)) / m / fs; s[i] = s[i + 1] - 0.5 * (v[i] + v[i + 1]) / fs; }
      for (let i = to + 1; i < n; i++) { v[i] = v[i - 1] + 0.5 * ((F[i - 1] - SW) + (F[i] - SW)) / m / fs; s[i] = s[i - 1] + 0.5 * (v[i - 1] + v[i]) / fs; }
      ctx.warnings.push('Athlete was not still for the final second: flight-time method used (Hawkin fallback 1).');
    } else if (S.dropHeight > 0) {
      method = 'Box height method';
      const vtd = -Math.sqrt(2 * g * S.dropHeight);
      const r = integrateForward(F, fs, SW, m, contact, n, g, S.integMethod); v = r.v; s = r.s;
      for (let i = contact; i < n; i++) v[i] += vtd;
      ctx.warnings.push('Box height method used: assumes drop height = box height (Hawkin fallback 2).');
    } else throw new Error('Cannot integrate: athlete not still at the end, no landing on the plate and no box height entered.');
    // re-zero displacement at contact
    const s0 = s[contact]; for (let i = contact; i < n; i++) s[i] -= s0;
    ctx.v = v; ctx.s = s; ctx.velocityMethod = method;
    const vtd = v[contact];
    M.contactVelocity = vtd; M.dropHeight = vtd * vtd / (2 * g);
    if (S.dropHeight) M.boxHeight = S.dropHeight;
    const zero = firstIdx(contact + 1, to, i => v[i] >= 0);
    const vto = v[to];
    M.contactTime = (to - contact) / fs;
    M.flightTime = td ? (td - to) / fs : null;
    M.takeoffVelocity = vto; M.jumpHeight = vto > 0 ? vto * vto / (2 * g) : 0; M.jumpMomentum = m * vto;
    M.jumpHeightFT = td ? g * Math.pow((td - to) / fs, 2) / 8 : null;
    M.RSI = (M.jumpHeightFT != null ? M.jumpHeightFT : M.jumpHeight) / M.contactTime; // Flanagan & Comyns (2008): flight-time JH / contact time
    M.RSI_TOV = M.jumpHeight / M.contactTime;
    M.peakVelocity = v[maxIdx(v, contact, to + 1)];
    if (M.contactTime > 0.25) ctx.notes.push('Contact time > 250 ms: this is a slow SSC drop jump (Flanagan & Comyns 2008).');
    if (zero > 0) {
      ctx.events.minDisplacement = zero;
      ctx.phases.push({ name: 'Braking', i0: contact, i1: zero, cls: 'braking' });
      ctx.phases.push({ name: 'Propulsion', i0: zero, i1: to, cls: 'propulsion' });
      M.brakingPhase = (zero - contact) / fs; M.brakingPct = 100 * (zero - contact) / (to - contact);
      M.propulsivePhase = (to - zero) / fs; M.propulsivePct = 100 * (to - zero) / (to - contact);
      const b = phaseStats(ctx, contact, zero); brakingMetrics(ctx, b, contact, zero, '');
      const p = phaseStats(ctx, zero, to); propulsiveMetrics(ctx, p, zero, to);
      M.countermovementDepth = s[zero]; M.forceAtMinDisp = F[zero]; M.relForceAtMinDisp = F[zero] / bodyMassFor(ctx);
      M.stiffness = Math.abs(s[zero]) > 0 ? F[zero] / Math.abs(s[zero]) : null;
      M.impulseRatio = p.netImp / b.netImp;
      // impact peak: first local maximum after contact that is followed by a 10% BW drop
      const ip = impactPeak(F, contact, zero, SW);
      if (ip != null) { M.impactPeak = F[ip]; M.timeToImpactPeak = (ip - contact) / fs; ctx.events.impactPeak = ip; }
      const pk = maxIdx(F, contact, zero + 1); M.timeToPeakBrakingForce = (pk - contact) / fs;
      // spring-like correlation (Hawkin): Pearson r between force and displacement during contact (negated)
      M.springLikeCorrelation = -pearson(F, s, contact, to);
    }
    landingBlock(ctx, td, v);
  }

  function impactPeak(F, i0, i1, SW) {
    for (let i = i0 + 1; i < i1 - 1; i++) {
      if (F[i] >= F[i - 1] && F[i] > F[i + 1] && F[i] > SW) {
        // confirm a drop of >=10% SW within 30 samples
        let dropped = false; for (let k = i + 1; k < Math.min(i1, i + 40); k++) { if (F[i] - F[k] >= 0.1 * SW) { dropped = true; break; } if (F[k] > F[i]) break; }
        if (dropped) return i;
      }
    }
    return null;
  }

  /* Free-fall normalised peak downward velocity (Kruczek, Rebelo, Lake & Nowak 2026). While the athlete is on the
     plate F >= 0, so downward acceleration cannot exceed g: the fastest possible descent over a displacement d from
     rest is sqrt(2gd). PBV_FF = |PBV| / sqrt(2gd), with d = displacement at PBV (event-specific) or the total depth
     (strategy-normalised). Values above 1 are physically implausible and flag a weighing, onset or drift error. */
  function freeFallIndex(ctx, pbv, dPBV, depth) {
    const M = ctx.metrics, g = ctx.g;
    if (!(dPBV > 0) || !isFinite(pbv)) return;
    M.pbvFFd = Math.abs(pbv) / Math.sqrt(2 * g * dPBV);
    if (depth > 0) { M.pbvFFdepth = Math.abs(pbv) / Math.sqrt(2 * g * depth); M.pbvLoc = dPBV / depth; }
    M.pbvDisp = dPBV;
    if (M.pbvFFd > 1.0) ctx.warnings.push('Peak downward velocity is faster than free fall over the same distance (index ' + M.pbvFFd.toFixed(2) + ' > 1), which is physically impossible: check the weighing, the start of movement and the plate zero (try the flight offset correction in Settings).');
  }

  function pearson(a, b, s, e) {
    const ma = mean(a, s, e), mb = mean(b, s, e); let num = 0, da = 0, db = 0;
    for (let i = s; i < e; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
    return num / Math.sqrt(da * db);
  }

  /* ---------------- Reflexive eccentric squat (RES) and drop landing (DL) ----------------
     If the athlete starts standing still on the plate (reflexive squat / loaded drop), forward integration
     from quiet stance is used; reverse integration from the final still second is computed as a check.
     If the athlete starts off the plate (box drop landing), reverse integration is used (Hawkin). */
  function anCatch(ctx) {
    const { F, fs, S, n, g } = ctx;
    const M = ctx.metrics;
    const fl = detectFlights(ctx);
    const startsOff = fl.length && fl[0].s === 0;
    let td, to = null, v, s, i0 = null;
    if (!startsOff) {
      // athlete starts on the plate (reflexive eccentric drop / catch)
      const firstFl = fl.find(f => f.s > fs * 0.3);
      // the drop: either a flight (feet leave plate) or a big unweighting without flight
      let anchor;
      if (firstFl) anchor = firstFl.s;
      else {
        // no flight: find the deepest unweighting
        anchor = minIdx(F, Math.round(0.5 * fs), n - Math.round(0.5 * fs));
      }
      const on = weighAndOnset(ctx, anchor - Math.round(0.3 * fs), anchor, 'Quiet stance (system weight)');
      if (!on) throw new Error('Could not find the start of the drop.');
      i0 = on.idx; ctx.events.onset = i0;
      ({ v, s } = integrateForward(F, fs, ctx.SW, ctx.mass, i0, n, g, S.integMethod));
      M.feetLeftPlate = firstFl ? 1 : 0;
      if (firstFl) {
        to = firstFl.s; td = firstFl.e < n ? firstFl.e : null;
        ctx.events.takeoff = to;
        if (td == null) throw new Error('No touchdown found after the drop.');
        M.flightTime = (td - to) / fs;
        ctx.phases.push({ name: 'Release', key: 'release', i0, i1: to, cls: 'release' });
        ctx.phases.push({ name: 'Free fall', key: 'freefall', i0: to, i1: td, cls: 'flight' });
        M.dropInitiationTime = (to - i0) / fs;
        M.takeoffVelocity = v[to];
      } else {
        // no flight: contact proxy = peak negative velocity (where net force turns positive)
        td = minIdx(v, i0, Math.min(n - 1, anchor + Math.round(0.6 * fs)));
        ctx.warnings.push('Feet did not leave the plate (force never fell below the flight threshold), so this trial was not a drop landing. It is still analysed: braking starts at peak downward velocity.');
        ctx.phases.push({ name: 'Release', key: 'release', i0, i1: td, cls: 'release' });
        M.dropInitiationTime = (td - i0) / fs;
      }
      M.minDropForce = F[minIdx(F, i0, td)];
      ctx.velocityMethod = 'Forward integration from quiet stance (reverse from the final still second as the check)';
      // reverse-integration check (needs a still final second)
      const we = weighEnd(F, fs, S.weighWindow);
      if (we.sd < Math.max(10, 0.015 * we.mean)) {
        const r = integrateReverse(F, fs, ctx.SW, ctx.mass, i0, n - 1, S.integMethod);
        const fwd = { v, s };
        M.contactVelocityReverse = r.v[td];
        M.integrationAgreement = Math.abs(r.v[td] - v[td]);
        const pf = minIdx(fwd.v, i0, Math.min(n, td + Math.round(0.3 * fs))), pr = minIdx(r.v, i0, Math.min(n, td + Math.round(0.3 * fs)));
        M.pdvForward = fwd.v[pf]; M.pdvReverse = r.v[pr];
        M.velocityAtOnsetReverse = r.v[i0];
        if (S.resIntegration === 'reverse') {
          // reverse integration as the primary method: v = 0 in the final still second (Baca 1999; Vanrenterghem et al. 2001)
          v = r.v; s = r.s; ctx.velocityMethod = 'Reverse integration from the final still second (forward from quiet stance as the check)';
        }
        if (Math.abs(M.pdvForward - M.pdvReverse) > 0.1) ctx.warnings.push('Forward and reverse integration disagree on peak downward velocity by ' + Math.abs(M.pdvForward - M.pdvReverse).toFixed(2) + ' m/s: check the weighing and whether the athlete was still at both ends.');
        M.endWeightDiff = we.mean - ctx.SW;
        if (Math.abs(we.mean - ctx.SW) > Math.max(15, 0.02 * ctx.SW)) ctx.warnings.push('System weight at the end differs from the start by ' + (we.mean - ctx.SW).toFixed(0) + ' N: did the athlete or load change? Check the trial.');
      }
    } else {
      // box drop landing: reverse integration from the final still second
      td = fl[0].e;
      const we = weighEnd(F, fs, S.weighWindow);
      if (!(we.sd < Math.max(10, 0.015 * we.mean))) ctx.warnings.push('Athlete not fully still in the final second: reverse integration may be less accurate.');
      setWeigh(ctx, we, 'Final still second');
      if (S.bodyMass > 0) { /* body mass only used for relative metrics */ }
      ({ v, s } = integrateReverse(F, fs, ctx.SW, ctx.mass, td, n - 1, S.integMethod));
      ctx.velocityMethod = 'Reverse integration (final still second)';
      if (S.dropHeight) M.boxHeight = S.dropHeight;
    }
    // displacement from standing (for depth and the free-fall index), then re-zero at touchdown
    const sStand = i0 != null && isFinite(s[i0]) ? s[i0] : null;
    const s0 = s[td]; for (let i = 0; i < n; i++) if (isFinite(s[i])) s[i] -= s0;
    if (sStand != null) ctx.sFromStand = (i) => s[i] - (sStand - s0);
    ctx.v = v; ctx.s = s;
    ctx.events.touchdown = td;
    catchMetrics(ctx, td, i0);
  }

  function catchMetrics(ctx, td, i0) {
    const { F, fs, S, n, g, v, s, SW, mass } = ctx;
    const M = ctx.metrics;
    const bm = bodyMassFor(ctx);
    // load
    if (S.bodyMass > 0) {
      M.bodyMass = S.bodyMass;
      M.externalLoad = mass - S.bodyMass;
      M.externalLoadPct = 100 * (mass - S.bodyMass) / S.bodyMass;
    }
    const vtd = v[td];
    M.contactVelocity = vtd;
    M.landingHeight = vtd * vtd / (2 * g);
    const pnvI = minIdx(v, i0 != null ? i0 : td, Math.min(n, td + Math.round(0.3 * fs)));
    M.peakDownwardVelocity = v[pnvI];
    ctx.events.peakNegVelocity = pnvI;
    // The stop: stopPct % of peak downward velocity removed (robust to integration drift near v = 0).
    const frac = 1 - (S.stopPct || 90) / 100;
    const i90 = firstIdx(pnvI, n, i => v[i] >= frac * v[pnvI]);
    if (i90 < 0) throw new Error('Velocity never came back towards zero after touchdown: check the weighing period.');
    // Lowest point: the first v >= 0 after the stop; failing that, the first v >= -zeroTol. On real catches the centre of mass creeps
    // down slowly and v can sit just below zero for seconds, so the search is capped at 0.5 s after the stop.
    const cap = Math.min(n - 1, i90 + Math.round(0.5 * fs));
    let low = firstIdx(i90, cap + 1, i => v[i] >= 0);
    if (low < 0) low = firstIdx(i90, cap + 1, i => v[i] >= -(S.zeroTol || 0));
    if (low < 0) { low = maxIdx(v, i90, cap + 1); ctx.warnings.push('Velocity stayed below −' + (S.zeroTol || 0) + ' m/s for 0.5 s after the ' + (S.stopPct || 90) + '% stop (the centre of mass was still creeping down), so the lowest point was taken where velocity came closest to zero (' + v[low].toFixed(3) + ' m/s) in that 0.5 s.'); }
    else if (v[low] < 0) ctx.notes.push('Lowest point taken where downward velocity fell below ' + (S.zeroTol || 0) + ' m/s.');
    ctx.events.lowestPoint = low;
    const end = S.brakeEnd === 'stop' ? i90 : low;     // end of every braking-window metric (Settings)
    const ps = phaseStats(ctx, td, end);
    M.impactPhase = (low - td) / fs;                     // Hawkin "Landing phase" / time to stop
    if (true) {
      M.timeTo90Stop = (i90 - td) / fs; ctx.events.stop90 = i90;
      // Braking performance index (BPI) = mean relative net braking force (touchdown → 90% stop): net braking impulse over that window
      // divided by body mass × its duration [N/kg]. Impulse–momentum: credits catching more load or
      // more speed, and stopping it sooner. Derived metric (not published).
      const netTo90 = trapzFn(k => F[k] - SW, td, i90, 1 / fs);
      M.brakingPerformanceIndex = netTo90 / (bm * M.timeTo90Stop);
      M.netBrakingImpulse90 = netTo90;
    }
    M.landingPerformanceIndex = M.landingHeight / M.impactPhase;
    M.peakForce = ps.peakF; M.relPeakForce = ps.peakF / bm; M.peakForceBW = ps.peakF / SW;
    M.timeToPeakForce = (ps.peakFIdx - td) / fs; ctx.events.peakForce = ps.peakFIdx;
    M.avgImpactForce = ps.avgF; M.relAvgImpactForce = ps.avgF / bm;
    M.impactImpulse = ps.imp; M.impactNetImpulse = ps.netImp; M.relImpactNetImpulse = ps.netImp / bm;
    M.impactRFD = (ps.peakF - F[td]) / Math.max(1 / fs, (ps.peakFIdx - td) / fs);
    M.avgImpactVelocity = ps.avgV;
    M.peakImpactPower = Math.abs(ps.peakP); M.avgImpactPower = Math.abs(ps.avgP);
    M.relPeakImpactPower = M.peakImpactPower / bm; M.relAvgImpactPower = M.avgImpactPower / bm;
    M.eccentricWork = Math.abs(trapzFn(i => F[i] * v[i], td, end, 1 / fs)); M.relEccentricWork = M.eccentricWork / bm;
    M.stoppingDistance = Math.abs(s[low] - s[td]);
    M.stabilityDepth = ctx.sFromStand ? ctx.sFromStand(low) : null;  // COM displacement from standing to lowest point
    M.verticalStiffness = M.stoppingDistance > 0 ? ps.peakF / M.stoppingDistance : null; // McMahon et al. (2012) k_vert
    M.netVerticalStiffness = M.stoppingDistance > 0 ? (ps.peakF - SW) / M.stoppingDistance : null;
    M.avgDeceleration = Math.abs(vtd) / ((end - td) / fs) / g;   // in g
    // free-fall normalised peak downward velocity (Kruczek et al. 2026), displacements from standing
    if (ctx.sFromStand) freeFallIndex(ctx, v[pnvI], Math.abs(ctx.sFromStand(pnvI)), Math.abs(ctx.sFromStand(low)));
    M.peakDeceleration = (ps.peakF - SW) / mass / g;          // in g
    const ip = impactPeak(F, td, end, SW);
    if (ip != null) { M.impactPeak = F[ip]; M.timeToImpactPeak = (ip - td) / fs; ctx.events.impactPeak = ip; }
    // early braking (reflexive eccentric focus): force, RFD and net impulse 50/100 ms after touchdown
    for (const b of [50, 100]) {
      const i = td + Math.round(b / 1000 * fs);
      if (i < n) {
        M['F' + b] = F[i];
        M['RFD' + b] = (F[i] - F[td]) / (b / 1000);
        M['netImp' + b] = trapzFn(k => F[k] - SW, td, i, 1 / fs);
        M['brakingFrontLoad' + b] = 100 * M['netImp' + b] / (mass * Math.abs(vtd));
      }
    }
    // braking half split (like P1|P2): net impulse in 1st vs 2nd half of the impact phase
    const mid = Math.round((td + end) / 2);
    M.b1Impulse = trapzFn(k => F[k] - SW, td, mid, 1 / fs); M.b2Impulse = trapzFn(k => F[k] - SW, mid, end, 1 / fs);
    M.b1b2Index = M.b1Impulse / M.b2Impulse;
    if (ctx.L) {
      M.leftPeakForce = ps.fAtPkL; M.rightPeakForce = ps.fAtPkR; M.asymPeakForce = asym(ps.fAtPkL, ps.fAtPkR);
      M.leftAvgImpactForce = ps.avgL; M.rightAvgImpactForce = ps.avgR; M.asymAvgImpactForce = asym(ps.avgL, ps.avgR);
      M.asymImpactImpulse = asym(ps.impL, ps.impR);
      // L/R impact RFD
      const pl = maxIdx(ctx.L, td, end + 1), pr = maxIdx(ctx.R, td, end + 1);
      M.leftImpactRFD = (ctx.L[pl] - ctx.L[td]) / Math.max(1 / fs, (pl - td) / fs);
      M.rightImpactRFD = (ctx.R[pr] - ctx.R[td]) / Math.max(1 / fs, (pr - td) / fs);
      M.asymImpactRFD = asym(M.leftImpactRFD, M.rightImpactRFD);
    }
    // stabilisation
    const tts = timeToStab(F, fs, SW, td, S.ttsBand, S.ttsHold);
    if (tts) {
      M.timeToStabilisation = tts.tts; M.steadinessSD = tts.steadySD;
      M.stabilisationPhase = Math.max(0, (tts.idx - low) / fs);
      ctx.events.stable = tts.idx;
      if (tts.idx > low + 2) {
        const st = phaseStats(ctx, low, tts.idx);
        M.avgStabilisationForce = st.avgF;
        if (ctx.L) M.asymAvgStabilisationForce = asym(st.avgL, st.avgR);
      } else ctx.notes.push('Force was back within ±' + (S.ttsBand * 100) + '% of system weight before velocity reached zero (COM still creeping down slowly).');
    } else ctx.warnings.push('Did not stabilise (needs ' + S.ttsHold + ' s within ±' + (S.ttsBand * 100) + '% of system weight).');
    // display phases: braking ends at the 90% stop (robust to integration creep near v = 0), then stick, then hold
    // braking phase ends at zero velocity (lowest point, Hawkin landing phase) by default, or at the stop (Settings)
    const brakeEnd = S.brakeEnd === 'stop' && ctx.events.stop90 != null ? ctx.events.stop90 : low;
    ctx.phases.push({ name: 'Braking', key: 'braking', i0: td, i1: brakeEnd, cls: 'braking' });
    if (tts && tts.idx > brakeEnd + 2) ctx.phases.push({ name: 'Stick', key: 'stick', i0: brakeEnd, i1: tts.idx, cls: 'stick' });
    if (tts) ctx.phases.push({ name: 'Hold', key: 'hold', i0: Math.max(tts.idx, brakeEnd), i1: Math.min(n - 1, Math.max(tts.idx, brakeEnd) + Math.round(S.ttsHold * fs)), cls: 'hold' });
    // consistency check: braking net impulse should equal m·|v_td|
    M.impulseCheck = trapzFn(k => F[k] - SW, td, low, 1 / fs) - mass * (v[low] - vtd);

    /* ---- Braking signature (reflexive eccentric) ----
       Net braking impulse split into time windows after touchdown. The windows follow typical
       stretch-reflex latencies plus electromechanical delay (short/medium latency ~30-80 ms; voluntary
       > ~100-120 ms; Komi 2000; Taube et al. 2012). They are time windows, not proof of neural origin (needs EMG). */
    const dt = 1 / fs;
    const netI = (a, b) => b > a ? trapzFn(k => F[k] - SW, a, b, dt) : 0;
    const w1 = S.impactWin || 50, w2 = S.reflexWin || 100;
    const i50 = Math.min(end, td + Math.round(w1 / 1000 * fs)), i100 = Math.min(end, td + Math.round(w2 / 1000 * fs));
    const tot = ps.netImp;
    M.shareImpact = 100 * netI(td, i50) / tot;
    M.shareReflex = 100 * netI(i50, i100) / tot;
    M.shareVoluntary = 100 * netI(i100, end) / tot;
    ctx.windows = [
      { key: 'impact', name: 'Impact 0–' + w1 + ' ms', i0: td, i1: i50 },
      { key: 'reflex', name: 'Reflex window ' + w1 + '–' + w2 + ' ms', i0: i50, i1: i100 },
      { key: 'voluntary', name: 'Voluntary > ' + w2 + ' ms', i0: i100, i1: end }
    ].filter(w => w.i1 > w.i0);
    // braking centroid: where in time the braking force sits (lower = brakes on earlier)
    let wsum = 0, tsum = 0;
    for (let i = td; i <= end; i++) { const w = Math.max(0, F[i] - SW); wsum += w; tsum += w * (i - td) / fs; }
    if (wsum > 0) { M.brakingCentroid = tsum / wsum; M.brakingCentroidPct = 100 * M.brakingCentroid / ((end - td) / fs); }
    // active braking peak: highest force after the impact window (separates the passive impact spike from muscular braking)
    if (end > i50 + 2) {
      const ai = maxIdx(F, i50, end + 1);
      M.peakActiveBrakingForce = F[ai]; M.peakActiveBW = F[ai] / SW; M.relPeakActiveBrakingForce = F[ai] / bm;
      M.timeToPeakActiveBraking = (ai - td) / fs; M.timeToPeakActivePct = 100 * (ai - td) / (end - td);
      ctx.events.activePeak = ai;
      if (M.impactPeak) M.impactActiveRatio = M.impactPeak / F[ai];
      const fmin = F[minIdx(F, td + 1, ai + 1)];
      M.activeBrakingRFD = ai > td ? (F[ai] - fmin) / Math.max(1 / fs, (ai - minIdx(F, td + 1, ai + 1)) / fs) : null;
    }
    // stick quality ("be the statue"): rebound after the lowest point and force oscillations before stable
    const reb = Math.min(n - 1, low + Math.round(0.5 * fs));
    let smax = -Infinity, vmax = -Infinity;
    for (let i = low; i <= reb; i++) { if (s[i] > smax) smax = s[i]; if (v[i] > vmax) vmax = v[i]; }
    M.reboundHeight = Math.max(0, smax - s[low]); M.reboundVelocity = Math.max(0, vmax);
    const stickEnd = tts ? tts.idx : Math.min(n - 1, low + Math.round(S.ttsHold * fs));
    let state = 0, crossings = 0; const band = 0.025 * SW;
    for (let i = low; i <= stickEnd; i++) {
      const d = F[i] - SW; const st = d > band ? 1 : d < -band ? -1 : state;
      if (state !== 0 && st !== state) crossings++; state = st;
    }
    M.stickOscillations = crossings;
    // left/right braking share and timing (split-stance: front/rear)
    if (ctx.L) {
      M.brakingLoadShareL = 100 * ps.impL / (ps.impL + ps.impR);
      const pl = maxIdx(ctx.L, td, low + 1), pr = maxIdx(ctx.R, td, low + 1);
      const tL = firstIdx(td, pl + 1, i => ctx.L[i] >= 0.5 * ctx.L[pl]), tR = firstIdx(td, pr + 1, i => ctx.R[i] >= 0.5 * ctx.R[pr]);
      if (tL >= 0 && tR >= 0) M.brakingOnsetLag = (tL - tR) / fs;
    }
  }

  /* ---------------- IMTP / isometric ---------------- */
  function anIMTP(ctx) {
    const { F, fs, S, n } = ctx;
    const M = ctx.metrics;
    const pk = maxIdx(F, 0, n);
    // the pull = first time force passes halfway between the starting level and peak force
    const F0 = mean(F, 0, Math.min(n, Math.round(0.3 * fs)));
    const half = firstIdx(0, n, i => F[i] > F0 + 0.5 * (F[pk] - F0));
    const w = weigh(F, fs, Math.max(Math.round(0.3 * fs), half - Math.round(0.2 * fs)), S.weighWindow);
    setWeigh(ctx, w, 'Weighing (incl. pre-tension)');
    const SW = ctx.SW, thr = SW + S.onsetSD * w.sd;
    let raw;
    if (S.override && S.override.onset != null) raw = S.override.onset;
    else { raw = half; while (raw > w.e && F[raw - 1] > thr) raw--; }
    const i0 = Math.max(0, raw - Math.round(S.imtpOnsetBack * fs));
    ctx.events.onset = i0; ctx.events.peakForce = pk;
    let end = firstIdx(pk, n, i => F[i] < thr); if (end < 0) end = n - 1;
    ctx.events.end = end;
    ctx.phases.push({ name: 'Pull', i0, i1: end, cls: 'propulsion' });
    const bm = bodyMassFor(ctx);
    M.peakForce = F[pk]; M.netPeakForce = F[pk] - SW; M.relPeakForce = F[pk] / bm; M.relNetPeakForce = (F[pk] - SW) / bm;
    M.timeToPeakForce = (pk - i0) / fs; M.lengthOfPull = (end - i0) / fs;
    for (const b of [50, 100, 150, 200, 250]) {
      const i = i0 + Math.round(b / 1000 * fs); if (i >= n) continue;
      M['F' + b] = F[i]; M['netF' + b] = F[i] - SW; M['relF' + b] = F[i] / bm;
      M['RFD' + b] = (F[i] - F[i0]) / (b / 1000);
      M['imp' + b] = trapz(F, i0, i, 1 / fs); M['netImp' + b] = trapzFn(k => F[k] - SW, i0, i, 1 / fs);
    }
    // peak RFD in 20 ms windows (Haff et al. 2015)
    let pr = -Infinity; const wn = Math.round(0.02 * fs);
    for (let i = i0; i + wn <= pk; i++) { const r = (F[i + wn] - F[i]) / 0.02; if (r > pr) pr = r; }
    M.peakRFD20 = pr;
    if (ctx.L) { M.leftPeakForce = ctx.L[maxIdx(ctx.L, i0, end)]; M.rightPeakForce = ctx.R[maxIdx(ctx.R, i0, end)]; M.asymPeakForce = asym(M.leftPeakForce, M.rightPeakForce); }
    if (w.sd > 0.02 * SW) ctx.warnings.push('Pre-tension was not steady (Comfort et al. 2019 recommend a stable pre-tension).');
  }

  /* ---------------- Multi rebound (10/5, pogos) ---------------- */
  function anRJ(ctx) {
    const { F, fs, n, g, S } = ctx;
    const M = ctx.metrics;
    const fl = detectFlights(ctx);
    if (fl.length < 2) throw new Error('Need at least two flights for a rebound test.');
    const first = fl[0].s === 0 ? fl[1] : fl[0];
    const w = weigh(F, fs, Math.max(10, first.s - Math.round(0.4 * fs)), S.weighWindow);
    setWeigh(ctx, w);
    const jumps = [], useFT = S.rsiDef !== 'jh';
    for (let k = 0; k + 1 < fl.length; k++) {
      const c0 = fl[k].e, c1 = fl[k + 1].s;
      if (fl[k].s === 0 && k === 0 && fl[0].e === c0 && false) continue;
      if (fl[k + 1].e >= n) continue; // final flight must land
      const ct = (c1 - c0) / fs, ft = (fl[k + 1].e - fl[k + 1].s) / fs;
      if (ct > (S.rjMaxContact || 1.0)) continue;
      const jh = g * ft * ft / 8;
      // RSI: flight time / contact time (Hawkin Dynamics) or jump height / contact time (Flanagan & Comyns 2008)
      jumps.push({ contact: c0, takeoff: c1, ct, ft, jh, rsiFT: ft / ct, rsiJH: jh / ct, rsi: useFT ? ft / ct : jh / ct, pk: F[maxIdx(F, c0, c1)] });
      ctx.phases.push({ name: 'Contact ' + (jumps.length), i0: c0, i1: c1, cls: jumps.length % 2 ? 'braking' : 'propulsion' });
    }
    if (!jumps.length) throw new Error('No rebound contacts found.');
    ctx.jumps = jumps;
    const byRSI = jumps.slice().sort((a, b) => b.rsi - a.rsi);
    const avg = (arr, k) => arr.reduce((a, b) => a + b[k], 0) / arr.length;
    M.numberOfJumps = jumps.length;
    M.peakRSI = byRSI[0].rsi; M.avgRSI = avg(jumps, 'rsi');
    M.top3RSI = avg(byRSI.slice(0, 3), 'rsi'); M.top5RSI = avg(byRSI.slice(0, 5), 'rsi');
    M.top5RSIft = avg(jumps.slice().sort((a, b) => b.rsiFT - a.rsiFT).slice(0, 5), 'rsiFT');
    M.top5RSIjh = avg(jumps.slice().sort((a, b) => b.rsiJH - a.rsiJH).slice(0, 5), 'rsiJH');
    ctx.rsiDef = useFT ? 'flight time / contact time (Hawkin Dynamics)' : 'jump height / contact time (Flanagan & Comyns 2008)';
    if (jumps.length !== 10) ctx.notes.push(jumps.length + ' rebound jumps found (a 10/5 test has 10).');
    M.peakJumpHeight = Math.max(...jumps.map(j => j.jh)); M.avgJumpHeight = avg(jumps, 'jh');
    M.top5JumpHeight = avg(byRSI.slice(0, 5), 'jh');
    M.avgContactTime = avg(jumps, 'ct'); M.top5ContactTime = avg(byRSI.slice(0, 5), 'ct');
    M.avgFlightTime = avg(jumps, 'ft');
    M.peakForce = Math.max(...jumps.map(j => j.pk));
    M.totalContactTime = jumps.reduce((a, b) => a + b.ct, 0); M.totalFlightTime = jumps.reduce((a, b) => a + b.ft, 0);
  }

  function anFree(ctx) {
    const { F, fs, n } = ctx, M = ctx.metrics;
    const pk = maxIdx(F, 0, n);
    M.peakForce = F[pk]; M.avgForce = mean(F, 0, n); M.sdForce = sd(F, 0, n);
    ctx.events.peakForce = pk;
    if (ctx.L) { M.leftAvgForce = mean(ctx.L, 0, n); M.rightAvgForce = mean(ctx.R, 0, n); M.asymAvgForce = asym(M.leftAvgForce, M.rightAvgForce); }
  }

  /* ------------------------------------------------------------------ */
  /* Metric dictionary: label, unit, decimals, definition, reference     */
  /* ------------------------------------------------------------------ */
  const H = 'Hawkin Dynamics metric database', MC18 = 'McMahon et al. (2018)', V = 'VALD ForceDecks';
  const MD = {
    bodyWeightEnd: ['Body weight (after release)', 'N', 0, 'Mean force over the last 1 s, standing still without the dumbbells.', ''],
    aelBodyMass: ['Body mass (after release)', 'kg', 1, 'Body weight after release / g.', ''],
    aelLoad: ['Dumbbell load', 'kg', 1, '(Start weight − end weight) / g.', ''],
    aelLoadPct: ['Dumbbell load', '% BM', 1, 'Dumbbell load as a percentage of body mass.', ''],
    unweightMinForce: ['Minimum force in unweighting', 'N', 0, 'Lowest force before the eccentric rise.', MC18],
    unweightMinPct: ['Minimum force in unweighting', '% start', 1, 'Lowest force before the eccentric rise, as % of start weight (with dumbbells).', ''],
    aelEccPeak: ['Peak eccentric force', 'N', 0, 'Highest force before the release dip, with the dumbbells held.', ''],
    aelRelEccPeak: ['Peak eccentric force', 'N/kg', 2, 'Peak eccentric force / system mass (body + dumbbells).', ''],
    aelEccRFD: ['Eccentric RFD', 'N/s', 0, 'Rise from the unweighting minimum to the eccentric peak.', ''],
    aelEccPeakTime: ['Eccentric peak before take-off', 'ms', 0, 'Time from the eccentric force peak to take-off.', ''],
    releaseDipForce: ['Force at the release dip', 'N', 0, 'Lowest force between the eccentric and propulsive peaks, where the dumbbells leave the hands.', ''],
    releaseDipPct: ['Force at the release dip', '% start', 1, 'Release dip force as % of start weight.', ''],
    releaseDipTime: ['Release dip before take-off', 'ms', 0, 'Time from the release dip to take-off: how long the drive is without the dumbbells.', ''],
    aelPropPeak: ['Peak propulsive force', 'N', 0, 'Highest force from the release dip to take-off (body only).', ''],
    aelRelPropPeak: ['Peak propulsive force', 'N/kg', 2, 'Peak propulsive force / body mass after release.', ''],
    aelPeakRatio: ['Eccentric : propulsive peak', '%', 1, 'Peak eccentric force / peak propulsive force × 100.', ''],
    aelTakeoffVelocity: ['Take-off velocity (flight time)', 'm/s', 2, 'g · flight time / 2. Mass changes at release, so no impulse method.', 'Linthorne (2001)'],
    aelmRSI: ['mRSI (flight time)', '', 2, 'Jump height from flight time / time to take-off.', 'Ebben & Petushek (2010)'],
    landingAsymSettle: ['Landing asymmetry, settling', '%', 1, 'Mean |L − R| / (L + R) from 0.3 to 1.0 s after landing.', ''],
    weighSDpct: ['Weighing SD', '% start', 2, 'SD of force while weighing, as % of start weight: dumbbells swaying shows here.', ''],
    plateRattle: ['Plate rattle', 'N', 1, 'SD of force above 50 Hz from 100 ms before the eccentric peak to 20 ms before take-off.', ''],
    preDipPushPct: ['Push before the dip', '% start', 1, 'Highest force between onset and the unweighting minimum, above start weight.', ''],
    systemWeight: ['System weight', 'N', 0, 'Mean vertical force over the quietest 1 s before the movement (athlete + any load).', MC18],
    systemMass: ['System mass', 'kg', 1, 'System weight / g (9.81 m/s²).', MC18],
    weighSD: ['Weighing SD', 'N', 1, 'SD of force during the weighing window; used for the 5 SD onset threshold.', 'Owen et al. (2014)'],
    bodyMass: ['Body mass (athlete)', 'kg', 1, 'Athlete body mass from an unloaded trial or typed in.', ''],
    externalLoad: ['External load', 'kg', 1, 'System mass − athlete body mass.', ''],
    externalLoadPct: ['External load', '%BM', 0, 'External load as a % of body mass.', ''],
    takeoffVelocity: ['Takeoff velocity', 'm/s', 2, 'COM velocity at take-off from forward integration of net force.', 'Moir (2008)'],
    jumpHeight: ['Jump height (TOV)', 'cm', 1, 'v_takeoff² / 2g. Impulse-momentum method, the Hawkin/VALD default.', 'Moir (2008); ' + H],
    jumpHeightFT: ['Jump height (flight time)', 'cm', 1, 'g·t_flight² / 8.', 'Linthorne (2001)'],
    jumpMomentum: ['Jump momentum', 'kg·m/s', 1, 'System mass × takeoff velocity.', H],
    peakVelocity: ['Peak velocity', 'm/s', 2, 'Highest upward COM velocity before take-off.', H],
    flightTime: ['Flight time', 'ms', 0, 'Take-off to touchdown (Lake et al. 2018 threshold).', 'Lake et al. (2018)'],
    timeToTakeoff: ['Time to takeoff', 'ms', 0, 'Movement onset to take-off.', H],
    mRSI: ['mRSI', '', 2, 'Jump height (TOV) / time to takeoff.', 'Ebben & Petushek (2010)'],
    unweightingPhase: ['Unweighting phase', 'ms', 0, 'Onset to peak negative velocity (net force back to zero).', MC18],
    unweightingPct: ['Unweighting phase', '%', 0, '% of time to takeoff.', H],
    brakingPhase: ['Braking phase', 'ms', 0, 'Peak negative velocity to zero velocity (lowest COM point).', MC18],
    brakingPct: ['Braking phase', '%', 0, '% of time to takeoff (or contact time).', H],
    propulsivePhase: ['Propulsive phase', 'ms', 0, 'Zero velocity to take-off.', MC18],
    propulsivePct: ['Propulsive phase', '%', 0, '% of time to takeoff (or contact time).', H],
    peakNegVelocity: ['Peak braking velocity', 'm/s', 2, 'Most negative COM velocity before take-off.', H],
    countermovementDepth: ['Countermovement depth', 'cm', 1, 'COM displacement at zero velocity.', MC18],
    forceAtMinDisp: ['Force at min displacement', 'N', 0, 'Force at the lowest COM point.', H],
    relForceAtMinDisp: ['Relative force at min displacement', 'N/kg', 1, 'Force at the lowest point / body mass.', H],
    stiffness: ['Stiffness', 'N/m', 0, 'Force at min displacement / countermovement depth.', H],
    unweightingNetImpulse: ['Unweighting net impulse', 'N·s', 1, '∫(F − SW) dt over the unweighting phase.', MC18],
    avgBrakingForce: ['Avg braking force', 'N', 0, 'Mean force in the braking phase.', H],
    peakBrakingForce: ['Peak braking force', 'N', 0, 'Peak force in the braking phase.', H],
    relAvgBrakingForce: ['Avg relative braking force', 'N/kg', 1, '', H],
    relPeakBrakingForce: ['Peak relative braking force', 'N/kg', 1, '', H],
    brakingImpulse: ['Braking impulse', 'N·s', 1, '∫F dt over the braking phase.', H],
    brakingNetImpulse: ['Braking net impulse', 'N·s', 1, '∫(F − SW) dt over the braking phase.', H],
    relBrakingNetImpulse: ['Net eccentric deceleration impulse', 'N·s/kg', 2, 'Braking net impulse / body mass (Jordan "Ecc").', 'Jordan et al. (2018); ' + H],
    brakingRFD: ['Braking RFD', 'N/s', 0, '(F at end − F at start of braking) / braking duration.', H],
    avgBrakingVelocity: ['Avg braking velocity', 'm/s', 2, 'Mean COM velocity in the braking phase.', H],
    avgBrakingPower: ['Avg braking power', 'W', 0, '|mean(F·v)| in the braking phase.', H],
    peakBrakingPower: ['Peak braking power', 'W', 0, '|peak(F·v)| in the braking phase.', H],
    relAvgBrakingPower: ['Avg relative braking power', 'W/kg', 1, '', H],
    relPeakBrakingPower: ['Peak relative braking power', 'W/kg', 1, '', H],
    leftAvgBrakingForce: ['Left avg braking force', 'N', 0, '', H], rightAvgBrakingForce: ['Right avg braking force', 'N', 0, '', H],
    asymAvgBrakingForce: ['L/R avg braking force', '%', 1, 'Asymmetry (R − L)/max(R,L) × 100. + = right higher.', V],
    asymBrakingImpulse: ['L/R braking impulse', '%', 1, 'Asymmetry index of braking impulse.', V],
    asymPeakBrakingForce: ['L/R force at peak braking force', '%', 1, '', V],
    avgPropulsiveForce: ['Avg propulsive force', 'N', 0, '', H], peakPropulsiveForce: ['Peak propulsive force', 'N', 0, '', H],
    relAvgPropulsiveForce: ['Avg relative propulsive force', 'N/kg', 1, '', H], relPeakPropulsiveForce: ['Peak relative propulsive force', 'N/kg', 1, '', H],
    propulsiveImpulse: ['Propulsive impulse', 'N·s', 1, '∫F dt over the propulsive phase.', H],
    propulsiveNetImpulse: ['Propulsive net impulse', 'N·s', 1, '∫(F − SW) dt over the propulsive phase.', H],
    relPropulsiveNetImpulse: ['Relative propulsive net impulse', 'N·s/kg', 2, '', H],
    avgPropulsiveVelocity: ['Avg propulsive velocity', 'm/s', 2, '', H],
    avgPropulsivePower: ['Avg propulsive power', 'W', 0, 'Mean F·v in the propulsive phase.', H],
    peakPropulsivePower: ['Peak propulsive power', 'W', 0, '', H],
    relAvgPropulsivePower: ['Avg relative propulsive power', 'W/kg', 1, '', H], relPeakPropulsivePower: ['Peak relative propulsive power', 'W/kg', 1, '', H],
    p1PropulsiveImpulse: ['P1 propulsive impulse', 'N·s', 1, 'Net impulse, first half of the propulsive phase.', H],
    p2PropulsiveImpulse: ['P2 propulsive impulse', 'N·s', 1, 'Net impulse, second half of the propulsive phase.', H],
    p1p2Index: ['P1|P2 index', '', 2, 'P2 / P1 net impulse.', H],
    leftAvgPropulsiveForce: ['Left avg propulsive force', 'N', 0, '', H], rightAvgPropulsiveForce: ['Right avg propulsive force', 'N', 0, '', H],
    asymAvgPropulsiveForce: ['L/R avg propulsive force', '%', 1, '', V], asymPropulsiveImpulse: ['L/R propulsive impulse', '%', 1, '', V], asymPeakPropulsiveForce: ['L/R force at peak propulsive force', '%', 1, '', V],
    impulseRatio: ['Impulse ratio', '', 2, 'Propulsive net impulse / braking net impulse.', H],
    positiveImpulse: ['Positive impulse', 'N·s', 1, '∫F dt where F > SW, onset to take-off.', H],
    positiveNetImpulse: ['Positive net impulse', 'N·s', 1, '∫(F − SW) dt where F > SW.', H],
    preJumpDip: ['Pre-jump dip', '%BW', 1, 'Largest dip below system weight before the squat jump (countermovement check).', H],
    sjF50: ['Force at 50 ms', 'N', 0, '', ''], sjF100: ['Force at 100 ms', 'N', 0, '', ''], sjF200: ['Force at 200 ms', 'N', 0, '', ''],
    sjRFD50: ['RFD 0–50 ms', 'N/s', 0, '', 'Maffiuletti et al. (2016)'], sjRFD100: ['RFD 0–100 ms', 'N/s', 0, '', 'Maffiuletti et al. (2016)'], sjRFD200: ['RFD 0–200 ms', 'N/s', 0, '', 'Maffiuletti et al. (2016)'],
    sjNetImp50: ['Net impulse 0–50 ms', 'N·s', 2, '', ''], sjNetImp100: ['Net impulse 0–100 ms', 'N·s', 2, '', ''], sjNetImp200: ['Net impulse 0–200 ms', 'N·s', 2, '', ''],
    peakLandingForce: ['Peak landing force', 'N', 0, 'Peak force in the landing phase.', H],
    relPeakLandingForce: ['Relative peak landing force', '×SW', 2, 'Peak landing force / system weight.', H],
    leftPeakLandingForce: ['Left force at peak landing force', 'N', 0, '', H], rightPeakLandingForce: ['Right force at peak landing force', 'N', 0, '', H],
    asymPeakLandingForce: ['L/R peak landing force', '%', 1, '', V],
    landingVelocity: ['Landing velocity', 'm/s', 2, 'COM velocity at touchdown.', H],
    landingHeight: ['Landing height', 'cm', 1, 'v_touchdown² / 2g: the height the COM falls from.', H],
    landingPhase: ['Landing phase', 'ms', 0, 'Touchdown to zero velocity.', H],
    avgLandingForce: ['Avg landing force', 'N', 0, '', H],
    landingPerformanceIndex: ['Landing performance index', 'm/s', 2, 'Landing height / landing phase.', H],
    landingDisplacement: ['Landing displacement', 'cm', 1, 'COM displacement touchdown → lowest point.', ''],
    landingStiffness: ['Landing stiffness', 'N/m', 0, 'Peak landing force / landing displacement.', 'McMahon et al. (2012)'],
    leftAvgLandingForce: ['Left avg landing force', 'N', 0, '', H], rightAvgLandingForce: ['Right avg landing force', 'N', 0, '', H],
    asymAvgLandingForce: ['L/R avg landing force', '%', 1, '', V], asymLandingImpulse: ['L/R landing impulse', '%', 1, '', V],
    timeToStabilisation: ['Time to stabilisation', 'ms', 0, 'Touchdown to the start of ≥1 s with force within ±5% of system weight.', H],
    contactVelocity: ['Contact velocity', 'm/s', 2, 'COM velocity at touchdown (forward or reverse integration).', H],
    contactVelocityReverse: ['Contact velocity (reverse check)', 'm/s', 2, 'Same, from reverse integration of the final still second. Should agree with the forward value.', 'Baca (1999)'],
    integrationAgreement: ['Integration agreement', 'm/s', 3, '|forward − reverse| contact velocity. < 0.05 m/s = good data quality.', ''],
    endWeightDiff: ['End − start weight', 'N', 0, 'Difference between final and initial standing force.', ''],
    dropHeight: ['Drop height (true)', 'cm', 1, 'Contact velocity² / 2g.', H],
    boxHeight: ['Box height (entered)', 'cm', 1, '', ''],
    contactTime: ['Contact time', 'ms', 0, 'Touchdown to take-off.', 'Flanagan & Comyns (2008)'],
    RSI: ['RSI', '', 2, 'Jump height (flight time) / contact time.', 'Flanagan & Comyns (2008)'],
    RSI_TOV: ['RSI (TOV)', '', 2, 'Jump height (TOV) / contact time.', H],
    impactPeak: ['Impact peak', 'N', 0, 'First force peak after touchdown.', H],
    timeToImpactPeak: ['Time to impact peak', 'ms', 0, '', H],
    timeToPeakBrakingForce: ['Time to peak braking force', 'ms', 0, '', H],
    springLikeCorrelation: ['Spring-like correlation', '', 2, 'Pearson r between force and COM displacement during contact (1 = spring-like).', H],
    dropInitiationTime: ['Release time', 'ms', 0, 'Onset of the drop to feet leaving the plate. How quickly the athlete gets out of the way of the load.', ''],
    minDropForce: ['Min force in release', 'N', 0, '', ''],
    shareImpact: ['Impact window share (0–50 ms)', '%', 0, 'Share of the braking net impulse produced 0–50 ms after touchdown: the passive impact, set by pre-activation and landing posture.', 'Komi (2000)'],
    shareReflex: ['Reflex window share (50–100 ms)', '%', 0, 'Share produced 50–100 ms after touchdown, the window in which short- and medium-latency stretch reflexes (plus electromechanical delay) show up in force. Time window only: needs EMG to prove neural origin.', 'Taube et al. (2012)'],
    shareVoluntary: ['Voluntary window share (> 100 ms)', '%', 0, 'Share produced after 100 ms, when voluntary (long-latency) control dominates.', 'Taube et al. (2012)'],
    brakingCentroid: ['Braking centroid', 'ms', 0, 'Time after touchdown at which the braking force is centred (force-weighted mean time). Earlier = brakes applied sooner.', ''],
    brakingCentroidPct: ['Braking centroid', '%', 0, 'Braking centroid as a % of the braking phase.', ''],
    peakActiveBrakingForce: ['Peak active braking force', 'N', 0, 'Highest force after the 0–50 ms impact window: the muscular braking peak, separate from the passive impact spike.', 'Nigg (2010)'],
    peakActiveBW: ['Peak active braking force', '×SW', 2, 'Peak active braking force / system weight.', ''],
    relPeakActiveBrakingForce: ['Peak relative active braking force', 'N/kg', 1, '', ''],
    timeToPeakActiveBraking: ['Time to peak active braking', 'ms', 0, '', ''],
    timeToPeakActivePct: ['Time to peak active braking', '%', 0, 'As a % of the braking phase.', ''],
    impactActiveRatio: ['Impact : active ratio', '', 2, 'Impact peak / peak active braking force. Above 1 = spike-dominated (slapping the floor); below 1 = muscular braking dominates.', ''],
    activeBrakingRFD: ['Active braking RFD', 'N/s', 0, 'Rate of force rise from the post-impact low point to the peak active braking force.', ''],
    reboundHeight: ['Rebound after catch', 'cm', 1, 'How far the COM bounces back up in the 0.5 s after the lowest point. 0 = a clean "stick".', ''],
    reboundVelocity: ['Rebound velocity', 'm/s', 2, 'Peak upward COM velocity after the lowest point.', ''],
    stickOscillations: ['Force oscillations in the stick', '', 0, 'Times force crosses system weight ± 2.5% between the lowest point and stable. Fewer = "be the statue".', ''],
    brakingLoadShareL: ['Left braking share', '%', 0, 'Left (front) plate share of braking impulse. 50% = even.', ''],
    brakingOnsetLag: ['Braking onset lag (L − R)', 'ms', 0, 'Difference in time for each side to reach 50% of its own braking peak. + = left later.', ''],
    eccDecelRFD: ['Eccentric deceleration RFD', 'N/s', 0, '(Peak braking force − force at the start of eccentric deceleration) / time between.', 'Harper et al. (2020); Jordan et al. (2018)'],
    concImpulse100: ['Concentric impulse 0–100 ms', 'N·s', 1, 'Net impulse in the first 100 ms of the concentric phase (CI-100).', 'Jordan et al. (2015)'],
    relConcImpulse100: ['Relative concentric impulse 0–100 ms', 'N·s/kg', 2, '', 'Jordan et al. (2015)'],
    deltaVmaxVto: ['Δ(Vmax − Vtakeoff)', 'm/s', 3, 'Peak COM velocity minus take-off velocity. Velocity lost before leaving the ground.', 'Jordan et al. (2022)'],
    eccConcMeanForceRatio: ['Ecc:Con mean force ratio', '%', 0, 'Mean braking force / mean propulsive force × 100.', 'Harper et al. (2020)'],
    brakingImpulseShare: ['Braking share of net impulse', '%', 0, 'Braking net impulse / (braking + propulsive net impulse). Higher = more of the work done in braking ("optimal braking strategy").', 'after Jordan lab'],
    forceCentroidPct: ['Force centroid (braking → take-off)', '%', 0, 'Where the positive net force sits between peak negative velocity (0%) and take-off (100%). Lower = force arrives early (optimal braking); higher = late spike (braking deficient).', 'after Jordan lab'],
    lateSpikeRatio: ['Late spike ratio', '', 2, 'Peak force in the final 25% of time to take-off / mean braking force. High values = the "braking deficient" late spike.', 'after Jordan lab'],
    brakingPerformanceIndex: ['Braking performance index (BPI)', 'N/kg', 2, 'Net braking impulse from touchdown to the 90% stop ÷ (body mass × time to 90% stop): your average net braking force per kg of body mass. Rises when you catch more load, enter faster or stop sooner. Derived from impulse–momentum; not a published metric.', 'derived'],
    netBrakingImpulse90: ['Net braking impulse to 90% stop', 'N·s', 1, '∫(F − system weight) dt from touchdown to the 90% stop.', 'derived'],
    timeTo90Stop: ['Time to stop', 'ms', 0, 'Touchdown until the set share (default 90%) of peak downward velocity has been removed. Less sensitive to integration drift than the v = 0 point.', ''],
    peakDownwardVelocity: ['Peak downward velocity', 'm/s', 2, 'Most negative COM velocity (eccentric entry speed).', ''],
    impactPhase: ['Braking phase (to v = 0)', 'ms', 0, 'Touchdown to zero COM velocity. Hawkin "landing phase". The core reflexive eccentric metric: how fast you brake.', H],
    peakForce: ['Peak force', 'N', 0, '', H], relPeakForce: ['Peak relative force', 'N/kg', 1, 'Peak force / body mass.', H],
    peakForceBW: ['Peak force', '×SW', 2, 'Peak force / system weight.', ''],
    timeToPeakForce: ['Time to peak force', 'ms', 0, '', H],
    avgImpactForce: ['Avg impact force', 'N', 0, '', H], relAvgImpactForce: ['Avg relative impact force', 'N/kg', 1, '', H],
    impactImpulse: ['Impact impulse', 'N·s', 1, '', ''], impactNetImpulse: ['Impact net impulse', 'N·s', 1, '∫(F − SW) dt, touchdown → lowest point. Equals m·|v_contact|.', ''],
    relImpactNetImpulse: ['Net eccentric deceleration impulse', 'N·s/kg', 2, 'Braking net impulse / body mass. Equals contact velocity × system mass / body mass.', 'Jordan et al. (2018)'],
    impactRFD: ['Impact RFD', 'N/s', 0, '(Peak force − force at touchdown) / time to peak force.', H],
    avgImpactVelocity: ['Avg impact velocity', 'm/s', 2, '', H],
    peakImpactPower: ['Peak impact power', 'W', 0, '|peak F·v| (energy absorption).', H], avgImpactPower: ['Avg impact power', 'W', 0, '', H],
    relPeakImpactPower: ['Peak relative impact power', 'W/kg', 1, '', H], relAvgImpactPower: ['Avg relative impact power', 'W/kg', 1, '', H],
    eccentricWork: ['Eccentric work', 'J', 0, '|∫F·v dt| from touchdown to the lowest point.', ''], relEccentricWork: ['Relative eccentric work', 'J/kg', 2, '', ''],
    stoppingDistance: ['Stopping distance', 'cm', 1, 'COM displacement from touchdown to the lowest point (first v ≥ 0 after the stop, or v ≥ −tolerance if the centre of mass creeps; capped at stop + 0.5 s).', ''],
    stabilityDepth: ['Stability depth', 'cm', 1, 'COM displacement from standing to the lowest point.', H],
    verticalStiffness: ['Vertical stiffness', 'N/m', 0, 'Peak force / stopping distance.', 'McMahon et al. (2012)'],
    avgDeceleration: ['Avg deceleration', 'g', 2, '|contact velocity| / impact phase / g.', ''],
    peakDeceleration: ['Peak deceleration', 'g', 2, '(Peak force − SW) / mass / g.', ''],
    F50: ['Force at 50 ms', 'N', 0, 'Force 50 ms after touchdown.', ''], F100: ['Force at 100 ms', 'N', 0, '', ''],
    RFD50: ['RFD 0–50 ms', 'N/s', 0, 'From touchdown.', ''], RFD100: ['RFD 0–100 ms', 'N/s', 0, 'From touchdown.', ''],
    netImp50: ['Net impulse 0–50 ms', 'N·s', 1, 'From touchdown.', ''], netImp100: ['Net impulse 0–100 ms', 'N·s', 1, '', ''],
    brakingFrontLoad50: ['Braking done by 50 ms', '%', 0, 'Net impulse 0–50 ms as % of the impulse needed to stop (m·|v_contact|).', ''],
    brakingFrontLoad100: ['Braking done by 100 ms', '%', 0, 'Same for 0–100 ms. Higher = brakes applied earlier ("optimal braking strategy").', ''],
    b1Impulse: ['B1 net impulse', 'N·s', 1, 'First half of the impact phase.', ''], b2Impulse: ['B2 net impulse', 'N·s', 1, 'Second half of the impact phase.', ''],
    b1b2Index: ['B1|B2 index', '', 2, 'First-half / second-half braking net impulse. > 1 = front-loaded braking.', ''],
    leftPeakForce: ['Left force at peak force', 'N', 0, '', H], rightPeakForce: ['Right force at peak force', 'N', 0, '', H],
    asymPeakForce: ['L/R peak force', '%', 1, '', V],
    leftAvgImpactForce: ['Left avg impact force', 'N', 0, '', H], rightAvgImpactForce: ['Right avg impact force', 'N', 0, '', H],
    asymAvgImpactForce: ['L/R avg impact force', '%', 1, '', V], asymImpactImpulse: ['L/R impact impulse', '%', 1, '', V],
    leftImpactRFD: ['Left impact RFD', 'N/s', 0, '', H], rightImpactRFD: ['Right impact RFD', 'N/s', 0, '', H], asymImpactRFD: ['L/R impact RFD', '%', 1, '', V],
    stabilisationPhase: ['Stick phase', 'ms', 0, 'Lowest point to stable (Hawkin stabilisation phase).', H],
    steadinessSD: ['Post-catch steadiness', 'N', 1, 'Force SD over the 1 s stable period. Lower = "be the statue".', ''],
    avgStabilisationForce: ['Avg stabilisation force', 'N', 0, '', H], asymAvgStabilisationForce: ['L/R avg stabilisation force', '%', 1, '', V],
    impulseCheck: ['Impulse check', 'N·s', 2, 'Impact net impulse − m·|v_contact|. Should be ~0.', ''],
    netPeakForce: ['Net peak force', 'N', 0, 'Peak force − weighing.', 'Comfort et al. (2019)'],
    relNetPeakForce: ['Relative net peak force', 'N/kg', 1, '', 'Comfort et al. (2019)'],
    lengthOfPull: ['Length of pull', 'ms', 0, '', H], peakRFD20: ['Peak RFD (20 ms window)', 'N/s', 0, '', 'Haff et al. (2015)'],
    onsetThreshold: ['Start-of-movement band', 'N', 1, 'Half-width of the band around system weight used to find the start of movement (k × SD, % of system weight or a fixed force, set in Settings).', 'Owen et al. (2014)'],
    flightOffset: ['Plate zero offset (flight)', 'N', 1, 'Mean force while nobody was on the plate (flight, 30 ms trimmed each end). Subtracted from the trace when the offset correction is on.', ''],
    feetLeftPlate: ['Feet left the plate', '1 = yes', 0, '1 when force fell below the flight threshold during the drop (a drop landing), 0 when the feet stayed down.', 'Lake et al. (2018)'],
    pdvForward: ['Peak downward velocity (forward)', 'm/s', 2, 'Forward integration from rest at the start of movement.', 'Chavda et al. (2018)'],
    pdvReverse: ['Peak downward velocity (reverse)', 'm/s', 2, 'Reverse integration from rest in the final still second. Should agree with the forward value.', 'Baca (1999); Vanrenterghem et al. (2001)'],
    velocityAtOnsetReverse: ['Velocity at onset (reverse)', 'm/s', 3, 'Reverse-integrated velocity at the start of movement. Should be ~0; the size of the miss shows the drift over the trial.', 'Vanrenterghem et al. (2001)'],
    pbvFFd: ['Free-fall index (at peak velocity)', '', 2, '|Peak downward velocity| / √(2g × displacement at peak velocity). 1 = free fall over the same distance; above 1 is physically impossible and flags a processing error.', 'Kruczek et al. (2026)'],
    pbvFFdepth: ['Free-fall index (to depth)', '', 2, '|Peak downward velocity| / √(2g × total depth from standing).', 'Kruczek et al. (2026)'],
    pbvLoc: ['Peak velocity location', '', 2, 'Displacement at peak downward velocity / total depth (0–1).', 'Kruczek et al. (2026)'],
    pbvDisp: ['Displacement at peak velocity', 'cm', 1, 'Centre of mass displacement from standing at peak downward velocity.', 'Kruczek et al. (2026)'],
    netVerticalStiffness: ['Net vertical stiffness', 'N/m', 0, '(Peak force − system weight) / stopping distance.', 'after McMahon et al. (2012)'],
    unloadingPhase: ['Unloading phase', 'ms', 0, 'Onset to minimum force.', 'Harry et al. (2020)'],
    yieldingPhase: ['Yielding phase', 'ms', 0, 'Minimum force to peak negative velocity (force back to system weight).', 'Harry et al. (2020)'],
    yieldingNetImpulse: ['Yielding net impulse', 'N·s', 1, 'Net impulse from minimum force to peak negative velocity.', 'Harry et al. (2020)'],
    minForceUnweighting: ['Minimum force (unweighting)', 'N', 0, '', 'Harry et al. (2020)'],
    top5RSIft: ['Top 5 RSI (flight ÷ contact)', '', 2, 'Mean of the 5 best flight time / contact time ratios (Hawkin Dynamics RSI).', H],
    top5RSIjh: ['Top 5 RSI (height ÷ contact)', '', 2, 'Mean of the 5 best jump height (m) / contact time ratios.', 'Flanagan & Comyns (2008)'],
    numberOfJumps: ['Number of jumps', '', 0, '', H], peakRSI: ['Peak RSI', '', 2, 'Best single rebound. RSI is flight time / contact time (Hawkin) or jump height / contact time, as set in Settings.', H], avgRSI: ['Avg RSI', '', 2, '', H],
    top3RSI: ['Top 3 jumps avg RSI', '', 2, '', H], top5RSI: ['Top 5 jumps avg RSI (10/5 score)', '', 2, 'Mean RSI of the best 5 rebounds, with RSI as set in Settings (default flight time / contact time, as Hawkin).', 'Comyns et al. (2019); ' + H],
    peakJumpHeight: ['Peak jump height', 'cm', 1, '', H], avgJumpHeight: ['Avg jump height', 'cm', 1, '', H], top5JumpHeight: ['Top 5 jumps avg jump height', 'cm', 1, '', H],
    avgContactTime: ['Avg contact time', 'ms', 0, '', H], top5ContactTime: ['Top 5 jumps avg contact time', 'ms', 0, '', H], avgFlightTime: ['Avg flight time', 'ms', 0, '', H],
    totalContactTime: ['Total contact time', 'ms', 0, '', H], totalFlightTime: ['Total flight time', 'ms', 0, '', H],
    avgForce: ['Avg force', 'N', 0, '', ''], sdForce: ['SD force', 'N', 1, '', ''], leftAvgForce: ['Left avg force', 'N', 0, '', ''], rightAvgForce: ['Right avg force', 'N', 0, '', ''], asymAvgForce: ['L/R avg force', '%', 1, '', V]
  };
  // IMTP bands
  [50, 100, 150, 200, 250].forEach(b => {
    MD['netF' + b] = ['Net force at ' + b + ' ms', 'N', 0, '', 'Comfort et al. (2019)'];
    MD['relF' + b] = ['Relative force at ' + b + ' ms', 'N/kg', 1, '', ''];
    MD['imp' + b] = ['Impulse 0–' + b + ' ms', 'N·s', 1, '', 'Comfort et al. (2019)'];
    if (!MD['F' + b]) MD['F' + b] = ['Force at ' + b + ' ms', 'N', 0, '', 'Comfort et al. (2019)'];
    if (!MD['RFD' + b]) MD['RFD' + b] = ['RFD 0–' + b + ' ms', 'N/s', 0, '', 'Comfort et al. (2019)'];
    if (!MD['netImp' + b]) MD['netImp' + b] = ['Net impulse 0–' + b + ' ms', 'N·s', 1, '', 'Comfort et al. (2019)'];
  });

  // unit scaling for display (internal SI)
  const SCALE = { ms: 1000, cm: 100 };
  const MS_KEYS = new Set(Object.keys(MD).filter(k => MD[k][1] === 'ms'));
  function display(key, val) {
    if (val == null || !isFinite(val)) return null;
    const d = MD[key]; if (!d) return val;
    const sc = SCALE[d[1]] || 1;
    return val * sc;
  }

  /* Key metrics shown as headline cards per test */
  const HEADLINE = {
    RES: ['brakingPerformanceIndex', 'timeTo90Stop', 'contactVelocity', 'brakingFrontLoad100', 'brakingCentroid', 'timeToStabilisation'],
    DL: ['brakingPerformanceIndex', 'timeTo90Stop', 'contactVelocity', 'brakingFrontLoad100', 'brakingCentroid', 'timeToStabilisation'],
    AEL: ['jumpHeightFT', 'aelmRSI', 'aelLoadPct', 'aelRelEccPeak', 'releaseDipTime', 'timeToStabilisation'],
    CMJ: ['jumpHeight', 'mRSI', 'relBrakingNetImpulse', 'brakingImpulseShare', 'forceCentroidPct', 'deltaVmaxVto'],
    SJ: ['jumpHeight', 'peakPropulsivePower', 'relPeakPropulsiveForce', 'timeToTakeoff', 'preJumpDip', 'asymPropulsiveImpulse'],
    DJ: ['RSI', 'contactTime', 'jumpHeight', 'dropHeight', 'peakBrakingForce', 'springLikeCorrelation'],
    IMTP: ['peakForce', 'netPeakForce', 'relNetPeakForce', 'RFD100', 'RFD200', 'asymPeakForce'],
    RJ: ['top5RSI', 'peakRSI', 'avgContactTime', 'avgJumpHeight', 'numberOfJumps', 'peakForce'],
    Other: ['peakForce', 'avgForce', 'sdForce']
  };

  const TEST_NAMES = { RES: 'Reflexive eccentric squat', AEL: 'AEL jump (dumbbell release)', CMJ: 'Countermovement jump', SJ: 'Squat jump', DJ: 'Drop jump', DL: 'Drop landing', IMTP: 'Isometric (IMTP / ISQ)', RJ: 'Multi rebound (10/5, pogo)', Other: 'Free run / other' };

  const REFERENCES = [
    'Bazarevsky, V., Grishchenko, I., Raveendran, K., Zhu, T., Zhang, F., & Grundmann, M. (2020). BlazePose: On-device real-time body pose tracking. arXiv:2006.10204.',
    'Harry, J. R., Barker, L. A., & Paquette, M. R. (2020). A joint power approach to define countermovement jump phases using force platforms. Medicine & Science in Sports & Exercise, 52(4), 993–1000.',
    'Kruczek, K., Rebelo, A., Lake, J., & Nowak, M. (2026). Free-fall normalised peak braking velocity for countermovement jump monitoring. BMC Sports Science, Medicine and Rehabilitation, 18, 369.',
    'Street, G., McMillan, S., Board, W., Rasmussen, M., & Heneghan, J. M. (2001). Sources of error in determining countermovement jump height with the impulse method. Journal of Applied Biomechanics, 17(1), 43–54.',
    'Vanrenterghem, J., De Clercq, D., & Van Cleven, P. (2001). Necessary precautions in measuring correct vertical jumping height by means of force plate measurements. Ergonomics, 44(8), 814–818.',
    'Pinto, B. L., & Callaghan, J. P. (2023). Movement onset detection methods: a comparison using force plate recordings. Journal of Applied Biomechanics, 39(2), 118–123.',
    'Baca, A. (1999). A comparison of methods for analyzing drop jump performance. Medicine & Science in Sports & Exercise, 31(3), 437–442.',
    'Chavda, S., Bromley, T., Jarvis, P., et al. (2018). Force-time characteristics of the countermovement jump: Analyzing the curve in Excel. Strength & Conditioning Journal, 40(2), 67–77.',
    'Comfort, P., Dos\'Santos, T., Beckham, G. K., Stone, M. H., Guppy, S. N., & Haff, G. G. (2019). Standardization and methodological considerations for the isometric midthigh pull. Strength & Conditioning Journal, 41(2), 57–79.',
    'Comyns, T. M., Flanagan, E. P., Fleming, S., Fitzgerald, E., & Harper, D. J. (2019). Interday reliability and usefulness of a reactive strength index derived from 2 maximal rebound jump tests. IJSPP, 14(9), 1200–1204.',
    'Dos\'Santos, T., Jones, P. A., Comfort, P., & Thomas, C. (2017). Effect of different onset thresholds on isometric midthigh pull force-time variables. JSCR, 31(12), 3463–3473.',
    'Ebben, W. P., & Petushek, E. J. (2010). Using the reactive strength index modified to evaluate plyometric performance. JSCR, 24(8), 1983–1987.',
    'Flanagan, E. P., & Comyns, T. M. (2008). The use of contact time and the reactive strength index to optimize fast stretch-shortening cycle training. Strength & Conditioning Journal, 30(5), 32–38.',
    'Haff, G. G., Ruben, R. P., Lider, J., Twine, C., & Cormie, P. (2015). A comparison of methods for determining the rate of force development during isometric midthigh clean pulls. JSCR, 29(2), 386–395.',
    'Hawkin Dynamics (2024–2025). Metric database; New landing metrics; Leading drop jump method and metrics. hawkindynamics.com.',
    'Harper, D. J., Cohen, D. D., Carling, C., & Kiely, J. (2020). Can countermovement jump neuromuscular performance qualities differentiate maximal horizontal deceleration ability in team sport athletes? Sports, 8(6), 76.',
    'Jordan, M. J., Aagaard, P., & Herzog, W. (2015). Lower limb asymmetry in mechanical muscle function: a comparison between ski racers with and without ACL reconstruction. Scandinavian Journal of Medicine & Science in Sports, 25(3), e301–e309.',
    'Jordan, M. J., Aagaard, P., & Herzog, W. (2018). A comparison of lower limb stiffness and mechanical muscle function in ACL-reconstructed, elite, and adolescent alpine ski racers/ski cross athletes. Journal of Sport and Health Science, 7(4), 416–424.',
    'Jordan, M. J., Morris, N., Nimphius, S., Aagaard, P., & Herzog, W. (2022). Attenuated lower limb stretch-shorten-cycle capacity in ACL injured vs. non-injured female alpine ski racers: not just a matter of between-limb asymmetry. Frontiers in Sports and Active Living, 4, 853701.',
    'Komi, P. V. (2000). Stretch-shortening cycle: a powerful model to study normal and fatigued muscle. Journal of Biomechanics, 33(10), 1197–1206.',
    'Handford, M. J., Bright, T. E., Mundy, P., Lake, J., Theis, N., & Hughes, J. D. A conceptual framework of different eccentric training methods (preprint, University of Chichester repository): dissipating vs deceleration vs rebound eccentrics.',
    'Lake, J., Mundy, P., Comfort, P., McMahon, J. J., Suchomel, T. J., & Carden, P. (2018). Concurrent validity of a portable force plate using vertical jump force-time characteristics. Journal of Applied Biomechanics, 34(5), 410–413.',
    'Linthorne, N. P. (2001). Analysis of standing vertical jumps using a force platform. American Journal of Physics, 69(11), 1198–1204.',
    'Maffiuletti, N. A., Aagaard, P., Blazevich, A. J., Folland, J., Tillin, N., & Duchateau, J. (2016). Rate of force development: physiological and methodological considerations. EJAP, 116(6), 1091–1116.',
    'McMahon, J. J., Comfort, P., & Pearson, S. (2012). Lower limb stiffness: effect on performance and training considerations. Strength & Conditioning Journal, 34(6), 94–101.',
    'McMahon, J. J., Suchomel, T. J., Lake, J. P., & Comfort, P. (2018). Understanding the key phases of the countermovement jump force-time curve. Strength & Conditioning Journal, 40(4), 96–106.',
    'Moir, G. L. (2008). Three different methods of calculating vertical jump height from force platform data in men and women. Measurement in Physical Education and Exercise Science, 12(4), 207–218.',
    'Owen, N. J., Watkins, J., Kilduff, L. P., Bevan, H. R., & Bennett, M. A. (2014). Development of a criterion method to determine peak mechanical power output in a countermovement jump. JSCR, 28(6), 1552–1558.',
    'Nigg, B. M. (2010). Biomechanics of Sport Shoes. Calgary: Topline Printing (impact vs active force peaks).',
    'Taube, W., Leukel, C., & Gollhofer, A. (2012). How neurons make us jump: the neural control of stretch-shortening cycle movements. Exercise and Sport Sciences Reviews, 40(2), 106–115.',
    'Winter, D. A. (2009). Biomechanics and Motor Control of Human Movement (4th ed.). Wiley.'
  ];

  const API = { DEFAULTS, parseFile, parseName, classify, analyse, MD, display, HEADLINE, TEST_NAMES, REFERENCES, butterLowpass, asym, MS_KEYS };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.ForceEngine = API;
})(typeof window !== 'undefined' ? window : globalThis);
