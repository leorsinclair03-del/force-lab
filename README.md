# Force Lab

Browser-based force plate analysis for **reflexive eccentric squats (drop landing)** and the standard jump and strength tests. Drop in raw files and every trial is analysed automatically, with phases, metrics, comparisons and CSV export.

**Everything runs in your browser.** Files are never uploaded anywhere, which keeps participant data on the computer it is opened on.

## Tests

| Code in file name | Test | Velocity method |
|---|---|---|
| `RES` | Reflexive eccentric squat (bodyweight or loaded) | Forward integration from quiet stance, with a reverse-integration check |
| `CMJ` | Countermovement jump | Forward integration (McMahon et al. 2018) |
| `SJ` | Squat jump (flags countermovements) | Forward integration |
| `DJ` | Drop jump | Reverse integration from final still second, then flight time, then box height (Hawkin 2025) |
| `DL` | Drop landing from a box | Reverse integration |
| `IMTP` | Isometric mid-thigh pull / isometric squat | n/a (Comfort et al. 2019) |
| `RJ` | 10/5 rebound, pogos | Flight / contact times |

If the file name has no test code, the test is detected from the force trace. You can change it per trial.

## File naming

`Athlete_TEST_Condition_Trial.txt`, for example `Leo_RES_80_DROP_1.txt` or `Leo_RES_BW_DROP_3.txt`.

- The first word is the athlete.
- The test code is read next.
- Everything between the test code and the final number is the condition (used to group trials in Compare).
- The final number is the trial.
- `BW` in the condition marks an unloaded trial. Unloaded trials give the athlete's body mass automatically, which is then used for external load (system mass − body mass) and N/kg metrics. You can also type body mass in the athlete box.

## File formats

- **Kistler BioWare ASCII export** (`.txt`): plates are read from the `Device` row and Fz is summed. Plate 1 = left by default; change this in Settings.
- **Any CSV / TXT** with a time column and force columns. `Left`/`Right`, `Z Left`/`Z Right` (VALD) and `Left(N)`/`Right(N)` (Hawkin) are recognised.
- BioWare `.dat` is Kistler's binary format. Export the trial to ASCII from BioWare first.

## Methods (defaults)

Every method below can be changed under **Settings** (top right), grouped by test. The Methods tab always describes the settings in use.

- **System weight:** mean of the quietest 1 s before the movement (McMahon et al. 2018). Options: the window ending at the start of movement, or the first second of the file.
- **Zero-offset correction (optional):** each plate's mean reading during a flight (30 ms trimmed each end) is subtracted from the whole trace. This corrects system mass and the free-fall acceleration for any plate zero error.
- **Start of movement:** searched backward from the movement (the unweighting minimum for CMJ and reflexive squats, the propulsive peak for SJ) to the last sample inside system weight ± 5 SD, then 30 ms earlier (Owen et al. 2014). Velocity and displacement are zero there. The backward search is the default because sway between the weighing and the movement cannot trigger it early. The forward search (first sample outside the band after weighing) and thresholds as a % of system weight or a fixed force are options.
- **Take-off and touchdown:** flight-noise mean + 5 SD, with 30 ms trimmed from each end of the flight (Lake et al. 2018). k, the trim and the minimum contact peak are adjustable.
- **Velocity and displacement:** trapezoid integration of net force / mass (Chavda et al. 2018), or rectangle / forward Euler (Street et al. 2001).
- **CMJ phases:** unweighting, braking, propulsion (McMahon et al. 2018), or unloading, yielding, braking, propulsion (Harry et al. 2020).
- **Free-fall index:** peak downward velocity / √(2g × displacement), at the peak-velocity displacement and at total depth (Kruczek et al. 2026). It cannot exceed 1 while the athlete is on the plate, so a value above 1 flags a weighing, onset or drift error. In a reflexive squat it shows how close the drop came to free fall.
- **Reflexive squat:** forward integration from quiet stance, with reverse integration from the final still second always run as a check (or the other way round). The stop is 90% of peak downward velocity removed. The lowest point is the first v ≥ 0 after the stop, or v ≥ −0.02 m/s if the centre of mass creeps, capped at 0.5 s after the stop. Trials where the feet stay on the plate are analysed and flagged.
- **10/5 RSI:** flight time / contact time (Hawkin Dynamics) by default; jump height / contact time (Flanagan & Comyns 2008) is an option. Both are exported.
- **Time to stabilisation:** force within ±5% of system weight for ≥ 1 s (Hawkin Dynamics).
- **Asymmetry:** (R − L) / max(R, L) × 100 (VALD).
- **Filtering:** off by default, as in Hawkin and VALD. An optional 2nd-order dual-pass Butterworth is available (Winter 2009).

