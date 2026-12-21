import React, { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { Button, Tag } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { pickerNeighbour } from './submitHelpers.mjs';

// Standard IUPAC 18-column periodic table: [Z, symbol, name, row, col]
// Lanthanides (57–71) sit in row 8 (cols 4–18); actinides (89–103) in row 9 (cols 4–18).
const ELEMENTS = [
  [1, 'H', 'Hydrogen', 1, 1], [2, 'He', 'Helium', 1, 18],
  [3, 'Li', 'Lithium', 2, 1], [4, 'Be', 'Beryllium', 2, 2],
  [5, 'B', 'Boron', 2, 13], [6, 'C', 'Carbon', 2, 14], [7, 'N', 'Nitrogen', 2, 15],
  [8, 'O', 'Oxygen', 2, 16], [9, 'F', 'Fluorine', 2, 17], [10, 'Ne', 'Neon', 2, 18],
  [11, 'Na', 'Sodium', 3, 1], [12, 'Mg', 'Magnesium', 3, 2],
  [13, 'Al', 'Aluminium', 3, 13], [14, 'Si', 'Silicon', 3, 14], [15, 'P', 'Phosphorus', 3, 15],
  [16, 'S', 'Sulfur', 3, 16], [17, 'Cl', 'Chlorine', 3, 17], [18, 'Ar', 'Argon', 3, 18],
  [19, 'K', 'Potassium', 4, 1], [20, 'Ca', 'Calcium', 4, 2], [21, 'Sc', 'Scandium', 4, 3],
  [22, 'Ti', 'Titanium', 4, 4], [23, 'V', 'Vanadium', 4, 5], [24, 'Cr', 'Chromium', 4, 6],
  [25, 'Mn', 'Manganese', 4, 7], [26, 'Fe', 'Iron', 4, 8], [27, 'Co', 'Cobalt', 4, 9],
  [28, 'Ni', 'Nickel', 4, 10], [29, 'Cu', 'Copper', 4, 11], [30, 'Zn', 'Zinc', 4, 12],
  [31, 'Ga', 'Gallium', 4, 13], [32, 'Ge', 'Germanium', 4, 14], [33, 'As', 'Arsenic', 4, 15],
  [34, 'Se', 'Selenium', 4, 16], [35, 'Br', 'Bromine', 4, 17], [36, 'Kr', 'Krypton', 4, 18],
  [37, 'Rb', 'Rubidium', 5, 1], [38, 'Sr', 'Strontium', 5, 2], [39, 'Y', 'Yttrium', 5, 3],
  [40, 'Zr', 'Zirconium', 5, 4], [41, 'Nb', 'Niobium', 5, 5], [42, 'Mo', 'Molybdenum', 5, 6],
  [43, 'Tc', 'Technetium', 5, 7], [44, 'Ru', 'Ruthenium', 5, 8], [45, 'Rh', 'Rhodium', 5, 9],
  [46, 'Pd', 'Palladium', 5, 10], [47, 'Ag', 'Silver', 5, 11], [48, 'Cd', 'Cadmium', 5, 12],
  [49, 'In', 'Indium', 5, 13], [50, 'Sn', 'Tin', 5, 14], [51, 'Sb', 'Antimony', 5, 15],
  [52, 'Te', 'Tellurium', 5, 16], [53, 'I', 'Iodine', 5, 17], [54, 'Xe', 'Xenon', 5, 18],
  [55, 'Cs', 'Cesium', 6, 1], [56, 'Ba', 'Barium', 6, 2],
  [72, 'Hf', 'Hafnium', 6, 4], [73, 'Ta', 'Tantalum', 6, 5], [74, 'W', 'Tungsten', 6, 6],
  [75, 'Re', 'Rhenium', 6, 7], [76, 'Os', 'Osmium', 6, 8], [77, 'Ir', 'Iridium', 6, 9],
  [78, 'Pt', 'Platinum', 6, 10], [79, 'Au', 'Gold', 6, 11], [80, 'Hg', 'Mercury', 6, 12],
  [81, 'Tl', 'Thallium', 6, 13], [82, 'Pb', 'Lead', 6, 14], [83, 'Bi', 'Bismuth', 6, 15],
  [84, 'Po', 'Polonium', 6, 16], [85, 'At', 'Astatine', 6, 17], [86, 'Rn', 'Radon', 6, 18],
  [87, 'Fr', 'Francium', 7, 1], [88, 'Ra', 'Radium', 7, 2],
  [104, 'Rf', 'Rutherfordium', 7, 4], [105, 'Db', 'Dubnium', 7, 5], [106, 'Sg', 'Seaborgium', 7, 6],
  [107, 'Bh', 'Bohrium', 7, 7], [108, 'Hs', 'Hassium', 7, 8], [109, 'Mt', 'Meitnerium', 7, 9],
  [110, 'Ds', 'Darmstadtium', 7, 10], [111, 'Rg', 'Roentgenium', 7, 11], [112, 'Cn', 'Copernicium', 7, 12],
  [113, 'Nh', 'Nihonium', 7, 13], [114, 'Fl', 'Flerovium', 7, 14], [115, 'Mc', 'Moscovium', 7, 15],
  [116, 'Lv', 'Livermorium', 7, 16], [117, 'Ts', 'Tennessine', 7, 17], [118, 'Og', 'Oganesson', 7, 18],
  // Lanthanides
  [57, 'La', 'Lanthanum', 8, 4], [58, 'Ce', 'Cerium', 8, 5], [59, 'Pr', 'Praseodymium', 8, 6],
  [60, 'Nd', 'Neodymium', 8, 7], [61, 'Pm', 'Promethium', 8, 8], [62, 'Sm', 'Samarium', 8, 9],
  [63, 'Eu', 'Europium', 8, 10], [64, 'Gd', 'Gadolinium', 8, 11], [65, 'Tb', 'Terbium', 8, 12],
  [66, 'Dy', 'Dysprosium', 8, 13], [67, 'Ho', 'Holmium', 8, 14], [68, 'Er', 'Erbium', 8, 15],
  [69, 'Tm', 'Thulium', 8, 16], [70, 'Yb', 'Ytterbium', 8, 17], [71, 'Lu', 'Lutetium', 8, 18],
  // Actinides
  [89, 'Ac', 'Actinium', 9, 4], [90, 'Th', 'Thorium', 9, 5], [91, 'Pa', 'Protactinium', 9, 6],
  [92, 'U', 'Uranium', 9, 7], [93, 'Np', 'Neptunium', 9, 8], [94, 'Pu', 'Plutonium', 9, 9],
  [95, 'Am', 'Americium', 9, 10], [96, 'Cm', 'Curium', 9, 11], [97, 'Bk', 'Berkelium', 9, 12],
  [98, 'Cf', 'Californium', 9, 13], [99, 'Es', 'Einsteinium', 9, 14], [100, 'Fm', 'Fermium', 9, 15],
  [101, 'Md', 'Mendelevium', 9, 16], [102, 'No', 'Nobelium', 9, 17], [103, 'Lr', 'Lawrencium', 9, 18],
];
const CELLS = ELEMENTS.map(([, symbol, , row, col]) => [symbol, row, col]); // the geometry the arrow keys follow

const elementBlock = (row, col) => {
  if (row >= 8) return 'f';
  if (col === 18) return 'noble';
  if (col <= 2) return 's';
  if (col <= 12) return 'd';
  return 'p';
};

const PickerWrap = styled.div`
  width: ${props => (props.$compact ? '504px' : '564px')};
  max-width: min(${props => (props.$compact ? '504px' : '564px')}, calc(100vw - 48px));
  font-size: var(--dara-font-12);
  color: var(--dara-text);
  user-select: none;

  .dara-pt-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
    margin-bottom: 8px;
    color: var(--dara-text-secondary);
    font-size: var(--dara-font-12);
  }
  .dara-pt-legend-items {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .dara-pt-swatch {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .dara-pt-dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: var(--dara-radius);
    border: 1px solid var(--dara-border-strong);
    background: var(--dara-surface);
  }
  .dara-pt-dot.is-required {
    background: var(--dara-accent);
    border-color: var(--dara-accent);
  }
  .dara-pt-dot.is-selected {
    background: var(--dara-accent-bg);
    border-color: var(--dara-accent);
  }

  .dara-pt-grid {
    display: grid;
    grid-template-columns: repeat(18, minmax(0, 1fr));
    gap: 2px;
  }
  .dara-pt-spacer {
    grid-column: 1 / -1;
    height: 4px;
  }
  /* Where the two rows below belong in the table. */
  .dara-pt-marker {
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px dashed var(--dara-border);
    border-radius: var(--dara-radius);
    background: var(--dara-surface-sunken);
    color: var(--dara-text-hint);
    font-size: var(--dara-font-12);
  }
  .dara-pt-series-label {
    grid-column: 1 / 4;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding-right: 4px;
    color: var(--dara-text-hint);
  }
  .dara-pt-cell {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    height: ${props => (props.$compact ? '26px' : '30px')};
    padding: 0;
    border: 1px solid var(--dara-border);
    border-radius: var(--dara-radius);
    background: var(--dara-surface);
    color: var(--dara-text);
    font-size: var(--dara-font-12);
    font-weight: 600;
    cursor: pointer;
    line-height: 1;
    transition: background-color 0.1s, border-color 0.1s, color 0.1s;
  }
  .dara-pt-cell[data-block='s'] { background: #fbf5ee; }
  .dara-pt-cell[data-block='p'] { background: #f3f7f2; }
  .dara-pt-cell[data-block='d'] { background: #f3f5f8; }
  .dara-pt-cell[data-block='f'] { background: #f7f4f8; }
  .dara-pt-cell[data-block='noble'] { background: #f4f4f1; }
  .dara-pt-cell:hover {
    background: var(--dara-surface-sunken);
    border-color: var(--dara-border-strong);
  }
  /* The focus ring reaches over the 2 px gap: it stays above the neighbouring cells. */
  .dara-pt-cell:focus-visible {
    z-index: 1;
  }
  /* The three states differ by fill, also under the pointer right after a click. */
  .dara-pt-cell.is-required {
    background: var(--dara-accent);
    border-color: var(--dara-accent);
    color: var(--dara-surface);
  }
  .dara-pt-cell.is-required:hover {
    background: var(--dara-accent-hover);
    border-color: var(--dara-accent-hover);
  }
  .dara-pt-cell.is-selected {
    background: var(--dara-accent-bg);
    border-color: var(--dara-accent);
    color: var(--dara-accent);
  }
  .dara-pt-cell.is-selected:hover {
    background: var(--dara-accent-bg);
    border-color: var(--dara-accent-hover);
    color: var(--dara-accent-hover);
  }

  .dara-pt-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 8px;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--dara-border);
  }
  .dara-pt-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    flex: 1 1 auto;
    min-width: 0;
  }
  .dara-pt-chips .ant-tag {
    margin: 0;
    line-height: 18px;
    font-size: var(--dara-font-12);
  }
  /* Chips look like the cells of their state. */
  .dara-pt-chips .ant-tag.is-required {
    border-color: var(--dara-accent);
    background: var(--dara-accent);
    color: var(--dara-surface);
  }
  .dara-pt-chips .ant-tag.is-selected {
    border-color: var(--dara-accent);
    background: var(--dara-accent-bg);
    color: var(--dara-accent);
  }
  .dara-pt-chips .ant-tag-close-icon,
  .dara-pt-chips .ant-tag-close-icon:hover {
    color: inherit;
  }
  .dara-pt-chips .ant-tag-close-icon {
    opacity: 0.8;
  }
  .dara-pt-chips .ant-tag-close-icon:hover {
    opacity: 1;
  }
  .dara-pt-empty {
    color: var(--dara-text-hint);
  }
  /* With actions (a picker that applies on a button): Clear at the left, the actions at the right. */
  .dara-pt-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
  }
  .dara-pt-actions-end {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin-left: auto;
  }
`;

/**
 * Compact 18-column periodic table. With `showRequired` a click cycles Off -> Selected -> Required
 * -> Off (`allowed`: every selected element, `required`: those explicitly marked required); without it Off <-> On.
 * The table is one tab stop: the arrow keys move between the cells. `open` (the popover it sits in is
 * shown) moves the focus to the first selected element, else to H. `actions` (buttons of a picker that
 * applies on a button, e.g. Cancel and Apply) go to the right of a row under the chips, Clear to its left.
 */
export default function PeriodicTablePicker({
  allowed = [],
  required = [],
  onChange,
  showRequired = true,
  compact = false,
  open = false,
  actions = null,
}) {
  const requiredSet = new Set(showRequired ? (required || []) : []);
  const allowedList = Array.from(new Set([...(allowed || []), ...requiredSet]));
  const allowedSet = new Set(allowedList);
  const grid = useRef(null);
  const [active, setActive] = useState(null); // the cell that last had the focus: the table's tab stop
  const first = ELEMENTS.find(([, symbol]) => allowedSet.has(symbol))?.[1] ?? 'H'; // in table order
  const cellOf = symbol => grid.current?.querySelector(`[data-symbol="${symbol}"]`);
  useEffect(() => {
    if (!open) return undefined;
    // A frame later: in this commit the popover is still hidden; it is not placed yet, so no scrolling to it.
    const frame = requestAnimationFrame(() => cellOf(first)?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const emit = (nextAllowed, nextRequired) => {
    if (onChange) onChange({ allowed: nextAllowed, required: showRequired ? nextRequired : [] });
  };

  const toggle = symbol => {
    const isReq = requiredSet.has(symbol);
    const isAll = allowedSet.has(symbol);
    if (!isAll) {
      emit([...allowedList, symbol], [...requiredSet]); // Off -> Selected (not required by default)
    } else if (showRequired && !isReq) {
      emit(allowedList, [...requiredSet, symbol]); // Selected -> Required
    } else {
      emit(allowedList.filter(el => el !== symbol), [...requiredSet].filter(el => el !== symbol)); // -> Off
    }
  };

  const remove = symbol => {
    emit(allowedList.filter(el => el !== symbol), [...requiredSet].filter(el => el !== symbol));
  };

  const toggleChipRequired = symbol => {
    if (!showRequired) return;
    if (requiredSet.has(symbol)) emit(allowedList, [...requiredSet].filter(el => el !== symbol));
    else emit(allowedList, [...requiredSet, symbol]);
  };

  const clearAll = () => emit([], []);

  const gridRow = row => (row >= 8 ? row + 1 : row);

  return (
    <PickerWrap $compact={compact}>
      <div className="dara-pt-legend">
        <span>{showRequired ? 'Click: Select → Required → Off' : 'Click: On → Off'}</span>
        <span className="dara-pt-legend-items">
          {showRequired ? <>
            <span className="dara-pt-swatch"><i className="dara-pt-dot is-selected" aria-hidden="true" />Selected</span>
            <span className="dara-pt-swatch"><i className="dara-pt-dot is-required" aria-hidden="true" />Required: phase must contain it</span>
            <span className="dara-pt-swatch"><i className="dara-pt-dot" aria-hidden="true" />Off</span>
          </> : <span className="dara-pt-swatch"><i className="dara-pt-dot is-required" aria-hidden="true" />On</span>}
        </span>
      </div>
      <div
        className="dara-pt-grid"
        role="group"
        aria-label="Periodic table element picker"
        ref={grid}
        onKeyDown={event => {
          const from = event.target.dataset.symbol;
          if (!from || !event.key.startsWith('Arrow') || event.altKey || event.ctrlKey || event.metaKey) return;
          event.preventDefault(); // the arrows move in the table, never the page
          const next = pickerNeighbour(CELLS, from, event.key);
          if (next) cellOf(next).focus();
        }}
      >
        <div className="dara-pt-marker" style={{ gridRow: 6, gridColumn: 3 }} aria-hidden="true">*</div>
        <div className="dara-pt-marker" style={{ gridRow: 7, gridColumn: 3 }} aria-hidden="true">**</div>
        <div className="dara-pt-spacer" style={{ gridRow: 8 }} aria-hidden="true" />
        <div className="dara-pt-series-label" style={{ gridRow: 9 }} aria-hidden="true">* La–Lu</div>
        <div className="dara-pt-series-label" style={{ gridRow: 10 }} aria-hidden="true">** Ac–Lr</div>
        {ELEMENTS.map(([, symbol, name, row, col]) => {
          const isAll = allowedSet.has(symbol);
          const isReq = showRequired && isAll && requiredSet.has(symbol);
          const state = !isAll ? 'off' : isReq ? 'required' : showRequired ? 'selected' : 'on';
          return (
            <button
              key={symbol}
              type="button"
              className={`dara-pt-cell${isReq || (!showRequired && isAll) ? ' is-required' : isAll ? ' is-selected' : ''}`}
              style={{ gridRow: gridRow(row), gridColumn: col }}
              title={`${name} (${state})${isAll ? ' · Right-click to remove' : ''}`}
              aria-label={`${name} (${symbol}), ${state}`}
              aria-pressed={state !== 'off'}
              data-symbol={symbol}
              data-block={elementBlock(row, col)}
              tabIndex={symbol === (active ?? first) ? 0 : -1}
              onFocus={() => setActive(symbol)}
              onClick={() => toggle(symbol)}
              onContextMenu={event => {
                event.preventDefault();
                if (isAll) remove(symbol);
              }}
            >
              {symbol}
            </button>
          );
        })}
      </div>
      <div className="dara-pt-footer">
        <div className="dara-pt-chips">
          {allowedList.length ? allowedList.map(symbol => {
            const isReq = !showRequired || requiredSet.has(symbol);
            return (
              <Tag
                key={symbol}
                className={isReq ? 'is-required' : 'is-selected'}
                role={showRequired ? 'button' : undefined}
                tabIndex={showRequired ? 0 : undefined}
                style={showRequired ? { cursor: 'pointer' } : undefined}
                title={showRequired ? (isReq ? 'Click to mark selected (not required)' : 'Click to mark required') : undefined}
                aria-label={showRequired ? `${symbol}, ${isReq ? 'required' : 'selected'}; activate to toggle` : undefined}
                onClick={showRequired ? event => {
                  if (event.target.closest?.('.ant-tag-close-icon')) return;
                  toggleChipRequired(symbol);
                } : undefined}
                onKeyDown={showRequired ? event => {
                  if (event.target.closest?.('.ant-tag-close-icon')) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggleChipRequired(symbol);
                  }
                } : undefined}
                closable
                closeIcon={<CloseOutlined aria-hidden="true" />}
                onClose={event => { event.preventDefault(); event.stopPropagation(); remove(symbol); }}
              >
                {symbol}
              </Tag>
            );
          }) : <span className="dara-pt-empty">No elements selected</span>}
        </div>
        {actions ? null : <Button size="small" onClick={clearAll} disabled={!allowedList.length}>Clear</Button>}
      </div>
      {actions ? <div className="dara-pt-actions">
        <Button size="small" onClick={clearAll} disabled={!allowedList.length}>Clear</Button>
        <span className="dara-pt-actions-end">{actions}</span>
      </div> : null}
    </PickerWrap>
  );
}
