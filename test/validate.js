// Checks the engine against synthetic trials with known ground truth.
// Run: python3 test/make_synthetic.py && node test/validate.js
const path = require('path'), fs = require('fs');
const E = require('../js/engine.js');
const D = path.join(__dirname, 'data');
const T = JSON.parse(fs.readFileSync(path.join(D, 'truth.json')));
const run = (f, o) => { const rec = E.parseFile(fs.readFileSync(path.join(D, f), 'utf8'), f); return E.analyse(rec, E.parseName(f).type, o || {}); };
let fails = 0;
const check = (test, name, est, truth, tolPct) => {
  const err = 100 * (est - truth) / truth, ok = Math.abs(err) <= tolPct;
  if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + test.padEnd(5) + name.padEnd(26) + String(est.toFixed(4)).padStart(11) + String(truth.toFixed(4)).padStart(11) + ('  ' + err.toFixed(2) + '%').padStart(10) + '  (tol ' + tolPct + '%)');
};
let r = run('Synth_CMJ_1.txt'), M = r.metrics, t = T.cmj;
check('CMJ', 'takeoff velocity', M.takeoffVelocity, t.vto, 1.5); check('CMJ', 'flight time', M.flightTime, t.ft, 1);
check('CMJ', 'countermovement depth', M.countermovementDepth, t.depth, 2); check('CMJ', 'braking net impulse', M.brakingNetImpulse, t.brakingNet, 1.5);
check('CMJ', 'propulsive net impulse', M.propulsiveNetImpulse, t.propNet, 1.5); check('CMJ', 'braking phase', M.brakingPhase, t.braking, 2);
check('CMJ', 'propulsive phase', M.propulsivePhase, t.prop, 2); check('CMJ', 'peak propulsive force', M.peakPropulsiveForce, t.pkProp, 1);
r = run('Synth_RES_80_1.txt', { bodyMass: 80 }); M = r.metrics; t = T.res;
check('RES', 'contact velocity', M.contactVelocity, t.vtd, 1); check('RES', 'time to 90% stop', M.timeTo90Stop, t.t90, 2);
check('RES', 'stopping distance', M.stoppingDistance, t.stop, 2); check('RES', 'peak force', M.peakForce, t.peakF, 1);
check('RES', 'impact net impulse', M.impactNetImpulse, t.netImp, 1); check('RES', 'external load (kg)', M.externalLoad, 60, 1);
r = run('Synth_DJ_1.txt'); M = r.metrics; t = T.dj;
check('DJ', 'contact velocity', M.contactVelocity, t.vtd, 2); check('DJ', 'drop height', M.dropHeight, t.drop, 3);
check('DJ', 'contact time', M.contactTime, t.ct, 2); check('DJ', 'takeoff velocity', M.takeoffVelocity, t.vto, 1); check('DJ', 'RSI', M.RSI, t.rsi, 3);
r = run('Synth_IMTP_1.txt'); M = r.metrics; t = T.imtp;
check('IMTP', 'peak force', M.peakForce, t.pf, 1); check('IMTP', 'weighing', M.systemWeight, t.SW, 0.5);
console.log(fails ? '\n' + fails + ' check(s) failed' : '\nAll checks passed');
process.exit(fails ? 1 : 0);
