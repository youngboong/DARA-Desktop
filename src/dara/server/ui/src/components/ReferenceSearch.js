import React from 'react';
import { Alert, Button, Input, Space, Tag, Tooltip, Typography } from 'antd';
import { UploadOutlined, EyeOutlined } from '@ant-design/icons';
import { API, requestJson } from './QuickRefineProgress';
import ChemicalFormula, { SpaceGroupSymbol } from './ChemicalFormula';
import UploadButton from './UploadButton';
import { failureText, formatSpaceGroup } from './versions.mjs';

const { Text } = Typography;

/** "In this fit" tag, or an "In vN" button that opens that version, instead of an Add button. */
export function ExistingMark({ existing, onOpenVersion }) {
  if (existing.version && onOpenVersion) {
    return <Tooltip title={`Open v${existing.version}`}>
      <Button size="small" type="link" style={{ padding: 0 }} onClick={() => onOpenVersion(existing.version)}>{existing.label}</Button>
    </Tooltip>;
  }
  return <Tag>{existing.label}</Tag>;
}

/**
 * "Add a known phase" in the Add phase drawer: search the reference library, COD, and Materials
 * Project by formula or ID, or upload a CIF to the library; Add refines it into the displayed fit,
 * and Stage collects multiple phases for a single combined refinement.
 */
