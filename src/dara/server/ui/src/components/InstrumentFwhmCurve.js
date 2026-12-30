import React from 'react';
import Loadable from 'react-loadable';
import { Alert, Button, Modal, Popconfirm, Select, Spin, Typography } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { API } from './QuickRefineProgress';
import { cagliotiLine, curveRangeText, curveText } from './instrumentCurve.mjs';
import UploadButton from './UploadButton';
import { failureText } from './versions.mjs';
import { SpaceGroupSymbol } from './ChemicalFormula';

const { Text } = Typography;
const Plot = Loadable({ loader: () => import('./RefinementPlotly'), loading: () => <Spin /> });

const STANDARDS = [
  { value: 'LaB6', label: <>LaB<sub>6</sub> (<SpaceGroupSymbol symbol="Pm-3m" />)</> },
  { value: 'Si', label: <>Si (<SpaceGroupSymbol symbol="Fd-3m" />)</> },
  { value: 'Al2O3', label: <>Al<sub>2</sub>O<sub>3</sub> corundum</> },
];
const RADIATIONS = ['Cu', 'Co', 'Cr', 'Fe', 'Mo'];
const PATTERN_FILES = '.xy,.xye,.xrdml,.raw,.rasx,.txt,.scn,.ras,.brml,.csv,.dat,.asc';
const curveUrl = profile => `${API}/instrument-profiles/${encodeURIComponent(profile)}/fwhm-curve`;
const detail = async (response, fallback) => {
  try { const body = await response.json(); return typeof body.detail === 'string' ? body.detail : fallback; } catch (e) { return fallback; }
};
const esdText = (value, esd) => (value == null ? '—'
  : `${Number(value).toPrecision(4).replace(/^-/, '−')}${esd != null ? ` ± ${Number(esd).toPrecision(2)}` : ''}`);

/** Fitted FWHM of the standard's peaks (with e.s.d.) and the Caglioti line through them. */
function CurvePlot({ curve }) {
  const peaks = curve.peaks || [];
  const data = [{ x: peaks.map(peak => peak.two_theta), y: peaks.map(peak => peak.fwhm_deg), type: 'scatter', mode: 'markers', name: 'Fitted peaks',
    error_y: { type: 'data', array: peaks.map(peak => peak.fwhm_esd_deg), visible: true, thickness: 1, width: 3, color: '#3f6c8f' },
    marker: { size: 7, color: '#3f6c8f' }, hovertemplate: '2θ %{x:.3f}°<br>FWHM %{y:.4f}°<extra></extra>' }];
  if (curve.u != null && curve.two_theta_min != null) {
    const line = cagliotiLine(curve);
    data.push({ x: line.x, y: line.y, type: 'scatter', mode: 'lines', name: 'Caglioti curve', line: { color: '#4a504c', width: 1.5 },
      hovertemplate: '2θ %{x:.1f}°<br>FWHM %{y:.4f}°<extra>Caglioti</extra>' });
  }
  const layout = { height: 230, margin: { l: 64, r: 12, t: 8, b: 40 }, showlegend: false,
    xaxis: { title: { text: '2θ (°)' }, zeroline: false }, yaxis: { title: { text: 'FWHM (°)', standoff: 8 }, automargin: true, zeroline: false } };
  return <Plot data={data} layout={layout} config={{ displaylogo: false, responsive: true }} useResizeHandler style={{ width: '100%', height: 230 }} />;
}

/** Result of a measurement or the stored curve: verdict, plot and the fitted numbers. */
function CurveReport({ curve, fresh }) {
  const verdict = curve.usable
    ? <Alert type="success" showIcon style={{ width: '100%' }} message={fresh ? 'Usable: stored for this profile' : `Stored curve: ${curveText(curve)}`}
      description="Applied by default to Scherrer and Williamson–Hall calculations for this profile and radiation." />
    : <Alert type="warning" showIcon style={{ width: '100%' }} message="Unusable curve; not stored" description={curve.reason} />;
  const rows = [
    ['U', esdText(curve.u, curve.u_esd)], ['V', esdText(curve.v, curve.v_esd)], ['W', esdText(curve.w, curve.w_esd)],
    ['Peaks used', curve.peak_count ?? '—'], ['RMS (°)', curve.rms_deg == null ? '—' : Number(curve.rms_deg).toFixed(4)],
    ['Range', curveRangeText(curve) || '—'], ['Standard', [curve.standard, curve.wavelength].filter(Boolean).join(', ')],
    ['Pattern', curve.pattern || '—'], ['Measured on', curve.measured_on || '—'],
  ];
  return <>
    {verdict}
    {(curve.peaks || []).length ? <CurvePlot curve={curve} /> : null}
    <dl className="dara-facts">
      {rows.map(([term, value]) => <React.Fragment key={term}><dt>{term}</dt><dd>{value}</dd></React.Fragment>)}
    </dl>
  </>;
}

/**
 * Instrument FWHM curve of `profile` from a measured line-broadening standard: shows the stored
 * curve, measures a new one (POST, stored when usable) or removes it. `onChange(curve | null)`
 * after a curve was stored or removed.
 */
