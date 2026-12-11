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

### Reflexive eccentric metrics

Besides the Hawkin landing metrics (contact velocity, landing phase, LPI, time to stabilisation, impact RFD, L/R), the RES analysis reports:

- **Time to 90% stop:** touchdown until 90% of the peak downward velocity has been removed. It is robust where the v = 0 point is not.
- **Braking done by 50 / 100 ms:** net impulse as a % of the impulse needed to stop (m·|v contact|). This quantifies an early ("optimal") versus late ("braking deficient") strategy.
- **B1|B2 index:** first-half / second-half braking net impulse.
- **Avg / peak deceleration (g), stopping distance, vertical stiffness, eccentric work.**
- **Post-catch steadiness:** force SD over the stable second ("be the statue").
- **Drop initiation time:** how fast the athlete gets out from under the load.
- **External load and load–response plots across conditions.**

## Validation

```
python3 test/make_synthetic.py   # builds synthetic CMJ, drop catch, drop jump, IMTP with known answers
node test/validate.js            # checks the engine against them
```

Every check is within 2% of the known value, except drop-jump RSI and drop height, which are within 3%. The remaining differences are the threshold effects built into the published methods.

## Run it

Open `index.html` in any modern browser; no install is needed. It is hosted with GitHub Pages under Settings → Pages → Deploy from branch → `main` / root.

## Credits

Charts use [uPlot](https://github.com/leeoniya/uPlot) (MIT).
