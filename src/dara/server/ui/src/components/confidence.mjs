// Pure helpers for the evidence-based confidence display (overall banner, per-phase
// verdicts, specimen displacement and candidate-screening tags). Every function accepts
// missing input because tasks stored before these features carry none of these keys.

import { levelTone, toneColor } from './statusTone.mjs';
import { figureStylePairs } from './figureExport.mjs';
import { formatSpaceGroup } from './versions.mjs';

const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const fixed = (value, digits) => Number(value).toFixed(digits);
const signed = (value, digits) => `${Number(value) >= 0 ? '+' : '−'}${Math.abs(Number(value)).toFixed(digits)}`;
const plural = (count, singular, pluralForm = `${singular}s`) => `${count} ${count === 1 ? singular : pluralForm}`;

// Expert review is not a failure: amber like "Check", one step stronger (`overallAlertClass`); red is failure only.
const OVERALL_ALERT = { high: 'success', check: 'warning', expert: 'warning' };
const RANK = { high: 0, confident: 0, check: 1, ambiguous: 1, expert: 2, weak: 2 };

export const overallAlertType = level => OVERALL_ALERT[level] || 'info';
/** Extra class of the overall banner: the escalate tone of the "Expert review" tag. */
export const overallAlertClass = level => (levelTone(level) === 'escalate' ? 'dara-alert-escalate' : undefined);
export const overallColor = level => toneColor(levelTone(level));
export const verdictColor = overallColor;

/** Sort key: better evidence first; unknown levels last. */
export const levelRank = level => (level in RANK ? RANK[level] : 3);

/** Short evidence statements behind one phase verdict, in a fixed reading order. */
export function evidenceLines(evidence) {
  if (!evidence || typeof evidence !== 'object') return [];
  const lines = [];
  if (finite(evidence.presence_fraction)) {
    lines.push(`Present in ${Math.round(Number(evidence.presence_fraction) * 100)} % of fits`);
  }
  if (finite(evidence.weight_sigma)) {
    const ratio = Number(evidence.weight_sigma);
    lines.push(`The amount is ${ratio >= 10 ? Math.round(ratio) : fixed(ratio, 1)} times its uncertainty`);
  }
  const alt = evidence.alternative;
  if (alt && finite(alt.rwp)) {
    const delta = finite(alt.delta_rwp) ? ` (+${fixed(Math.abs(Number(alt.delta_rwp)), 2)})` : '';
    const number = finite(alt.candidate_number) ? `C${alt.candidate_number}` : 'Another fit';
    lines.push(`${number} without this phase: Rwp ${fixed(alt.rwp, 2)} %${delta}`);
  }
  const hamilton = evidence.hamilton;
  if (hamilton && finite(hamilton.ratio) && finite(hamilton.critical)) {
    lines.push(`Hamilton test: R = ${fixed(hamilton.ratio, 3)} vs critical ${fixed(hamilton.critical, 3)} → ${
      hamilton.significant ? 'significant' : 'not significant'}`);
  }
  if (evidence.computed_structure) lines.push('Computed (MP) reference structure');
  if (evidence.lattice_at_bound) lines.push('Lattice parameter at refinement limit');
  if (finite(evidence.lattice_change_pct)) {
    lines.push(`Lattice changed by ${signed(evidence.lattice_change_pct, 2)} % from the reference`);
  }
  return lines;
}

/**
 * Chip of the specimen-displacement estimate, or ``null``: `{label, value, text, color, review, tooltip}`.
 * With the goniometer radius it is the displacement in mm; without it the peak shift it causes at
 * 30° 2θ (`two_theta_shift_deg_at_30`); neither: no chip. Neutral; the review tone only when the
 * fit's own `cautions` flag the displacement (code `sample_displacement`). The tooltip is the
 * server's sentence and sign convention; an older server's name engine variables (EPS2), so then
 * the page says why it is flagged, or nothing.
 */
