import React from 'react';
import { runAfterSuccess } from './submitHelpers.mjs';
import { stateLabel } from './resultsList.mjs';
import { Alert, Button, Checkbox, Form, Input, InputNumber, message, Modal, Progress, Radio, Select, Space, Tag, Tooltip } from 'antd';
import { QuestionCircleOutlined, UploadOutlined } from '@ant-design/icons';
import { API } from './QuickRefineProgress';
import { HelpButton } from './ConfidenceViews';
import { errorText } from './exportTable';
import UploadButton from './UploadButton';
import useOpenFocus from './useOpenFocus';
import { SpaceGroupSymbol } from './ChemicalFormula';

const STANDARD_OPTIONS = [
  { value: 'LaB6', label: <>LaB<sub>6</sub> (<SpaceGroupSymbol symbol="Pm-3m" />)</> },
  { value: 'Si', label: <>Si (<SpaceGroupSymbol symbol="Fd-3m" />)</> },
  { value: 'Al2O3', label: <>Al<sub>2</sub>O<sub>3</sub> corundum</> },
];
export const DEFAULT_CONTROLS = { lattice: 'inherit', lattice_percent: 2, orientation: 'inherit', peak_width: 'inherit' };
// "Keep": the settings saved with the task or fit, else the defaults of src/dara/refinement_controls.py
// (lattice refined within bounds, spherical harmonics order 4, K1, K2 and B1 refined).

export function RefinementControlsEditor({ value = DEFAULT_CONTROLS, onChange, bare = false }) {
  const update = patch => onChange({ ...value, ...patch });
  // ``bare``: no frame, selects fill a responsive grid (used inside a card of the submit form).
  const width = fallback => (bare ? '100%' : fallback);
  const Fields = bare ? 'div' : Space;
  const fieldsProps = bare ? { className: 'dara-field-row' } : { wrap: true, align: 'start' };
  // A new analysis (the submit form) has no saved setting yet: name what each default does in plain words.
  const keepLattice = bare ? 'Default (refine within limits)' : 'Keep the saved setting';
  const keepOrientation = bare ? 'Default (harmonics, order 4)' : 'Keep the saved setting';
  const keepPeakWidth = bare ? 'Default (refine size and strain)' : 'Keep the saved setting';
  return <section aria-label="Final refinement controls" style={bare ? undefined : { padding: 12, border: '1px solid var(--dara-border)', borderRadius: 'var(--dara-radius)', marginBottom: 16 }}>
    {bare ? <div className="dara-subhead">Final refinement controls</div> : <h4>Final refinement controls</h4>}
    <Fields {...fieldsProps}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>Lattice tolerance</span>
        <Select aria-label="Lattice tolerance" value={value.lattice} style={{ width: width(200) }} onChange={lattice => update({ lattice })}
          options={[{value:'inherit',label:keepLattice}, {value:'fixed',label:'Fixed to reference CIF'}, {value:'refine',label:'Refine within bounds'}]} />
      </label>
      {value.lattice === 'refine' ? (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>Allowed lattice change (±%)</span>
          <InputNumber aria-label="Allowed lattice change (±%)" min={0.01} max={10} step={0.5} value={value.lattice_percent} onChange={lattice_percent => update({ lattice_percent })} style={bare ? { width: '100%' } : undefined} />
        </label>
      ) : null}
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>Preferred orientation</span>
        <Select aria-label="Preferred orientation" value={value.orientation} style={{ width: width(220) }} onChange={orientation => update({ orientation })}
          options={[{value:'inherit',label:keepOrientation}, {value:'isotropic',label:'None (random powder)'}, {value:'SPHAR2',label:'Spherical harmonics, order 2'}, {value:'SPHAR4',label:'Spherical harmonics, order 4'}]} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>Peak broadening</span>
        <Select aria-label="Peak broadening" value={value.peak_width} style={{ width: width(220) }} onChange={peak_width => update({ peak_width })}
          options={[{value:'inherit',label:keepPeakWidth}, {value:'refine',label:'Refine size and strain'}, {value:'instrument_only',label:'Instrument only'}]} />
      </label>
    </Fields>
  </section>;
}

