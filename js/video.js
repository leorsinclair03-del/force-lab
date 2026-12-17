/* Force Lab — video beside the force trace: sync, scrub and 2D joint angles.
   The video never leaves the browser. Joint tracking uses MediaPipe Pose (Apache-2.0), vendored in vendor/mediapipe-pose. */
(function () {
  'use strict';
  const E = window.ForceEngine;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const POSE_DIR = 'vendor/mediapipe-pose/';
  const MAX_SECONDS = 20, CACHE_LONG = 1280, SYNC_KEY = 'fl-trial';
  const JOINTS = ['shoulder', 'hip', 'knee', 'ankle', 'heel', 'toe'];
  const LM = { L: [11, 23, 25, 27, 29, 31], R: [12, 24, 26, 28, 30, 32] };
  const JL = { shoulder: 'Shoulder', hip: 'Hip', knee: 'Knee', ankle: 'Ankle', heel: 'Heel', toe: 'Toe' };
  const JS = { shoulder: 'S', hip: 'H', knee: 'K', ankle: 'A', heel: 'h', toe: 'T' };
  // [key, label, colour, definition, joints used]
  const ANGLES = [
    ['knee', 'Knee flexion', '#e5484d', 'Hip–knee–ankle. 0° = straight leg.', ['hip', 'knee', 'ankle']],
    ['hip', 'Hip flexion', '#3e63dd', 'Shoulder–hip–knee. 0° = trunk in line with the thigh.', ['shoulder', 'hip', 'knee']],
    ['ankle', 'Ankle dorsiflexion', '#12a594', 'Ankle→knee line against the heel–toe line. 0° = shank at 90° to the foot.', ['knee', 'ankle', 'heel', 'toe']],
    ['trunk', 'Trunk lean', '#b08800', 'Hip→shoulder line from vertical, forward positive.', ['shoulder', 'hip']],
    ['shank', 'Shank angle', '#8e4ec6', 'Ankle→knee line from vertical, knee forward positive.', ['knee', 'ankle']]
  ];
  const MOMENTS = ['onset', 'takeoff', 'touchdown', 'stop90', 'lowestPoint', 'minDisplacement', 'stable'];
  const STORE = 'forcelab.video.v1';
  let FL = null;
  let angleChart = null, posePromise = null, rafId = 0, pendingTf = null, playing = null, drawToken = 0, lastBmp = null, drag = null;
  const bmpCache = new Map();

  const isVideo = f => /^video\//.test(f.type || '') || /\.(mov|mp4|m4v|webm|mkv|avi)$/i.test(f.name || '');
  const median = a => { const v = a.filter(x => isFinite(x)).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const clock = ms => { const d = new Date(ms); return [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(x => String(x).padStart(2, '0')).join(':'); };
  const fmt1 = v => v == null || !isFinite(v) ? '–' : (Math.abs(v) < 0.05 ? '0.0' : v.toFixed(1));

  /* ---------- recording times: match a video to the force file it was filmed with ---------- */
  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  // BioWare "Dec 14, 2026  12:13:04" → wall-clock ms (local clock time stored as if UTC)
  function plateWall(t) {
    const m = /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})/.exec((t.rec && t.rec.date) || '');
    if (!m || MON[m[1].toLowerCase()] == null) return null;
    return Date.UTC(+m[3], MON[m[1].toLowerCase()], +m[2], +m[4], +m[5], +m[6]);
  }
  // Apple's creationdate keeps the phone's local clock time; otherwise the QuickTime mvhd time (UTC) in this computer's time zone
  function videoWall(buf) {
    const u8 = new Uint8Array(buf), span = 8e6;
    const parts = u8.length <= 2 * span ? [u8] : [u8.subarray(0, span), u8.subarray(u8.length - span)];
    for (const p of parts) {
      const s = new TextDecoder('latin1').decode(p);
      const m = /(20\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:[+-]\d\d:?\d\d|Z)/.exec(s);
      if (m) return { wall: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]), src: 'creation date' };
    }
    for (const p of parts) {
      for (let i = 0; i < p.length - 24; i++) {
        if (p[i] !== 0x6d || p[i + 1] !== 0x76 || p[i + 2] !== 0x68 || p[i + 3] !== 0x64) continue;
        const dv = new DataView(p.buffer, p.byteOffset + i + 4, 20), ver = dv.getUint8(0);
        const secs = ver === 1 ? Number(dv.getBigUint64(4)) : dv.getUint32(4);
        if (secs > 2082844800 + 9e8) { const d = new Date((secs - 2082844800) * 1000); return { wall: Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()), src: 'file header' }; }
      }
    }
    return null;
  }
  // MP4 / QuickTime boxes: exact frame rate and count of the video, and the audio encoder delay (AAC priming) from the edit list
  function mp4Info(buf) {
    try {
      const dv = new DataView(buf), L = buf.byteLength;
      const str = o => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
      const kids = (start, end) => { const out = []; let p = start; while (p + 8 <= end) { let size = dv.getUint32(p), hl = 8; const type = str(p + 4); if (size === 1) { size = Number(dv.getBigUint64(p + 8)); hl = 16; } else if (size === 0) size = end - p; if (size < hl || p + size > end) break; out.push({ type, start: p + hl, end: p + size }); p += size; } return out; };
      const find = (b, path) => { let cur = [b]; path.forEach(t => { cur = cur.flatMap(c => kids(c.start, c.end).filter(k => k.type === t)); }); return cur; };
      const moov = find({ start: 0, end: L }, ['moov'])[0]; if (!moov) return null;
      const mvhd = find(moov, ['mvhd'])[0], mver = dv.getUint8(mvhd.start), movieTs = dv.getUint32(mvhd.start + (mver ? 20 : 12));
      const tracks = find(moov, ['trak']).map(trak => {
        const mdia = find(trak, ['mdia'])[0]; if (!mdia) return null;
        const hdlr = find(mdia, ['hdlr'])[0], mdhd = find(mdia, ['mdhd'])[0], ver = dv.getUint8(mdhd.start);
        const ts = dv.getUint32(mdhd.start + (ver ? 20 : 12)), dur = ver ? Number(dv.getBigUint64(mdhd.start + 24)) : dv.getUint32(mdhd.start + 16);
        const stbl = find(mdia, ['minf', 'stbl'])[0], stsd = stbl && find(stbl, ['stsd'])[0], stts = stbl && find(stbl, ['stts'])[0];
        let count = 0; const deltas = [];
        if (stts) { const n = dv.getUint32(stts.start + 4); for (let k = 0; k < n; k++) { const c = dv.getUint32(stts.start + 8 + 8 * k), d = dv.getUint32(stts.start + 12 + 8 * k); count += c; deltas.push([c, d]); } }
        const elst = find(trak, ['edts', 'elst'])[0]; let edit = null;
        if (elst) { const ev = dv.getUint8(elst.start), n = dv.getUint32(elst.start + 4); edit = []; let o = elst.start + 8; for (let k = 0; k < n; k++) { edit.push({ dur: (ev ? Number(dv.getBigUint64(o)) : dv.getUint32(o)) / movieTs, mediaTime: ev ? Number(dv.getBigInt64(o + 8)) : dv.getInt32(o + 4) }); o += ev ? 20 : 12; } }
        return { handler: hdlr ? str(hdlr.start + 8) : '', codec: stsd ? str(stsd.start + 12) : '', timescale: ts, duration: dur / ts, count, deltas, edit };
      }).filter(Boolean);
      const vid = tracks.find(t => t.handler === 'vide'), aud = tracks.find(t => t.handler === 'soun' && t.codec === 'mp4a') || tracks.find(t => t.handler === 'soun');
      const info = { tracks };
      if (vid && vid.count) { let best = vid.deltas[0]; vid.deltas.forEach(d => { if (d[0] > best[0]) best = d; }); info.fps = vid.timescale / best[1]; info.frames = vid.count; }
      if (aud) { const e = aud.edit && aud.edit.find(s => s.mediaTime >= 0); info.audioPriming = e ? e.mediaTime / aud.timescale : 0; info.audioMediaDur = aud.duration; }
      return info;
    } catch (e) { return null; }
  }
  // BioWare stamps a trial when it is saved, just after the recording ends, so the best match is saved close to the video's end
  function matchTrial(wall, dur) {
    let best = null;
    FL.trials().forEach(t => {
      const pw = plateWall(t); if (pw == null) return;
      const dt = (pw - wall) / 1000;
      if (dt < -5 || dt > dur + 90) return;
      const score = Math.abs(dt - dur);
      if (!best || score < best.score) best = { t, dt, score };
    });
    return best;
  }
  function probeDuration(url) {
    return new Promise(res => {
      const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true;
      const done = d => { v.removeAttribute('src'); v.load(); res(d); };
      v.onloadedmetadata = () => done(isFinite(v.duration) ? v.duration : null);
      v.onerror = () => done(null); setTimeout(() => done(null), 6000);
      v.src = url;
    });
  }

  /* ---------- adding and removing videos ---------- */
  async function addFiles(files, opts) {
    opts = opts || {};
    for (const file of files) {
      let buf = null;
      try { buf = await file.arrayBuffer(); } catch (e) { FL.toast('Could not read ' + file.name + '.'); continue; }
      const url = URL.createObjectURL(file);
      const wall = videoWall(buf), box = mp4Info(buf), dur = await probeDuration(url);
      const m = wall ? matchTrial(wall.wall, dur || 10) : null;
      const t = opts.target || (m ? m.t : FL.cur());
      if (!t) { URL.revokeObjectURL(url); FL.toast('Load the force file first, then add its video.'); continue; }
      let note = '';
      const pw = plateWall(t);
      if (wall) note = 'Filmed from ' + clock(wall.wall) + (dur ? ' to ' + clock(wall.wall + dur * 1000) : '') + '. ' + (pw != null ? t.meta.base + ' was saved at ' + clock(pw) + '.' : '');
      let warn = '';
      if (m && m.t !== t) warn = 'Its recording time matches ' + m.t.meta.base + ' (saved ' + clock(plateWall(m.t)) + ') better than this trial.';
      else if (wall && pw != null && !m) warn = 'The video and this trial were recorded ' + Math.round(Math.abs(pw - wall.wall) / 1000) + ' s apart: check it is the right trial.';
      attach(t, file, url, buf, { note, warn, matched: !!(m && m.t === t), box });
      if (opts.quiet) { if (FL.cur() === t) FL.redraw(); continue; }
      if (!opts.target && m) FL.toast(file.name + ' matched to ' + t.meta.base + ' by recording time.', 5000);
      else if (warn) FL.toast(warn, 7000);
      FL.select(t);
    }
  }
  function attach(t, file, url, buf, info) {
    detach(t, true);
    t.video = {
      file, name: file.name, size: file.size, url, status: 'loading', progress: [0, 1, 'Reading the sound track'], frames: [],
      offset: 0, sync: 'none', soundT: null, syncNote: '', roi: null, side: 'auto', model: 1, fc: 8, fixes: {}, auto: null, autoModel: null,
      cur: 0, mode: null, speed: 0.25, width: 'M', show: { knee: true, hip: true, ankle: true, trunk: false, shank: false },
      note: info.note, warn: info.warn, matched: info.matched, box: info.box, undo: []
    };
    restore(t);
    prepare(t, buf);
  }
  function detach(t, quiet) {
    const V = t && t.video; if (!V) return;
    V.cancel = true; stopPlay();
    for (const k of [...bmpCache.keys()]) if (k.startsWith(V.url + '#')) { const b = bmpCache.get(k); bmpCache.delete(k); if (b && b.close && b !== lastBmp) b.close(); }
    URL.revokeObjectURL(V.url);
    delete t.video;
    if (!quiet && FL.cur() === t) FL.redraw();
  }

  async function prepare(t, buf) {
    const V = t.video;
    try {
      if (V.sync === 'none' || V.sync === 'sound') await soundSync(t, buf);
      buf = null;
      await extractFrames(t);
      if (V.cancel) return;
      V.status = 'ready'; V.progress = null;
      const ref = refEvent(t);
      V.cur = frameAtForce(V, ref ? ref.t : 0);
      computeAngles(t);
    } catch (e) { if (V.cancel) return; V.status = 'error'; V.msg = e && e.message ? e.message : String(e); }
    if (FL.cur() === t && t.video === V) FL.redraw();
  }

  /* ---------- sync: the landing thud in the sound track = touchdown on the plate ---------- */
  function refEvent(t) {
    const r = t.result, ev = r && r.events, fs = t.rec.fs;
    if (!ev) return null;
    if (ev.touchdown != null) return { t: ev.touchdown / fs, key: 'touchdown', name: 'touchdown' };
    return null;
  }
  async function soundSync(t, buf) {
    const V = t.video, ref = refEvent(t);
    if (!ref) { V.syncNote = 'This test has no landing to sync on. Find the frame where a clear event happens and set the sync by hand.'; return; }
    let audio = null;
    try {
      const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const ac = new AC(1, 44100, 44100);
      audio = await new Promise((res, rej) => { const p = ac.decodeAudioData(buf.slice(0), res, rej); if (p && p.catch) p.catch(rej); });
    } catch (e) { V.syncNote = 'Could not read the sound track, so the sync needs setting by hand: step to the frame where the feet land and press Touchdown is here.'; return; }
    const s = landingSound(audio);
    // some browsers decode AAC without trimming the encoder delay the edit list asks for: detect it from the decoded length
    const bx = V.box, pr = bx && bx.audioPriming > 0 ? bx.audioPriming : 0;
    if (s && pr) { const dd = audio.length / audio.sampleRate; if (Math.abs(dd - bx.audioMediaDur) < Math.abs(dd - (bx.audioMediaDur - pr))) { s.t = Math.max(0, s.t - pr); V.primingFix = pr; } }
    if (!s) { V.syncNote = 'No clear landing sound, so the sync needs setting by hand: step to the frame where the feet land and press Touchdown is here.'; return; }
    V.soundT = s.t; V.sync = 'sound'; V.offset = s.t - ref.t;
    V.syncNote = 'Synced on the landing sound (' + s.t.toFixed(3) + ' s into the video) = touchdown on the plate. Check it: at Touchdown the feet should have just landed.';
  }
  // onset of the loudest transient: 2 ms RMS envelope, back from the peak to 15% of its height above the background
  function landingSound(audio) {
    const sr = audio.sampleRate, ch = audio.getChannelData(0), hop = Math.max(1, Math.round(sr / 1000)), win = 2 * hop;
    const m = Math.floor((ch.length - win) / hop);
    if (m < 100) return null;
    const env = new Float64Array(m);
    for (let k = 0; k < m; k++) { let s = 0; const o = k * hop; for (let j = 0; j < win; j++) { const v = ch[o + j]; s += v * v; } env[k] = Math.sqrt(s / win); }
    let pk = 0; for (let k = 1; k < m; k++) if (env[k] > env[pk]) pk = k;
    const base = Float64Array.from(env).sort()[Math.floor(m / 2)];
    if (!(env[pk] > 0.005) || env[pk] < 6 * base) return null;
    const thr = base + 0.15 * (env[pk] - base);
    let on = pk; while (on > 0 && pk - on < 150 && env[on - 1] >= thr) on--;
    return { t: on * hop / sr, snr: env[pk] / (base || 1e-9) };
  }

  /* ---------- frames: decoded once into JPEGs so scrubbing is instant ---------- */
  function unsupported(V) {
    return 'This browser cannot decode ' + V.name + '. iPhone videos are HEVC: open Force Lab in Safari, or Chrome on a Mac or recent Windows PC. Or set the iPhone to Settings → Camera → Formats → Most Compatible, which records H.264 that every browser plays.';
  }
  const seekTo = (v, time) => new Promise(res => { const to = setTimeout(res, 4000); v.onseeked = () => { clearTimeout(to); v.onseeked = null; res(); }; v.currentTime = time; });
  async function extractFrames(t) {
    const V = t.video;
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.setAttribute('playsinline', '');
    v.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px;opacity:0.01;pointer-events:none;z-index:-1';
    document.body.appendChild(v);
    try {
      V.progress = [0, 1, 'Opening the video']; tick(t);
      await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error(unsupported(V))); setTimeout(() => rej(new Error(unsupported(V))), 20000); v.src = V.url; });
      if (!v.videoWidth) throw new Error(unsupported(V));
      V.w = v.videoWidth; V.h = v.videoHeight; V.dur = v.duration;
      const k = Math.min(1, CACHE_LONG / Math.max(V.w, V.h)); V.cw = Math.round(V.w * k); V.ch = Math.round(V.h * k);
      const cv = document.createElement('canvas'); cv.width = V.cw; cv.height = V.ch;
      const cx = cv.getContext('2d');
      let a = 0, b = V.dur;
      if (b > MAX_SECONDS) { const recDur = t.result && t.result.F ? t.result.F.length / t.rec.fs : MAX_SECONDS; a = Math.max(0, Math.min(V.dur - MAX_SECONDS, V.offset - 0.5)); b = Math.min(V.dur, a + Math.min(MAX_SECONDS, recDur + 1)); V.clipped = [a, b]; }
      const frames = [], jobs = [];
      const grab = time => { cx.drawImage(v, 0, 0, V.cw, V.ch); jobs.push(new Promise(res => cv.toBlob(bl => { if (bl) frames.push({ t: time, blob: bl }); res(); }, 'image/jpeg', 0.86))); };
      const boxFps = V.box && V.box.fps > 1 && V.box.fps < 1000 ? V.box.fps : null;
      const have = new Map(); let fpsGuess = boxFps || 30;
      const keyOf = tm => Math.round(tm * fpsGuess);
      const grabAt = tm => { const k = keyOf(tm); if (have.has(k)) return; have.set(k, tm); grab(tm); };
      if ('requestVideoFrameCallback' in v) {
        // play through slowly, keeping each new frame; a second, slower pass picks up frames the screen skipped
        for (const rate of [0.5, 0.25, 0.125]) {
          await seekTo(v, a);
          await new Promise((res, rej) => {
            let stall = null, finished = false;
            const finish = () => { if (finished) return; finished = true; clearTimeout(stall); v.pause(); v.onended = null; res(); };
            const arm = () => { clearTimeout(stall); stall = setTimeout(() => have.size ? finish() : rej(new Error(unsupported(V))), 8000); };
            const cb = (now, md) => {
              if (V.cancel) return finish();
              grabAt(md.mediaTime); V.progress = [md.mediaTime - a, b - a, rate === 0.5 ? 'Reading frames' : 'Reading frames the first pass skipped']; tick(t); arm();
              if (md.mediaTime >= b - 1e-3) return finish();
              v.requestVideoFrameCallback(cb);
            };
            v.onended = finish; arm();
            v.requestVideoFrameCallback(cb);
            v.playbackRate = rate;
            v.play().catch(err => rej(new Error(unsupported(V) + ' (' + err.message + ')')));
          });
          await Promise.all(jobs);
          if (!boxFps) { const ts = [...have.values()].sort((x, y) => x - y), d = []; for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]); fpsGuess = 1 / (median(d) || 1 / 30); }
          const expected = Math.round((b - a) * fpsGuess);
          if (V.cancel || have.size >= expected * 0.97) break;
        }
      } else {
        for (let tm = a; tm < b; tm += 1 / fpsGuess) { if (V.cancel) break; await seekTo(v, tm + 0.25 / fpsGuess); grabAt(tm); V.progress = [tm - a, b - a, 'Reading frames']; tick(t); }
        await Promise.all(jobs);
        V.fpsGuess = !boxFps;
      }
      // any frame still missing on the frame grid: seek to it
      V.fps = Math.round(fpsGuess * 1000) / 1000;
      const ts = [...have.values()].sort((x, y) => x - y), dt = 1 / fpsGuess;
      const phase = ts.length ? ts[0] - Math.floor(ts[0] / dt + 1e-6) * dt : 0, miss = [];
      for (let tm = Math.max(a, phase); tm < b - dt * 0.5; tm += dt) if (!have.has(keyOf(tm))) miss.push(tm);
      for (let i = 0; i < Math.min(miss.length, 900); i++) { if (V.cancel) break; await seekTo(v, miss[i] + dt * 0.3); grabAt(miss[i]); V.progress = [i + 1, miss.length, 'Filling skipped frames']; tick(t); }
      await Promise.all(jobs);
      V.filled = miss.length;
      frames.sort((x, y) => x.t - y.t);
      if (!frames.length) throw new Error(unsupported(V));
      V.frames = frames;
    } finally { v.removeAttribute('src'); v.load(); v.remove(); }
  }
  async function bitmap(V, i) {
    const key = V.url + '#' + i;
    if (bmpCache.has(key)) { const b = bmpCache.get(key); bmpCache.delete(key); bmpCache.set(key, b); return b; }
    const b = await createImageBitmap(V.frames[i].blob);
    bmpCache.set(key, b);
    while (bmpCache.size > 48) { const k0 = bmpCache.keys().next().value, old = bmpCache.get(k0); bmpCache.delete(k0); if (old && old.close && old !== lastBmp) old.close(); }
    return b;
  }

  /* ---------- time mapping: video time = force time + offset ---------- */
  function frameAtForce(V, tf) {
    const F = V.frames, vt = tf + V.offset; if (!F.length) return 0;
    if (vt <= F[0].t) return 0; if (vt >= F[F.length - 1].t) return F.length - 1;
    let lo = 0, hi = F.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (F[m].t <= vt) lo = m; else hi = m; }
    return vt - F[lo].t <= F[hi].t - vt ? lo : hi;
  }
  const forceTimeOf = (V, i) => V.frames[i].t - V.offset;
  function sample(V, arr, tf) {
    const F = V.frames, vt = tf + V.offset;
    if (!arr || !F.length || vt < F[0].t - 0.5 / (V.fps || 30) || vt > F[F.length - 1].t + 0.5 / (V.fps || 30)) return NaN;
    let i = frameAtForce(V, tf); if (F[i].t > vt && i > 0) i--;
    const j = Math.min(F.length - 1, i + 1);
    if (j === i || !isFinite(arr[i]) || !isFinite(arr[j])) return isFinite(arr[frameAtForce(V, tf)]) ? arr[frameAtForce(V, tf)] : NaN;
    const u = Math.max(0, Math.min(1, (vt - F[i].t) / (F[j].t - F[i].t)));
    return arr[i] + u * (arr[j] - arr[i]);
  }

  /* ---------- joints and angles ---------- */
  function activeSide(V) {
    if (V.side === 'L' || V.side === 'R') return V.side;
    if (!V.auto) { const nL = Object.keys(V.fixes).filter(k => k[0] === 'L').length, nR = Object.keys(V.fixes).filter(k => k[0] === 'R').length; return nR > nL ? 'R' : 'L'; }
    let sL = 0, sR = 0;
    V.auto.forEach(a => { if (!a) return; [1, 2, 3].forEach(k => { sL += a[LM.L[k]][2]; sR += a[LM.R[k]][2]; }); });
    return sR > sL ? 'R' : 'L';
  }
  // auto position + a correction that is linear between your fixes (constant before the first and after the last)
  function mergeJoint(V, side, j, li) {
    const n = V.frames.length, w = V.w, h = V.h;
    const x = new Float64Array(n).fill(NaN), y = new Float64Array(n).fill(NaN), c = new Float64Array(n).fill(0), fixed = new Uint8Array(n);
    const base = i => (V.auto && V.auto[i] && V.auto[i][li]) || null;
    const fx = (V.fixes[side + '.' + j] || []).filter(f => f.f < n).slice().sort((p, q) => p.f - q.f);
    const corr = fx.filter(f => base(f.f)).map(f => ({ f: f.f, dx: (f.x - base(f.f)[0]) * w, dy: (f.y - base(f.f)[1]) * h }));
    const corrAt = i => {
      if (!corr.length) return [0, 0];
      if (i <= corr[0].f) return [corr[0].dx, corr[0].dy];
      const L = corr[corr.length - 1]; if (i >= L.f) return [L.dx, L.dy];
      let k = 0; while (corr[k + 1].f < i) k++;
      const p = corr[k], q = corr[k + 1], u = (i - p.f) / (q.f - p.f);
      return [p.dx + u * (q.dx - p.dx), p.dy + u * (q.dy - p.dy)];
    };
    for (let i = 0; i < n; i++) { const b = base(i); if (b) { const d = corrAt(i); x[i] = b[0] * w + d[0]; y[i] = b[1] * h + d[1]; c[i] = b[2]; } }
    fx.forEach(f => { x[f.f] = f.x * w; y[f.f] = f.y * h; c[f.f] = 1; fixed[f.f] = 1; });
    // gaps: join short ones, and any gap between two of your fixes (hand digitising)
    let i = 0;
    while (i < n) {
      if (isFinite(x[i])) { i++; continue; }
      let e = i; while (e < n && !isFinite(x[e])) e++;
      const p = i - 1, q = e;
      if (p >= 0 && q < n && (e - i <= 8 || (fixed[p] && fixed[q]))) {
        for (let k = i; k < e; k++) { const u = (k - p) / (q - p); x[k] = x[p] + u * (x[q] - x[p]); y[k] = y[p] + u * (y[q] - y[p]); c[k] = fixed[p] && fixed[q] ? 0.8 : Math.min(c[p], c[q]) * 0.8; }
      }
      i = e;
    }
    // a frame within 2 frames of one of your fixes counts as checked
    fx.forEach(f => { for (let k = Math.max(0, f.f - 2); k <= Math.min(n - 1, f.f + 2); k++) c[k] = Math.max(c[k], 0.9); });
    return { x, y, c, fixed, known: x.some(isFinite) };
  }
  function smooth(arr, fs, fc) {
    const out = Float64Array.from(arr);
    if (!(fc > 0) || fc >= fs / 2) return out;
    let i = 0;
    while (i < out.length) {
      if (!isFinite(out[i])) { i++; continue; }
      let e = i; while (e < out.length && isFinite(out[e])) e++;
      if (e - i >= 12) { const f = E.butterLowpass(arr.slice(i, e), fs, fc); out.set(f, i); }
      i = e;
    }
    return out;
  }
  const between = (ax, ay, bx, by) => Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * 180 / Math.PI;
  function computeAngles(t) {
    const V = t.video; if (!V) return;
    V.ang = null;
    const n = V.frames.length; if (!n) return;
    const side = activeSide(V), R = {}, P = {};
    let any = 0;
    JOINTS.forEach((j, k) => { R[j] = mergeJoint(V, side, j, LM[side][k]); if (R[j].known) any++; });
    if (!any) return;
    const fs = V.fps || 30;
    JOINTS.forEach(j => { P[j] = { x: smooth(R[j].x, fs, V.fc), y: smooth(R[j].y, fs, V.fc), c: R[j].c }; });
    // which way the athlete faces: toe ahead of heel
    const dirs = []; for (let i = 0; i < n; i++) { const d = P.toe.x[i] - P.heel.x[i]; if (isFinite(d) && Math.abs(d) > 2) dirs.push(Math.sign(d)); }
    const s = (median(dirs) || 1) >= 0 ? 1 : -1;
    const A = {}; ANGLES.forEach(a => { A[a[0]] = new Float64Array(n).fill(NaN); });
    const low = {}; ANGLES.forEach(a => { low[a[0]] = new Uint8Array(n); });
    for (let i = 0; i < n; i++) {
      const g = j => [P[j].x[i], P[j].y[i]];
      const [sx, sy] = g('shoulder'), [hx, hy] = g('hip'), [kx, ky] = g('knee'), [ax, ay] = g('ankle'), [ex, ey] = g('heel'), [tx, ty] = g('toe');
      A.knee[i] = 180 - between(hx - kx, hy - ky, ax - kx, ay - ky);
      A.hip[i] = 180 - between(sx - hx, sy - hy, kx - hx, ky - hy);
      A.ankle[i] = 90 - between(kx - ax, ky - ay, tx - ex, ty - ey);
      A.trunk[i] = Math.atan2(s * (sx - hx), hy - sy) * 180 / Math.PI;
      A.shank[i] = Math.atan2(s * (kx - ax), ay - ky) * 180 / Math.PI;
      ANGLES.forEach(([k, , , , js]) => { if (Math.min(...js.map(j => P[j].c[i])) < 0.5) low[k][i] = 1; });
    }
    const kv = new Float64Array(n).fill(NaN);
    for (let i = 1; i < n - 1; i++) { const d = V.frames[i + 1].t - V.frames[i - 1].t; if (d > 0) kv[i] = (A.knee[i + 1] - A.knee[i - 1]) / d; }
    V.ang = { side, R, P, A, low, kneeVel: kv, facing: s };
  }

  /* ---------- MediaPipe Pose, loaded only when you track ---------- */
  function loadPose() {
    if (posePromise) return posePromise;
    posePromise = new Promise((res, rej) => {
      const go = () => { try { res(new window.Pose({ locateFile: f => POSE_DIR + f })); } catch (e) { rej(e); } };
      if (window.Pose) return go();
      const s = document.createElement('script'); s.src = POSE_DIR + 'pose.js'; s.onload = go;
      s.onerror = () => rej(new Error('Could not load the pose model files (' + POSE_DIR + ').'));
      document.head.appendChild(s);
    });
    posePromise.catch(() => { posePromise = null; });
    return posePromise;
  }
  async function track(t) {
    const V = t.video; if (!V || V.tracking || V.status !== 'ready') return;
    V.tracking = true; V.cancelTrack = false; V.progress = [0, 1, 'Loading the pose model (first time takes a few seconds)']; renderPanel(t);
    try {
      const pose = await loadPose();
      let result = null;
      pose.onResults(r => { result = r; });
      pose.setOptions({ modelComplexity: V.model, smoothLandmarks: false, enableSegmentation: false, selfieMode: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
      if (pose.reset) pose.reset();
      const roi = V.roi || { x: 0, y: 0, w: 1, h: 1 };
      const sx = roi.x * V.cw, sy = roi.y * V.ch, sw = roi.w * V.cw, sh = roi.h * V.ch;
      const k = Math.min(1, 960 / Math.max(sw, sh));
      const cv = document.createElement('canvas'); cv.width = Math.max(32, Math.round(sw * k)); cv.height = Math.max(32, Math.round(sh * k));
      const cx = cv.getContext('2d');
      const out = new Array(V.frames.length).fill(null), all = [...LM.L, ...LM.R];
      const t0 = performance.now();
      for (let i = 0; i < V.frames.length; i++) {
        if (V.cancelTrack || V.cancel) throw new Error('stopped');
        const b = await bitmap(V, i);
        cx.drawImage(b, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
        result = null;
        await pose.send({ image: cv });
        const L = result && result.poseLandmarks;
        if (L) { const o = {}; all.forEach(li => { const p = L[li]; o[li] = [roi.x + p.x * roi.w, roi.y + p.y * roi.h, p.visibility == null ? 1 : p.visibility]; }); out[i] = o; }
        if (i % 2 === 0 || i === V.frames.length - 1) {
          const el = (performance.now() - t0) / 1000, left = el / (i + 1) * (V.frames.length - i - 1);
          V.progress = [i + 1, V.frames.length, 'Tracking joints · about ' + Math.ceil(left) + ' s left']; tick(t);
        }
      }
      V.auto = out; V.autoModel = V.model; V.autoRoi = V.roi ? Object.assign({}, V.roi) : null;
      const found = out.filter(Boolean).length;
      computeAngles(t);
      FL.toast('Tracked ' + found + ' of ' + out.length + ' frames. Scrub through and drag any joint that is off.', 6000);
    } catch (e) {
      if (!(e && e.message === 'stopped')) FL.toast('Joint tracking failed: ' + (e && e.message ? e.message : e) + ' If this is the preview inside Claude, use the GitHub version of Force Lab.', 9000);
    }
    V.tracking = false; V.progress = null;
    if (FL.cur() === t) { renderPanel(t); drawAngles(t); renderMoments(t); showFrame(t, V.cur); }
  }

  /* ---------- fixes (your digitised points) ---------- */
  function snapshot(V) { V.undo.push(JSON.stringify(V.fixes)); if (V.undo.length > 40) V.undo.shift(); }
  function setFix(t, j, nx, ny) {
    const V = t.video, side = V.ang ? V.ang.side : activeSide(V), key = side + '.' + j;
    const arr = (V.fixes[key] || []).filter(f => f.f !== V.cur);
    arr.push({ f: V.cur, x: +nx.toFixed(5), y: +ny.toFixed(5) });
    V.fixes[key] = arr;
  }
  function acceptAuto(t) {
    const V = t.video; if (!V.auto || !V.auto[V.cur]) return FL.toast('No tracked joints on this frame to accept.');
    snapshot(V);
    const side = V.ang ? V.ang.side : activeSide(V), a = V.auto[V.cur];
    JOINTS.forEach((j, k) => { const p = a[LM[side][k]]; if (p) { const key = side + '.' + j; V.fixes[key] = (V.fixes[key] || []).filter(f => f.f !== V.cur).concat([{ f: V.cur, x: p[0], y: p[1] }]); } });
    changed(t);
  }
  function changed(t) { computeAngles(t); save(t); drawAngles(t); renderMoments(t); repaint(t); updateLabels(t); }

  /* ---------- remembered per trial + video (offset, box, fixes) ---------- */
  const storeKey = t => t.filename + '|' + t.video.name + '|' + t.video.size;
  function save(t) {
    try {
      const all = JSON.parse(localStorage.getItem(STORE) || '{}'), V = t.video;
      all[storeKey(t)] = { offset: V.sync === 'manual' ? V.offset : null, sync: V.sync === 'manual' ? 'manual' : null, roi: V.roi, side: V.side, model: V.model, fc: V.fc, fixes: V.fixes, show: V.show, speed: V.speed, width: V.width, at: Date.now() };
      const keys = Object.keys(all); if (keys.length > 60) keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)).slice(0, keys.length - 60).forEach(k => delete all[k]);
      localStorage.setItem(STORE, JSON.stringify(all));
    } catch (e) { /* storage unavailable */ }
  }
  function restore(t) {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || '{}')[storeKey(t)], V = t.video; if (!s) return;
      if (s.sync === 'manual' && s.offset != null) { V.offset = s.offset; V.sync = 'manual'; V.syncNote = 'Using the sync you set last time.'; }
      ['roi', 'side', 'model', 'fc', 'fixes', 'show', 'speed', 'width'].forEach(k => { if (s[k] != null) V[k] = s[k]; });
      if (Object.keys(V.fixes || {}).length) V.restored = true;
    } catch (e) { /* ignore */ }
  }

  /* ---------- drawing ---------- */
  async function showFrame(t, i) {
    const V = t.video; if (!V || V.status !== 'ready' || !V.frames.length) return;
    i = Math.max(0, Math.min(V.frames.length - 1, i));
    V.cur = i; updateLabels(t);
    const tok = ++drawToken, b = await bitmap(V, i);
    if (tok !== drawToken || t.video !== V) return;
    lastBmp = b; repaint(t);
  }
  function repaint(t) {
    const V = t.video, cv = $('#vidCanvas'); if (!V || !cv || !lastBmp) return;
    if (cv.width !== V.cw || cv.height !== V.ch) { cv.width = V.cw; cv.height = V.ch; }
    const c = cv.getContext('2d');
    try { c.drawImage(lastBmp, 0, 0, V.cw, V.ch); } catch (e) { return; }
    overlay(t, c);
  }
  function overlay(t, c) {
    const V = t.video, i = V.cur, k = V.cw / V.w, u = Math.max(1, V.ch / 640);
    if (V.roi && (V.mode === 'box' || V.mode === 'fix' || drag && drag.box)) {
      c.save(); c.setLineDash([8 * u, 6 * u]); c.lineWidth = 2 * u; c.strokeStyle = '#ffb224';
      c.strokeRect(V.roi.x * V.cw, V.roi.y * V.ch, V.roi.w * V.cw, V.roi.h * V.ch); c.restore();
    }
    if (drag && drag.box) { const r = drag.rect; c.save(); c.setLineDash([8 * u, 6 * u]); c.lineWidth = 2 * u; c.strokeStyle = '#ffb224'; c.fillStyle = 'rgba(255,178,36,.12)'; c.fillRect(r.x, r.y, r.w, r.h); c.strokeRect(r.x, r.y, r.w, r.h); c.restore(); }
    const G = V.ang; if (!G) return;
    const P = G.P, R = G.R;
    const pt = (S, j) => { const x = S[j].x[i], y = S[j].y[i]; return isFinite(x) && isFinite(y) ? [x * k, y * k] : null; };
    const chain = [['shoulder', 'hip'], ['hip', 'knee'], ['knee', 'ankle'], ['ankle', 'heel'], ['heel', 'toe'], ['toe', 'ankle']];
    c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
    for (const pass of [0, 1]) {
      chain.forEach(([a, b]) => {
        const p = pt(P, a), q = pt(P, b); if (!p || !q) return;
        c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]);
        c.lineWidth = (pass ? 3 : 6) * u; c.strokeStyle = pass ? (Math.min(P[a].c[i], P[b].c[i]) < 0.5 ? '#ffb224' : '#4cc3ff') : 'rgba(0,0,0,.55)'; c.stroke();
      });
    }
    JOINTS.forEach(j => {
      const p = pt(P, j); if (!p) return;
      const lowc = P[j].c[i] < 0.5, fixed = R[j].fixed[i];
      c.beginPath(); c.arc(p[0], p[1], (fixed ? 6 : 4.5) * u, 0, Math.PI * 2);
      c.fillStyle = fixed ? '#ffe629' : lowc ? 'rgba(255,178,36,.25)' : '#fff'; c.fill();
      c.lineWidth = 2 * u; c.strokeStyle = lowc ? '#ffb224' : '#0b0d10'; c.stroke();
    });
    // angle values beside their joint
    // angle value beside its joint, on the side away from the direction of travel
    const tag = (j, key) => {
      if (!V.show[key]) return; const p = pt(P, j), val = G.A[key][i]; if (!p || !isFinite(val)) return;
      const txt = Math.round(val) + '°', fs = 15 * u;
      c.font = '700 ' + fs + 'px "Hanken Grotesk", system-ui, sans-serif';
      const w = c.measureText(txt).width + 10 * u, y = p[1] - 11 * u;
      const bx = Math.max(2, Math.min(V.cw - w - 2, G.facing > 0 ? p[0] - w - 10 * u : p[0] + 10 * u));
      c.fillStyle = 'rgba(11,13,16,.78)'; roundRect(c, bx, y - fs * 0.85, w, fs * 1.3, 5 * u); c.fill();
      c.fillStyle = (ANGLES.find(a => a[0] === key) || [])[2] || '#fff'; c.fillText(txt, bx + 5 * u, y + fs * 0.25);
    };
    tag('knee', 'knee'); tag('hip', 'hip'); tag('ankle', 'ankle');
    c.restore();
    if (V.mode === 'fix') {
      c.save();
      JOINTS.forEach(j => {
        const p = drag && drag.j === j ? drag.p : pt(R, j); if (!p) return;
        c.beginPath(); c.arc(p[0], p[1], 11 * u, 0, Math.PI * 2); c.lineWidth = 2.5 * u; c.strokeStyle = R[j].fixed[i] ? '#ffe629' : '#fff'; c.stroke();
        c.font = '700 ' + 11 * u + 'px system-ui, sans-serif'; c.fillStyle = '#fff'; c.textAlign = 'center'; c.fillText(JS[j], p[0], p[1] - 14 * u);
      });
      c.restore();
      if (drag && drag.j) loupe(c, V, drag.p, u);
    }
  }
  function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  function loupe(c, V, p, u) {
    const R = Math.round(V.cw * 0.2), z = 3, cx = V.cw - R - 10 * u, cy = R + 10 * u;
    c.save(); c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.clip();
    c.fillStyle = '#000'; c.fillRect(cx - R, cy - R, 2 * R, 2 * R);
    try { c.drawImage(lastBmp, p[0] - R / z, p[1] - R / z, 2 * R / z, 2 * R / z, cx - R, cy - R, 2 * R, 2 * R); } catch (e) { /* edge */ }
    c.strokeStyle = '#ffe629'; c.lineWidth = 1.5 * u; c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R); c.stroke();
    c.restore(); c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.lineWidth = 3 * u; c.strokeStyle = '#fff'; c.stroke();
  }
  function updateLabels(t) {
    const V = t.video, lab = $('#vidTime'); if (!V || !lab || !V.frames.length) return;
    const tf = forceTimeOf(V, V.cur), ref = refEvent(t);
    let rel = '';
    if (ref) { const d = Math.round((tf - ref.t) * 1000); rel = ' · ' + (d === 0 ? 'at touchdown' : (d > 0 ? '+' : '−') + Math.abs(d) + ' ms from touchdown'); }
    lab.textContent = tf.toFixed(3) + ' s' + rel + ' · frame ' + (V.cur + 1) + '/' + V.frames.length;
    const sc = $('#vidScrub'); if (sc && +sc.value !== V.cur) sc.value = V.cur;
  }

  /* ---------- chart hooks (called by app.js) ---------- */
  function onCursor(t, u) {
    const V = t && t.video; if (!V || V.status !== 'ready' || drag) return;
    const left = u.cursor.left; if (left == null || left < 0) return;
    pendingTf = u.posToVal(left, 'x');
    if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; const W = t.video; if (W && pendingTf != null) showFrame(t, frameAtForce(W, pendingTf)); });
  }
  function onZoom(u) {
    if (!angleChart || angleChart === u) return;
    const xs = u.scales.x; if (xs.min == null) return;
    const a = angleChart.scales.x; if (Math.abs(a.min - xs.min) < 1e-9 && Math.abs(a.max - xs.max) < 1e-9) return;
    angleChart.setScale('x', { min: xs.min, max: xs.max });
  }
  function scrubbing(t) { return !!(t && t.video && t.video.status === 'ready'); }
  function moveTo(t, tf) {
    const main = FL.chart(), V = t.video;
    if (main) { const xs = main.scales.x; if (tf >= xs.min && tf <= xs.max) { main.setCursor({ left: main.valToPos(tf, 'x'), top: Math.max(4, main.cursor.top > 0 ? main.cursor.top : 30) }); } }
    showFrame(t, frameAtForce(V, tf));
  }
  function stepFrame(t, d) { const V = t.video; if (!scrubbing(t)) return; const i = Math.max(0, Math.min(V.frames.length - 1, V.cur + d)); moveTo(t, forceTimeOf(V, i)); }
  function stopPlay() { if (playing) { cancelAnimationFrame(playing.raf); playing = null; } const b = $('#vidPlay'); if (b) b.textContent = '▶ Play'; }
  function togglePlay(t) {
    if (playing) return stopPlay();
    const V = t.video, main = FL.chart(); if (!scrubbing(t) || !main) return;
    const xs = main.scales.x;
    let tf = forceTimeOf(V, V.cur); if (tf >= xs.max - 1e-3 || tf < xs.min) tf = xs.min;
    let last = performance.now();
    playing = { raf: 0 };
    const b = $('#vidPlay'); if (b) b.textContent = '❚❚ Pause';
    const step = now => {
      if (!playing) return;
      tf += (now - last) / 1000 * V.speed; last = now;
      if (tf > main.scales.x.max || FL.cur() !== t) { stopPlay(); return; }
      moveTo(t, tf);
      playing.raf = requestAnimationFrame(step);
    };
    playing.raf = requestAnimationFrame(step);
  }

  /* ---------- panel ---------- */
  function layout(t) {
    const row = $('#chartRow'); if (!row) return;
    const has = !!(t && t.video);
    row.classList.toggle('has-video', has);
    row.dataset.vw = has ? t.video.width : '';
    $('#videoCol').hidden = !has;
    const hint = $('#chartHint');
    if (hint) hint.textContent = scrubbing(t) ? 'Hover or drag along the trace to scrub the video · Shift-drag to zoom · double-click to reset · , and . step a frame · Space plays' : 'Drag to zoom · double-click to reset · ← → to change trial';
  }
  function after(t, main) {
    stopPlay();
    const V = t && t.video;
    if (V && V.sync === 'sound' && V.soundT != null) { const ref = refEvent(t); if (ref) V.offset = V.soundT - ref.t; }
    renderPanel(t);
    drawAngles(t, main);
    renderMoments(t);
    if (scrubbing(t)) showFrame(t, V.cur);
  }
  function bar(p) { if (!p) return ''; const f = p[1] > 0 ? Math.max(0, Math.min(1, p[0] / p[1])) : 0; return '<div class="vprog"><div class="vprog-bar"><i style="width:' + (f * 100).toFixed(1) + '%"></i></div><span>' + esc(p[2]) + '</span></div>'; }
  function tick(t) {
    if (!FL || FL.cur() !== t) return;
    const V = t.video, box = $('#vidProgress'); if (!box || !V) return;
    box.innerHTML = bar(V.progress);
  }
  function renderPanel(t) {
    const col = $('#videoCol'); if (!col) return;
    const V = t && t.video;
    if (!V) { col.innerHTML = ''; return; }
    const head = '<div class="vid-head"><div><b>Video</b><span class="muted"> ' + esc(V.name) + (V.fps ? ' · ' + Math.round(V.fps) + ' fps' : '') + '</span></div>' +
      '<div class="vid-head-tools">' + (V.status === 'ready' ? '<span class="seg mini" role="group" aria-label="Video size">' + ['S', 'M', 'L'].map(s => '<button data-a="width" data-v="' + s + '" class="' + (V.width === s ? 'on' : '') + '" title="Video column width">' + s + '</button>').join('') + '</span>' : '') +
      '<button class="link" data-a="remove">Remove</button></div></div>';
    if (V.status === 'loading') { col.innerHTML = head + '<div class="vid-loading"><div id="vidProgress">' + bar(V.progress) + '</div><p class="muted">Decoding every frame once, so scrubbing is instant. The video stays on this computer.</p></div>'; return; }
    if (V.status === 'error') { col.innerHTML = head + '<div class="alert err">' + esc(V.msg) + '</div>'; return; }
    const syncTxt = V.sync === 'none' ? 'Not synced' : (V.offset >= 0 ? 'Video runs ' + Math.round(V.offset * 1000) + ' ms ahead of the force file' : 'Video starts ' + Math.round(-V.offset * 1000) + ' ms after the force file');
    const side = V.ang ? (V.ang.side === 'L' ? 'left' : 'right') : null;
    const nFix = Object.values(V.fixes).reduce((s, a) => s + a.length, 0);
    const tracked = V.auto ? V.auto.filter(Boolean).length : 0;
    col.innerHTML = head +
      '<div class="vid-stage' + (V.mode ? ' mode-' + V.mode : '') + '"><canvas id="vidCanvas" width="' + V.cw + '" height="' + V.ch + '" aria-label="Video frame"></canvas></div>' +
      '<input type="range" id="vidScrub" min="0" max="' + (V.frames.length - 1) + '" step="1" value="' + V.cur + '" aria-label="Scrub video">' +
      '<div class="vid-transport"><button class="small" data-a="prev" title="Back one frame (,)">‹</button><button class="small" id="vidPlay" data-a="play" title="Play (Space)">▶ Play</button><button class="small" data-a="next" title="Forward one frame (.)">›</button>' +
      '<select data-a="speed" aria-label="Playback speed">' + [0.05, 0.1, 0.25, 0.5, 1].map(s => '<option value="' + s + '"' + (V.speed === s ? ' selected' : '') + '>' + s + '×</option>').join('') + '</select></div>' +
      '<div id="vidTime" class="vid-time"></div>' +
      (V.warn ? '<div class="alert warn">' + esc(V.warn) + '</div>' : '') +
      '<details class="vid-sec"' + (V.sync !== 'sound' ? ' open' : '') + '><summary>Sync <span class="muted">· ' + esc(syncTxt) + '</span></summary>' +
      '<p class="note">' + esc(V.syncNote || '') + (V.note ? ' ' + esc(V.note) : '') + '</p>' +
      '<div class="vid-btns"><button class="small" data-a="tdhere" title="Sets the sync so this frame is touchdown on the plate">Touchdown is here</button><button class="small" data-a="nudge" data-v="-1" title="Shift the video one frame earlier against the force trace">−1 frame</button><button class="small" data-a="nudge" data-v="1" title="Shift the video one frame later against the force trace">+1 frame</button><button class="small" data-a="resound">Sync on sound</button></div></details>' +
      '<details class="vid-sec" open><summary>Joints' + (side ? ' <span class="muted">· ' + side + ' side' + (tracked ? ' · tracked ' + tracked + '/' + V.frames.length : '') + (nFix ? ' · ' + nFix + ' fixed points' : '') + '</span>' : '') + '</summary>' +
      '<div class="vid-btns">' + (V.tracking ? '<button class="small" data-a="stoptrack">Stop</button>' : '<button class="small primary" data-a="track">' + (V.auto ? 'Track again' : 'Track joints') + '</button>') +
      '<select data-a="model" aria-label="Pose model"><option value="0"' + (V.model === 0 ? ' selected' : '') + '>Fast</option><option value="1"' + (V.model === 1 ? ' selected' : '') + '>Standard</option><option value="2"' + (V.model === 2 ? ' selected' : '') + '>Accurate (slow)</option></select>' +
      '<select data-a="side" aria-label="Side"><option value="auto"' + (V.side === 'auto' ? ' selected' : '') + '>Side nearest camera</option><option value="L"' + (V.side === 'L' ? ' selected' : '') + '>Left side</option><option value="R"' + (V.side === 'R' ? ' selected' : '') + '>Right side</option></select></div>' +
      '<div id="vidProgress">' + bar(V.progress) + '</div>' +
      '<div class="vid-btns"><button class="small' + (V.mode === 'fix' ? ' on' : '') + '" data-a="fix" title="Drag any joint to where it really is on this frame">' + (V.mode === 'fix' ? 'Done fixing' : 'Fix joints') + '</button>' +
      '<button class="small" data-a="accept" title="Marks every tracked joint on this frame as correct, so a fix elsewhere does not move them">Tracked joints are right here</button>' +
      '<button class="small" data-a="undo"' + (V.undo.length ? '' : ' disabled') + '>Undo</button><button class="small" data-a="clearfix"' + (nFix ? '' : ' disabled') + '>Clear fixes</button>' +
      '<button class="small' + (V.mode === 'box' ? ' on' : '') + '" data-a="box" title="Draw a box around the athlete so tracking ignores other people">' + (V.roi ? 'Athlete box ✓' : 'Athlete box') + '</button></div>' +
      '<p class="note">' + (V.mode === 'fix' ? (V.ang ? 'Drag a joint to fix it on this frame. Fixes blend smoothly between the frames you fix. Do it at touchdown, through braking and at the bottom.' : 'Click the joints in order: shoulder, hip, knee, ankle, heel, toe.') :
        V.mode === 'box' ? 'Drag a box around the athlete on the video.' :
        'Markerless, 2D, one camera side-on. Orange joints are low confidence. Check the frames you report and fix any joint that is off.' + (V.restored ? ' Your fixes from last time are loaded.' : '')) + '</p>' +
      '<div class="vid-btns angle-toggles">' + ANGLES.map(([k, lab, col]) => '<button class="chipbtn' + (V.show[k] ? ' on' : '') + '" data-a="show" data-v="' + k + '" style="--c:' + col + '" title="' + esc(ANGLES.find(a => a[0] === k)[3]) + '">' + esc(lab.split(' ')[0]) + '</button>').join('') +
      '<label class="fc">Filter <input type="number" data-a="fc" min="0" max="20" step="1" value="' + V.fc + '"> Hz</label></div>' +
      '</details>';
    const cv = $('#vidCanvas');
    cv.addEventListener('pointerdown', e => pointerDown(t, e));
    cv.addEventListener('pointermove', e => pointerMove(t, e));
    cv.addEventListener('pointerup', e => pointerUp(t, e));
    cv.addEventListener('pointercancel', () => { drag = null; repaint(t); });
    $('#vidScrub').addEventListener('input', e => { const V2 = t.video; if (V2) moveTo(t, forceTimeOf(V2, +e.target.value)); });
    col.querySelectorAll('[data-a]').forEach(b => b.addEventListener(b.tagName === 'SELECT' || b.tagName === 'INPUT' ? 'change' : 'click', e => action(t, b, e)));
    updateLabels(t);
  }
  function action(t, b, e) {
    const V = t.video; if (!V) return;
    const a = b.dataset.a, v = b.dataset.v;
    if (a === 'remove') { detach(t); return; }
    if (a === 'width') { V.width = v; save(t); FL.redraw(); return; }
    if (a === 'prev') return stepFrame(t, -1);
    if (a === 'next') return stepFrame(t, 1);
    if (a === 'play') return togglePlay(t);
    if (a === 'speed') { V.speed = +b.value; save(t); return; }
    if (a === 'tdhere') { const ref = refEvent(t); if (!ref) return FL.toast('No touchdown in this trial to sync on.'); V.offset = V.frames[V.cur].t - ref.t; V.sync = 'manual'; V.syncNote = 'You set touchdown at ' + V.frames[V.cur].t.toFixed(3) + ' s into the video.'; save(t); FL.redraw(); return; }
    if (a === 'nudge') { const d = (+v) / (V.fps || 30); V.offset -= d; V.sync = 'manual'; V.syncNote = 'Sync nudged by hand.'; V.cur = Math.max(0, Math.min(V.frames.length - 1, V.cur + (+v))); save(t); FL.redraw(); return; }
    if (a === 'resound') { V.file.arrayBuffer().then(buf => soundSync(t, buf)).then(() => { if (V.sync !== 'sound') FL.toast(V.syncNote, 6000); save(t); FL.redraw(); }); return; }
    if (a === 'track') return track(t);
    if (a === 'stoptrack') { V.cancelTrack = true; return; }
    if (a === 'model') { V.model = +b.value; save(t); return; }
    if (a === 'side') { V.side = b.value; changed(t); renderPanel(t); return; }
    if (a === 'fix') { V.mode = V.mode === 'fix' ? null : 'fix'; renderPanel(t); repaint(t); return; }
    if (a === 'box') { V.mode = V.mode === 'box' ? null : 'box'; renderPanel(t); repaint(t); return; }
    if (a === 'accept') { acceptAuto(t); renderPanel(t); return; }
    if (a === 'undo') { if (!V.undo.length) return; V.fixes = JSON.parse(V.undo.pop()); changed(t); renderPanel(t); return; }
    if (a === 'clearfix') { snapshot(V); V.fixes = {}; changed(t); renderPanel(t); FL.toast('Fixes cleared. Undo brings them back.'); return; }
    if (a === 'show') { V.show[v] = !V.show[v]; save(t); renderPanel(t); drawAngles(t); renderMoments(t); repaint(t); return; }
    if (a === 'fc') { V.fc = Math.max(0, Math.min(20, +b.value || 0)); changed(t); return; }
    void e;
  }
  function canvasPoint(e) { const cv = e.currentTarget || $('#vidCanvas'), r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height, cv.width / r.width]; }
  function pointerDown(t, e) {
    const V = t.video; if (!V || !V.mode) return;
    const [x, y, s] = canvasPoint(e);
    e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault();
    if (V.mode === 'box') { drag = { box: true, x0: x, y0: y, rect: { x, y, w: 0, h: 0 } }; return; }
    const k = V.cw / V.w, i = V.cur;
    if (V.ang) {
      let best = null;
      JOINTS.forEach(j => { const px = V.ang.R[j].x[i] * k, py = V.ang.R[j].y[i] * k; if (!isFinite(px)) return; const d = Math.hypot(px - x, py - y); if (d < 24 * s && (!best || d < best.d)) best = { j, d }; });
      if (best) { drag = { j: best.j, p: [x, y] }; repaint(t); return; }
    }
    // nothing near: place the next joint that has no position on this frame
    const missing = JOINTS.find(j => !V.ang || !isFinite(V.ang.R[j].x[i]));
    if (missing) { snapshot(V); setFix(t, missing, x / V.cw, y / V.ch); changed(t); renderPanel(t); FL.toast(JL[missing] + ' placed.' + (JOINTS.find(j => j !== missing && (!V.ang || !isFinite(V.ang.R[j].x[i]))) ? ' Now click the ' + JL[JOINTS.find(j => j !== missing && (!V.ang || !isFinite(V.ang.R[j].x[i])))].toLowerCase() + '.' : ''), 2500); }
  }
  function pointerMove(t, e) {
    if (!drag) return;
    const [x, y] = canvasPoint(e);
    if (drag.box) { drag.rect = { x: Math.min(x, drag.x0), y: Math.min(y, drag.y0), w: Math.abs(x - drag.x0), h: Math.abs(y - drag.y0) }; }
    else drag.p = [x, y];
    repaint(t);
  }
  function pointerUp(t, e) {
    const V = t.video, d = drag; drag = null; if (!V || !d) return;
    if (d.box) {
      const r = d.rect;
      if (r.w > V.cw * 0.05 && r.h > V.ch * 0.05) { V.roi = { x: r.x / V.cw, y: r.y / V.ch, w: r.w / V.cw, h: r.h / V.ch }; V.mode = null; save(t); renderPanel(t); FL.toast('Athlete box set. ' + (V.auto ? 'Press Track again to use it.' : 'Now press Track joints.')); }
      repaint(t); return;
    }
    snapshot(V); setFix(t, d.j, d.p[0] / V.cw, d.p[1] / V.ch); changed(t); renderPanel(t);
    void e;
  }

  /* ---------- angle chart, key moments, export ---------- */
  function drawAngles(t, main) {
    const wrap = $('#angleChart'), box = $('#angleWrap');
    if (angleChart) { angleChart.destroy(); angleChart = null; }
    if (!wrap) return;
    wrap.innerHTML = '';
    const V = t && t.video;
    if (!V || V.status !== 'ready' || !V.ang) { box.hidden = true; return; }
    box.hidden = false;
    main = main || FL.chart();
    $('#angleSide').textContent = (V.ang.side === 'L' ? 'Left' : 'Right') + ' side · ' + (V.fc > 0 ? V.fc + ' Hz low-pass' : 'unfiltered');
    const x = V.frames.map((f, i) => forceTimeOf(V, i));
    const data = [x], series = [{ label: 'Time', value: (u, v) => v == null ? '–' : v.toFixed(3) + ' s' }];
    const keys = ANGLES.filter(a => V.show[a[0]]);
    keys.forEach(([k, lab, col]) => { data.push(Array.from(V.ang.A[k], v => isFinite(v) ? v : null)); series.push({ label: lab, stroke: col, width: 2, value: (u, v) => v == null ? '–' : v.toFixed(1) + '°' }); });
    if (!keys.length) { box.hidden = true; return; }
    const xs = main ? main.scales.x : {};
    const ax = FL.axisBase();
    angleChart = new uPlot({
      width: Math.max(300, wrap.clientWidth || 800), height: 250, padding: [30, 8, 0, 0],
      scales: { x: { time: false, min: xs.min, max: xs.max }, y: {} },
      axes: [Object.assign({}, ax, { label: 'Time (s)' }), Object.assign({}, ax, { label: 'Angle (°)', size: 62 })],
      series, legend: { live: true },
      cursor: { sync: { key: SYNC_KEY }, drag: { x: false, y: false }, points: { size: 6 } },
      hooks: { drawClear: [u => angleBands(u, t)], setCursor: [u => onCursor(t, u)] }
    }, data, wrap);
  }
  function angleBands(u, t) {
    const V = t.video, c = u.ctx, r = t.result, fs = t.rec.fs; if (!V || !V.ang) return;
    const top = u.bbox.top, h = u.bbox.height, dpr = u.bbox.width / (u.over.clientWidth || u.bbox.width);
    // frames where a shown angle rests on a low-confidence joint
    c.save(); c.fillStyle = 'rgba(255,178,36,.16)';
    const shown = ANGLES.filter(a => V.show[a[0]]).map(a => a[0]);
    const half = 0.5 / (V.fps || 30);
    V.frames.forEach((f, i) => {
      if (!shown.some(k => V.ang.low[k][i])) return;
      const tf = forceTimeOf(V, i), x0 = u.valToPos(tf - half, 'x', true), x1 = u.valToPos(tf + half, 'x', true);
      c.fillRect(x0, top, Math.max(1, x1 - x0), h);
    });
    // force events, so you can read angles at touchdown, the stop and v = 0
    const ev = r.events || {};
    c.setLineDash([4 * dpr, 4 * dpr]); c.lineWidth = dpr; c.font = 600 * 1 + ' ' + Math.round(11 * dpr) + 'px "Hanken Grotesk", system-ui, sans-serif'; c.textAlign = 'center';
    // labels stagger onto a second row when they would overlap
    const ends = [-1e9, -1e9];
    ['takeoff', 'touchdown', 'stop90', 'lowestPoint', 'stable'].filter(k => ev[k] != null).sort((p, q) => ev[p] - ev[q]).forEach(k => {
      const x = u.valToPos(ev[k] / fs, 'x', true); if (x < u.bbox.left || x > u.bbox.left + u.bbox.width) return;
      c.strokeStyle = '#3b3f47'; c.beginPath(); c.moveTo(x, top); c.lineTo(x, top + h); c.stroke();
      const txt = FL.eventName(k), w = c.measureText(txt).width;
      const row = x - w / 2 > ends[0] + 6 * dpr ? 0 : x - w / 2 > ends[1] + 6 * dpr ? 1 : -1;
      if (row < 0) return;
      ends[row] = x + w / 2;
      c.fillStyle = '#3b3f47'; c.fillText(txt, x, top - (row ? 17 : 4) * dpr);
    });
    c.restore();
  }
  function moments(t) {
    const V = t.video, G = V && V.ang; if (!G) return null;
    const r = t.result, ev = r.events || {}, fs = t.rec.fs, A = G.A;
    const lowAt = (k, tf) => { const i = frameAtForce(V, tf); return !!G.low[k][i]; };
    const rows = MOMENTS.filter(k => ev[k] != null).map(k => ({ key: k, name: FL.eventName(k), tf: ev[k] / fs }))
      .filter(m => { const vt = m.tf + V.offset; return vt >= V.frames[0].t - 0.02 && vt <= V.frames[V.frames.length - 1].t + 0.02; })
      .sort((p, q) => p.tf - q.tf)
      .map(m => Object.assign(m, { vals: ANGLES.map(a => ({ k: a[0], v: sample(V, A[a[0]], m.tf), low: lowAt(a[0], m.tf) })) }));
    const out = { rows, sum: [] };
    if (ev.touchdown != null) {
      const td = ev.touchdown / fs, end = ev.stable != null ? ev.stable / fs : td + 1, v0 = ev.lowestPoint != null ? ev.lowestPoint / fs : null;
      let pk = null;
      V.frames.forEach((f, i) => { const tf = forceTimeOf(V, i); if (tf < td || tf > end || !isFinite(A.knee[i])) return; if (!pk || A.knee[i] > pk.v) pk = { v: A.knee[i], tf, i }; });
      if (pk) out.sum.push(['Peak knee flexion', fmt1(pk.v) + '°', v0 != null ? (Math.round((pk.tf - v0) * 1000) === 0 ? 'at zero velocity' : Math.abs(Math.round((pk.tf - v0) * 1000)) + ' ms ' + (pk.tf > v0 ? 'after' : 'before') + ' zero velocity') : 'after touchdown', G.low.knee[pk.i]]);
      if (v0 != null) {
        const k0 = sample(V, A.knee, td), k1 = sample(V, A.knee, v0), h0 = sample(V, A.hip, td), h1 = sample(V, A.hip, v0);
        if (isFinite(k0) && isFinite(k1)) out.sum.push(['Knee flexion during braking', '+' + fmt1(k1 - k0) + '°', 'touchdown → zero velocity', false]);
        if (isFinite(h0) && isFinite(h1)) out.sum.push(['Hip flexion during braking', (h1 - h0 >= 0 ? '+' : '') + fmt1(h1 - h0) + '°', 'touchdown → zero velocity', false]);
        let vmax = null;
        V.frames.forEach((f, i) => { const tf = forceTimeOf(V, i); if (tf < td || tf > v0 || !isFinite(G.kneeVel[i])) return; if (vmax == null || G.kneeVel[i] > vmax) vmax = G.kneeVel[i]; });
        if (vmax != null) out.sum.push(['Peak knee flexion velocity', Math.round(vmax) + ' °/s', 'touchdown → zero velocity', false]);
      }
    }
    return out;
  }
  function renderMoments(t) {
    const box = $('#angleMoments'); if (!box) return;
    const V = t && t.video, m = V && V.status === 'ready' ? moments(t) : null;
    if (!m || (!m.rows.length && !m.sum.length)) { box.innerHTML = ''; return; }
    const shown = ANGLES.filter(a => V.show[a[0]]);
    box.innerHTML =
      (m.sum.length ? '<div class="angle-sum">' + m.sum.map(s => '<div' + (s[3] ? ' class="low" title="Low tracking confidence: check and fix this frame"' : '') + '><span class="k">' + esc(s[0]) + '</span><b>' + esc(s[1]) + '</b><span class="muted">' + esc(s[2]) + '</span></div>').join('') + '</div>' : '') +
      '<div class="scroll"><table class="moments"><thead><tr><th>Moment</th><th>Time</th>' + shown.map(a => '<th style="color:' + a[2] + '">' + esc(a[1].split(' ')[0]) + '</th>').join('') + '</tr></thead><tbody>' +
      m.rows.map(rw => '<tr data-tf="' + rw.tf + '" tabindex="0" title="Show this moment"><td>' + esc(rw.name) + '</td><td>' + rw.tf.toFixed(3) + ' s</td>' + shown.map(a => { const c = rw.vals.find(x => x.k === a[0]); return '<td' + (c.low ? ' class="low" title="Low tracking confidence: check and fix this frame"' : '') + '>' + fmt1(c.v) + '°</td>'; }).join('') + '</tr>').join('') +
      '</tbody></table></div><p class="note">Click a row to jump to that moment. Shaded frames on the chart and starred values rest on a low-confidence joint.</p>';
    box.querySelectorAll('tr[data-tf]').forEach(tr => { const go = () => moveTo(t, +tr.dataset.tf); tr.addEventListener('click', go); tr.addEventListener('keydown', e => { if (e.key === 'Enter') go(); }); });
  }
  function exportAngles(t) {
    const V = t && t.video; if (!V || !V.ang) return FL.toast('Track or digitise joints first.');
    const G = V.ang, k = 1;
    const head = ['force_time_s', 'video_time_s', 'frame', ...ANGLES.map(a => a[0] + '_deg'), 'knee_velocity_deg_s', 'low_confidence', ...JOINTS.flatMap(j => [j + '_x_px', j + '_y_px', j + '_fixed'])];
    const rows = V.frames.map((f, i) => {
      const lowc = ANGLES.some(a => G.low[a[0]][i]) ? 1 : 0;
      const n = (v, d) => isFinite(v) ? v.toFixed(d) : '';
      return [n(forceTimeOf(V, i), 4), n(f.t, 4), i + 1, ...ANGLES.map(a => n(G.A[a[0]][i], 2)), n(G.kneeVel[i], 1), lowc, ...JOINTS.flatMap(j => [n(G.P[j].x[i] * k, 1), n(G.P[j].y[i] * k, 1), G.R[j].fixed[i]])].join(',');
    });
    const meta = ['# Force Lab joint angles', '# trial,' + t.meta.base, '# video,' + V.name, '# side,' + (G.side === 'L' ? 'left' : 'right'), '# fps,' + V.fps, '# video_time = force_time + ' + V.offset.toFixed(4) + ' s (' + V.sync + ')', '# filter_hz,' + V.fc, '# pixel coordinates are in the full-size video frame (' + V.w + ' x ' + V.h + '), y down'];
    FL.download(t.meta.base + '_angles.csv', meta.join('\n') + '\n' + head.join(',') + '\n' + rows.join('\n'));
  }

  function keydown(t, e) {
    if (!scrubbing(t)) return false;
    if (e.key === ',' || e.key === '<') { stepFrame(t, -1); return true; }
    if (e.key === '.' || e.key === '>') { stepFrame(t, 1); return true; }
    if (e.key === ' ') { togglePlay(t); return true; }
    return false;
  }

  window.ForceVideo = {
    init(bridge) { FL = bridge; },
    isVideo, addFiles, detach, layout, after, onCursor, onZoom, scrubbing, keydown, exportAngles, stopPlay,
    _internal: { landingSound, videoWall, mp4Info, plateWall, matchTrial, computeAngles, moments, mergeJoint }
  };
})();
