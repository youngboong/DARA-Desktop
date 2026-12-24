import React from 'react';
import { tidyFormula } from './composition.mjs';
import { spaceGroupParts } from './versions.mjs';
import { hklTokens } from './peakTable.mjs';

// "P2_12_12_1", "Ia-3", "C12/c1", "P-3c1", "Pbcm" or a bare "P212121": a space-group symbol, not a
// formula. Also one already written by formatSpaceGroup ("P2₁2₁2₁": subscript digits). A lattice letter,
// then only digits, glide or mirror letters and - _ / : ; without a digit or sign at least four letters
// ("Pnma"), so "Pd" or "Ca" stay formulas and a mineral name ("Bixbyite") is never a symbol.
export const isSpaceGroup = text => /^[PIFCRAB][0-9abcdemn\-_/:₀-₉\u0304]+$/.test(text) && (/[0-9\-_/₀-₉]/.test(text) || text.length >= 4);

function Segment({ text }) {
  // A database record ("COD 1010912") is plain text: its digits are not counts.
  if (/\s/.test(text)) return <>{text}</>;
  if (isSpaceGroup(text)) return <SpaceGroupSymbol symbol={text} />;
  // Two lower-case letters in a row are never in a formula: a name ("Bixbyite-type") stays as written.
  if (/[a-z]{2}/.test(text)) return <>{text}</>;
  // A structure label "ZrO2_14": the formula, then its space-group number.
  const numbered = /^(.+)_(\d{1,3})$/.exec(text);
  if (numbered) return <><Segment text={numbered[1]} />{` (${numbered[2]})`}</>;
  const parts = tidyFormula(text).split(/(\d+(?:\.\d+)?)/g).filter(Boolean);
  return <>{parts.map((part, index) => /^\d/.test(part) ? <sub key={index}>{part}</sub> : <React.Fragment key={index}>{part}</React.Fragment>)}</>;
}

// A bar on the digit itself: text-decoration overline sits at the top of the line box and read as a
// stray underscore under the line above (task page selects and tables, sweep T20).
const OVERBAR = { display: 'inline-block', lineHeight: 0.9, borderTop: '1px solid currentColor' };

/** A space-group symbol as International Tables print it: italic letters, subscript screw
 *  components, overbars on rotoinversions (Fd-3m -> Fd3̄m, P6_3mc -> P6₃mc, C12/c1 -> C2/c). */
export function SpaceGroupSymbol({ symbol }) {
  return <span>{spaceGroupParts(symbol).map((part, index) => {
    if (part.kind === 'italic') return <i key={index}>{part.text}</i>;
    if (part.kind === 'screw') return <sub key={index}>{part.text}</sub>;
    if (part.kind === 'bar') return <span key={index} style={OVERBAR}>{part.text}</span>;
    return <React.Fragment key={index}>{part.text}</React.Fragment>;
  })}</span>;
}

/** Miller indices with CSS overbars hugging negative digits (matches SpaceGroupSymbol). */
export function HklIndex({ value, brackets = false }) {
  if (value == null) return null;
  const tokens = hklTokens(value);
  if (!tokens) return <>{String(value)}</>;
  const open = brackets ? '[' : '(';
  const close = brackets ? ']' : ')';
  return <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
    {open}{tokens.items.map((part, index) => (
      <React.Fragment key={index}>
        {tokens.spaced && index > 0 ? '\u00A0' : null}
        {part.overline ? <span style={OVERBAR}>{part.text}</span> : part.text}
      </React.Fragment>
    ))}{close}
  </span>;
}

function renderTail(tail) {
  if (!tail) return null;
  return tail.split(/(\([^()]+\))/g).map((chunk, idx) => {
    const match = /^\(([^()]+)\)$/.exec(chunk);
    if (!match) return <React.Fragment key={idx}>{chunk}</React.Fragment>;
    const parts = match[1].split(', ');
    return (
      <React.Fragment key={idx}>
        ({parts.map((part, pIdx) => (
          <React.Fragment key={pIdx}>
            {pIdx ? ', ' : ''}
            {isSpaceGroup(part) ? <SpaceGroupSymbol symbol={part} /> : part}
          </React.Fragment>
        ))})
      </React.Fragment>
    );
  });
}

/** A formula with its digits as subscripts: "Li2CO3" -> Li<sub>2</sub>CO<sub>3</sub>. Plain text in, nodes out.
 *  Labels joined with ", " ("Y2O3, Ia-3", "Hematite, Fe2O3"; " · " in labels stored before) are rendered piece by piece; a trailing
 *  " (R-3c)" or " (R-3c, COD 1010912)" formats space-group symbols inside parentheses while keeping numbers/records plain. */
export default function ChemicalFormula({ formula }) {
  const [, head, tail] = /^([\s\S]*?)(\s[#(][\s\S]*)?$/.exec(String(formula || ''));
  const segments = head.split(/ · |, /);
  return <>{segments.map((segment, index) => <React.Fragment key={index}>{index ? ', ' : ''}<Segment text={segment} /></React.Fragment>)}{renderTail(tail)}</>;
}

const FORMULA_WORD = /^((?:[A-Z][a-z]?\d*(?:\.\d+)?){2,})([.,;:)]*)$/;

/** Server prose ("Ambiguous evidence for Y2O3 (Ia-3).") with formula words and parenthesized space groups formatted. */
export function FormulaText({ text }) {
  return <>{String(text ?? '').split(/(\s+)/).map((word, index) => {
    const sgMatch = /^\(([^()]+)\)([.,;:]*)$/.exec(word);
    if (sgMatch && isSpaceGroup(sgMatch[1])) {
      return <React.Fragment key={index}>(<SpaceGroupSymbol symbol={sgMatch[1]} />){sgMatch[2]}</React.Fragment>;
    }
    const match = /\d/.test(word) ? FORMULA_WORD.exec(word) : null;
    return match ? <React.Fragment key={index}><ChemicalFormula formula={match[1]} />{match[2]}</React.Fragment> : word;
  })}</>;
}
