import React from 'react';
import {
  Alert, Button, Checkbox, Input, InputNumber, Modal, Radio, Select, Space, Spin, Switch, Tabs, Tooltip,
} from 'antd';
import {
  CloseOutlined, DeleteOutlined, DragOutlined, DownloadOutlined, EditOutlined, PlusOutlined,
  ReloadOutlined, UndoOutlined,
} from '@ant-design/icons';
import { FIGURE_STYLE_DEFAULT, readFigureStyle, writeFigureStyle } from './figureExport.mjs';
import {
  EMPTY_FIGURE_EDITS, addHkl, addTextBox, axToTwoTheta, clampAx, cleanFigureEdits, cloneFigureEdits,
  deleteItems, dragDeltaAx, hasFigureEdits, hideHkl, hklParts, moveHkl, moveItems, moveLegend,
  nearestReflections, removeTextBox, resetHklMove, resetLegend, resetMovedItems, selectionKey,
  setAxisLabel, setFontSize, setHeightRatio, setLegendHidden, setPhaseLabel, stageFracToAx,
  toggleHklLeader, toggleHklLeaderMany, toggleSelection, unhideHkl, updateTextBox, updateTextBoxesMany,
} from './figureEditor.mjs';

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

/** Whether downloaded reports should also draw Miller indices (separate from saved figure toggle, default off). */
export const figureHkl = () => readFigureStyle(storage()).reportHkl === true;

const FORMAT_LABELS = { png: 'PNG', svg: 'SVG', pdf: 'PDF' };
const MAX_HISTORY = 30;
const DEBOUNCE_MS = 140;

const validBounds = range => Array.isArray(range) && range.length === 2
  && range[0] != null && range[1] != null
  && Number.isFinite(Number(range[0])) && Number.isFinite(Number(range[1]))
  && Number(range[1]) > Number(range[0]);

function Choice({ label, value, options, onChange }) {
  return <div className="dara-figure-choice">
    <span className="dara-figure-choice-label">{label}</span>
    <Radio.Group size="small" optionType="button" buttonStyle="solid" value={value} aria-label={label}
      onChange={event => onChange(event.target.value)} options={options} />
  </div>;
}

function HklBadge({ hkl, color }) {
  const { spaced, items } = hklParts(hkl);
  return <span className="dara-figure-hkl-badge" style={color ? { color } : undefined}>
    ({items.map((part, idx) => (
      <React.Fragment key={idx}>
        {spaced && idx > 0 ? '\u00A0' : null}
        <span style={part.overline ? { display: 'inline-block', lineHeight: 0.9, borderTop: '1px solid currentColor' } : undefined}>{part.text}</span>
      </React.Fragment>
    ))})
  </span>;
}

function filenameFromDisposition(header, fallback) {
  const match = /filename="?([^";\n]+)"?/i.exec(header || '');
  return match ? match[1].trim() : fallback;
}

function triggerBlobDownload(blob, filename) {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
}

/**
 * "Figure…" of a Download menu: publication figure look (identification or Rietveld), 2θ range
 * crop, column width, DPI and file format, with interactive live editing (rename phases/axes,
 * drag legend & hkl labels, hide/add specific hkl labels, custom text boxes) backed by Matplotlib.
 */