// The stage can hold a raw job state (e.g. FIZZLED) when no progress file was written; never show the code.
const STAGE_DISPLAY = { 'Final candidate refinement': 'Final fit refinement' };
const stageText = data => {
  if (data.status === 'READY') return 'Waiting in queue';
  const stage = stateLabel(data.stage);
  return stage === stateLabel(data.status) ? '' : (STAGE_DISPLAY[stage] || stage);
};
const etaText = seconds => (seconds < 60 ? ', <1 min remaining' : `, ~${Math.round(seconds / 60)} min remaining`);
// What each counted stage of the worker (report_progress) counts; another stage counts steps.
const COUNTED = {
  'Screening reference phases': ['reference', 'references', 'screened'],
  'Final candidate refinement': ['fit', 'fits', 'refined'],
  'Checking listed phases': ['listed phase', 'listed phases', 'checked'],
  'Refining user-selected phases': ['refinement', 'refinements', 'finished'],
};
const counted = data => {
  const [one, many, verb] = COUNTED[data.stage] || ['step', 'steps', 'done'];
  return { noun: data.total === 1 ? one : many, verb };
};

export function TaskProgress({ taskId, onStatusChange, queuePosition = null }) {
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let active = true; let timer;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const response = await fetch(`${API}/task/${taskId}/progress`, { signal: controller.signal });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'DARA could not read the progress of this analysis. Reload the page if this stays.');
        if (!active) return;
        setData(body); setError(''); onStatusChange?.(body.status);
        // Queued: checked every second, so the start shows without a long wait.
        if (['READY','RUNNING','CANCELLING'].includes(body.status)) timer = setTimeout(poll, body.status === 'READY' ? 1000 : 3000);
      } catch (e) {
        if (active) {
          setError(e instanceof TypeError ? 'The DARA server did not answer. Check that the app is still running; progress updates resume by themselves.' : e.message);
          timer = setTimeout(poll, 5000);
        }
      }
    };
    poll(); return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [taskId, onStatusChange]);
  // A queued task has not started: it is taken off the queue, nothing is computed or lost.
  const queued = data?.status === 'READY';
  const cancel = () => Modal.confirm({ title: queued ? 'Remove from queue?' : 'Stop analysis?',
    content: queued ? 'Task will be marked cancelled and can be rerun.'
      : 'Terminates active run. Completed fit checkpoints remain downloadable.',
    okText: queued ? 'Remove from queue' : 'Stop analysis', cancelText: 'Cancel', okButtonProps: { danger: true }, autoFocusButton: 'cancel', async onOk() {
      setBusy(true);
      try {
        const response = await fetch(`${API}/task/${taskId}/cancel`, { method: 'POST' });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'The analysis could not be stopped. Try again.');
        setData(previous => ({...previous, status: body.status})); onStatusChange?.(body.status);
      } catch (e) { message.error(errorText(e)); }
      finally { setBusy(false); }
    }});
  // A failed update keeps the last progress on screen, with the reason under it.
  const warning = error ? <Alert type="warning" showIcon message={error} style={data ? { marginTop: 8 } : undefined} /> : null;
  if (!data) return warning;
  if (data.status === 'COMPLETED') return null;
  // A failed task: the failure panel says what happened; its last stage is stale. Only saved checkpoints are offered.
  // A cancelled task with nothing done: the status row below says it; a card would only repeat it.
  if (data.status === 'CANCELLED' && !(data.total > 0) && !(data.completed_candidates > 0)) return null;
  if (data.status === 'FIZZLED') {
    return data.completed_candidates > 0 ? <p><Button href={`${API}/task/${taskId}/checkpoints`} download>Download completed fits ({data.completed_candidates})</Button></p> : null;
  }
  return <section aria-label="Analysis progress" className="dara-panel" style={{ padding: 16, border: '1px solid var(--dara-border)', borderRadius: 'var(--dara-radius)', marginBottom: 16 }}>
    <Space wrap><Tag>{stateLabel(data.status)}</Tag>{stageText(data) ? <strong>{stageText(data)}</strong> : null}
      {queued && Number.isFinite(Number(queuePosition)) && queuePosition > 0 ? <span>{`Queue position ${queuePosition}`}</span> : null}
      {['READY','RUNNING','CANCELLING'].includes(data.status) ? <Button danger loading={busy} disabled={data.status === 'CANCELLING'} onClick={cancel}>{data.status === 'CANCELLING' ? 'Stopping…' : queued ? 'Remove from queue' : 'Stop analysis'}</Button> : null}
      {data.completed_candidates > 0 ? <Button href={`${API}/task/${taskId}/checkpoints`} download>Download completed fits ({data.completed_candidates})</Button> : null}
    </Space>
    {data.total > 0 && ['FIZZLED','CANCELLED'].includes(data.status) ? <p>{`${data.status === 'CANCELLED' ? 'Cancelled' : 'Failed'} after ${data.completed} of ${data.total} ${counted(data).noun}.`}</p> : null}
    {data.total > 0 && !['FIZZLED','CANCELLED'].includes(data.status) ? <><Progress percent={Math.round(100 * data.completed / data.total)} status={data.status === 'RUNNING' ? 'active' : 'normal'} showInfo={false} /><p>{`${data.completed} / ${data.total} ${counted(data).noun} ${counted(data).verb}`}{data.status === 'RUNNING' && Number.isFinite(data.eta_s) ? etaText(data.eta_s) : ''}.</p></> : null}
    {warning}
  </section>;
}

