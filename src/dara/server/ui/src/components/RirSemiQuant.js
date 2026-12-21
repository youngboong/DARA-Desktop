import React from 'react';
import { Alert, Button, Collapse, Spin, Table, Tooltip, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { API, NOT_AVAILABLE, requestJson } from './QuickRefineProgress';
import ChemicalFormula, { FormulaText, HklIndex } from './ChemicalFormula';
import { hklTokens } from './peakTable.mjs';
import { failureText, spacegroupOfPhase } from './versions.mjs';
import { rirWithheldText } from './identification.mjs';
import { lineText, missingPhases, rirRows, signedText } from './rirView.mjs';

const { Text } = Typography;
const percent = value => (value == null ? '—' : Number(value).toFixed(1));
// The page's label of the phase (`labelOf`, as in the legend and the Peaks tab) first; the server's otherwise.
const phaseText = (row, labelOf = null) => { const own = labelOf?.(row.phase); if (own) return own; const label = row.phase_label || row.phase; const sg = spacegroupOfPhase(row.phase); return sg ? `${label} (SG ${sg})` : label; };

/** The RIR table of `sel` (GET /task/{id}/rir), loaded when mounted. */
function RirTable({ taskId, sel, identification, phaseLabel = null }) {
  const [body, setBody] = React.useState(null);
  const [error, setError] = React.useState('');
  const query = `sel=${encodeURIComponent(sel)}`;
  React.useEffect(() => {
    let current = true;
    setBody(null); setError('');
    requestJson(`/task/${taskId}/rir?${query}`)
      .then(data => { if (current) setBody(data); })
      .catch(failure => { if (current) setError(failure.missing ? NOT_AVAILABLE : failureText(failure)); });
    return () => { current = false; };
  }, [taskId, query]);
  if (error) return <Alert type="error" showIcon message="The RIR estimate could not be calculated." description={error} />;
  if (!body) return <Spin size="small" />;
  const missing = missingPhases(body);
  const columns = [
    { title: 'Phase', key: 'phase', render: (_, row) => <ChemicalFormula formula={phaseText(row, phaseLabel)} /> },
    { title: <Tooltip title="Reference intensity ratio: intensity of the strongest line relative to corundum 113 in a 50:50 mixture by weight"><span>I/Ic</span></Tooltip>,
      dataIndex: 'rir', className: 'dara-num', render: (value, row) => (value == null ? '—' : <Tooltip title={row.rir_source}>{Number(value).toFixed(2)}</Tooltip>) },
    { title: 'Line used', key: 'line', render: (_, row) => {
      const text = lineText(row);
      if (!text) return <Text type="secondary">{row.note || 'no usable line'}</Text>;
      const hklNode = hklTokens(row.line_hkl)
        ? <HklIndex value={row.line_hkl} />
        : (String(row.line_hkl).startsWith('(') ? String(row.line_hkl) : `(${row.line_hkl})`);
      return <span style={{ whiteSpace: 'nowrap' }}>{hklNode} {Number(row.line_two_theta).toFixed(2)}°{row.scaled_from_strongest
        ? <Tooltip title={row.note || 'The strongest line is not clean: scaled from this line by the calculated relative intensities'}>
          <Text type="secondary"> (scaled)</Text></Tooltip> : null}</span>;
    } },
    { title: 'RIR wt%', dataIndex: 'weight_percent_rir', className: 'dara-num', render: percent },
    // An identification has no Rietveld fit to compare with.
    ...(identification ? [] : [{ title: <Tooltip title="Weight fraction of the Rietveld fit (the reported result)"><span>Rietveld wt%</span></Tooltip>,
      dataIndex: 'weight_percent_rietveld', className: 'dara-num', render: percent },
    { title: <Tooltip title="RIR − Rietveld, in wt%"><span>Δ</span></Tooltip>, dataIndex: 'delta', className: 'dara-num', render: value => signedText(value) }]),
  ];
  return <>
    {/* Amounts come only when every phase has a line; a body cached by an older server (no `missing`)
        still has the other phases normalised among themselves. */}
    {body.complete === false ? <Alert type="warning" showIcon style={{ marginBottom: 8 }}
      message={<FormulaText text={Array.isArray(body.missing) ? rirWithheldText(missing)
        : `Incomplete: no RIR fraction for ${missing.join(', ') || 'one phase'}. The other phases are normalised among themselves.`} />} /> : null}
    <div className="dara-fit-table">
      <Table size="small" rowKey="key" dataSource={rirRows(body)} columns={columns} pagination={false} scroll={{ x: 'max-content' }} />
    </div>
    <div className="dara-toolbar" style={{ marginTop: 8 }}>
      <Button size="small" icon={<DownloadOutlined aria-hidden="true" />} href={`${API}/task/${taskId}/rir.csv?${query}`}>Download CSV</Button>
    </div>
    {(body.assumptions || []).length ? <details className="dara-footnote" style={{ marginTop: 6 }}>
      <summary>Assumptions of the RIR method ({body.assumptions.length})</summary>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{body.assumptions.map(text => <li key={text}>{text}</li>)}</ul>
    </details> : null}
  </>;
}

/**
 * Semi-quantitative RIR (I/Ic) check under the phase table, collapsed: the Rietveld fractions stay
 * the reported result; this is the classical cross-check. Loads when opened.
 */
export default function RirSemiQuant({ taskId, sel, identification = false, phaseLabel = null }) {
  return <Collapse ghost destroyInactivePanel className="dara-rir">
    <Collapse.Panel key="rir" header={identification ? 'RIR details (I/Ic, lines used)' : 'Semi-quantitative check (RIR, I/Ic)'}>
      <RirTable taskId={taskId} sel={sel} identification={identification} phaseLabel={phaseLabel} />
    </Collapse.Panel>
  </Collapse>;
}