export function displacementTag(sd, cautions = []) {
  if (!sd || typeof sd !== 'object') return null;
  const radius = finite(sd.radius_mm) && finite(sd.displacement_mm);
  if (!radius && !finite(sd.two_theta_shift_deg_at_30)) return null;
  const label = radius ? 'Specimen displacement' : 'Peak shift';
  const value = radius ? `${signed(sd.displacement_mm, 2)} mm` : `${signed(sd.two_theta_shift_deg_at_30, 2)}° at 30° 2θ`;
  const review = (Array.isArray(cautions) ? cautions : []).some(item => item?.code === 'sample_displacement');
  const server = [sd.message, sd.convention].filter(line => typeof line === 'string' && line && !/EPS2/.test(line));
  const tooltip = server.length ? server.join('\n') : !review ? null : sd.level === 'severe'
    ? 'Too large: peak positions and lattice parameters are unreliable. Check the specimen height and the instrument profile.'
    : 'Large: check the specimen height and the instrument profile.';
  return { label, value, text: `${label} ${value}`, color: review ? 'gold' : 'default', review, tooltip };
}

const reasonText = reason => (typeof reason === 'string' ? reason : reason?.message || reason?.code || '');

/**
 * Run-details line of an evaluated mass balance, `null` when the check did not run: the grade with
 * the numbers behind it, `Within tolerance (largest difference 0.091, limit 0.107): expected Bi:V =
 * 0.50:0.50, refined …`. The limit is the server's `tolerance`; stored results without it: the ok
 * threshold widened by twice the deviation's uncertainty, as the server grades. Three decimals: the
 * server grades on them. Without the ratios, the server's own sentence (`message`) as it comes.
 */
export function massBalanceText(block) {
  if (block?.status !== 'evaluated') return null;
  if (!block.expected_ratio) return typeof block.message === 'string' && block.message ? block.message : null;
  const limit = finite(block.tolerance) ? Number(block.tolerance)
    : finite(block.thresholds?.ok_max) ? Number(block.thresholds.ok_max) + 2 * (finite(block.deviation_sigma) ? Number(block.deviation_sigma) : 0) : null;
  const numbers = finite(block.max_deviation) && limit !== null
    ? ` (largest difference ${fixed(block.max_deviation, 3)}, limit ${fixed(limit, 3)})` : '';
  return `${block.level === 'ok' ? 'Within' : 'Outside'} tolerance${numbers}: expected ${block.expected_ratio}, refined ${block.observed_ratio}`;
}