Metric names follow the Hawkin Dynamics metric database. The app's **Methods** tab lists every metric with its definition and source, plus the full reference list.

### Reflexive squat phase model

| Phase | From → to | What it reflects |
|---|---|---|
| **Release** | Onset → feet leave the plate | Unweighting / pull-under speed |
| **Free fall** | Take-off → touchdown | Sets entry speed (contact velocity) |
| **Braking** | Touchdown → zero velocity (lowest point) | Eccentric deceleration. Split into **impact** (0–50 ms), **reflex window** (50–100 ms) and **voluntary** (> 100 ms) |
| **Stick** | Zero velocity → stable | Settling: "stick it", "be the statue" |
| **Hold** | Stable for 1 s | Hawkin stabilisation criterion met |

By default the braking phase ends at zero velocity (the lowest point, Hawkin's landing phase), and the stick starts there. Time to 90% stop is still reported, because the zero-velocity point can drift as the COM creeps into the catch. Settings can end braking at the stop instead, and rename the phases.

A reflexive squat is a *deceleration eccentric* in Handford, Bright et al.'s eccentric framework: stop as quickly as possible with minimal displacement. The Catch map in Compare plots stopping distance against time to 90% stop, so you can see deceleration-style and dissipating-style catches.

### Reflexive eccentric metrics

- **Braking performance index (BPI):** the net braking impulse from touchdown to the 90% stop ÷ (body mass × time to 90% stop), in N/kg. It is your average net braking force per kg of body mass. It credits extra load and faster entry, and is derived from impulse–momentum (not a published metric).
- **Brake timing (Stu McMillan: a rapid, instinctive response to eccentric loading):**
  - time to 90% stop
  - braking done by 50 / 100 ms
  - braking centroid
  - impact / reflex / voluntary window shares
  - impact : active ratio
  - peak active braking force and its RFD
- **Stiffness and control (Anthony Donskov: stiffness, force absorption, "emergency brakes", "be the statue"):**
  - vertical stiffness
  - stopping distance
  - deceleration (g)
  - eccentric work
  - time to stabilisation
  - rebound after the catch
  - force oscillations in the stick
  - post-catch steadiness
- **Matt Jordan (CMJ):**
  - net eccentric deceleration impulse
  - concentric impulse 0–100 ms
  - Δ(Vmax − Vtakeoff)
  - phase impulse asymmetry
  - the "optimal braking vs braking deficient" pattern, measured as braking share of net impulse, force centroid and late spike ratio
- **Split stance:**
  - front/rear braking share
  - braking onset lag

Metrics without a published source are derived from the same force, velocity and displacement data. Report them as derived, and check their reliability in your own data.

## Compare

The Compare tab has three modes:

- **By condition:** mean curves, load–response, catch map and braking signature for each athlete × condition (× session date).
- **Pick trials:** choose any trials, from any athlete, condition or session, and compare them side by side. The overlay, catch map and braking signature show each trial, and a trial-by-trial table shows every metric's difference from a reference trial (click a column to change the reference). The **+ Compare** button on a trial adds it straight to the selection.
- **Between athletes:** filter by load (matched by *measured* % body mass, to the nearest 20%) and session, then compare athletes. You get mean curves, a table of mean ± SD (CV%), and the difference and Cohen's d against a reference athlete. Load–response can be shown as **% of each athlete's own bodyweight value**, so athletes with different baselines can be compared.

Untick a trial in the sidebar to leave it out of every comparison (e.g. a CTR trial that isn't a true drop).

## Validation

```
python3 test/make_synthetic.py   # builds synthetic CMJ, reflexive squat, drop jump, IMTP with known answers
node test/validate.js            # checks the engine against them
```

Every check is within 2% of the known value, except drop-jump RSI and drop height, which are within 3%. The remaining differences are the threshold effects built into the published methods.

## Demo

Click **Load the demo session**, or open the page with `#demo` on the end of the address. That loads the real pilot data in `demo/`: 40 Kistler trials. Leo's 11 Dec session has reflexive squats at bodyweight and 20/40/60/80% body-mass load, plus CMJ, squat jumps and pogo hops. Leo's and Mya's 14 Dec session has reflexive squats at bodyweight and with load.

## Run it

Open `index.html` in any modern browser; no install is needed. It is hosted with GitHub Pages under Settings → Pages → Deploy from branch → `main` / root.

## Credits

Charts use [uPlot](https://github.com/leeoniya/uPlot) (MIT).