const SETUP_DEFAULTS = { verified:false, radiation:'Cu', radius:240, focus_length:12, focus_width:0.04, divergence:'fixed', divergence_angle:0.5,
  irradiated_length:10, divergence_distance:170, soller_primary:2.5, soller_secondary:2.5, bruker_soller:false, sample_diameter:25,
  detector:'linear', detector_length:14.4, strip_width:0.075, detector_height:16, monochromator:'none' };

const mm = { addonAfter:'mm' }, deg = { addonAfter:'°' };
function Num({ name, label, unit, required = true, help }) {
  return <Form.Item name={name} label={label} help={help} rules={required ? [{required:true, message:`${label} required.`}] : []} style={{marginBottom:12}}>
    <InputNumber min={0} style={{width:'100%'}} {...unit} /></Form.Item>;
}
const SECTION = { gridColumn:'1 / -1', margin:'4px 0 8px', fontWeight:600, borderBottom:'1px solid var(--dara-border)' };

// Bragg-Brentano setup in datasheet units; the server writes the BGMN device file from these values.
function InstrumentSetupFields({ form }) {
  const divergence = Form.useWatch('divergence', form);
  const detector = Form.useWatch('detector', form);
  return <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(180px, 1fr))', columnGap:16}}>
    <div style={SECTION}>Goniometer and tube</div>
    <Num name="radius" label="Goniometer radius" unit={mm} />
    <Num name="focus_length" label="Tube focus length" unit={mm} />
    <Num name="focus_width" label="Focus width (optical)" unit={mm} help="Line focus: 1/10 of nominal" />
    <div style={SECTION}>Incident beam</div>
    <Form.Item name="divergence" label="Divergence slit" style={{marginBottom:12}}>
      <Select options={[{label:'Fixed', value:'fixed'}, {label:'Automatic', value:'automatic'}]} /></Form.Item>
    {divergence === 'automatic'
      ? <Num name="irradiated_length" label="Irradiated length" unit={mm} />
      : <Num name="divergence_angle" label="Opening angle" unit={deg} />}
    <Num name="divergence_distance" label="Slit to sample" unit={mm} />
    <Num name="soller_primary" label="Primary Soller" unit={deg} />
    <Num name="beam_mask" label="Beam mask" unit={mm} required={false} />
    <Num name="beam_mask_distance" label="Mask to sample" unit={mm} required={false} />
    <div style={SECTION}>Sample and diffracted beam</div>
    <Num name="sample_diameter" label="Sample diameter" unit={mm} />
    <Num name="soller_secondary" label="Secondary Soller" unit={deg} />
    <Form.Item name="bruker_soller" valuePropName="checked" style={{marginBottom:12, alignSelf:'end'}}><Checkbox>Bruker Soller slits</Checkbox></Form.Item>
    <Num name="antiscatter_width" label="Anti-scatter slit" unit={mm} required={false} />
    <Num name="antiscatter_distance" label="Anti-scatter to sample" unit={mm} required={false} />
    <Form.Item name="monochromator" label="Monochromator" style={{marginBottom:12}}>
      <Select options={[{label:'None (filter)', value:'none'}, {label:'Graphite, secondary', value:'graphite'}]} /></Form.Item>
    <div style={SECTION}>Detector</div>
    <Form.Item name="detector" label="Type" style={{marginBottom:12}}>
      <Select options={[{label:'1D strip', value:'linear'}, {label:'Point', value:'point'}]} /></Form.Item>
    {detector === 'point' ? null : <Num name="detector_length" label="Active length" unit={mm} />}
    <Num name="strip_width" label={detector === 'point' ? 'Receiving slit' : 'Strip width'} unit={mm} />
    <Num name="detector_height" label="Axial height" unit={mm} required={false} />
  </div>;
}