/** Tags describing what candidate screening removed or widened (F2). */
export function screeningTags(candidateSummary) {
  const summary = candidateSummary || {};
  const tags = [];
  const rejected = Array.isArray(summary.rejected) ? summary.rejected : [];
  if (rejected.length) {
    tags.push({
      key: 'rejected',
      color: 'volcano',
      text: `${plural(rejected.length, 'CIF')} excluded by structure checks`,
      tooltip: rejected
        .map(item => `${item.file}: ${(item.reasons || []).map(reasonText).filter(Boolean).join('; ') || 'excluded'}`)
        .join('\n'),
    });
  }
  const computed = Array.isArray(summary.computed_only_phases) ? summary.computed_only_phases : [];
  if (computed.length) {
    tags.push({
      key: 'computed_only',
      color: 'purple',
      text: `${plural(computed.length, 'phase')} only available as computed structures`,
      tooltip: computed
        .map(item => `${item.formula ?? item.file}${item.spacegroup ? ` (SG ${item.spacegroup})` : ''}`)
        .join('\n'),
    });
  }
  const window = summary.mp_lattice_window;
  const applied = Array.isArray(window?.applied_to) ? window.applied_to : [];
  if (applied.length) {
    const range = Array.isArray(window.range) && window.range.length === 2 && window.range.every(finite)
      ? window.range.map(Number) : null;
    // Ranges are relative fractions (0.05 = 5 %); accept values already given in percent.
    const percent = range ? range.map(value => (Math.abs(range[1]) <= 1 ? value * 100 : value)) : null;
    const span = percent ? ` (${fixed(percent[0], 1)} %…${fixed(percent[1], 1)} %)` : '';
    tags.push({
      key: 'mp_window',
      color: 'default',
      text: `Widened lattice window for ${plural(applied.length, 'computed structure')}${span}`,
      tooltip: applied.join('\n'),
    });
  }

  // Run-time controls: pre-filter, screening time-outs, references skipped at the time limit.
  const prefilter = summary.prefilter;
  const excludedCount = Number(prefilter?.excluded);
  if (prefilter?.applied && Number.isFinite(excludedCount) && excludedCount > 0) {
    const items = Array.isArray(prefilter.excluded_candidates) ? prefilter.excluded_candidates : [];
    const lines = items.slice(0, 30).map(item => `${item.file}${finite(item.score) ? ` (${Math.round(Number(item.score) * 100)} %)` : ''}`);
    tags.push({
      key: 'prefilter',
      color: 'geekblue',
      text: `${plural(excludedCount, 'CIF')} skipped by pre-filter`,
      tooltip: ['Strongest calculated peaks not found in the pattern.', ...lines].join('\n') + (items.length > 30 ? '\n…' : ''),
    });
  }
  const screening = summary.screening;
  const timedOut = Array.isArray(screening?.timed_out_candidates) ? screening.timed_out_candidates : [];
  if (timedOut.length) {
    tags.push({
      key: 'screening_timeout',
      color: 'orange',
      text: `${plural(timedOut.length, 'reference')} timed out in screening`,
      tooltip: timedOut
        .map(item => `${item.file} (${item.weight ?? 'unknown weight'}, limit ${item.timeout_s} s)`)
        .join('\n'),
    });
  }
  const notScreened = Number(screening?.not_screened_deadline);
  if (Number.isFinite(notScreened) && notScreened > 0) {
    const names = Array.isArray(screening.not_screened_candidates) ? screening.not_screened_candidates : [];
    tags.push({
      key: 'not_screened',
      color: 'red',
      text: `${plural(notScreened, 'reference')} not screened (time limit)`,
      tooltip: names.slice(0, 30).join('\n') + (names.length > 30 ? '\n…' : ''),
    });
  }
  return tags;
}

/** Reasons list for a tooltip: overall or phase confidence object. */
export function reasonsText(confidenceItem) {
  const reasons = Array.isArray(confidenceItem?.reasons) ? confidenceItem.reasons : [];
  return reasons.map(reasonText).filter(Boolean).map(text => preciseRwp(text, confidenceItem?.evidence));
}

const fixed2 = value => Number(value).toFixed(2);

/**
 * "(Rwp 2.65 % vs 2.64 %)", the page's Rwp format, from the server's sentence (an older server wrote
 * one decimal and no space: "(Rwp 2.6% vs 2.6%)"), with the two decimals of the tables from the
 * evidence it was made from (`alternative` / `structure_model_alternative`: the other fit's `rwp`
 * and `delta_rwp` = its Rwp minus this fit's).
 */
export function preciseRwp(text, evidence) {
  const value = String(text ?? '');
  const other = /without this phase/.test(value) ? evidence?.alternative
    : /different (structure model|polymorph)/.test(value) ? evidence?.structure_model_alternative : null;
  const rwp = Number(other?.rwp);
  const delta = Number(other?.delta_rwp);
  if (!Number.isFinite(rwp) || !Number.isFinite(delta)) return value;
  return value.replace(/\(Rwp [\d.]+ ?% vs [\d.]+ ?%\)/, `(Rwp ${fixed2(rwp)} % vs ${fixed2(rwp - delta)} %)`);
}

export const EXPORT_FORMATS = [
  { key: 'profex', label: 'Profex / BGMN (.sav + .str)' },
  { key: 'topas', label: 'TOPAS (.inp starting model)' },
  { key: 'gsas2', label: 'GSAS-II (CIF + data)' },
  { key: 'highscore', label: 'HighScore (CIF + data)' },
];

/**
 * Query string for figure/export downloads. ``undefined`` lets the server pick the adopted
 * result (or the best fit); ``'best'`` forces the minimum-Rwp fit; an integer picks a candidate.
 */
export function selectionQuery(selection) {
  if (selection === 'best' || selection === null) return '?best=true';
  if (typeof selection === 'string' && /^version:[1-9]\d{0,5}$/.test(selection)) return `?sel=${selection}`;
  return Number.isInteger(selection) && selection >= 0 ? `?idx=${selection}` : '';
}

