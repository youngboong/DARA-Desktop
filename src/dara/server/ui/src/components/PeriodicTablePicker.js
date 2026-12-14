import React from 'react';
import styled from 'styled-components';
import { Button, Tag } from 'antd';
import { StarFilled } from '@ant-design/icons';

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
  .dara-pt-dot.is-allowed {
    background: var(--dara-accent-bg);
    border-color: var(--dara-accent);
  }
  .dara-pt-dot.is-required {
    background: var(--dara-review-bg);
    border: 1.5px solid var(--dara-review);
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
  .dara-pt-marker {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 9px;
    color: var(--dara-text-hint);
    border: 1px dashed var(--dara-border);
    border-radius: var(--dara-radius);
    background: var(--dara-surface-sunken);
  }
  .dara-pt-series-label {
    grid-column: 1 / 4;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding-right: 4px;
    font-size: 10px;
    color: var(--dara-text-hint);
  }
  .dara-pt-cell {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: ${props => (props.$compact ? '26px' : '30px')};
    padding: 0;
    border: 1px solid var(--dara-border);
    border-radius: var(--dara-radius);
    background: var(--dara-surface);
    color: var(--dara-text);
    cursor: pointer;
    line-height: 1;
    transition: background-color 0.1s, border-color 0.1s;
  }
  .dara-pt-cell:hover {
    background: var(--dara-surface-sunken);
    border-color: var(--dara-border-strong);
  }
  .dara-pt-cell .dara-pt-z {
    font-size: 8px;
    color: var(--dara-text-hint);
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .dara-pt-cell .dara-pt-sym {
    font-size: ${props => (props.$compact ? '10px' : '11px')};
    font-weight: 500;
    margin-top: 1px;
  }
  .dara-pt-cell.is-allowed {
    background: var(--dara-accent-bg);
    border-color: var(--dara-accent);
    color: var(--dara-accent-hover);
  }
  .dara-pt-cell.is-allowed .dara-pt-z {
    color: var(--dara-accent);
  }
  .dara-pt-cell.is-allowed .dara-pt-sym {
    font-weight: 600;
  }
  .dara-pt-cell.is-required {
    background: var(--dara-review-bg);
    border: 1.5px solid var(--dara-review);
    color: var(--dara-review);
  }
  .dara-pt-cell.is-required .dara-pt-z {
    color: var(--dara-review);
  }
  .dara-pt-cell.is-required .dara-pt-sym {
    font-weight: 700;
  }
  .dara-pt-star {
    position: absolute;
    top: 1px;
    right: 1px;
    font-size: 6px;
    color: var(--dara-review);
    pointer-events: none;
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
  .dara-pt-empty {
    color: var(--dara-text-hint);
  }
`;

/**
 * Compact 18-column periodic table with 3-state element filtering:
 * Excluded (off) -> Optional (allowed, blue tint) -> Required (must include, amber tint) -> Excluded.
 * When `showRequired` is false, toggles between Excluded and Optional.
 */
export default function PeriodicTablePicker({
  allowed = [],
  required = [],
  onChange,
  showRequired = true,
  compact = false,
}) {
  const requiredSet = new Set(showRequired ? (required || []) : []);
  const allowedList = Array.from(new Set([...(allowed || []), ...requiredSet]));
  const allowedSet = new Set(allowedList);

  const emit = (nextAllowed, nextRequired) => {
    if (onChange) onChange({ allowed: nextAllowed, required: showRequired ? nextRequired : [] });
  };

  const toggle = symbol => {
    const isReq = requiredSet.has(symbol);
    const isAll = allowedSet.has(symbol);
    if (!isAll && !isReq) {
      // Off -> Allowed
      emit([...allowedList, symbol], [...requiredSet]);
    } else if (showRequired && isAll && !isReq) {
      // Allowed -> Required (stays in allowed)
      emit(allowedList, [...requiredSet, symbol]);
    } else {
      // Required -> Off (or Allowed -> Off when showRequired is false)
      emit(allowedList.filter(el => el !== symbol), [...requiredSet].filter(el => el !== symbol));
    }
  };

  const remove = symbol => {
    emit(allowedList.filter(el => el !== symbol), [...requiredSet].filter(el => el !== symbol));
  };

  const clearAll = () => emit([], []);

  const gridRow = row => (row >= 8 ? row + 1 : row);

  return (
    <PickerWrap $compact={compact}>
      <div className="dara-pt-legend">
        <span>{showRequired ? 'Click: Allowed → Required → Off' : 'Click: Allowed → Off'}</span>
        <span className="dara-pt-legend-items">
          <span className="dara-pt-swatch"><i className="dara-pt-dot is-allowed" aria-hidden="true" />Allowed</span>
          {showRequired ? (
            <span className="dara-pt-swatch"><i className="dara-pt-dot is-required" aria-hidden="true" />Required</span>
          ) : null}
        </span>
      </div>
      <div className="dara-pt-grid" role="group" aria-label="Periodic table element picker">
        <div className="dara-pt-marker" style={{ gridRow: 6, gridColumn: 3 }} aria-hidden="true">57–71</div>
        <div className="dara-pt-marker" style={{ gridRow: 7, gridColumn: 3 }} aria-hidden="true">89–103</div>
        <div className="dara-pt-spacer" style={{ gridRow: 8 }} aria-hidden="true" />
        <div className="dara-pt-series-label" style={{ gridRow: 9 }} aria-hidden="true">La–Lu</div>
        <div className="dara-pt-series-label" style={{ gridRow: 10 }} aria-hidden="true">Ac–Lr</div>
        {ELEMENTS.map(([z, symbol, name, row, col]) => {
          const isReq = requiredSet.has(symbol);
          const isAll = allowedSet.has(symbol);
          const state = isReq ? 'required' : isAll ? 'allowed' : 'off';
          return (
            <button
              key={symbol}
              type="button"
              className={`dara-pt-cell${isReq ? ' is-required' : isAll ? ' is-allowed' : ''}`}
              style={{ gridRow: gridRow(row), gridColumn: col }}
              title={`${z} ${symbol} — ${name} (${state})`}
              aria-label={`${name} (${symbol}), ${state}`}
              aria-pressed={state !== 'off'}
              onClick={() => toggle(symbol)}
            >
              {isReq ? <StarFilled className="dara-pt-star" aria-hidden="true" /> : null}
              <span className="dara-pt-z">{z}</span>
              <span className="dara-pt-sym">{symbol}</span>
            </button>
          );
        })}
      </div>
      <div className="dara-pt-footer">
        <div className="dara-pt-chips">
          {allowedList.length ? allowedList.map(symbol => {
            const isReq = requiredSet.has(symbol);
            return (
              <Tag
                key={symbol}
                color={isReq ? 'gold' : 'blue'}
                closable
                onClose={event => { event.preventDefault(); remove(symbol); }}
              >
                {isReq ? <><StarFilled style={{ fontSize: 9, marginRight: 3 }} />{symbol}</> : symbol}
              </Tag>
            );
          }) : <span className="dara-pt-empty">No elements selected</span>}
        </div>
        <Button size="small" onClick={clearAll} disabled={!allowedList.length}>Clear</Button>
      </div>
    </PickerWrap>
  );
}