const PATTERN_FILES = '.xy,.xye,.xrdml,.raw,.rasx,.txt,.scn,.ras,.brml,.csv,.dat,.asc'; // as the Submit form

/** One file picked with UploadButton (English labels, like the rest of the app), not sent until submit. */
function FilePick({ file, onChange, accept, srSuffix }) {
  return <UploadButton accept={accept} maxCount={1} fileList={file ? [file] : []}
    beforeUpload={picked => { onChange(picked); return false; }} onRemove={() => { onChange(null); }}
    icon={<UploadOutlined aria-hidden="true" />} srSuffix={srSuffix}>Select file</UploadButton>;
}

// Fits DetW of a profile with a device file (.sav) to a measured standard; saves a new profile.
// The job lives on the server (about 40 min): opening the dialog re-attaches to a running one, and a
// failed status request is retried instead of dropping the job.
export function CalibrateProfile({ profile, enabled, wavelength = 'Cu', onCalibrated, size = 'small' }) {
  const [open, setOpen] = React.useState(false);
  const standardField = React.useRef(null);
  useOpenFocus(open, standardField); // the dialog opens on its first field (none while a calibration runs)
  const [standard, setStandard] = React.useState('LaB6');
  const [radiation, setRadiation] = React.useState(wavelength);
  const [file, setFile] = React.useState(null);
  const [job, setJob] = React.useState(null);
  const [error, setError] = React.useState('');
  const [statusError, setStatusError] = React.useState(''); // a status request failed; polling goes on
  const [starting, setStarting] = React.useState(false); // the standard is uploading: a second click starts nothing
  const [tick, setTick] = React.useState(0);
  const running = job?.status === 'running';
  const done = React.useRef(onCalibrated);
  done.current = onCalibrated;  // the parent passes a new function on every render
  // On mount and on opening: a calibration started earlier (another tab, before a reload) is shown again.
  React.useEffect(() => {
    if (job) return undefined;
    if (open) setRadiation(wavelength); // the setup's radiation at opening, not at page load
    let active = true;
    fetch(`${API}/instrument-profiles/calibrate`)
      .then(response => (response.ok ? response.json() : null))
      .then(body => {
        const current = body?.running ? (body.jobs || []).find(item => item.id === body.running) : null;
        if (active && current) setJob(current);
      })
      .catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  React.useEffect(() => {
    if (!running) return undefined;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`${API}/instrument-profiles/calibrate/${job.id}`);
        const body = await response.json().catch(() => ({}));
        if (response.status === 404) {
          setJob(null);
          setError('Calibration job lost (server restarted). Start again.');
          return;
        }
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'DARA could not read the calibration status.');
        setStatusError('');
        setJob(body);
        if (body.status === 'done') done.current(body.result, body.fwhm_curve);
      } catch (e) {
        setStatusError(e instanceof TypeError ? 'The DARA server did not answer. Check that the app is still running; the status updates resume by themselves.' : e.message);
        setTick(value => value + 1);
      }
    }, 5000);
    return () => clearTimeout(timer);
  }, [job, running, tick]);
  const start = async () => {
    if (!file) { message.error('Standard pattern file required.'); return; }
    const data = new FormData();
    data.append('profile', profile); data.append('standard', standard); data.append('wavelength', radiation); data.append('pattern_file', file);
    setError('');
    setStarting(true);
    try {
      const response = await fetch(`${API}/instrument-profiles/calibrate`, { method: 'POST', body: data });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'The calibration did not start. Check the standard pattern file, then try again.');
      setJob(body);
    } catch (e) { setError(errorText(e)); }
    finally { setStarting(false); }
  };
  const result = job?.status === 'done' ? job.result : null;
  const fit = result?.calibration;
  const button = <Button size={size} disabled={!enabled && !job} onClick={() => setOpen(true)}>{running ? 'Calibrating…' : 'Calibrate profile…'}</Button>;
  return <>{enabled || job ? button : <Tooltip title="Calibration needs a laboratory Bragg-Brentano profile."><span>{button}</span></Tooltip>}
    <Modal title={<>Calibrate instrument profile <HelpButton label="How the calibration works" text={`Refines detector width and axial Soller slits of "${profile}" against a line-profile standard.`} icon={<QuestionCircleOutlined aria-hidden="true" />} /></>} open={open} width={560} centered onCancel={() => setOpen(false)}
      onOk={result || job?.status === 'failed' ? () => { setJob(null); setOpen(false); } : start}
      okText={result || job?.status === 'failed' ? 'Close' : 'Start calibration'} okButtonProps={{ disabled: running }} confirmLoading={starting} cancelButtonProps={{ style: running || result ? { display: 'none' } : undefined }}>
      {!job ? <p>Calibrates <strong>{profile}</strong> and saves a new calibrated profile; original is unchanged.</p> : null}
      {!job ? <Space wrap align="start">
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>Standard</span>
          <Select ref={standardField} aria-label="Standard material" value={standard} onChange={setStandard} style={{ width: 175 }}
            options={STANDARD_OPTIONS} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>Radiation</span>
          <Select aria-label="Calibration radiation" value={radiation} onChange={setRadiation} style={{ width: 100 }}
            options={['Cu', 'Co', 'Cr', 'Fe', 'Mo'].map(value => ({ value, label: value }))} />
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>Measured standard pattern</span>
          <FilePick file={file} onChange={setFile} accept={PATTERN_FILES} srSuffix=": standard pattern" />
        </div>
      </Space> : null}
      {running ? <><Progress percent={Math.round(100 * job.completed / job.total)} status="active" />
        <p>{`“${job.profile}” (${job.standard}). Runs in background if closed.`}</p>
        {statusError ? <Alert type="warning" showIcon message={statusError} /> : null}</> : null}
      {job?.status === 'failed' ? <Alert type="error" showIcon message="Calibration failed" description={job.error} /> : null}
      {fit ? <Alert type={fit.passed ? 'success' : 'warning'} showIcon
        message={`${fit.passed ? 'Saved and selected' : 'Saved, not selected'}: ${result.label}`}
        description={<>{(fit.checks || []).length ? <ul style={{ paddingLeft: 18, margin: '0 0 8px' }}>
          {fit.checks.map(check => <li key={check.code}>{check.message}</li>)}</ul> : null}
          DetW {fit.detw_start} → {fit.detw} mm{fit.soller_factor != null ? `, Soller ×${Number(fit.soller_factor).toFixed(2)}` : ''}, Rwp {fit.rwp_start.toFixed(2)} → {fit.rwp.toFixed(2)} %<br />
          Apparent crystallite size: {fit.apparent_size_nm ? `${Math.round(fit.apparent_size_nm)} nm` : 'not determined'}<br />
          {job.fwhm_curve ? (job.fwhm_curve.usable
            ? `Instrument FWHM curve saved (${job.fwhm_curve.peak_count} peaks, RMS ${Number(job.fwhm_curve.rms_deg).toFixed(4)}°).`
            : `Instrument FWHM curve not saved: ${job.fwhm_curve.reason}.`) : null}</>} /> : null}
      {error ? <Alert type="error" showIcon message={error} /> : null}
    </Modal></>;
}