/** Body fields matching `selectionQuery(selection)` for JSON POST figure endpoints. */
export function selectionParams(selection) {
  if (selection === 'best' || selection === null) return { best: true };
  if (typeof selection === 'string' && /^version:[1-9]\d{0,5}$/.test(selection)) return { sel: selection };
  return Number.isInteger(selection) && selection >= 0 ? { idx: selection } : {};
}

/** `query` plus the option that writes Miller indices on the figure. */
export const withHkl = (query, hkl) => (hkl ? `${query}${query ? '&' : '?'}hkl=true` : query);

/** Journal-style figure file: `widthMm` 170 (double column, the server's default) or 85 (single);
 *  `style` the identification figure's look (`figureStyle` of figureExport.mjs). */
export const figureHref = (api, taskId, format, selection, hkl = false, widthMm = 170, style = null) => {
  const extra = [...(widthMm === 170 ? [] : [['width_mm', widthMm]]), ...(style ? figureStylePairs(style) : [])]
    .map(([name, value]) => `${name}=${value}`).join('&');
  const query = withHkl(selectionQuery(selection), hkl);
  return `${api}/task/${taskId}/figure.${format}${query}${extra ? `${query ? '&' : '?'}${extra}` : ''}`;
};

/** The figure files of the Download menus: each format at double- and single-column width. */
export const FIGURE_FILES = ['png', 'svg', 'pdf'].flatMap(format => [170, 85].map(widthMm => ({
  key: `figure:${format}:${widthMm}`, format, widthMm,
  label: `${format === 'png' ? 'PNG, 600 dpi' : format.toUpperCase()}, ${widthMm} mm (${widthMm === 170 ? 'double' : 'single'} column)`,
})));

export const exportHref = (api, taskId, format, selection) =>
  `${api}/task/${taskId}/export/${format}${selectionQuery(selection)}`;

/** Pattern data downloads (`pattern.xy` / `pattern.csv`); they take the selection as `sel`. */
export const PATTERN_FILES = [
  { key: 'measured', label: 'Measured pattern (.xy)', path: 'pattern.xy?kind=measured' },
  { key: 'bgsub', label: 'Background-subtracted (.xy)', path: 'pattern.xy?kind=background_subtracted' },
  { key: 'fit', label: 'Fit curves (CSV)', path: 'pattern.csv' },
];

/** Smoothing windows (points) offered for the displayed observed pattern; 0 = off. */
export const SMOOTH_WINDOWS = [0, 5, 7, 9, 11, 15, 21, 25];

/** Query of a display treatment `{kalpha2, smooth}` (`kalpha2=1&smooth=11`); '' when none is on. */
export function treatmentQuery(display) {
  const parts = [];
  if (display?.kalpha2) parts.push('kalpha2=1');
  if (display?.smooth) parts.push(`smooth=${display.smooth}`);
  return parts.join('&');
}

/** Legend name of the treated observed trace: "Observed (Kα2 stripped, smoothed)". */
export function treatedObservedName(display) {
  const parts = [display?.kalpha2 ? 'Kα2 stripped' : null, display?.smooth ? 'smoothed' : null].filter(Boolean);
  return parts.length ? `Observed (${parts.join(', ')})` : 'Observed';
}

/** `PATTERN_FILES` plus the measured pattern as displayed when a display treatment is on. */
export function patternFiles(display) {
  const query = treatmentQuery(display);
  return query ? [...PATTERN_FILES, { key: 'treated', label: 'Measured pattern as displayed (.xy)', path: `pattern.xy?kind=measured&${query}` }]
    : PATTERN_FILES;
}

export function patternHref(api, taskId, path, selection) {
  const sel = selection === 'best' || selection === null ? 'best'
    : (Number.isInteger(selection) && selection >= 0) || /^version:[1-9]\d{0,5}$/.test(String(selection)) ? String(selection) : null;
  const query = sel ? `sel=${encodeURIComponent(sel)}` : '';
  return `${api}/task/${taskId}/${path}${query ? (path.includes('?') ? '&' : '?') + query : ''}`;
}