export default function ReferenceSearch({
  onAdd, busy = false, taskId = null, sel = 'best',
  onPreview = null, previewRef = null, existingOf = null, onOpenVersion = null,
  stagedRefs = [], onStage = null,
}) {
  const [query, setQuery] = React.useState('');
  const [items, setItems] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [adding, setAdding] = React.useState(null);
  const [loadingTicks, setLoadingTicks] = React.useState(null);
  const [ticksCache, setTicksCache] = React.useState({});
  const [error, setError] = React.useState('');

  const latest = React.useRef(0); // only the newest search's answer is shown (an older, slower one is dropped)
  React.useEffect(() => setTicksCache({}), [taskId, sel]);

  const search = async value => {
    const text = (value || '').trim();
    const sequence = ++latest.current;
    setQuery(text);
    if (!text) { setItems(null); setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const found = (await requestJson(`/reference-search?q=${encodeURIComponent(text)}`)).items || [];
      if (sequence === latest.current) setItems(found);
    } catch (e) { if (sequence === latest.current) { setError(failureText(e, 'The search did not finish. Try again.')); setItems(null); } }
    finally { if (sequence === latest.current) setLoading(false); }
  };

  const ensureCached = async item => {
    if (item.source.startsWith('cod:') && !item.cached) {
      await requestJson(`/reference-search/cod/${item.database_id}`, { method: 'POST' });
    } else if (item.source.startsWith('mp:') && !item.cached) {
      await requestJson(`/reference-search/mp/${item.database_id}`, { method: 'POST' });
    }
  };

  const add = async item => {
    setAdding(item.source); setError('');
    try {
      await ensureCached(item);
      onAdd({ ref: item.ref, source: item.source, formula: item.formula, spacegroup_number: item.spacegroup_number });
    } catch (e) { setError(failureText(e, 'The structure was not added. Try again.')); }
    finally { setAdding(null); }
  };

  const stage = async item => {
    if (!onStage) return;
    setAdding(`stage:${item.source}`); setError('');
    try {
      await ensureCached(item);
      onStage({ ref: item.ref, source: item.source, formula: item.formula, spacegroup_number: item.spacegroup_number, spacegroup_symbol: item.spacegroup_symbol });
    } catch (e) { setError(failureText(e, 'The structure could not be staged. Try again.')); }
    finally { setAdding(null); }
  };

  const preview = async item => {
    if (!onPreview || !taskId) return;
    const key = `search|${item.source}`;
    if (previewRef === key) { onPreview(null); return; }
    let sticks = ticksCache[item.source];
    if (!sticks) {
      setLoadingTicks(item.source); setError('');
      try {
        await ensureCached(item);
        const body = await requestJson(`/task/${taskId}/reference-sticks?source=${encodeURIComponent(item.source)}&sel=${encodeURIComponent(sel || 'best')}`);
        sticks = body.sticks || [];
        setTicksCache(previous => ({ ...previous, [item.source]: sticks }));
      } catch (e) {
        setError(failureText(e, 'Could not calculate preview ticks.'));
        setLoadingTicks(null);
        return;
      }
      setLoadingTicks(null);
    }
    if (sticks?.length) onPreview({ key, sticks });
  };

  const upload = async ({ file, onSuccess, onError }) => {
    setError('');
    const form = new FormData();
    form.append('file', file);
    try {
      const response = await fetch(`${API}/reference-cifs`, { method: 'POST', body: form });
      const body = await response.json().catch(() => ({}));
      let item = body;
      if (response.status === 409 && body.id) {
        item = ((await requestJson('/reference-cifs')).items || []).find(entry => entry.id === body.id);
      } else if (!response.ok) {
        throw new Error(typeof body.detail === 'string' ? body.detail : body.message || '');
      }
      onSuccess?.(item);
      const stem = String(item.filename || item.id).replace(/\.cif$/i, '');
      onAdd({ ref: stem, source: `library:${item.id}`, formula: item.formula, spacegroup_number: item.spacegroup_number });
    } catch (e) { setError(failureText(e, 'The CIF was not added. Check that it is a CIF file, then try again.')); onError?.(e); }
  };

  const isStaged = ref => stagedRefs.some(entry => entry.ref === ref);

  return <div aria-label="Add a known phase" style={{ marginBottom: 16 }}>
    <Typography.Title level={5} style={{ marginTop: 0 }}>Add a known phase</Typography.Title>
    <Space.Compact style={{ width: '100%', marginBottom: 8 }}>
      <Input.Search placeholder="Formula (Fe2O3), COD, or mp-… ID" allowClear enterButton="Search" loading={loading}
        aria-label="Formula (Fe2O3), COD, or mp-… ID" onSearch={search} />
    </Space.Compact>
    <UploadButton accept=".cif" showUploadList={false} customRequest={upload} disabled={busy}
      size="small" icon={<UploadOutlined aria-hidden="true" />}>Upload CIF and add…</UploadButton>
    {error ? <Alert type="error" showIcon style={{ marginTop: 8 }} message={error} /> : null}
    {items && !items.length ? <Text type="secondary" style={{ display: 'block', marginTop: 8 }}>{`No matches for "${query}". Upload a CIF to add it.`}</Text> : null}
    {items?.length ? <ul className="dara-cand-list" style={{ marginTop: 8 }}>
      {items.map(item => {
        const key = `search|${item.source}`;
        const previewing = previewRef === key;
        const existing = existingOf?.(item.ref);
        const staged = isStaged(item.ref);
        const needsDownload = (item.source.startsWith('cod:') || item.source.startsWith('mp:')) && !item.cached;
        const sgNode = item.spacegroup_symbol ? (
          <Tooltip title={item.spacegroup_number ? `Space group No. ${item.spacegroup_number}` : null}>
            <span className="dara-cand-sg">{'('}<SpaceGroupSymbol symbol={item.spacegroup_symbol} />{')'}</span>
          </Tooltip>
        ) : item.spacegroup_number ? (
          <span className="dara-cand-sg">{`(No. ${item.spacegroup_number})`}</span>
        ) : null;
        const srcLabel = `${item.database || ''}${item.database_id ? ` ${item.database_id}` : ''}`.trim();
        const metricText = item.e_hull != null
          ? `E_hull ${Number(item.e_hull).toFixed(3)} eV/atom`
          : (srcLabel || 'Reference structure');
        return <li key={item.source} className={`dara-cand-row${previewing ? ' is-previewing' : ''}`}>
          <div className="dara-cand-line1">
            <span className="dara-cand-name">
              <Tooltip title={item.ref} placement="topLeft">
                <strong><ChemicalFormula formula={item.formula || item.ref} /></strong>
              </Tooltip>
              {sgNode}
            </span>
            <span className="dara-cand-meta">
              {srcLabel ? <span className="dara-cand-src">{srcLabel}</span> : null}
              {needsDownload ? <Tag className="dara-cand-pill">download</Tag> : null}
            </span>
          </div>
          <div className="dara-cand-line2">
            <span className="dara-cand-metrics" title={metricText}>{metricText}</span>
            <span className="dara-cand-actions">
              {onPreview && taskId ? (
                <Button size="small" className="dara-cand-ticks" aria-pressed={previewing} icon={<EyeOutlined aria-hidden="true" />}
                  loading={loadingTicks === item.source} aria-label={previewing ? 'Hide ticks' : 'Preview ticks'}
                  onClick={() => preview(item)}>
                  {previewing ? 'Hide' : 'Ticks'}
                </Button>
              ) : null}
              {existing ? <ExistingMark existing={existing} onOpenVersion={onOpenVersion} /> : <>
                {onStage ? (
                  <Button size="small" className="dara-ws-toggle" aria-pressed={staged} loading={adding === `stage:${item.source}`}
                    disabled={busy || (adding && adding !== `stage:${item.source}`)} onClick={() => stage(item)}>
                    {staged ? 'Staged' : 'Stage'}
                  </Button>
                ) : null}
                <Button size="small" type="primary" loading={adding === item.source}
                  disabled={busy || (adding && adding !== item.source)} onClick={() => add(item)}>Add</Button>
              </>}
            </span>
          </div>
        </li>;
      })}
    </ul> : null}
  </div>;
}
