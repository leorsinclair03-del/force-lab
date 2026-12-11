# Force Lab

Browser-based force plate analysis for **reflexive eccentric drop catches** and the standard jump and strength tests. Drop in raw files and every trial is analysed automatically, with phases, metrics, comparisons and CSV export.

**Everything runs in your browser.** Files are never uploaded anywhere, which keeps participant data on the computer it is opened on.

## Tests

| Code in file name | Test | Velocity method |
|---|---|---|
| `RES` | Reflexive eccentric drop catch (bodyweight or loaded) | Forward integration from quiet stance, with a reverse-integration check |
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

- **System weight:** mean of the quietest 1 s before the movement.
- **Onset:** first sample outside weight ± 5 SD, then 30 ms earlier (Owen et al. 2014).
- **Take-off and touchdown:** flight-noise mean + 5 SD, with 30 ms trimmed from each end of the flight (Lake et al. 2018).
- **Velocity and displacement:** trapezoid integration of net force / mass (Moir 2008; Chavda et al. 2018).
- **Time to stabilisation:** force within ±5% of system weight for ≥ 1 s (Hawkin Dynamics).
- **Asymmetry:** (R − L) / max(R, L) × 100 (VALD).
- **Filtering:** off by default, as in Hawkin and VALD. An optional 2nd-order dual-pass Butterworth is available (Winter 2009).

Metric names follow the Hawkin Dynamics metric database. The app's **Methods** tab lists every metric with its definition and source, plus the full reference list.

### Drop catch phase model

| Phase | From → to | What it reflects |
|---|---|---|
| **Release** | Onset → feet leave the plate | Unweighting / pull-under speed |
| **Free fall** | Take-off → touchdown | Sets entry speed (contact velocity) |
| **Braking** | Touchdown → 90% stop | Eccentric deceleration. Split into **impact** (0–50 ms), **reflex window** (50–100 ms) and **voluntary** (> 100 ms) |
| **Stick** | 90% stop → stable | Settling: "stick it", "be the statue" |
| **Hold** | Stable for 1 s | Hawkin stabilisation criterion met |

The braking phase is drawn to the 90% stop, because the v = 0 point drifts as the COM creeps into the catch. Hawkin's v = 0 landing phase is still reported. Phase names can be changed in Settings.

A drop catch is a *deceleration eccentric* in Handford, Bright et al.'s eccentric framework: stop as quickly as possible with minimal displacement. The Catch map in Compare plots stopping distance against time to 90% stop, so you can see deceleration-style and dissipating-style catches.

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

## Validation

```
python3 test/make_synthetic.py   # builds synthetic CMJ, drop catch, drop jump, IMTP with known answers
node test/validate.js            # checks the engine against them
```

Every check is within 2% of the known value, except drop-jump RSI and drop height, which are within 3%. The remaining differences are the threshold effects built into the published methods.

## Demo

Click **Load the demo session**, or open the page with `#demo` on the end of the address. That loads Leo's real pilot session (`demo/`): 25 Kistler trials, including drop catches at bodyweight and 20/40/60/80% body-mass load, CMJ, squat jumps and pogo hops.

## Run it

Open `index.html` in any modern browser; no install is needed. It is hosted with GitHub Pages under Settings → Pages → Deploy from branch → `main` / root.

## Credits

Charts use [uPlot](https://github.com/leeoniya/uPlot) (MIT).