const OVERALL_LABEL = { high: 'High confidence', check: 'Check recommended', expert: 'Expert review recommended' };
export const overallLabel = level => OVERALL_LABEL[level] || null;
// Short form for table cells; the full label goes in the tooltip.
const OVERALL_SHORT = { high: 'High', check: 'Check', expert: 'Expert review' };
export const overallShortLabel = level => OVERALL_SHORT[level] || null;

// --- unexplained (missing) peaks, classified by size and signal-to-noise ratio ---------------
const classCount = (counts, key) => (finite(counts?.[key]) ? Number(counts[key]) : 0);

/** Tag summary of the classified unexplained peaks, or ``null`` for payloads without classes. */
export function unexplainedSummary(diagnostics) {
  const counts = diagnostics?.counts_by_class;
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return null;
  const significant = classCount(counts, 'significant');
  const minor = classCount(counts, 'minor');
  const instrument = classCount(counts, 'instrument');
  const noise = classCount(counts, 'noise');
  const total = finite(counts.total) ? Number(counts.total) : significant + minor + instrument + noise;
  const text = `Unexplained ${[
    `${significant} significant`,
    minor ? `${minor} minor` : null,
    instrument ? `${instrument} instrument` : null,
  ].filter(Boolean).join(', ')}`;
  return { significant, minor, instrument, noise, total, text, color: significant ? 'volcano' : 'default' }; // minor peaks alone do not change the verdict: no warning colour
}

/**
 * Tooltip lines: the `max` largest non-noise peaks (listed by 2θ), then `and N more: see the Peaks tab`
 * when there are more, else a noise summary; ``[]`` for old payloads.
 */
export function unexplainedTooltipLines(diagnostics, { max = 8 } = {}) {
  const summary = unexplainedSummary(diagnostics);
  if (!summary) return [];
  const entries = (Array.isArray(diagnostics.missing_classified) ? diagnostics.missing_classified : [])
    .filter(entry => entry && entry.class !== 'noise' && finite(entry.two_theta));
  const more = Math.max(0, entries.length - max);
  const lines = [...entries]
    .sort((a, b) => (Number(b.rel_height) || 0) - (Number(a.rel_height) || 0))
    .slice(0, max)
    .sort((a, b) => Number(a.two_theta) - Number(b.two_theta))
    .map(entry => {
      let line = `${fixed(entry.two_theta, 2)}°, ${fixed(Number(entry.rel_height) * 100, 1)} %, S/N ${fixed(entry.snr, 1)}, ${entry.class}`;
      const hint = entry.hint;
      if (hint && hint.formula) {
        // "trace" only for minor peaks: a significant peak is not a trace amount
        line += `, consistent with ${entry.class === 'minor' ? 'trace ' : ''}${hint.formula}${hint.spacegroup_symbol ? ` (${formatSpaceGroup(hint.spacegroup_symbol)})` : ''}`;
      }
      const attribution = entry.attribution;
      if (attribution && finite(attribution.parent_two_theta)) {
        line += `, ${attribution.type === 'kbeta' ? 'Kβ' : 'W Lα1'} line of ${fixed(attribution.parent_two_theta, 2)}°`;
      }
      return line;
    });
  if (more) lines.push(`and ${more} more: see the Peaks tab`);
  else if (summary.noise > 0) lines.push(`${summary.noise} weak feature${summary.noise === 1 ? '' : 's'} within noise`);
  return lines;
}

/** Candidate-table cell for the "Missing" column: classified counts, or the legacy count. */
export function missingCell(diagnostics) {
  const summary = unexplainedSummary(diagnostics);
  if (summary) {
    return {
      text: `${summary.significant}${summary.minor ? ` (+${summary.minor} minor)` : ''}`,
      sortValue: summary.significant * 1000 + summary.minor,
    };
  }
  const missing = diagnostics?.counts?.missing;
  const known = finite(missing);
  return { text: String(known ? missing : '—'), sortValue: (known ? Number(missing) : Infinity) * 1000 };
}
