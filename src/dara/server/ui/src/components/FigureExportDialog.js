import React from 'react';
import { Alert, Button, Modal, Radio, Spin } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { FIGURE_STYLE_DEFAULT, readFigureStyle, writeFigureStyle } from './figureExport.mjs';

const storage = () => {
  try {
    return window.localStorage;
  } catch (e) {
    return null;
  }
};

/** The figure look of this browser (`[style, setStyle]`), remembered across pages and visits. */
export function useFigureStyle() {
  const [style, setStyle] = React.useState(FIGURE_STYLE_DEFAULT);
  React.useEffect(() => setStyle(readFigureStyle(storage())), []);
  const update = React.useCallback(next => {
    setStyle(next);
    writeFigureStyle(storage(), next);
  }, []);
  return [style, update];
}

const FORMAT_LABELS = { png: 'PNG', svg: 'SVG', pdf: 'PDF' };

function Choice({ label, value, options, onChange }) {
  return <div className="dara-figure-choice">
    <span className="dara-figure-choice-label">{label}</span>
    <Radio.Group size="small" optionType="button" buttonStyle="solid" value={value} aria-label={label}
      onChange={event => onChange(event.target.value)} options={options} />
  </div>;
}

/**
 * "Figure…" of a Download menu: publication figure look (identification or Rietveld), 2θ range
 * crop, column width, DPI and file format, with the SVG figure as live preview. `hrefOf(style,
 * download)` builds the figure URL.
 */
export default function FigureExportDialog({ open, onClose, style, onStyle, hrefOf, title = 'Figure', mode = 'identification', zoomRange = null }) {
  const rietveld = mode === 'rietveld';
  const hasZoom = Array.isArray(zoomRange) && zoomRange.length === 2
    && Number.isFinite(Number(zoomRange[0])) && Number.isFinite(Number(zoomRange[1]))
    && Number(zoomRange[1]) > Number(zoomRange[0]);
  const effectiveRange = hasZoom ? (style.range || 'full') : 'full';
  const effectiveStyle = {
    ...style,
    dpi: style.dpi ?? 600,
    range: effectiveRange,
    ...(rietveld ? { peaks: style.peaks === 'none' ? 'none' : 'hkl' } : {}),
  };
  const src = open ? hrefOf({ ...effectiveStyle, format: 'svg' }, false) : null;
  const [shown, setShown] = React.useState({ src: null, failed: false });
  const set = key => value => onStyle({ ...style, [key]: value });
  const loading = Boolean(open && src && shown.src !== src);
  const zoomLabel = hasZoom
    ? `Current zoom (${Number(zoomRange[0]).toFixed(1)}–${Number(zoomRange[1]).toFixed(1)}°)`
    : 'Current zoom';
  // Focus leaves the dialog before it is hidden (aria-hidden on a focused element is refused by the browser).
  const close = () => { document.activeElement?.blur?.(); onClose(); };
  return <Modal title={title} open={open} onCancel={close} width={960} centered destroyOnClose
    footer={[
      <Button key="close" onClick={close}>Close</Button>,
      <Button key="download" type="primary" icon={<DownloadOutlined />} href={open ? hrefOf(effectiveStyle, true) : undefined}>
        {`Download ${FORMAT_LABELS[effectiveStyle.format]}`}</Button>,
    ]}>
    <div className="dara-figure-export">
      <div>
        {shown.src === src && shown.failed ? <Alert type="error" showIcon message="The figure could not be drawn." /> : null}
        <div className="dara-figure-preview" aria-busy={loading}>
          {open && src ? <img key={src} src={src} alt="Preview of the figure"
            onLoad={() => setShown({ src, failed: false })} onError={() => setShown({ src, failed: true })} /> : null}
          {loading ? <div className="dara-figure-preview-wait"><Spin /></div> : null}
        </div>
      </div>
      <div className="dara-figure-choices">
        {rietveld ? (
          <Choice label="Peak labels" value={effectiveStyle.peaks} onChange={set('peaks')}
            options={[{ value: 'hkl', label: 'hkl' }, { value: 'none', label: 'None' }]} />
        ) : <>
          <Choice label="Peak labels" value={effectiveStyle.peaks} onChange={set('peaks')}
            options={[{ value: 'hkl', label: 'hkl' }, { value: 'symbols', label: 'Symbols' }, { value: 'none', label: 'None' }]} />
          <Choice label="Reference bars" value={effectiveStyle.bars} onChange={set('bars')}
            options={[{ value: true, label: 'Shown' }, { value: false, label: 'Hidden' }]} />
          <Choice label="Phase names" value={effectiveStyle.bars ? effectiveStyle.names : 'legend'} onChange={set('names')}
            options={[{ value: 'legend', label: 'Legend' }, { value: 'strips', label: 'On the bars', disabled: !effectiveStyle.bars }]} />
        </>}
        <Choice label="2θ range" value={effectiveRange} onChange={set('range')}
          options={[{ value: 'full', label: 'Full' }, { value: 'zoom', label: zoomLabel, disabled: !hasZoom }]} />
        <Choice label="Width" value={effectiveStyle.widthMm} onChange={set('widthMm')}
          options={[{ value: 85, label: '85 mm' }, { value: 170, label: '170 mm' }]} />
        <Choice label="Format" value={effectiveStyle.format} onChange={set('format')}
          options={[{ value: 'png', label: 'PNG' }, { value: 'svg', label: 'SVG' }, { value: 'pdf', label: 'PDF' }]} />
        {effectiveStyle.format === 'png' ? <Choice label="DPI" value={effectiveStyle.dpi} onChange={set('dpi')}
          options={[{ value: 300, label: '300' }, { value: 600, label: '600' }]} /> : null}
      </div>
    </div>
  </Modal>;
}
