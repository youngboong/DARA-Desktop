---
slug: "/tutorial"
name: "tutorial"
hasSider: false
title: "Tutorial"
---

# DARA tutorial

DARA finds the crystalline phases in a powder XRD pattern and, with a Rietveld fit, their amounts.

## Order of work

1. On **Submit**, load a pattern and check the elements and formulas that DARA filled in from the file name.
2. **Run search-match** to see which database phases explain the peaks.
3. Verify the chosen phases with a Rietveld fit (**Refine with Rietveld**), or start a **Rietveld phase search** directly.
4. On the task page, read the verdict and follow up what its reasons name.
5. Adopt the fit you accept, then download the report, figure or tables.

## Overview

- **Submit**: load patterns, choose the analysis mode and chemistry, run search-match or a Rietveld analysis.
- **Results**: browse, filter, compare and export tasks.
- **Series**: patterns that vary one condition (temperature, time) with their phase amounts plotted against it.
- **Settings**: **Materials Project API key…**, **Structure library…**, update checks and the installed version.

## Submitting an analysis

### Pattern

Supported formats: `.xrdml`, `.xy`, `.xye`, `.txt`, `.csv`, `.dat`, `.asc`, `.ras`, `.rasx`, `.brml`, `.raw`, `.scn`. XRDML metadata fills in the instrument profile and the radiation. Drop one pattern, or several for a batch or a series (see [Several files](#several-files-batch-and-series)).

The file name fills in the elements and formulas it contains when those fields are empty (in Known-phase refinement the formulas are only offered, under **From the file name**) and, in Reaction check, the temperature unless you typed one (`Cr2O3-2MnO_1100C_60min.xrdml` gives 1100 °C). A file that takes the place of another replaces the elements and formulas when its name contains a chemistry, typed ones included.

### Analysis mode

| Mode | What it does |
| --- | --- |
| **Search-match** (default) | Ranks database phases against the peaks. Seconds, no amounts. See [Search-match and identification](#search-match-and-identification). |
| **Rietveld phase search** | Finds phases and their amounts. Minutes to hours. |
| **Known-phase refinement** | Refines only the listed phases. Minutes. |
| **Reaction check** | Fits the phases predicted from the precursors at the given **Temperature (°C)** (27–1727) and **Atmosphere**. Minutes. Needs Materials Project. |

### Elements and formulas

- **Elements**: type the symbols or pick them in the **Periodic table**. A click on an element cycles Off → Selected → Required → Off (or right-click / click its chip to adjust): **Selected** allows the element in candidate phases, **Required** restricts search-match to phases that contain it, and **Off** excludes it. Left blank, the elements are taken from the formulas. **Elements** is shown in Search-match and Rietveld phase search (Known-phase refinement and Reaction check run on the formulas).
- The formula field is named after what the mode does with it: **Expected formulas** in Search-match and Rietveld phase search (always included as candidates), **Phases to refine** in Known-phase refinement and **Precursors** in Reaction check. In the Rietveld modes an entry can carry an amount for the mass-balance check: `2 TiO2` or `TiO2:0.2004g`.
- **Internal standard (optional)**, in the Rietveld modes: the standard's formula and the added amount (wt% of the mixture), for absolute phase amounts.

Elements typed in or read from the file name are allowed in candidate phases without being required by default. To restrict search-match to phases containing a specific element, click that element in the **Periodic table** to mark it **Required** (a typed formula stays a candidate either way).

### Instrument and range

**Instrument profile** (with **Register profile…** for a new instrument and **Calibrate profile…** to calibrate one against a measured standard), **Radiation**, **Synchrotron**, the **2θ range** and **Excluded 2θ intervals** for holder or artifact peaks.

### Advanced

Reference databases (**COD**, **MP** with **Set key…** / status), **Structure library** (offline downloads; also under **Settings**), Materials Project limits, the reference screening limit, the maximum analysis time, the candidate pre-filter, **Final refinement controls**, **Reference library CIFs** (**Add CIF…** / **Manage…**), and **Additional reference CIFs** for this run. The card sits below **Instrument & range**; its header names the settings that differ from the defaults (`Changed: …`).

### Run

The **Run** card summarizes the active setup and any non-default modifiers, with one action button per mode: **Run search-match** (one file in Search-match), **Identify all (N)** (several files in Search-match), **Run analysis** (Rietveld modes) and **Run series (N files)**. In the Rietveld modes the card warns when the run is expected to take long and suggests how to shorten it.

## Search-match and identification

**Run search-match** opens the search-match workspace over the form; **Back to setup** returns to it. The title row names the file, the elements (for example `Cr, Mn, O`, or `Cr, Mn, O (required: Cr)` when marked), the expected formulas and the radiation.

- The plot shows the **Measured**, **Net** or **Residual** pattern (**Linear**, **√I** or **Log**) with an inline curve key (**Measured**, **Background**, **Residual**), a live bottom-right cursor readout (`2θ`, `d`, `I`), and the reflections of the selected phases in lanes under it; the candidate you point at or click is drawn on the pattern. **Strip Kα2** removes the Kα2 component from the display only, **Range** adjusts the 2θ window and excluded intervals in place, and **Bg: Auto** sets the background (**Automatic** with **Granularity** and **Bending factor**, or **Manual points**). Click a peak to see which selected phase explains it and which other candidates have a line there. **Try cell shift** moves the drawn reflections of one phase (`0.01 %` step slider + direct numeric input; nothing is saved).
- The table ranks the candidates: **Rank**, **Formula**, **Space group**, **Source**, **Peaks** (matched strong peaks), **Intensity explained** (share of the net intensity, not an amount), **Cell shift** and **Flags** (`suggested`, `weak`, `polymorph`, `theoretical`, `variant`, `2θ shift at limit`). Above it: **Search formula or ID**, **Elements** (with a one-click drop action if an expected formula conflicts), **+ CIF** to upload local reference CIFs into the ranking, the **Include computed structures** switch and **Run again**.
- **Selected phases** (up to 12) shows the peaks and intensity explained of each selected phase, marks such as `weak: 2 % of intensity` or `large shift: −1.8 %`, and its close alternatives (**Resolve via Rietveld**; selecting both members of an alternative pair shows an amber warning), followed by the unexplained peaks (or `Rest: peak-shape misfit and background` when none remain) and the **Next best match**. **Reset to suggestion** returns to DARA's suggested set.
- **Refine with Rietveld (n)** queues a Known-phase refinement of the selected phases. **Save identification** stores them without a fit: no Rwp, only semi-quantitative amounts from reference intensity ratios.

A saved identification is listed with the verdict **Identification** (tooltip: *Search-match identification: not verified by a Rietveld fit.*) and marked **Peak matching only · not verified by a fit**. Its phase table gives the **Peaks** and the **Cell shift** of each phase; as in the workspace, the fitted 2θ shift is in the tooltip of the value and `2θ shift at limit` marks a shift at the edge of its window. On its task page, **Refine with Rietveld** verifies it with a fit (then **Open refinement (Task N)** opens the fit; a cancelled or failed refinement is named and can be started again), and **Review matches** reopens the workspace (saving gives a new task; the original is kept).

## Several files: batch and series

Drop 2 to 50 files on the pattern field. The **Files** table lists each file with the elements in its name and its 2θ range. Each file runs with the elements of its own name (Run card: **Elements: From each file name**); when elements are entered under Chemistry as well, **Use elements from each file name** chooses between the two.

- In Search-match, **Identify all (N)** identifies each file and saves the result as a task (with **Inspect** links and **New batch** reset once finished). Tick finished rows and click **Verify selected with Rietveld** to queue Known-phase refinements.
- In the Rietveld modes, **Run analysis (N files)** queues one task per file.

Tick **Group as series** when the files vary one condition. The **Series name** is filled in from the file names, the table shows the **Order** and the **Variable**, and **Run series (N files)** runs every file with the same settings. With **Sequential refinement** (Rietveld modes) each pattern starts from the refined phases of the previous one. The variable is a number with its unit, set off by `_`, `-` or a space, at the same position in every name:

```
ZnO_300C_60min.xy
ZnO_500C_60min.xy
ZnO_700C_60min.xy
```

These three files give °C as the variable; the constant `60min` is ignored. On the **Series** page (filter the list by **Series name**), each series organizes **Tasks**, **Stacked patterns** (with **Tasks**/**Phases** **All**/**None** selectors, **2θ (°)** window controls, **Apply** and **Reset range**) and **Trends**, lets you **Compare selected** rows, and offers **Stop active**, **Retry failed** and **Delete series…**.

## Results

The list refreshes by itself while tasks are queued or running.

**Columns:**
- **ID**: task number.
- **Name**: sample name and file name (shortened in the middle so the distinguishing end stays). A mark (`v1`, `v2`, `C3`) shows the adopted fit (tooltip: `Fit C3 adopted`), a `<n> runs` link filters to every run of a repeated file, and "rerun of #120" links to the source task. Unfinished rows show the stage, the queue position or the failure reason.
- **Verdict**: **High**, **Check**, **Expert review** or **No fit** (**No fit found** in the Verdict filter) for completed fits, **Identification** for saved search-match results (tooltip: *Search-match identification: not verified by a Rietveld fit.*), the job state otherwise (Queued, Running, Stopping, Failed, Cancelled).
- **Rwp (%)** and **GOF** of the adopted fit (or of the automatic fit when none is adopted).
- **Final phases (wt%)**, **Submitted**, **User** and **Actions** (download the task's results as a ZIP; **More actions**).

Click a column title to sort by name, verdict, Rwp, GOF or submission time; the sort applies to every page.

**Filters:** **Sample or file name**, whose tasks are listed (**Mine (*your user name*)**, **All users** or one user), **Status** and **Verdict**. **Clear filters** empties the name, status and verdict filters and keeps whose tasks are listed. Filters, sort, page and selection stay in the address, so Back from a task returns to the same view.

**Reviewing several samples:** click a row to open its task. **Previous** and **Next** beside the task title (or the `[` and `]` keys) open the neighbouring samples of the list, and the **Results** link returns to the same view.

**Selected tasks:** tick rows on any page.
- **Compare patterns (n)** compares 2 to 100 measured patterns (**Stack**, **Overlay**, **Map** or **Difference**, up to 20 traces plotted in Stack/Overlay with row show/hide/reorder/remove and **Swap A ↔ B**), with **Download** (**CSV** and **SVG**) in the page header.
- **Export n tasks (CSV)** writes one row per phase of the adopted fit of each selected fit task. Without a selection (or from the arrow beside it), **All N matching the filter** exports every matching fit task (after confirmation with estimated time). Identifications have no fit and are omitted.
- The **n selected** menu downloads the results as a ZIP, retries failed tasks, stops running ones, deletes tasks or clears the selection.

A row's **More actions** menu offers **Rerun…**, a retry for a failed task (**Retry with …** where DARA knows a fix; it lists the changes before queuing), **Stop** or **Remove from queue** for an unfinished one, and **Delete…**.

## Specialist analysis views

Size/strain (Scherrer and Williamson–Hall) and unit-cell refinement views in **Peaks**, the RIR table, Le Bail fitting, structure refinement (labelled **indicative**), and the instrument FWHM curve are available directly in the task workspace, Peaks tab, and Submit instrument controls without enabling a separate toggle.

## Reading a result

### Task page

- **Title row**: the task, where it came from (for example `Refined from a search-match`), **Review matches**, **Download** (exports the currently previewed fit, naming it when different from the adopted/automatic fit) and **Rerun…**.
- **Verdict**: the overall level with its reasons (clicking a listed unexplained-peak 2θ zooms the plot to ±1°), then **Rwp**, **GOF**, **DW** and **Specimen displacement**, the refined phases with their amounts, and **Adopt** for the fit shown (shown as the primary **Adopt v1** button when a **High confidence** fit is not yet adopted). The `?` beside the verdict (*Confidence criteria*) opens [Result confidence](#result-confidence). With significant unexplained peaks, **Search unexplained peaks** looks for phases that explain them.
- **Fits (N)**: when the search found several phase sets, one row each (**Fit**, composition, Rwp, GOF, unexplained peaks, cautions); a row click shows its fit and **Compare fits** puts two side by side.
- **Plot**: observed, calculated, background and difference curves with reflection marks (Bragg tick hover shows **hkl** with crystallographic overbars for negative indices such as `(112̄)` and **Intensity**; unexplained peaks use filled triangles for significant and open triangles for minor); **Open fit workspace** (with a draggable plot/table divider, **Expand table**, inline **Add phase…**/**Stage**/**Full fit** or **Quick check**, and **Remove adoption**) to refine phases, parameters or excluded 2θ intervals.
- **Phases**: phase verdict, wt% ± e.s.d., lattice parameters, preferred orientation, density, Rphase, crystallite size and microstrain (**Add internal standard…** and **Copy phase table** in its header).
- **Versions**, **Lab notes** (**Save notes**) and **Run details** (pattern file, analysis mode, peak diagnostics, mass balance and the **Analysis settings**).

## Result confidence

Completed fits carry an automated assessment of what the data support:

- **Verdict**: **High confidence**, **Check recommended** or **Expert review recommended** (in the Results list: **High**, **Check**, **Expert review**), with the reasons that set it.
- **Phase verdict**: **Confident**, **Ambiguous** or **Weak evidence**, from the presence of the phase across the fits, its amount against its uncertainty (wt%/e.s.d.), alternative fits with a comparable Rwp and the Hamilton R-ratio test.
- **Specimen displacement**: the refined sample-surface displacement in mm (**Peak shift** at 30° 2θ when the instrument radius is not known).
- **Unexplained peaks**: observed peaks the calculated pattern does not reproduce. They are graded *significant* (S/N ≥ 8 and at least 2 % of the strongest peak), *minor* or *instrument* (Kβ or W Lα1 lines). One to three significant peaks give **Check recommended**, four or more (or heights adding up to 20 % of the strongest peak) **Expert review recommended**; minor peaks do not change the verdict.

The verdict states how well the pattern supports the result, not whether it is right; weight fractions are relative to the modelled crystalline phases.

## Figures and exports

**Download** on a task page:
- **Report**: the analysis report of the fit shown (or the adopted/best fit from Versions) as **PDF + Word** or **HTML**; unsaved lab notes are saved automatically when exporting a report.
- **Figure…**: a journal-style figure with a preview. Fits: **Miller indices** (Shown or Hidden, plus an explicit checkbox to include hkl in downloaded reports), **2θ range** (**Full**, **Custom** bounds or the current zoom), **Width** (85 or 170 mm), **Format** (PNG, SVG or PDF) and, for PNG, **DPI** (300 or 600). Identifications choose **Peak labels**, **Reference bars** and **Phase names** instead of Miller indices.
- **Export for…**: starting models for Profex / BGMN, TOPAS, GSAS-II or HighScore.
- **Pattern data**, **Table (CSV)** and **All results (ZIP)**.

Programs can submit analyses and read results over HTTP; the guide *Using the web server* (`docs/web_server.md`) shows how.

## Troubleshooting

**File upload fails:**
- Check that the format is one of those listed above and that the file opens in the instrument software.

**Poor fit:**
- Check that the instrument profile and the radiation match the measurement.
- Check that the elements and formulas cover every expected phase (for example O for oxides).
- A failed task names the problem; where DARA knows a fix, **Retry with …** on the task page reruns it with that change.
