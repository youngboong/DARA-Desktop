---
slug: "/tutorial"
name: "tutorial"
hasSider: false
title: "Tutorial"
---

# DARA Server Tutorial

<p align="center">
<img src="images/dara_explained.png" alt="DARA Explained" width="70%">
</p>
<p align="center" style="font-size:1.05em; color: #3a3a3a">
DARA is designed for <strong>automated phase identification and refinement</strong> for powder XRD data.
</p>

## Overview

Web interface for automated phase identification and Rietveld refinement of powder XRD patterns.

- **Submit**: Load patterns, configure chemistry/instrument, run search-match or Rietveld refinement.
- **Results**: Browse, filter, compare, and export tasks.
- **Series**: Track multi-pattern series (e.g. temperature or time) and plot trends.
- **Help**: Tutorial and package documentation.

## Submitting an Analysis

### 1. Load XRD Pattern

Supported formats: `.xrdml`, `.xy`, `.xye`, `.txt`, `.csv`, `.dat`, `.asc`, `.ras`, `.rasx`, `.brml`, `.raw`.

### 2. Mode and Chemistry

Select an analysis mode:

- **Search-match** (default): Fast peak-matching against reference databases (no Rietveld fit). See [Search-match and identification](#search-match-and-identification).
- **Rietveld phase search**: Automated phase search with Rietveld refinement and wt% quantification.
- **Known-phase refinement**: Refines listed phases only.
- **Reaction check**: Predicts reaction products at a specified temperature (27–1727 °C) and atmosphere, then refines them.

**Formulas & Elements:**
Enter comma-separated precursor or target formulas (e.g. `CaO, TiO2` or `CaTiO3`), or enter element symbols directly.

### 3. Parameters

- **User**: Identifier for filtering tasks in Results.
- **Instrument profile**: Diffractometer geometry and optics profile.
- **Reaction check** (Reaction check mode only): Temperature (27–1727 °C) and atmosphere.

### 4. Run

- **Search-match**: Opens candidate ranking (seconds). With multiple files, runs **Identify all (N)**.
- **Rietveld modes**: **Run analysis** queues refinement; **Search-match** previews candidates first.

## Search-match and identification

Choose **Search-match** mode, load a pattern, enter elements or formulas, and click **Search-match** (also available from Rietveld modes).

- The candidate table lists matching structures with score and explained intensity. Click a row to preview reflections; check to select.
- **Pattern / Residual** toggles between the net pattern and residual. Unexplained peaks are marked and listed with 2θ, d-spacing, and intensity; select one to inspect matching candidates.
- Polymorphs or close-composition variants sharing strong peaks appear under **Alternatives** (marked *alt.*). Use Rietveld refinement to resolve them.
- **Background** controls background subtraction before ranking (Automatic, Granularity/bending, or Manual points on the plot).
- **Refine with Rietveld** submits a Known-phase refinement of the selected structures.
- **Save identification** stores the selected phases without refinement (no Rwp; semi-quantitative RIR estimates only).

Saved identifications are marked **Peak matching only · not verified by a fit**. Use **Refine with Rietveld** on the task page to verify via refinement, or **Review matches** to edit the selection (saved as a new task; original is kept).

### Multiple Files: Identify all

Drop or select 2–50 files on the pattern field to run each file individually. In **Search-match** mode, **Identify all (N)** runs search-match per file and saves suggested phases in Results. Enable **Series** to group them under a series name.

- The file table reports each task's phases or failure reason as it finishes.
- Each file uses elements parsed from its filename unless elements are entered under Chemistry; toggle **Use elements from each filename** to override per-file.
- Check completed rows and click **Verify selected with Rietveld** to queue Known-phase refinements.
- Edit any identification afterward with **Review matches**.

## Results

The Results table auto-refreshes while tasks are queued or running.

**Columns:**
- **ID**: Task number.
- **Name**: Sample name and filename (middle-truncated to keep distinguishing suffixes). A badge (`v1`, `v2`, `#3`) marks the adopted fit; "rerun of #120" links to the source task. Unfinished rows show stage/progress, queue position, or failure reason.
- **Verdict**: Confidence level (**High**, **Check**, **Expert review**) or **No fit** for completed tasks; job state otherwise (Queued, Running, Stopping, Failed, Cancelled). Red indicates failures only.
- **Rwp (%)** and **GOF**: Values for the adopted fit (or automatic fit if none is adopted).
- **Final phases**, **Submitted**, and **User**.

Click a column title to sort by name, verdict, Rwp, GOF or submission time; the sort applies to every page.

**Filters:** search the sample or file name, pick **My tasks** (the user name you last submitted with) or **All users**, or type part of a user name. **Status** and **Verdict** narrow the list further; **Clear filters** removes them. Filters, sort, page and selection stay in the address, so Back from a task returns to the same view.

**Reviewing several samples:** open a task from the list. The arrows beside the task title (or the `[` and `]` keys) open the previous and next sample of the list page, and the "Results" link returns to the same view.

**Selected tasks:** tick rows on any page.
- **Compare patterns** overlays 2 to 20 completed patterns (stack, map or difference).
- **Export table (CSV)** writes one row per phase of the adopted fit of each selected task; its menu also exports every task matching the filter. The first export of a set takes 10–20 s per 50 tasks.
- The **selected** menu retries failed tasks whose failure is usually temporary, deletes the selected tasks (queued and running tasks are skipped) or clears the selection.

Each row's download button saves that task's results as a ZIP; its **More actions** menu reruns the task with the same settings, retries a failed task, stops a running one or removes a queued one from the queue.

## Advanced analysis tools

**Help → Advanced analysis tools** switches on the specialist tools on the task page: crystallite size and strain, unit cell, RIR quantification, Le Bail fit and the instrument FWHM curve. The setting is kept per browser; the routine result (fit, phases, amounts, exports) does not need it.

## Interpreting Results

### Task Page

- **Status**: Filename, task state, runtime, and timestamps.
- **Fit metrics**: Weighted-profile R-factor (`Rwp`), goodness-of-fit (`GOF`), and candidate solutions ranked by `Rwp`.
- **Phases**: Formula, space group, database reference (COD / MP / CIF), and relative wt%.
- **Plots**: Interactive observed, calculated, difference curves, and Bragg tick marks (zoom, pan, hover, image export).

<h2 id="result-confidence">Result confidence</h2>

Completed refinements include an automated confidence assessment:

- **Banner**: Overall level (**High confidence**, **Review needed**, or **Expert review**) with contributing factors.
- **Phase verdict**: **Confident**, **Ambiguous**, or **Weak evidence** based on candidate consensus, wt%/e.s.d. ratio, leave-one-out fit, and Hamilton R-ratio test.
- **Specimen displacement**: Refined sample-surface displacement.
- **Unexplained peaks**: Observed peaks absent from the calculated pattern, classified as *significant* (≥ 2% of max peak and S/N ≥ 8; lowers confidence), *minor*, or *instrument* (Cu Kβ / W Lα1 lines). Candidate matches on minor peaks are hints only.

Confidence scores reflect statistical support from the pattern; weight fractions are relative to modelled crystalline phases.

## Series

Several files dropped on the pattern field run as separate analyses (2 to 50 at once): after **Run analysis** each one appears in Results and the form starts over. Switch on **Series** on the Submit page when the files vary one condition: they run with identical settings and are grouped under the series name, filled in from the file names. Each file runs with the elements of its own name unless elements are entered under Chemistry. A temperature, time or similar variable in the file names (for example `ZnO_300C_60min.xy`) is used to order the samples and to label the x axis. The Series page tracks progress and plots phase fractions, lattice parameters, and Rwp/GOF against the variable.

## Figures and exports

**Download → Figure** on a result gives a journal-style figure as PNG (600 dpi), SVG or PDF, at double-column (170 mm) or single-column (85 mm) width: Arial text at 7–8 pt, observed points in black, the calculated curve in red, one row of Bragg ticks per phase under the pattern and the difference curve below them, in a closed frame with inward ticks. An identification shows the measured pattern with its background and the reference lines of each phase. "Miller indices on the figure" labels the strongest reflections; a label that would cross the legend or a stronger label is left out.

The camera buttons in the plot's toolbar save the view on screen (with its zoom and the phases shown) in the same style, as SVG or as PNG at 600 dpi.

"Export for..." creates starting models for Profex/BGMN, TOPAS, GSAS-II or HighScore.

## API Access

For programmatic access, the server provides RESTful API endpoints:

### Submit Analysis
```bash
POST /api/submit
```

You can use this Python code to submit an analysis:
```python
import requests
from requests.auth import HTTPBasicAuth
import re
from pathlib import Path

user = "your_username"
base_url = "your dara server url"  # e.g. http://localhost:8898

def submit(user, file_path, precursor_or_element, use_reaction_network=False, temperature_C=-1000):
    url = f"{base_url}/api/submit"
    files = {'pattern_file': open(file_path, 'rb')}
    data = {
        'user': user,
        'use_rxn_predictor': use_reaction_network,
        'temperature': temperature_C,
        'precursor_formulas': str(precursor_or_element)
    }
    # Note: Replace with your actual authentication if needed
    response = requests.post(
        url,
        files=files,
        data=data,
    )
    print(f"Submitted: {file_path} with data: {data}")
    return response.json()

def parse_phases(filename):
    # Extract phase names from filename, e.g. "BaTiO3-SrTiO3_xxx.xrdml" -> ["BaTiO3", "SrTiO3"]
    return [re.sub(r'^\d+', '', p) for p in filename.split("_")[0].split("-")]

# Example usage:
dataset_path = Path("/path/to/your/xrdml/files")

for file in dataset_path.glob("*.xrdml"):
    phases = parse_phases(file.name)
    submit(user, file, phases)


### Get Task Status
```bash
GET /api/task/{task_id}
```


## Troubleshooting

**File upload fails:**
- Verify format is supported and file is readable/uncorrupted.

**Poor fit:**
- Verify instrument profile and anode wavelength match the acquisition setup.
- Verify element/formula inputs include all expected phases (e.g., O for oxides).