export default function FigureExportDialog({
  open, onClose, style, onStyle, hrefOf, title = 'Figure', mode = 'identification', zoomRange,
  rangeLabel = 'Current zoom', fullRange = null, interactive = null,
}) {
  const rietveld = mode === 'rietveld';
  const isInteractive = Boolean(interactive?.endpoint && interactive?.bodyOf);
  const hasZoom = validBounds(zoomRange);
  const hasFull = validBounds(fullRange);
  const [customMin, setCustomMin] = React.useState(null);
  const [customMax, setCustomMax] = React.useState(null);

  // Interactive editor state (scoped to open session)
  const [edits, setEdits] = React.useState(EMPTY_FIGURE_EDITS);
  const [debouncedEdits, setDebouncedEdits] = React.useState(EMPTY_FIGURE_EDITS);
  const [history, setHistory] = React.useState([]);
  const [tool, setTool] = React.useState('select'); // 'select' | 'add-hkl' | 'add-text'
  const [selectedList, setSelectedList] = React.useState([]); // [{ kind: 'hkl' | 'text' | 'legend' | 'xlabel' | 'ylabel', id }]
  const [pendingOffsets, setPendingOffsets] = React.useState({}); // { [key]: { dxPct, dyPct } }
  const [pendingHidden, setPendingHidden] = React.useState(() => new Set());
  const [peakPicker, setPeakPicker] = React.useState(null); // { fx, fy, twoTheta, candidates }
  const [textDraft, setTextDraft] = React.useState(null); // { fx, fy, ax_x, ax_y, text, color, fontsize, boxed }
  const [rightTab, setRightTab] = React.useState('style');
  const [downloading, setDownloading] = React.useState(false);
  const [downloadError, setDownloadError] = React.useState('');

  // Live preview state
  const [previewState, setPreviewState] = React.useState({
    url: null, meta: null, filename: null, loading: false, failed: false, aspect: null,
  });
  const [dragState, setDragState] = React.useState(null); // { items, primary, additive, startX, startY, dxPx, dyPx, moved }

  const stageRef = React.useRef(null);
  const phaseInputRefs = React.useRef({});
  const debounceTimer = React.useRef(null);
  const typingBurstAt = React.useRef(0);
  const reflCacheRef = React.useRef({ key: '', list: null });
  const editsRef = React.useRef(edits);
  editsRef.current = edits;

  React.useEffect(() => {
    if (!open) return undefined;
    const seed = hasZoom ? zoomRange : hasFull ? fullRange : null;
    if (seed) {
      setCustomMin(Number(Number(seed[0]).toFixed(2)));
      setCustomMax(Number(Number(seed[1]).toFixed(2)));
    } else {
      setCustomMin(null);
      setCustomMax(null);
    }
    setEdits(cloneFigureEdits(EMPTY_FIGURE_EDITS));
    setDebouncedEdits(cloneFigureEdits(EMPTY_FIGURE_EDITS));
    setHistory([]);
    setTool('select');
    setSelectedList([]);
    setPendingOffsets({});
    setPendingHidden(new Set());
    setPeakPicker(null);
    setTextDraft(null);
    setRightTab('style');
    setDownloadError('');
    reflCacheRef.current = { key: '', list: null };
    typingBurstAt.current = 0;
    return () => {
      if (debounceTimer.current) window.clearTimeout(debounceTimer.current);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Revoke previous Blob URLs when replaced or unmounted
  React.useEffect(() => {
    const url = previewState.url;
    return () => {
      if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [previewState.url]);

  const rangeChoice = zoomRange === undefined ? 'full' : (style.range || 'full');
  const effectiveRange = rangeChoice === 'zoom' && !hasZoom ? 'full' : rangeChoice;
  const customRange = validBounds([customMin, customMax]) ? [Number(customMin), Number(customMax)] : null;
  const effectiveStyle = {
    ...style,
    dpi: style.dpi ?? 600,
    range: effectiveRange,
    customRange: effectiveRange === 'custom' ? customRange : null,
    ...(rietveld ? { peaks: style.peaks === 'none' ? 'none' : 'hkl' } : {}),
  };

  const commitEdits = React.useCallback((nextRaw, { immediate = true, burst = false } = {}) => {
    const prev = cloneFigureEdits(editsRef.current);
    const next = cloneFigureEdits(nextRaw);
    const now = Date.now();
    if (!burst || now - typingBurstAt.current > 800) {
      setHistory(h => [...h.slice(-(MAX_HISTORY - 1)), prev]);
    }
    typingBurstAt.current = burst ? now : 0;
    setEdits(next);
    if (debounceTimer.current) window.clearTimeout(debounceTimer.current);
    if (immediate) {
      setDebouncedEdits(next);
    } else {
      debounceTimer.current = window.setTimeout(() => setDebouncedEdits(next), DEBOUNCE_MS);
    }
  }, []);

  const handleUndo = React.useCallback(() => {
    setHistory(h => {
      if (!h.length) return h;
      const prev = h[h.length - 1];
      if (debounceTimer.current) window.clearTimeout(debounceTimer.current);
      setEdits(prev);
      setDebouncedEdits(prev);
      setSelectedList([]);
      setPendingOffsets({});
      setPendingHidden(new Set());
      setPeakPicker(null);
      setTextDraft(null);
      return h.slice(0, -1);
    });
  }, []);

  const handleResetEdits = React.useCallback(() => {
    if (!hasFigureEdits(editsRef.current)) return;
    commitEdits(EMPTY_FIGURE_EDITS, { immediate: true });
    setSelectedList([]);
    setPendingOffsets({});
    setPendingHidden(new Set());
    setPeakPicker(null);
    setTextDraft(null);
  }, [commitEdits]);

  const reflKey = `${interactive?.endpoint || ''}|${effectiveRange}|${JSON.stringify(customRange)}|${Boolean(effectiveStyle.bars)}`;

  // Serialize interactive preview payload (without volatile include_reflections flag so updating the cache never double-fetches)
  const basePreviewPayload = isInteractive && open
    ? JSON.stringify(interactive.bodyOf(effectiveStyle, 'preview', cleanFigureEdits(debouncedEdits)))
    : null;

  React.useEffect(() => {
    if (!isInteractive || !open || !basePreviewPayload) return undefined;
    const controller = new AbortController();
    const needReflections = reflCacheRef.current.key !== reflKey || !Array.isArray(reflCacheRef.current.list);
    let bodyText = basePreviewPayload;
    try {
      const parsed = JSON.parse(basePreviewPayload);
      bodyText = JSON.stringify({
        ...parsed,
        preview_format: 'png',
        include_reflections: needReflections,
      });
    } catch (e) { /* leave base payload unchanged */ }
    setPreviewState(prev => ({ ...prev, loading: true, failed: false }));
    fetch(interactive.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bodyText,
      signal: controller.signal,
    })
      .then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then(data => {
        if (controller.signal.aborted) return;
        if (Array.isArray(data?.meta?.reflections)) {
          reflCacheRef.current = { key: reflKey, list: data.meta.reflections };
        }
        const mergedMeta = data?.meta
          ? {
            ...data.meta,
            reflections: Array.isArray(data.meta.reflections)
              ? data.meta.reflections
              : (reflCacheRef.current.key === reflKey ? (reflCacheRef.current.list || []) : []),
          }
          : null;
        let url = null;
        let aspect = Number(data?.aspect ?? mergedMeta?.aspect);
        if (!Number.isFinite(aspect) || !(aspect > 0)) aspect = null;
        if (typeof data?.image === 'string' && data.image) {
          url = data.image;
        } else {
          const svgText = String(data?.svg || '');
          const vbMatch = /viewBox=["'][\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)["']/.exec(svgText);
          if (!aspect && vbMatch && Number(vbMatch[2]) > 0) aspect = Number(vbMatch[1]) / Number(vbMatch[2]);
          url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
        }
        setPendingOffsets({});
        setPendingHidden(new Set());
        setPreviewState({
          url,
          meta: mergedMeta,
          filename: data?.filename || null,
          loading: false,
          failed: false,
          aspect,
        });
      })
      .catch(error => {
        if (error?.name === 'AbortError' || controller.signal.aborted) return;
        setPreviewState(prev => ({ ...prev, loading: false, failed: true }));
      });
    return () => controller.abort();
  }, [isInteractive, open, interactive?.endpoint, basePreviewPayload, reflKey]);

  // Legacy GET SVG path when interactive is null
  const legacySrc = !isInteractive && open ? hrefOf({ ...effectiveStyle, format: 'svg' }, false) : null;
  const [legacyShown, setLegacyShown] = React.useState({ src: null, failed: false });
  const legacyLoading = Boolean(legacySrc && legacyShown.src !== legacySrc);

  // Drag handling for interactive overlays (single or multi-selected hkl, legend, text boxes)
  React.useEffect(() => {
    if (!dragState) return undefined;
    const onMove = event => {
      event.preventDefault();
      const dxPx = event.clientX - dragState.startX;
      const dyPx = event.clientY - dragState.startY;
      setDragState(prev => (prev ? {
        ...prev, dxPx, dyPx, moved: prev.moved || Math.hypot(dxPx, dyPx) >= 3,
      } : null));
    };
    const onUp = () => {
      const current = dragState;
      setDragState(null);
      if (!current) return;
      if (!current.moved) {
        setPeakPicker(null);
        setTextDraft(null);
        setSelectedList(prev => toggleSelection(prev, current.primary, current.additive));
        return;
      }
      const rect = stageRef.current?.getBoundingClientRect();
      const axesBox = previewState.meta?.axes_box;
      if (!rect || !axesBox) return;
      const { dAxX, dAxY } = dragDeltaAx(current.dxPx, current.dyPx, rect.width, rect.height, axesBox);
      commitEdits(moveItems(editsRef.current, current.items, dAxX, dAxY));
      setSelectedList(current.items.map(({ kind, id }) => ({ kind, id })));
      const dxPct = (current.dxPx / rect.width) * 100;
      const dyPct = (current.dyPx / rect.height) * 100;
      setPendingOffsets(prev => {
        const next = { ...prev };
        for (const entry of current.items) {
          const k = selectionKey(entry);
          next[k] = {
            dxPct: (prev[k]?.dxPct || 0) + dxPct,
            dyPct: (prev[k]?.dyPct || 0) + dyPct,
          };
        }
        return next;
      });
    };
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    return () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
    };
  }, [dragState, previewState.meta?.axes_box, commitEdits]);

  const meta = previewState.meta;
  const selectedKeys = React.useMemo(() => new Set(selectedList.map(selectionKey)), [selectedList]);
  const draggingKeys = React.useMemo(
    () => (dragState?.moved ? new Set(dragState.items.map(selectionKey)) : new Set()),
    [dragState],
  );
  const resolveDraggable = React.useCallback(entry => {
    if (!meta || !entry) return null;
    if (entry.kind === 'hkl') return (meta.hkl_items || []).find(item => item.id === entry.id) || null;
    if (entry.kind === 'text') return (meta.text_items || []).find(item => item.id === entry.id) || null;
    if (entry.kind === 'legend' && meta.legend && !meta.legend.hidden) return meta.legend;
    return null;
  }, [meta]);

  const selectedDraggables = selectedList
    .map(entry => ({ ...entry, item: resolveDraggable(entry) }))
    .filter(entry => entry.item && !pendingHidden.has(selectionKey(entry)));
  const selectedHklItems = selectedDraggables.filter(entry => entry.kind === 'hkl').map(entry => entry.item);
  const selectedTextItems = selectedDraggables.filter(entry => entry.kind === 'text').map(entry => entry.item);
  const selectedLegendItem = selectedDraggables.find(entry => entry.kind === 'legend')?.item || null;
  const selectedAxis = selectedList.length === 1 && (selectedList[0].kind === 'xlabel' || selectedList[0].kind === 'ylabel')
    ? selectedList[0].kind : null;
  const selectedHkl = selectedList.length === 1 && selectedList[0].kind === 'hkl' ? (selectedHklItems[0] || null) : null;
  const selectedText = selectedList.length === 1 && selectedList[0].kind === 'text' ? (selectedTextItems[0] || null) : null;
  const selectedLegend = selectedList.length === 1 && selectedList[0].kind === 'legend' ? selectedLegendItem : null;

  const markPendingHidden = React.useCallback(items => {
    setPendingHidden(prev => {
      const next = new Set(prev);
      for (const entry of items || []) next.add(selectionKey(entry));
      return next;
    });
  }, []);

  const startDragItem = (e, kind, id, item) => {
    if (e.button !== 0) return;
    if (kind === 'legend' && tool !== 'select') return;
    e.stopPropagation();
    const additive = Boolean(e.ctrlKey || e.metaKey || e.shiftKey);
    const primary = { kind, id };
    const clickedKey = selectionKey(primary);
    const alreadySelected = selectedKeys.has(clickedKey);
    let dragItems;
    if (!additive && alreadySelected && selectedDraggables.length > 1) {
      dragItems = selectedDraggables;
    } else if (additive && alreadySelected) {
      dragItems = [{ kind, id, item }];
    } else if (additive && !alreadySelected) {
      dragItems = [...selectedDraggables, { kind, id, item }];
    } else {
      dragItems = [{ kind, id, item }];
    }
    setDragState({
      items: dragItems,
      primary,
      additive,
      startX: e.clientX,
      startY: e.clientY,
      dxPx: 0,
      dyPx: 0,
      moved: false,
    });
  };

  const focusPhaseInput = React.useCallback(key => {
    setRightTab('labels');
    window.setTimeout(() => phaseInputRefs.current[key]?.focus?.(), 60);
  }, []);

  const handleStageClick = event => {
    if (!isInteractive || !meta?.axes_box || !stageRef.current) return;
    if (event.target.closest?.('.dara-figure-hit, .dara-figure-floatbar, .dara-figure-popover')) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const fx = (event.clientX - rect.left) / rect.width;
    const fy = (event.clientY - rect.top) / rect.height;
    const axPt = stageFracToAx(fx, fy, meta.axes_box);
    if (!axPt.inside) {
      setSelectedList([]);
      setPeakPicker(null);
      setTextDraft(null);
      return;
    }
    if (tool === 'add-text') {
      setSelectedList([]);
      setPeakPicker(null);
      setTextDraft({
        fx: clampAx(fx, 0.06, 0.72),
        fy: clampAx(fy, 0.06, 0.74),
        ax_x: axPt.ax_x,
        ax_y: axPt.ax_y,
        text: '',
        color: '#000000',
        fontsize: 9,
        boxed: true,
      });
      return;
    }
    if (tool === 'select' && (selectedList.length || peakPicker || textDraft)) {
      setSelectedList([]);
      setPeakPicker(null);
      setTextDraft(null);
      return;
    }
    const twoTheta = axToTwoTheta(axPt.ax_x, meta.xlim);
    if (twoTheta === null) return;
    const radius = tool === 'add-hkl' ? 0.8 : 0.3;
    const candidates = nearestReflections(meta.reflections, twoTheta, { radius, limit: 8 });
    if (tool === 'select' && !candidates.length) return;
    setSelectedList([]);
    setTextDraft(null);
    setPeakPicker({
      fx: clampAx(fx, 0.04, 0.68),
      fy: clampAx(fy, 0.04, 0.66),
      twoTheta,
      candidates,
    });
  };

  const handleStageKeyDown = event => {
    const tag = event.target?.tagName;
    const editingInput = tag === 'INPUT' || tag === 'TEXTAREA';
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !editingInput) {
      event.preventDefault();
      handleUndo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && !editingInput && isInteractive) {
      event.preventDefault();
      const allHkls = (meta?.hkl_items || [])
        .filter(item => !pendingHidden.has(selectionKey({ kind: 'hkl', id: item.id })))
        .map(item => ({ kind: 'hkl', id: item.id }));
      setSelectedList(allHkls);
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedDraggables.length && !editingInput) {
      event.preventDefault();
      commitEdits(deleteItems(editsRef.current, selectedDraggables));
      markPendingHidden(selectedDraggables);
      setSelectedList([]);
      return;
    }
    if (event.key === 'Escape' && (peakPicker || textDraft || selectedList.length)) {
      event.stopPropagation();
      setPeakPicker(null);
      setTextDraft(null);
      setSelectedList([]);
    }
  };

  const handleInteractiveDownload = async () => {
    if (!isInteractive || downloading) return;
    setDownloading(true);
    setDownloadError('');
    try {
      const payload = interactive.bodyOf(effectiveStyle, effectiveStyle.format, cleanFigureEdits(edits));
      const response = await fetch(interactive.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || `Download failed (${response.status})`);
      }
      const blob = await response.blob();
      const fallbackName = `figure.${effectiveStyle.format}`;
      const fname = filenameFromDisposition(response.headers.get('Content-Disposition'), fallbackName);
      triggerBlobDownload(blob, fname);
    } catch (error) {
      setDownloadError(String(error?.message || error || 'Download failed.'));
    } finally {
      setDownloading(false);
    }
  };

  const set = key => value => onStyle({ ...style, [key]: value });
  const span = hasZoom ? `${Number(zoomRange[0]).toFixed(1)}–${Number(zoomRange[1]).toFixed(1)}°` : '';
  const zoomText = hasZoom ? (rangeLabel === 'Current zoom' ? `Current zoom (${span})` : `${rangeLabel} (${span})`) : rangeLabel;
  // Focus leaves the dialog before it is hidden (aria-hidden on a focused element is refused by the browser).
  const close = () => { document.activeElement?.blur?.(); onClose(); };
  const dirtyEdits = isInteractive && hasFigureEdits(edits);
  const handleClose = () => {
    if (isInteractive && hasFigureEdits(editsRef.current)) {
      Modal.confirm({
        title: 'Discard figure edits?',
        content: 'Label positions, custom text boxes, and phase name changes in this figure will be lost.',
        okText: 'Discard',
        okButtonProps: { danger: true },
        cancelText: 'Keep editing',
        onOk: () => close(),
      });
      return;
    }
    close();
  };

  const activeAutoHklIds = new Set((meta?.hkl_items || []).map(item => item.id));
  const colorPalette = Array.from(new Set(['#000000', ...(meta?.phases || []).map(p => p.color).filter(Boolean)]));
  const anySizeCustom = ['xlabel_size', 'ylabel_size', 'tick_size', 'legend_size', 'hkl_size']
    .some(key => edits[key] !== null && edits[key] !== undefined);
  const effectiveNamesMode = (!rietveld && !effectiveStyle.bars) ? 'legend' : (effectiveStyle.names || 'legend');
  const hitBoxStyle = (box, key) => {
    const pend = pendingOffsets[key];
    const dragging = draggingKeys.has(key);
    const left = box.left * 100 + (pend?.dxPct || 0);
    const top = box.top * 100 + (pend?.dyPct || 0);
    return {
      left: `${left}%`,
      top: `${top}%`,
      width: `${box.width * 100}%`,
      height: `${box.height * 100}%`,
      ...(dragging ? { transform: `translate(${dragState.dxPx}px, ${dragState.dyPx}px)` } : {}),
    };
  };

  const renderFloatBar = () => {
    if (selectedAxis && meta) {
      const isX = selectedAxis === 'xlabel';
      const box = isX ? meta.xlabel_box : meta.ylabel_box;
      if (!box) return null;
      const topPct = isX
        ? Math.max(2, box.top * 100 - 11)
        : Math.min(76, Math.max(4, (box.top + box.height * 0.5) * 100 - 5));
      const leftPct = isX
        ? Math.min(48, Math.max(4, box.left * 100))
        : Math.min(58, (box.left + box.width) * 100 + 2);
      const axisKey = isX ? 'x' : 'y';
      const sizeKey = isX ? 'xlabel_size' : 'ylabel_size';
      const textVal = isX ? edits.xlabel : edits.ylabel;
      const sizeVal = edits[sizeKey];
      const defaultText = isX ? (meta.default_xlabel || '2θ (°)') : (meta.default_ylabel || 'Intensity');
      const defaultSize = meta.font_defaults?.[isX ? 'xlabel' : 'ylabel'];
      const hasCustomAxis = Boolean(textVal.trim()) || sizeVal !== null;
      return <div
        className="dara-figure-floatbar"
        style={{ top: `${topPct}%`, left: `${leftPct}%` }}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
      >
        <span className="dara-figure-floatbar-title">{isX ? 'X axis' : 'Y axis'}</span>
        <Input size="small" autoFocus aria-label={isX ? 'Edit X axis label' : 'Edit Y axis label'}
          style={{ width: 150 }} placeholder={defaultText} value={textVal}
          onChange={e => commitEdits(setAxisLabel(editsRef.current, axisKey, e.target.value), { immediate: false, burst: true })} />
        <InputNumber size="small" aria-label={isX ? 'X axis font size' : 'Y axis font size'}
          min={5} max={20} step={0.5} style={{ width: 82 }} addonAfter="pt"
          placeholder={defaultSize != null ? String(defaultSize) : undefined}
          value={sizeVal}
          onChange={v => commitEdits(setFontSize(editsRef.current, sizeKey, v), { immediate: false, burst: true })} />
        {hasCustomAxis ? <Button size="small" icon={<ReloadOutlined aria-hidden="true" />}
          aria-label={`Reset ${isX ? 'X' : 'Y'} axis label`}
          onClick={() => {
            const cleared = setFontSize(setAxisLabel(editsRef.current, axisKey, ''), sizeKey, null);
            commitEdits(cleared);
          }} /> : null}
        <Button size="small" type="text" icon={<CloseOutlined aria-hidden="true" />}
          aria-label="Close axis editor" onClick={() => setSelectedList([])} />
      </div>;
    }

    if (selectedDraggables.length > 1) {
      const anchor = selectedDraggables[selectedDraggables.length - 1];
      const box = anchor.item?.box || anchor.item;
      if (!box) return null;
      const pend = pendingOffsets[selectionKey(anchor)];
      const anchorTop = box.top * 100 + (pend?.dyPct || 0);
      const anchorLeft = box.left * 100 + (pend?.dxPct || 0);
      const placeBelow = anchorTop / 100 + box.height < 0.78;
      const topPct = placeBelow
        ? Math.min(86, anchorTop + box.height * 100 + 1.5)
        : Math.max(2, anchorTop - 11);
      const leftPct = Math.min(54, Math.max(2, anchorLeft));
      const allText = selectedTextItems.length === selectedDraggables.length;
      const anyMoved = selectedHklItems.some(h => h.moved) || Boolean(selectedLegendItem && edits.legend_pos);
      const allLeaderOn = selectedHklItems.length > 0 && selectedHklItems.every(h => {
        const added = edits.hkl_added.find(entry => entry.id === h.id);
        if (added) return Boolean(added.leader);
        return edits.hkl_moves[h.id]?.leader ?? Boolean(h.leader);
      });
      const textIds = selectedTextItems.map(t => t.id);
      return <div
        className="dara-figure-floatbar"
        style={{ top: `${topPct}%`, left: `${leftPct}%` }}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
      >
        <span className="dara-figure-sel-count">{`${selectedDraggables.length} selected`}</span>
        {selectedHklItems.length ? <Button size="small" type={allLeaderOn ? 'primary' : 'default'}
          onClick={() => commitEdits(toggleHklLeaderMany(editsRef.current, selectedHklItems))}>
          Line
        </Button> : null}
        {allText ? <>
          <div className="dara-figure-swatches" role="group" aria-label="Text color">
            {colorPalette.map(c => (
              <button key={c} type="button" className="dara-figure-swatch"
                style={{ background: c }} aria-label={`Color ${c}`}
                onClick={() => commitEdits(updateTextBoxesMany(editsRef.current, textIds, { color: c }))} />
            ))}
          </div>
          <Button size="small"
            onClick={() => {
              const allBoxed = selectedTextItems.every(t => (edits.text_boxes.find(tb => tb.id === t.id)?.boxed ?? t.boxed));
              commitEdits(updateTextBoxesMany(editsRef.current, textIds, { boxed: !allBoxed }));
            }}>
            Box
          </Button>
          <Select size="small" aria-label="Font size" style={{ width: 64 }}
            placeholder="pt"
            options={[7, 8, 9, 10, 11, 12].map(v => ({ value: v, label: `${v}pt` }))}
            onChange={v => commitEdits(updateTextBoxesMany(editsRef.current, textIds, { fontsize: v }))} />
        </> : null}
        {anyMoved ? <Button size="small" icon={<ReloadOutlined aria-hidden="true" />}
          aria-label="Reset selected positions"
          onClick={() => commitEdits(resetMovedItems(editsRef.current, selectedDraggables))} /> : null}
        <Button size="small" danger icon={<DeleteOutlined aria-hidden="true" />}
          aria-label={`Remove ${selectedDraggables.length} items`}
          onClick={() => {
            commitEdits(deleteItems(editsRef.current, selectedDraggables));
            markPendingHidden(selectedDraggables);
            setSelectedList([]);
          }}>
          {`Remove ${selectedDraggables.length}`}
        </Button>
        <Button size="small" type="text" icon={<CloseOutlined aria-hidden="true" />}
          aria-label="Clear selection" onClick={() => setSelectedList([])} />
      </div>;
    }

    const activeItem = selectedHkl || selectedText || selectedLegend;
    const activeKey = selectedHkl ? selectionKey({ kind: 'hkl', id: selectedHkl.id })
      : selectedText ? selectionKey({ kind: 'text', id: selectedText.id })
        : selectedLegend ? selectionKey({ kind: 'legend', id: 'legend' }) : '';
    const box = activeItem?.box || (selectedLegend ? selectedLegend : null);
    if (!box) return null;
    const pend = pendingOffsets[activeKey];
    const bTop = box.top * 100 + (pend?.dyPct || 0);
    const bLeft = box.left * 100 + (pend?.dxPct || 0);
    const placeBelow = bTop / 100 + box.height < 0.78;
    const topPct = placeBelow
      ? Math.min(86, bTop + box.height * 100 + 1.5)
      : Math.max(2, bTop - 11);
    const leftPct = Math.min(72, Math.max(2, bLeft));
    return <div
      className="dara-figure-floatbar"
      style={{ top: `${topPct}%`, left: `${leftPct}%` }}
      onMouseDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      {selectedHkl ? <>
        <HklBadge hkl={selectedHkl.hkl} color={selectedHkl.color} />
        <Button size="small" type={selectedHkl.leader ? 'primary' : 'default'}
          onClick={() => commitEdits(toggleHklLeader(editsRef.current, selectedHkl))}>
          Line
        </Button>
        {selectedHkl.moved ? <Button size="small" icon={<ReloadOutlined aria-hidden="true" />}
          aria-label="Reset label position"
          onClick={() => commitEdits(resetHklMove(editsRef.current, selectedHkl.id))} /> : null}
        <Button size="small" danger icon={<DeleteOutlined aria-hidden="true" />}
          aria-label="Remove hkl label"
          onClick={() => {
            commitEdits(hideHkl(editsRef.current, selectedHkl.id));
            markPendingHidden([{ kind: 'hkl', id: selectedHkl.id }]);
            setSelectedList([]);
          }} />
      </> : null}
      {selectedText ? <>
        <Input size="small" aria-label="Edit text box" style={{ width: 150 }}
          value={(edits.text_boxes.find(tb => tb.id === selectedText.id) || selectedText).text}
          onChange={e => commitEdits(updateTextBox(editsRef.current, selectedText.id, { text: e.target.value }), { immediate: false, burst: true })} />
        <div className="dara-figure-swatches" role="group" aria-label="Text color">
          {colorPalette.map(c => {
            const active = (edits.text_boxes.find(tb => tb.id === selectedText.id)?.color || selectedText.color) === c;
            return <button key={c} type="button" className={`dara-figure-swatch${active ? ' is-active' : ''}`}
              style={{ background: c }} aria-label={`Color ${c}`}
              onClick={() => commitEdits(updateTextBox(editsRef.current, selectedText.id, { color: c }))} />;
          })}
        </div>
        <Button size="small"
          type={(edits.text_boxes.find(tb => tb.id === selectedText.id)?.boxed ?? selectedText.boxed) ? 'primary' : 'default'}
          onClick={() => commitEdits(updateTextBox(editsRef.current, selectedText.id, {
            boxed: !(edits.text_boxes.find(tb => tb.id === selectedText.id)?.boxed ?? selectedText.boxed),
          }))}>
          Box
        </Button>
        <Select size="small" aria-label="Font size" style={{ width: 64 }}
          value={edits.text_boxes.find(tb => tb.id === selectedText.id)?.fontsize ?? selectedText.fontsize}
          options={[7, 8, 9, 10, 11, 12].map(v => ({ value: v, label: `${v}pt` }))}
          onChange={v => commitEdits(updateTextBox(editsRef.current, selectedText.id, { fontsize: v }))} />
        <Button size="small" danger icon={<DeleteOutlined aria-hidden="true" />}
          aria-label="Delete text box"
          onClick={() => {
            commitEdits(removeTextBox(editsRef.current, selectedText.id));
            markPendingHidden([{ kind: 'text', id: selectedText.id }]);
            setSelectedList([]);
          }} />
      </> : null}
      {selectedLegend ? <>
        <span className="dara-figure-floatbar-title">Legend</span>
        <Button size="small" onClick={() => setRightTab('labels')}>Rename</Button>
        {edits.legend_pos ? <Button size="small" icon={<ReloadOutlined aria-hidden="true" />}
          aria-label="Reset legend position"
          onClick={() => commitEdits(resetLegend(editsRef.current))} /> : null}
        <Button size="small" danger
          onClick={() => {
            commitEdits(setLegendHidden(editsRef.current, true));
            markPendingHidden([{ kind: 'legend', id: 'legend' }]);
            setSelectedList([]);
          }}>
          Hide
        </Button>
      </> : null}
    </div>;
  };

  const styleControls = <div className="dara-figure-choices">
    {rietveld ? <>
      <Choice label="Miller indices" value={effectiveStyle.peaks} onChange={set('peaks')}
        options={[{ value: 'hkl', label: 'Shown' }, { value: 'none', label: 'Hidden' }]} />
      <Choice label="Phase labels" value={effectiveStyle.names || 'legend'} onChange={set('names')}
        options={[
          { value: 'legend', label: 'Legend' },
          { value: 'strips', label: 'Above ticks' },
          { value: 'yaxis', label: 'On Y-axis' },
        ]} />
    </> : <>
      <Choice label="Peak labels" value={effectiveStyle.peaks} onChange={set('peaks')}
        options={[{ value: 'hkl', label: 'hkl' }, { value: 'symbols', label: 'Symbols' }, { value: 'none', label: 'None' }]} />
      <Choice label="Reference bars" value={effectiveStyle.bars} onChange={set('bars')}
        options={[{ value: true, label: 'Shown' }, { value: false, label: 'Hidden' }]} />
      <Choice label="Phase labels" value={effectiveNamesMode} onChange={set('names')}
        options={[
          { value: 'legend', label: 'Legend' },
          { value: 'strips', label: 'Above bars', disabled: !effectiveStyle.bars },
          { value: 'yaxis', label: 'On Y-axis', disabled: !effectiveStyle.bars },
        ]} />
    </>}
    <Checkbox checked={Boolean(style.reportHkl)} onChange={event => set('reportHkl')(event.target.checked)}>
      Also show hkl in downloaded reports
    </Checkbox>
    {zoomRange === undefined ? null : <>
      <Choice label="2θ range" value={effectiveRange} onChange={set('range')}
        options={[
          { value: 'full', label: 'Full' },
          { value: 'zoom', label: zoomText, disabled: !hasZoom },
          { value: 'custom', label: 'Custom' },
        ]} />
      {effectiveRange === 'custom' ? <>
        <Space size={8} wrap>
          <InputNumber size="small" aria-label="Custom 2θ min" placeholder="Min" step={0.5} style={{ width: 108 }}
            min={hasFull ? Number(fullRange[0]) : undefined} max={hasFull ? Number(fullRange[1]) : undefined}
            value={customMin} onChange={setCustomMin} addonAfter="°" />
          <span>–</span>
          <InputNumber size="small" aria-label="Custom 2θ max" placeholder="Max" step={0.5} style={{ width: 108 }}
            min={hasFull ? Number(fullRange[0]) : undefined} max={hasFull ? Number(fullRange[1]) : undefined}
            value={customMax} onChange={setCustomMax} addonAfter="°" />
        </Space>
        {!customRange ? (
          <div style={{ color: 'var(--dara-fail)', fontSize: 'var(--dara-font-12)', marginTop: 4 }} role="alert">
            Enter valid 2θ min and max (max must exceed min).
          </div>
        ) : null}
      </> : null}
    </>}
    <div className="dara-figure-choice">
      <span className="dara-figure-choice-label">Width</span>
      <div className="dara-figure-dim-row">
        <Radio.Group size="small" optionType="button" buttonStyle="solid"
          value={[85, 170].includes(effectiveStyle.widthMm) ? effectiveStyle.widthMm : null}
          onChange={e => set('widthMm')(e.target.value)}
          options={[{ value: 85, label: '85 mm' }, { value: 170, label: '170 mm' }]} />
        <InputNumber size="small" aria-label="Figure width mm" min={40} max={250} step={5} style={{ width: 92 }}
          addonAfter="mm" value={effectiveStyle.widthMm}
          onChange={v => { if (v != null && Number.isFinite(Number(v))) set('widthMm')(Math.min(250, Math.max(40, Number(v)))); }} />
      </div>
    </div>
    {isInteractive ? <div className="dara-figure-choice">
      <span className="dara-figure-choice-label">Height ratio</span>
      <div className="dara-figure-dim-row">
        <Radio.Group size="small" optionType="button" buttonStyle="solid"
          value={edits.height_ratio === 0.54 ? 0.54 : edits.height_ratio === 0.88 ? 0.88 : edits.height_ratio === null ? null : 'custom'}
          onChange={e => {
            if (e.target.value !== 'custom') commitEdits(setHeightRatio(editsRef.current, e.target.value), { immediate: true });
          }}
          options={[
            { value: 0.54, label: 'Short' },
            { value: null, label: 'Standard' },
            { value: 0.88, label: 'Tall' },
          ]} />
        <InputNumber size="small" aria-label="Height ratio" min={0.35} max={1.30} step={0.05} style={{ width: 72 }}
          placeholder={meta?.height_ratio != null ? String(meta.height_ratio) : '0.68'}
          value={edits.height_ratio}
          onChange={v => commitEdits(setHeightRatio(editsRef.current, v), { immediate: false, burst: true })} />
      </div>
    </div> : null}
    <Choice label="Format" value={effectiveStyle.format} onChange={set('format')}
      options={[{ value: 'png', label: 'PNG' }, { value: 'svg', label: 'SVG' }, { value: 'pdf', label: 'PDF' }]} />
    {effectiveStyle.format === 'png' ? <Choice label="DPI" value={effectiveStyle.dpi} onChange={set('dpi')}
      options={[{ value: 300, label: '300' }, { value: 600, label: '600' }]} /> : null}
  </div>;

  const labelsControls = <div className="dara-figure-choices">
    {(meta?.phases || []).length ? <div className="dara-figure-choice">
      <span className="dara-figure-choice-label">Phase names</span>
      <div className="dara-figure-phase-list">
        {meta.phases.map(phase => (
          <div key={phase.key} className="dara-figure-phase-row">
            <span className="dara-figure-phase-dot" style={{ background: phase.color }} aria-hidden="true" />
            <Input
              size="small"
              ref={el => { phaseInputRefs.current[phase.key] = el; }}
              aria-label={`Phase label ${phase.default_plain}`}
              placeholder={phase.default_plain}
              value={edits.phase_labels[phase.key] ?? ''}
              onChange={e => commitEdits(setPhaseLabel(editsRef.current, phase.key, e.target.value), { immediate: false, burst: true })}
            />
          </div>
        ))}
      </div>
    </div> : null}
    <div className="dara-figure-choice">
      <span className="dara-figure-choice-label">Legend</span>
      <div className="dara-figure-legend-row">
        <label className="dara-figure-switch-label">
          <Switch size="small" checked={!edits.legend_hidden}
            onChange={checked => commitEdits(setLegendHidden(editsRef.current, !checked))} />
          <span>Show legend</span>
        </label>
        {(edits.legend_pos || edits.legend_hidden) ? (
          <Button size="small" type="link" onClick={() => commitEdits(resetLegend(editsRef.current))}>
            Reset position
          </Button>
        ) : null}
      </div>
    </div>
    <div className="dara-figure-choice">
      <span className="dara-figure-choice-label">Axis labels</span>
      <Space direction="vertical" size={6} style={{ width: '100%' }}>
        <div className="dara-figure-axis-row">
          <span className="dara-figure-axis-tag">X</span>
          <Input size="small" aria-label="X axis label"
            placeholder={meta?.default_xlabel || '2θ (°)'}
            value={edits.xlabel}
            onChange={e => commitEdits(setAxisLabel(editsRef.current, 'x', e.target.value), { immediate: false, burst: true })} />
          <InputNumber size="small" aria-label="X axis font size" min={5} max={20} step={0.5} addonAfter="pt"
            placeholder={meta?.font_defaults?.xlabel != null ? String(meta.font_defaults.xlabel) : undefined}
            value={edits.xlabel_size}
            onChange={v => commitEdits(setFontSize(editsRef.current, 'xlabel_size', v), { immediate: false, burst: true })} />
        </div>
        <div className="dara-figure-axis-row">
          <span className="dara-figure-axis-tag">Y</span>
          <Input size="small" aria-label="Y axis label"
            placeholder={meta?.default_ylabel || 'Intensity'}
            value={edits.ylabel}
            onChange={e => commitEdits(setAxisLabel(editsRef.current, 'y', e.target.value), { immediate: false, burst: true })} />
          <InputNumber size="small" aria-label="Y axis font size" min={5} max={20} step={0.5} addonAfter="pt"
            placeholder={meta?.font_defaults?.ylabel != null ? String(meta.font_defaults.ylabel) : undefined}
            value={edits.ylabel_size}
            onChange={v => commitEdits(setFontSize(editsRef.current, 'ylabel_size', v), { immediate: false, burst: true })} />
        </div>
      </Space>
    </div>
    <div className="dara-figure-choice">
      <div className="dara-figure-choice-head">
        <span className="dara-figure-choice-label">Text sizes (pt)</span>
        {anySizeCustom ? (
          <Button size="small" type="link" style={{ padding: 0, height: 'auto' }}
            onClick={() => {
              let next = editsRef.current;
              for (const k of ['xlabel_size', 'ylabel_size', 'tick_size', 'legend_size', 'hkl_size']) {
                next = setFontSize(next, k, null);
              }
              commitEdits(next);
            }}>
            Reset
          </Button>
        ) : null}
      </div>
      <div className="dara-figure-size-grid">
        <label className="dara-figure-size-cell">
          <span>Ticks</span>
          <InputNumber size="small" aria-label="Tick font size" min={5} max={18} step={0.5} style={{ width: '100%' }}
            placeholder={meta?.font_defaults?.tick != null ? String(meta.font_defaults.tick) : undefined}
            value={edits.tick_size}
            onChange={v => commitEdits(setFontSize(editsRef.current, 'tick_size', v), { immediate: false, burst: true })} />
        </label>
        <label className="dara-figure-size-cell">
          <span>Legend</span>
          <InputNumber size="small" aria-label="Legend font size" min={5} max={18} step={0.5} style={{ width: '100%' }}
            placeholder={meta?.font_defaults?.legend != null ? String(meta.font_defaults.legend) : undefined}
            value={edits.legend_size}
            onChange={v => commitEdits(setFontSize(editsRef.current, 'legend_size', v), { immediate: false, burst: true })} />
        </label>
        <label className="dara-figure-size-cell">
          <span>hkl</span>
          <InputNumber size="small" aria-label="hkl font size" min={5} max={18} step={0.5} style={{ width: '100%' }}
            placeholder={meta?.font_defaults?.hkl != null ? String(meta.font_defaults.hkl) : undefined}
            value={edits.hkl_size}
            onChange={v => commitEdits(setFontSize(editsRef.current, 'hkl_size', v), { immediate: false, burst: true })} />
        </label>
      </div>
    </div>
    {edits.hkl_hidden.length ? <div className="dara-figure-choice">
      <span className="dara-figure-choice-label">Hidden hkl (click to restore)</span>
      <div className="dara-figure-chips">
        {edits.hkl_hidden.map(id => {
          const refl = (meta?.reflections || []).find(r => r.id === id);
          return <Button key={id} size="small" className="dara-figure-chip-btn"
            onClick={() => commitEdits(unhideHkl(editsRef.current, id))}>
            {refl ? <HklBadge hkl={refl.hkl} color={refl.color} /> : id}
            <PlusOutlined aria-hidden="true" />
          </Button>;
        })}
      </div>
    </div> : null}
    {(edits.hkl_added.length || edits.text_boxes.length) ? <div className="dara-figure-choice">
      <span className="dara-figure-choice-label">Added items</span>
      <div className="dara-figure-added-list">
        {edits.hkl_added.map(item => (
          <div key={item.id} className="dara-figure-added-row">
            <button type="button" className="dara-figure-added-pick"
              onClick={() => setSelectedList([{ kind: 'hkl', id: item.id }])}>
              <HklBadge hkl={item.hkl} /> <span>{`${Number(item.two_theta).toFixed(2)}°`}</span>
            </button>
            <Button size="small" type="text" icon={<CloseOutlined aria-hidden="true" />}
              aria-label={`Remove ${item.id}`}
              onClick={() => commitEdits(hideHkl(editsRef.current, item.id))} />
          </div>
        ))}
        {edits.text_boxes.map(item => (
          <div key={item.id} className="dara-figure-added-row">
            <button type="button" className="dara-figure-added-pick"
              onClick={() => setSelectedList([{ kind: 'text', id: item.id }])}>
              {item.text}
            </button>
            <Button size="small" type="text" icon={<CloseOutlined aria-hidden="true" />}
              aria-label={`Remove ${item.text}`}
              onClick={() => commitEdits(removeTextBox(editsRef.current, item.id))} />
          </div>
        ))}
      </div>
    </div> : null}
    <div className="dara-figure-hint-note">
      Tip: drag labels to move, Ctrl+click to select multiple, click X/Y axis labels to edit text or size.
    </div>
  </div>;

  const shownUrl = isInteractive ? previewState.url : legacySrc;
  const shownLoading = isInteractive ? previewState.loading : legacyLoading;
  const shownFailed = isInteractive ? previewState.failed : Boolean(legacySrc && legacyShown.src === legacySrc && legacyShown.failed);
  const stageStyle = isInteractive && previewState.aspect
    ? { width: `min(100%, calc((100vh - 300px) * ${previewState.aspect}))` }
    : undefined;

  return <Modal title={title} open={open} onCancel={handleClose} maskClosable={!dirtyEdits} width={isInteractive ? 1060 : 960}
    style={{ maxWidth: '94vw' }} centered destroyOnClose
    footer={[
      <Button key="close" onClick={handleClose}>Close</Button>,
      isInteractive ? <Button key="download" type="primary" icon={<DownloadOutlined aria-hidden="true" />}
        loading={downloading} disabled={effectiveRange === 'custom' && !customRange}
        onClick={handleInteractiveDownload}>
        {`Download ${FORMAT_LABELS[effectiveStyle.format]}`}
      </Button> : <Button key="download" type="primary" icon={<DownloadOutlined aria-hidden="true" />}
        disabled={effectiveRange === 'custom' && !customRange}
        href={open ? hrefOf(effectiveStyle, true) : undefined} download>
        {`Download ${FORMAT_LABELS[effectiveStyle.format]}`}
      </Button>,
    ]}>
    <div className={`dara-figure-export${isInteractive ? ' is-interactive' : ''}`}
      tabIndex={-1} onKeyDown={handleStageKeyDown}>
      <div className="dara-figure-left">
        {isInteractive ? <div className="dara-figure-toolbar">
          <Radio.Group size="small" optionType="button" buttonStyle="solid" value={tool}
            onChange={e => { setTool(e.target.value); setSelectedList([]); setPeakPicker(null); setTextDraft(null); }}>
            <Radio.Button value="select"><DragOutlined aria-hidden="true" /> Select / Move</Radio.Button>
            <Radio.Button value="add-hkl"><PlusOutlined aria-hidden="true" /> Add hkl</Radio.Button>
            <Radio.Button value="add-text"><EditOutlined aria-hidden="true" /> Add text</Radio.Button>
          </Radio.Group>
          <Space size={6}>
            <Button size="small" icon={<UndoOutlined aria-hidden="true" />} disabled={!history.length}
              onClick={handleUndo}>Undo</Button>
            <Button size="small" disabled={!hasFigureEdits(edits)} onClick={handleResetEdits}>Reset edits</Button>
          </Space>
        </div> : null}
        {downloadError ? <Alert type="error" showIcon message={downloadError} style={{ marginBottom: 8 }} /> : null}
        {shownFailed ? <Alert type="error" showIcon message="The figure could not be drawn." style={{ marginBottom: 8 }} /> : null}
        <div className="dara-figure-preview" aria-busy={shownLoading}>
          {shownUrl ? (
            <div className={`dara-figure-stage${tool !== 'select' ? ' is-crosshair' : ''}`} ref={stageRef} style={stageStyle}>
              {isInteractive ? (
                <img src={shownUrl} alt="Preview of the figure" draggable={false} />
              ) : (
                <img key={shownUrl} src={shownUrl} alt="Preview of the figure"
                  onLoad={() => setLegacyShown({ src: shownUrl, failed: false })}
                  onError={() => setLegacyShown({ src: shownUrl, failed: true })} />
              )}
              {isInteractive && meta ? (
                <div className="dara-figure-overlay" onClick={handleStageClick}>
                  {meta.xlabel_box ? (
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label="X axis label (click to edit text or font size)"
                      className={`dara-figure-hit is-subtle${selectedAxis === 'xlabel' ? ' is-selected' : ''}`}
                      style={{
                        left: `${meta.xlabel_box.left * 100}%`, top: `${meta.xlabel_box.top * 100}%`,
                        width: `${meta.xlabel_box.width * 100}%`, height: `${meta.xlabel_box.height * 100}%`,
                      }}
                      onClick={e => {
                        e.stopPropagation();
                        setPeakPicker(null);
                        setTextDraft(null);
                        setSelectedList([{ kind: 'xlabel', id: 'xlabel' }]);
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedList([{ kind: 'xlabel', id: 'xlabel' }]);
                        }
                      }}
                    />
                  ) : null}

                  {meta.ylabel_box ? (
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label="Y axis label (click to edit text or font size)"
                      className={`dara-figure-hit is-subtle${selectedAxis === 'ylabel' ? ' is-selected' : ''}`}
                      style={{
                        left: `${meta.ylabel_box.left * 100}%`, top: `${meta.ylabel_box.top * 100}%`,
                        width: `${meta.ylabel_box.width * 100}%`, height: `${meta.ylabel_box.height * 100}%`,
                      }}
                      onClick={e => {
                        e.stopPropagation();
                        setPeakPicker(null);
                        setTextDraft(null);
                        setSelectedList([{ kind: 'ylabel', id: 'ylabel' }]);
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedList([{ kind: 'ylabel', id: 'ylabel' }]);
                        }
                      }}
                    />
                  ) : null}

                  {meta.legend && !meta.legend.hidden && meta.legend.width > 0 && !pendingHidden.has(selectionKey({ kind: 'legend', id: 'legend' })) ? (() => {
                    const b = meta.legend;
                    const key = selectionKey({ kind: 'legend', id: 'legend' });
                    const dragging = draggingKeys.has(key);
                    const isSel = selectedKeys.has(key);
                    return <div
                      role="button"
                      tabIndex={0}
                      aria-label="Legend (drag to move, Ctrl+click to multi-select, double-click to rename phases)"
                      className={`dara-figure-hit${isSel ? ' is-selected' : ''}${dragging ? ' is-dragging' : ''}`}
                      style={hitBoxStyle(b, key)}
                      onMouseDown={e => startDragItem(e, 'legend', 'legend', meta.legend)}
                      onDoubleClick={e => {
                        e.stopPropagation();
                        const firstKey = meta?.phases?.[0]?.key;
                        if (firstKey) focusPhaseInput(firstKey);
                        else setRightTab('labels');
                      }}
                    />;
                  })() : null}

                  {(meta.strip_labels || []).map(sl => (
                    <div
                      key={`strip-${sl.phase_index}`}
                      role="button"
                      tabIndex={0}
                      aria-label="Strip phase name (double-click to rename)"
                      className="dara-figure-hit is-subtle"
                      style={{
                        left: `${sl.box.left * 100}%`, top: `${sl.box.top * 100}%`,
                        width: `${sl.box.width * 100}%`, height: `${sl.box.height * 100}%`,
                      }}
                      onClick={e => e.stopPropagation()}
                      onDoubleClick={e => { e.stopPropagation(); focusPhaseInput(sl.key); }}
                    />
                  ))}

                  {(meta.hkl_items || []).map(item => {
                    const key = selectionKey({ kind: 'hkl', id: item.id });
                    if (pendingHidden.has(key)) return null;
                    const dragging = draggingKeys.has(key);
                    const isSel = selectedKeys.has(key);
                    return <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`hkl (${item.hkl.join(' ')}) at ${item.two_theta.toFixed(2)}°`}
                      className={`dara-figure-hit${isSel ? ' is-selected' : ''}${dragging ? ' is-dragging' : ''}`}
                      style={hitBoxStyle(item.box, key)}
                      onMouseDown={e => startDragItem(e, 'hkl', item.id, item)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedList(prev => toggleSelection(prev, { kind: 'hkl', id: item.id }, Boolean(e.ctrlKey || e.metaKey || e.shiftKey)));
                        }
                      }}
                    />;
                  })}

                  {(meta.text_items || []).map(item => {
                    const key = selectionKey({ kind: 'text', id: item.id });
                    if (pendingHidden.has(key)) return null;
                    const dragging = draggingKeys.has(key);
                    const isSel = selectedKeys.has(key);
                    return <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Text box: ${item.text}`}
                      className={`dara-figure-hit${isSel ? ' is-selected' : ''}${dragging ? ' is-dragging' : ''}`}
                      style={hitBoxStyle(item.box, key)}
                      onMouseDown={e => startDragItem(e, 'text', item.id, item)}
                    />;
                  })}

                  {renderFloatBar()}

                  {peakPicker ? (
                    <div className="dara-figure-popover"
                      style={{ left: `${peakPicker.fx * 100}%`, top: `${peakPicker.fy * 100}%` }}
                      onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
                      <div className="dara-figure-popover-head">
                        <span>{`Add hkl near ${peakPicker.twoTheta.toFixed(2)}°`}</span>
                        <Button size="small" type="text" icon={<CloseOutlined aria-hidden="true" />}
                          aria-label="Close reflection picker" onClick={() => setPeakPicker(null)} />
                      </div>
                      {peakPicker.candidates.length > 1 ? (
                        <div className="dara-figure-popover-hint">Ctrl+click to add multiple</div>
                      ) : null}
                      {peakPicker.candidates.length ? (
                        <div className="dara-figure-refl-list">
                          {peakPicker.candidates.map(c => {
                            const already = activeAutoHklIds.has(c.id) || edits.hkl_added.some(item => item.id === c.id);
                            return <button key={c.id} type="button" className="dara-figure-refl-opt"
                              disabled={already}
                              onClick={e => {
                                const autoEnabled = effectiveStyle.peaks === 'hkl';
                                const keepOpen = Boolean(e.ctrlKey || e.metaKey);
                                commitEdits(addHkl(editsRef.current, c, autoEnabled));
                                if (!keepOpen) {
                                  setPeakPicker(null);
                                  setSelectedList([{ kind: 'hkl', id: c.id }]);
                                }
                              }}>
                              <span className="dara-figure-phase-dot" style={{ background: c.color }} aria-hidden="true" />
                              <HklBadge hkl={c.hkl} color={c.color} />
                              <span className="dara-figure-refl-phase">{c.phase_name}</span>
                              <span className="dara-figure-refl-meta">{`${c.two_theta.toFixed(2)}°, ${c.rel_pct.toFixed(0)}%`}</span>
                            </button>;
                          })}
                        </div>
                      ) : <div className="dara-figure-popover-empty">No phase reflection near this 2θ.</div>}
                    </div>
                  ) : null}

                  {textDraft ? (
                    <div className="dara-figure-popover"
                      style={{ left: `${textDraft.fx * 100}%`, top: `${textDraft.fy * 100}%`, width: 230 }}
                      onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
                      <div className="dara-figure-popover-head">
                        <span>Add text box</span>
                        <Button size="small" type="text" icon={<CloseOutlined aria-hidden="true" />}
                          aria-label="Cancel text box" onClick={() => setTextDraft(null)} />
                      </div>
                      <Space direction="vertical" size={6} style={{ width: '100%' }}>
                        <Input
                          size="small"
                          autoFocus
                          aria-label="New text box content"
                          placeholder="Label text (e.g. ZnO, 500 °C)"
                          value={textDraft.text}
                          onChange={e => setTextDraft(prev => ({ ...prev, text: e.target.value }))}
                          onPressEnter={e => {
                            const val = (e?.currentTarget?.value ?? textDraft.text).trim();
                            if (!val) return;
                            const id = `tb-${Date.now()}`;
                            commitEdits(addTextBox(editsRef.current, { ...textDraft, text: val, id }));
                            setTextDraft(null);
                            setSelectedList([{ kind: 'text', id }]);
                            setTool('select');
                          }}
                        />
                        <div className="dara-figure-popover-row">
                          <div className="dara-figure-swatches">
                            {colorPalette.map(c => (
                              <button key={c} type="button"
                                className={`dara-figure-swatch${textDraft.color === c ? ' is-active' : ''}`}
                                style={{ background: c }} aria-label={`Color ${c}`}
                                onClick={() => setTextDraft(prev => ({ ...prev, color: c }))} />
                            ))}
                          </div>
                          <Checkbox checked={textDraft.boxed}
                            onChange={e => setTextDraft(prev => ({ ...prev, boxed: e.target.checked }))}>
                            Box
                          </Checkbox>
                          <Button size="small" type="primary" disabled={!textDraft.text.trim()}
                            onClick={() => {
                              const id = `tb-${Date.now()}`;
                              commitEdits(addTextBox(editsRef.current, { ...textDraft, id }));
                              setTextDraft(null);
                              setSelectedList([{ kind: 'text', id }]);
                              setTool('select');
                            }}>
                            Add
                          </Button>
                        </div>
                      </Space>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {shownLoading && !shownUrl ? <div className="dara-figure-preview-wait" style={{ flexDirection: 'column', gap: 8 }}>
            <Spin />
            <span>Drawing figure…</span>
          </div> : null}
          {shownLoading && shownUrl ? <div className="dara-figure-preview-updating" aria-live="polite">
            <Spin size="small" />
            <span>Updating…</span>
          </div> : null}
        </div>
      </div>
      {isInteractive ? (
        <Tabs size="small" activeKey={rightTab} onChange={setRightTab} className="dara-figure-side-tabs" items={[
          { key: 'style', label: 'Style', children: styleControls },
          { key: 'labels', label: 'Labels', children: labelsControls },
        ]} />
      ) : styleControls}
    </div>
  </Modal>;
}