export function FwhmCurveDialog({ profile, profileLabel = profile, open, onClose, onChange, wavelength = 'Cu' }) {
  const [stored, setStored] = React.useState(undefined); // undefined: loading, null: none
  const [result, setResult] = React.useState(null);
  const [measuring, setMeasuring] = React.useState(false);
  const [standard, setStandard] = React.useState('LaB6');
  const [radiation, setRadiation] = React.useState(RADIATIONS.includes(wavelength) ? wavelength : 'Cu');
  const [file, setFile] = React.useState(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (!open || !profile) return undefined;
    let current = true;
    setRadiation(RADIATIONS.includes(wavelength) ? wavelength : 'Cu');
    setStored(undefined); setResult(null); setMeasuring(false); setFile(null); setError('');
    fetch(curveUrl(profile))
      .then(async response => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(await detail(response, 'AUTRIX could not read the stored curve. Close this dialog and open it again.'));
        return response.json();
      })
      .then(curve => { if (current) { setStored(curve); setMeasuring(!curve); } })
      .catch(failure => { if (current) { setStored(null); setMeasuring(true); setError(failureText(failure)); } });
    return () => { current = false; };
  }, [open, profile]);
  const measure = async () => {
    if (!file) { setError('Select a standard pattern file.'); return; }
    const data = new FormData();
    data.append('standard', standard); data.append('wavelength', radiation); data.append('pattern_file', file);
    setBusy(true); setError('');
    try {
      const response = await fetch(curveUrl(profile), { method: 'POST', body: data });
      if (!response.ok) throw new Error(await detail(response, 'Invalid standard or pattern file.'));
      const curve = await response.json();
      setResult(curve); setMeasuring(false);
      if (curve.stored) { setStored(curve); onChange?.(curve); }
    } catch (failure) { setError(failureText(failure)); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError('');
    try {
      const response = await fetch(curveUrl(profile), { method: 'DELETE' });
      if (!response.ok) throw new Error(await detail(response, 'The curve was not removed. Try again.'));
      setStored(null); setResult(null); setMeasuring(true); onChange?.(null);
    } catch (failure) { setError(failureText(failure)); } finally { setBusy(false); }
  };
  const shown = result || stored;
  const footer = measuring
    ? [<Button key="cancel" onClick={shown ? () => setMeasuring(false) : onClose}>{shown ? 'Back' : 'Cancel'}</Button>,
      <Button key="measure" type="primary" loading={busy} onClick={measure}>Measure curve</Button>]
    : [stored ? <Popconfirm key="remove" title="Remove FWHM curve for this profile? Sizes will fall back to constant FWHM or uncorrected."
      okText="Remove" okButtonProps={{ danger: true }} onConfirm={remove}><Button danger disabled={busy}>Remove curve</Button></Popconfirm> : null,
    <Button key="again" onClick={() => { setMeasuring(true); setFile(null); setError(''); }}>Measure again…</Button>,
    <Button key="close" type="primary" onClick={onClose}>Close</Button>].filter(Boolean);
  return <Modal title={`Instrument FWHM curve of ${profileLabel}`} open={open} width={600} centered onCancel={onClose} footer={stored === undefined ? null : footer} destroyOnClose>
    <p className="dara-footnote" style={{ marginBottom: 12 }}>
      Fit a Caglioti FWHM(2θ) curve from a line-broadening standard (LaB₆, Si, or Al₂O₃).
    </p>
    {stored === undefined ? <Spin /> : null}
    {measuring ? <div className="dara-toolbar" style={{ alignItems: 'flex-start' }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>Standard</span>
        <Select aria-label="Standard material" value={standard} onChange={setStandard} style={{ width: 175 }} options={STANDARDS} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>Radiation</span>
        <Select aria-label="Radiation of the standard pattern" value={radiation} onChange={setRadiation} style={{ width: 90 }}
          options={RADIATIONS.map(value => ({ value, label: value }))} />
      </label>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>Standard pattern</span>
        <UploadButton accept={PATTERN_FILES} maxCount={1} fileList={file ? [file] : []}
          beforeUpload={picked => { setFile(picked); return false; }} onRemove={() => setFile(null)}
          icon={<UploadOutlined aria-hidden="true" />} srSuffix=": standard pattern">
          Select file
        </UploadButton>
      </div>
    </div> : null}
    {!measuring && shown ? <CurveReport curve={shown} fresh={Boolean(result)} /> : null}
    {result && !result.usable && stored ? <Text type="secondary" className="dara-footnote">{`Stored curve (${curveText(stored)}) unchanged.`}</Text> : null}
    {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 8 }} /> : null}
  </Modal>;
}

/** Button that opens the curve dialog of `profile` (the profile list shows which profiles have a curve). */
export function FwhmCurveButton({ profile, profileLabel, wavelength, onChange, size = 'middle', disabled = false }) {
  const [open, setOpen] = React.useState(false);
  return <>
    <Button size={size} disabled={disabled || !profile} onClick={() => setOpen(true)}>
      FWHM curve…
    </Button>
    <FwhmCurveDialog profile={profile} profileLabel={profileLabel} open={open} onClose={() => setOpen(false)} onChange={onChange} wavelength={wavelength} />
  </>;
}