export function InstrumentManager({ onRegistered, buttonLabel = 'Register instrument profile', buttonSize = 'small' }) {
  const [open, setOpen] = React.useState(false);
  const [form] = Form.useForm();
  const [files, setFiles] = React.useState({});
  const [busy, setBusy] = React.useState(false);
  // 'build': BGMN compiles a profile from the instrument's datasheet values; 'upload': a ready .geq.
  const [mode, setMode] = React.useState('build');
  const verifiedChecked = Form.useWatch('verified', form);
  const submit = async () => {
    try {
      const values = await form.validateFields();
      let response;
      if (mode === 'build') {
        setBusy(true);
        const { verified, verified_by, geometry, ...setup } = values;
        response = await fetch(`${API}/instrument-profiles/build`, {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(setup)});
      } else {
        if (!files.geq) throw new Error('GEQ file required.');
        const data = new FormData();
        Object.entries(values).forEach(([key,value]) => data.append(key, value ?? ''));
        Object.entries(files).forEach(([key,value]) => { if (value) data.append(key, value); });
        setBusy(true);
        response = await fetch(`${API}/instrument-profiles`, {method:'POST',body:data});
      }
      const result = await response.json().catch(() => ({})); // a server error page is text, not JSON
      if (response.status === 409 && typeof result.detail === 'string') {
        // The name is taken: said at the name field, which takes the focus (the dialog stays open).
        form.setFields([{ name: 'label', errors: [result.detail] }]);
        form.getFieldInstance('label')?.focus?.();
        return;
      }
      if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Invalid or missing profile fields.');
      // The profile is already registered on the server; UI follow-up problems must not look like a failed registration.
      runAfterSuccess([
        () => onRegistered(result), () => setOpen(false), () => form.resetFields(), () => setFiles({}),
        () => message.success('Profile registered and selected.'),
      ]);
    } catch (e) { if (e.message) message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return <><Button size={buttonSize} onClick={() => setOpen(true)}>{buttonLabel}</Button>
    {/* While the profile compiles the dialog cannot be dismissed (cross, Cancel, mask, Escape): the result comes back to it. */}
    <Modal title="Register instrument profile" open={open} width={640} centered bodyStyle={{ maxHeight: 'calc(100vh - 180px)', overflowY: 'auto' }} onCancel={() => !busy && setOpen(false)} onOk={submit}
      closable={!busy} maskClosable={!busy} keyboard={!busy} cancelButtonProps={{ disabled: busy }}
      okText={mode === 'build' ? (busy ? 'Compiling…' : 'Build profile') : 'Register'} confirmLoading={busy} destroyOnClose>
      <Radio.Group value={mode} onChange={e => setMode(e.target.value)} optionType="button" disabled={busy} style={{marginBottom:16}}
        options={[{label:'Instrument setup', value:'build'}, {label:'Upload GEQ file', value:'upload'}]} />
      {!(mode === 'upload' && verifiedChecked) ? (
        <Alert showIcon type="warning" message="Unverified instrument profile" style={{marginBottom:16}}
          description={mode === 'build'
            ? 'Generated from datasheet geometry; calibrate against a standard (Si, LaB₆) before size/strain analysis.'
            : 'Supply a BGMN .geq (and matching .ger) built for the actual optics and detector.'} />
      ) : null}
      <Form form={form} layout="vertical" initialValues={SETUP_DEFAULTS}>
        <Form.Item name="label" label="Instrument / profile name" rules={[{required:true, message:'Name required.'}]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="radiation" label="Radiation (e.g. Cu Kα)" rules={[{required:true, message:'Radiation required.'}]}><Input maxLength={60} /></Form.Item>
        {mode === 'build' ? <InstrumentSetupFields form={form} /> : <>
          <Form.Item name="geometry" label="Geometry, slits and detector" rules={[{required:true, message:'Geometry required.'}]}><Input maxLength={250} /></Form.Item>
          <Form.Item label="Compiled GEQ (required)" required>
            <FilePick file={files.geq} accept=".geq" srSuffix=": GEQ profile" onChange={geq => setFiles(previous => ({ ...previous, geq }))} /></Form.Item>
          <Form.Item label="Matching GER (optional)">
            <FilePick file={files.ger} accept=".ger" srSuffix=": GER profile" onChange={ger => setFiles(previous => ({ ...previous, ger }))} /></Form.Item>
          <Form.Item name="verified" valuePropName="checked"><Checkbox>Verified against standard</Checkbox></Form.Item>
          <Form.Item name="verified_by" label="Verified by"><Input maxLength={120} /></Form.Item>
        </>}
        <Form.Item name="notes" label={mode === 'build' ? 'Notes' : 'Standard, calibration date, validated 2θ range and notes'}><Input.TextArea rows={2} maxLength={2000} /></Form.Item>
      </Form>
    </Modal></>;
}
