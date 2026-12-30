"""Publication-style Rietveld fit figure (observed, calculated, background, ticks, difference).

One closed frame as in GSAS-II, FullProf and TOPAS plots: the observed points (black), the
calculated curve (red) and the background, one row of Bragg-position ticks per phase below the
pattern and the difference curve offset below the rows (grey); a legend names the curves and the
phases. Arial (Helvetica, DejaVu Sans as fallbacks) at 7-8 pt, inward ticks on all four sides, no
title or grid, colour-blind-safe phase colours (Okabe-Ito).

A fit without a calculated curve (an identification result) and a series of patterns use the
phase-identification figure of materials papers instead (:func:`pattern_figure`): the measured
pattern(s) as thin black lines, raw (background neither drawn nor subtracted), stacked with a
constant offset and labelled at the right end; under them one strip per phase with its reflections
as vertical bars in the phase's colour; a legend at the upper right names each phase with
formula and space group (the database record is in the report's phase table); the Miller indices of the strongest lines are written over the top
pattern in the colour of their phase (materials papers label peaks by hkl far more often than by symbol).
"""

from __future__ import annotations

import io
import re
import threading
from contextlib import contextmanager
from typing import Literal

import numpy as np

from dara.miller import space_group_number, usual_hkl as _usual_hkl, usual_hkl_lookup

_RENDER_LOCK = threading.Lock()
_OVERLINE_PATCHED = False
_CJK_FONT_CANDIDATES = (
    "Malgun Gothic",
    "NanumGothic",
    "AppleGothic",
    "Noto Sans CJK KR",
    "Noto Sans KR",
    "Yu Gothic",
    "SimHei",
)
_CJK_FONT_CACHE: str | None = None
_CJK_FONT_RESOLVED = False


def _cjk_font() -> str | None:
    """Return the first installed sans-serif CJK font family, cached across renders."""
    global _CJK_FONT_CACHE, _CJK_FONT_RESOLVED
    if _CJK_FONT_RESOLVED:
        return _CJK_FONT_CACHE
    try:
        from matplotlib import font_manager

        available = {entry.name for entry in font_manager.fontManager.ttflist}
        for name in _CJK_FONT_CANDIDATES:
            if name in available:
                _CJK_FONT_CACHE = name
                break
    except Exception:  # noqa: BLE001
        _CJK_FONT_CACHE = None
    _CJK_FONT_RESOLVED = True
    return _CJK_FONT_CACHE


def _has_cjk(value) -> bool:
    """Return True if any nested string in ``value`` contains Hangul or CJK characters."""
    if value is None:
        return False
    if isinstance(value, str):
        return any(
            "\u1100" <= ch <= "\u11ff"
            or "\u3000" <= ch <= "\u30ff"
            or "\u3130" <= ch <= "\u318f"
            or "\u4e00" <= ch <= "\u9fff"
            or "\uac00" <= ch <= "\ud7a3"
            for ch in value
        )
    if isinstance(value, dict):
        return any(_has_cjk(k) or _has_cjk(v) for k, v in value.items())
    if isinstance(value, (list, tuple, set)):
        return any(_has_cjk(item) for item in value)
    return False


def _fix_mathtext_overline() -> None:
    """Fix Matplotlib's ``Parser.overline`` baseline shift for digits with negative depth.

    In Matplotlib's mathtext, ``Parser.overline`` passes ``depth = body.depth`` to ``Vlist.vpack``;
    for Arial digits ``body.depth`` is slightly negative while ``Hlist([body]).depth`` is ``0``,
    which shifts overlined digits off the baseline and leaves the bar floating far above the glyph.
    """
    global _OVERLINE_PATCHED
    if _OVERLINE_PATCHED:
        return
    try:
        import matplotlib._mathtext as mt
        from matplotlib import mathtext

        def _aligned_overline(self, toks):
            body = toks["body"]
            state = self.get_state()
            thickness = state.get_current_underline_thickness()
            # Natural Vlist packing with an explicit Kern keeps the overlined glyph on the
            # exact same baseline as neighbouring digits (unlike Matplotlib's Glue('fill') +
            # vpack('exactly', body.depth), which shifts digits with negative depth off-line).
            rightside = mt.Vlist([mt.Hrule(state), mt.Kern(2.0 * thickness), mt.Hlist([body])])
            rightside.vpack()
            return [mt.Hlist([rightside])]

        mt.Parser.overline = _aligned_overline
        mathtext.MathTextParser._parser = None
        if hasattr(mathtext.MathTextParser, "_parse_cached"):
            mathtext.MathTextParser._parse_cached.cache_clear()
    except Exception:  # noqa: BLE001 - best-effort compatibility across Matplotlib versions
        pass
    _OVERLINE_PATCHED = True

DPI_RANGE = (72, 1200)
WIDTH_MM_RANGE = (40.0, 250.0)
HEIGHT_RATIO = 0.68
FONT_SIZE = 8
EXCLUDED_LABEL = "Excluded from refinement"


def _font_size(width_mm: float) -> float:
    """Axis/tick font size (pt): 8 pt at single column (85 mm), scaling to 10 pt at double column (170 mm)."""
    return round(FONT_SIZE + 2.0 * min(max((float(width_mm) - 85.0) / 85.0, 0.0), 1.0), 1)


def _custom_size(custom: dict | None, key: str, default: float, lo: float, hi: float) -> float:
    if not isinstance(custom, dict):
        return default
    raw = custom.get(key)
    if raw is None or isinstance(raw, bool):
        return default
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return default
    if not np.isfinite(value):
        return default
    return min(max(value, lo), hi)


@contextmanager
def _hidden_artists(artists):
    items = [artist for artist in artists if artist is not None]
    saved = [artist.get_visible() for artist in items]
    for artist in items:
        artist.set_visible(False)
    try:
        yield
    finally:
        for artist, vis in zip(items, saved):
            artist.set_visible(vis)


def _style_yaxis_phase_ticks(ax, n_numeric: int, colors: list[str], tick_size: float, legend_size: float) -> list[object]:
    phase_labels = []
    for idx, tick in enumerate(ax.yaxis.get_major_ticks()):
        if idx < n_numeric:
            tick.label1.set_fontsize(tick_size)
        else:
            tick.tick1line.set_visible(False)
            tick.tick2line.set_visible(False)
            tick.label1.set_color(colors[(idx - n_numeric) % len(colors)])
            tick.label1.set_fontsize(legend_size)
            phase_labels.append(tick.label1)
    return phase_labels


def _default_label(name: str) -> str:
    """Figure label of a phase: name, formula and space group ("Zincite, ZnO (*P*6₃*mc*)"; the name
    left out when it is the formula), in mathtext with the text font (Arial has no Unicode subscript
    digits). Never the database record: that is in the report's phase table."""
    try:
        from dara.plot import COMMON_PHASE_NAMES, display_formula_of, hydroxide, spacegroup_mathtext, spacegroup_symbol

        match = re.match(r"^(.+?)_(\d+)(?:_\(|$)", str(name))
        if not match:
            return str(name).replace("$", r"\$")
        formula, group = match.groups()
        common = COMMON_PHASE_NAMES.get((formula, group))
        shown = hydroxide(display_formula_of(name) or formula).replace("$", r"\$")
        text = re.sub(r"(\d+(?:\.\d+)?)", lambda found: r"$\mathregular{_{%s}}$" % found.group(1), shown)
        if common and common != shown:
            text = f"{common}, {text}"
        try:
            text += f" ({spacegroup_mathtext(spacegroup_symbol(group))})"
        except ValueError:
            pass
        return text
    except Exception:
        return str(name).replace("$", r"\$")


_CUSTOM_SCRIPT_RE = re.compile(r"(_\{[^}]+\}|\^\{[^}]+\}|_\d+(?:\.\d+)?)")
_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


def _default_plain_label(name: str) -> str:
    """Plain-text label of a phase (e.g. ``Bi2O3 (P21/c)``) for editable figure fields."""
    try:
        from dara.plot import COMMON_PHASE_NAMES, display_formula_of, hydroxide, spacegroup_symbol, spacegroup_tokens

        match = re.match(r"^(.+?)_(\d+)(?:_\(|$)", str(name))
        if not match:
            return str(name)
        formula, group = match.groups()
        common = COMMON_PHASE_NAMES.get((formula, group))
        shown = hydroxide(display_formula_of(name) or formula)
        text = f"{common}, {shown}" if common and common != shown else shown
        try:
            sg = "".join(f"-{tok}" if kind == "bar" else tok for kind, tok in spacegroup_tokens(spacegroup_symbol(group)))
            text += f" ({sg})"
        except ValueError:
            pass
        return text
    except Exception:
        return str(name)


def _custom_mathtext(text: str) -> str:
    """Escape ``$`` and convert ``_{...}``, ``^{...}``, ``_123`` tokens into Matplotlib mathtext."""
    from matplotlib.mathtext import MathTextParser

    raw = str(text or "")[:160].replace("$", r"\$")
    parser = MathTextParser("path")

    def _escape_script(inner: str) -> str:
        return (
            inner.replace("\\", r"\\")
            .replace("{", r"\{")
            .replace("}", r"\}")
            .replace("%", r"\%")
            .replace("#", r"\#")
        )

    def _sub(match: re.Match) -> str:
        tok = match.group(1)
        if tok.startswith("_"):
            inner = tok[2:-1] if tok.startswith("_{") else tok[1:]
            candidate = r"$\mathregular{_{%s}}$" % _escape_script(inner)
        else:
            inner = tok[2:-1]
            candidate = r"$\mathregular{^{%s}}$" % _escape_script(inner)
        try:
            parser.parse(candidate)
        except ValueError:
            return tok
        return candidate

    return _CUSTOM_SCRIPT_RE.sub(_sub, raw)


def _hkl_id(phase_index: int, two_theta: float, indices) -> str:
    h, k, l = int(indices[0]), int(indices[1]), int(indices[2])
    return f"{int(phase_index)}:{round(float(two_theta), 3):.3f}:({h} {k} {l})"


def _parse_hkl_text(text: str) -> list[int] | None:
    """Extract three integer Miller indices from ``_hkl_text`` output (best effort)."""
    s = str(text or "").strip()
    if s.startswith("$") and s.endswith("$"):
        s = s[1:-1]
    s = s.strip()
    if s.startswith("(") and s.endswith(")"):
        s = s[1:-1]
    tokens = re.findall(r"\\overline\{(\d+)\}|(-?\d+)", s)
    if not tokens:
        return None
    compact = " " not in s and "\\ " not in s
    flat: list[int] = []
    for neg, pos in tokens:
        if neg:
            flat.append(-int(neg))
        elif compact and not pos.startswith("-"):
            flat.extend(int(ch) for ch in pos)
        elif pos:
            flat.append(int(pos))
    return flat[:3] if len(flat) == 3 else None


def _bbox_norm(bbox, fig_w: float, fig_h: float) -> dict[str, float]:
    w = max(float(fig_w), 1.0)
    h = max(float(fig_h), 1.0)
    x0, x1 = sorted((float(bbox.x0), float(bbox.x1)))
    y0, y1 = sorted((float(bbox.y0), float(bbox.y1)))
    return {
        "left": round(max(0.0, min(1.0, x0 / w)), 6),
        "top": round(max(0.0, min(1.0, 1.0 - y1 / h)), 6),
        "width": round(max(0.0, min(1.0, (x1 - x0) / w)), 6),
        "height": round(max(0.0, min(1.0, (y1 - y0) / h)), 6),
    }


def phase_reflections_meta(refinement, phase_names: list[str], colors: list[str], low: float, high: float) -> list[dict]:
    """Candidate reflections per phase in ``low``–``high`` (``rel_pct >= 0.5``, strongest first)."""
    try:
        import pandas as pd

        frame = pd.DataFrame(getattr(refinement, "peak_data", None))
        if not {"2theta", "intensity", "h", "k", "l"}.issubset(frame.columns):
            return []
        usual = usual_hkl_lookup(refinement)
        out: list[dict] = []
        seen_keys: set[tuple[int, float, tuple[int, int, int]]] = set()
        for phase_idx, name in enumerate(phase_names):
            if "phase" in frame:
                sub = frame[frame["phase"] == name]
            elif "phase_idx" in frame:
                sub = frame[frame["phase_idx"] == phase_idx]
            else:
                sub = frame if phase_idx == 0 else frame.iloc[0:0]
            strongest = float(sub["intensity"].max()) if len(sub) else 0.0
            if not strongest > 0:
                continue
            sub = sub[(sub["2theta"] >= low) & (sub["2theta"] <= high)].sort_values("intensity", ascending=False)
            color = colors[phase_idx % len(colors)]
            plain = _default_plain_label(name)
            count = 0
            for pos, val, h, k, l in zip(sub["2theta"], sub["intensity"], sub["h"], sub["k"], sub["l"]):
                rel = 100.0 * float(val) / strongest
                if rel < 0.5:
                    break
                indices = usual(name, (int(h), int(k), int(l)))
                hkl_tuple = (int(indices[0]), int(indices[1]), int(indices[2]))
                key = (phase_idx, round(float(pos), 3), hkl_tuple)
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                out.append({
                    "id": _hkl_id(phase_idx, float(pos), hkl_tuple),
                    "two_theta": round(float(pos), 4),
                    "hkl": list(hkl_tuple),
                    "phase_index": phase_idx,
                    "phase_name": plain,
                    "color": color,
                    "rel_pct": round(rel, 1),
                })
                count += 1
                if count >= 150:
                    break
        return out
    except Exception:
        return []


def _custom_phase_text(custom: dict | None, key: str, index: int, default_rendered: str) -> tuple[str, str]:
    """Return ``(rendered_label, plain_label)`` applying any user override in ``custom['phase_labels']``."""
    plain_default = _default_plain_label(key)
    overrides = (custom or {}).get("phase_labels")
    if isinstance(overrides, dict):
        raw = overrides.get(key)
        if raw is None:
            raw = overrides.get(str(index))
        if isinstance(raw, str) and raw.strip():
            cleaned = raw.strip()[:120]
            return _custom_mathtext(cleaned), cleaned
    return default_rendered, plain_default


def _valid_legend_pos(custom: dict | None) -> tuple[float, float] | None:
    pos = (custom or {}).get("legend_pos")
    if isinstance(pos, (list, tuple)) and len(pos) == 2:
        try:
            lx, ly = float(pos[0]), float(pos[1])
        except (TypeError, ValueError):
            return None
        if np.isfinite(lx) and np.isfinite(ly):
            return min(max(lx, 0.04), 1.05), min(max(ly, 0.04), 1.15)
    return None


def _apply_interactive_edits(
    figure,
    ax,
    *,
    custom: dict | None,
    curve_x,
    curve_y,
    low: float,
    high: float,
    colors: list[str],
    label_size: float,
    legend,
    legend_hidden: bool,
    phase_entries: list[dict],
    strip_entries: list[tuple[int, str, object]],
    default_xlabel: str,
    default_ylabel: str,
    reflections_meta: list[dict] | None,
    meta_out: dict | None,
    xlabel_size: float | None = None,
    ylabel_size: float | None = None,
    tick_size: float | None = None,
    legend_size: float | None = None,
    hkl_size: float | None = None,
    base_font: float | None = None,
    yaxis_phase_hook=None,
) -> None:
    """Apply post-layout ``custom`` edits (HKL hide/move/add, axis labels, text boxes) and collect ``meta_out``."""
    c = custom if isinstance(custom, dict) else {}
    eff_base = float(base_font if base_font is not None else label_size + 1.0)
    eff_xlabel = float(xlabel_size if xlabel_size is not None else eff_base)
    eff_ylabel = float(ylabel_size if ylabel_size is not None else eff_base)
    eff_tick = float(tick_size if tick_size is not None else eff_base)
    eff_legend = float(legend_size if legend_size is not None else label_size)
    eff_hkl = float(hkl_size if hkl_size is not None else label_size)
    has_hangul = lambda s: any("\uac00" <= ch <= "\ud7a3" or "\u3131" <= ch <= "\u318e" for ch in s)
    xlabel_ov = c.get("xlabel")
    if isinstance(xlabel_ov, str) and xlabel_ov.strip():
        clean_x = xlabel_ov.strip()
        ax.set_xlabel(_custom_mathtext(clean_x), fontsize=eff_xlabel,
                      **({"fontfamily": ["Malgun Gothic", "Arial", "DejaVu Sans"]} if has_hangul(clean_x) else {}))
    ylabel_ov = c.get("ylabel")
    if isinstance(ylabel_ov, str) and ylabel_ov.strip():
        clean_y = ylabel_ov.strip()
        ax.set_ylabel(_custom_mathtext(clean_y), fontsize=eff_ylabel,
                      **({"fontfamily": ["Malgun Gothic", "Arial", "DejaVu Sans"]} if has_hangul(clean_y) else {}))

    hidden_ids = {str(item) for item in (c.get("hkl_hidden") or []) if item is not None}
    moves = c.get("hkl_moves") if isinstance(c.get("hkl_moves"), dict) else {}
    for artist in [item for item in list(ax.texts) if getattr(item, "_dara_hkl", None)]:
        info = artist._dara_hkl
        hid = info["id"]
        if hid in hidden_ids:
            artist.remove()
            continue
        mv = moves.get(hid)
        if isinstance(mv, dict):
            try:
                ax_x = min(max(float(mv["ax_x"]), 0.01), 0.99)
                ax_y = min(max(float(mv["ax_y"]), 0.01), 0.99)
            except (KeyError, TypeError, ValueError):
                mv = None
            if mv is not None:
                leader = bool(mv.get("leader"))
                txt_str = artist.get_text()
                artist.remove()
                arrow = (
                    {"arrowstyle": "-", "color": info["color"], "lw": 0.45, "alpha": 0.75, "shrinkA": 2, "shrinkB": 2}
                    if leader else None
                )
                moved_artist = ax.annotate(
                    txt_str,
                    xy=(info["px"], info["py"]) if leader else (ax_x, ax_y),
                    xycoords="data" if leader else "axes fraction",
                    xytext=(ax_x, ax_y),
                    textcoords="axes fraction",
                    rotation=90,
                    ha="center",
                    va="center",
                    fontsize=eff_hkl,
                    color=info["color"],
                    arrowprops=arrow,
                    annotation_clip=False,
                    zorder=6,
                )
                moved_artist._dara_hkl = {
                    **info,
                    "moved": True,
                    "leader": leader,
                    "ax_pos": (ax_x, ax_y),
                }

    unsettled_added = []
    for item in (c.get("hkl_added") or [])[:40]:
        if not isinstance(item, dict):
            continue
        try:
            pos = float(item["two_theta"])
            hkl_list = [int(v) for v in item["hkl"][:3]]
            phase_index = int(item.get("phase_index", 0))
        except (KeyError, TypeError, ValueError):
            continue
        if len(hkl_list) != 3 or not (np.isfinite(pos) and low <= pos <= high):
            continue
        color = colors[phase_index % len(colors)]
        hid = str(item.get("id") or _hkl_id(phase_index, pos, hkl_list))
        label_str = _hkl_text(hkl_list)
        px, py = _peak_anchor(curve_x, curve_y, pos, half_window=0.15)
        has_xy = item.get("ax_x") is not None and item.get("ax_y") is not None
        if has_xy:
            try:
                ax_x = min(max(float(item["ax_x"]), 0.01), 0.99)
                ax_y = min(max(float(item["ax_y"]), 0.01), 0.99)
            except (TypeError, ValueError):
                has_xy = False
        if has_xy:
            leader = bool(item.get("leader"))
            arrow = (
                {"arrowstyle": "-", "color": color, "lw": 0.45, "alpha": 0.75, "shrinkA": 2, "shrinkB": 2}
                if leader else None
            )
            art = ax.annotate(
                label_str,
                xy=(px, py) if leader else (ax_x, ax_y),
                xycoords="data" if leader else "axes fraction",
                xytext=(ax_x, ax_y),
                textcoords="axes fraction",
                rotation=90,
                ha="center",
                va="center",
                fontsize=eff_hkl,
                color=color,
                arrowprops=arrow,
                annotation_clip=False,
                zorder=6,
            )
            art._dara_hkl = {
                "id": hid, "hkl": hkl_list, "phase_index": phase_index, "two_theta": round(pos, 4),
                "px": float(px), "py": float(py), "color": color,
                "custom": True, "moved": True, "leader": leader, "ax_pos": (ax_x, ax_y),
            }
        else:
            art = ax.annotate(
                label_str,
                (px, py),
                xytext=(0, 3),
                textcoords="offset points",
                rotation=90,
                rotation_mode="anchor",
                ha="left",
                va="center",
                fontsize=eff_hkl,
                color=color,
                zorder=6,
            )
            art._dara_hkl = {
                "id": hid, "hkl": hkl_list, "phase_index": phase_index, "two_theta": round(pos, 4),
                "px": float(px), "py": float(py), "color": color,
                "custom": True, "moved": False, "leader": False,
            }
            unsettled_added.append(art)

    if unsettled_added:
        renderer = figure.canvas.get_renderer()
        gap = 2.0 * figure.dpi / 72
        bottom, top = ax.get_ylim()
        for _ in range(2):
            figure.canvas.draw()
            inverse = ax.transData.inverted()
            needed = max([top] + [inverse.transform((0, item.get_window_extent(renderer).y1 + gap))[1]
                                  for item in unsettled_added])
            if needed <= top * 1.0001:
                break
            top = needed + (needed - bottom) * 0.01
            ax.set_ylim(bottom, top)

    for box_item in (c.get("text_boxes") or [])[:30]:
        if not isinstance(box_item, dict):
            continue
        raw_txt = str(box_item.get("text") or "").strip()[:160]
        if not raw_txt:
            continue
        try:
            ax_x = min(max(float(box_item["ax_x"]), 0.01), 0.99)
            ax_y = min(max(float(box_item["ax_y"]), 0.01), 0.99)
        except (KeyError, TypeError, ValueError):
            continue
        tid = str(box_item.get("id") or f"tb-{ax_x:.3f}-{ax_y:.3f}")
        color_raw = str(box_item.get("color") or "#000000")
        color = color_raw if _HEX_COLOR_RE.match(color_raw) else "#000000"
        try:
            fs = min(max(float(box_item.get("fontsize") or eff_legend), 6.0), 14.0)
        except (TypeError, ValueError):
            fs = eff_legend
        boxed = bool(box_item.get("boxed", True))
        txt_art = ax.text(
            ax_x, ax_y, _custom_mathtext(raw_txt), transform=ax.transAxes,
            ha="center", va="center", fontsize=fs, color=color, clip_on=False, zorder=7,
            **({"fontfamily": ["Malgun Gothic", "Arial", "DejaVu Sans"]} if has_hangul(raw_txt) else {}),
            bbox={"boxstyle": "square,pad=0.25", "fc": "white", "ec": "#c9cdc6", "lw": 0.45, "alpha": 0.92}
            if boxed else None,
        )
        txt_art._dara_textbox = {
            "id": tid, "text": raw_txt, "ax_x": round(ax_x, 5), "ax_y": round(ax_y, 5),
            "color": color, "fontsize": fs, "boxed": boxed,
        }

    if yaxis_phase_hook is not None:
        strip_entries = yaxis_phase_hook()

    if meta_out is not None:
        figure.canvas.draw()
        if yaxis_phase_hook is not None:
            strip_entries = yaxis_phase_hook()
        renderer = figure.canvas.get_renderer()
        fig_w, fig_h = float(figure.bbox.width), float(figure.bbox.height)
        inv_axes = ax.transAxes.inverted()
        meta_out["aspect"] = round(fig_w / max(fig_h, 1.0), 6)
        meta_out["height_ratio"] = round(fig_h / max(fig_w, 1.0), 3)
        meta_out["font_defaults"] = {
            "xlabel": round(eff_base, 1),
            "ylabel": round(eff_base, 1),
            "tick": round(eff_base, 1),
            "legend": round(max(eff_base - 1.0, 5.0), 1),
            "hkl": round(max(eff_base - 1.0, 5.0), 1),
        }
        meta_out["font_sizes"] = {
            "xlabel": round(eff_xlabel, 1),
            "ylabel": round(eff_ylabel, 1),
            "tick": round(eff_tick, 1),
            "legend": round(eff_legend, 1),
            "hkl": round(eff_hkl, 1),
        }
        meta_out["axes_box"] = _bbox_norm(ax.get_window_extent(renderer), fig_w, fig_h)
        meta_out["xlabel_box"] = (
            _bbox_norm(ax.xaxis.label.get_window_extent(renderer), fig_w, fig_h)
            if str(ax.get_xlabel() or "").strip() else None
        )
        meta_out["ylabel_box"] = (
            _bbox_norm(ax.yaxis.label.get_window_extent(renderer), fig_w, fig_h)
            if str(ax.get_ylabel() or "").strip() else None
        )
        meta_out["xlim"] = [round(float(v), 4) for v in ax.get_xlim()]
        meta_out["ylim"] = [round(float(v), 4) for v in ax.get_ylim()]
        meta_out["default_xlabel"] = default_xlabel
        meta_out["default_ylabel"] = default_ylabel
        meta_out["phases"] = phase_entries
        if legend is not None:
            lbox = legend.get_window_extent(renderer)
            lx, ly = inv_axes.transform((lbox.x1, lbox.y1))
            meta_out["legend"] = {
                **_bbox_norm(lbox, fig_w, fig_h),
                "ax_x": round(float(lx), 5),
                "ax_y": round(float(ly), 5),
                "hidden": False,
            }
        elif legend_hidden and phase_entries:
            meta_out["legend"] = {"hidden": True}
        else:
            meta_out["legend"] = None

        hkl_items = []
        text_items = []
        for artist in ax.texts:
            hkl_info = getattr(artist, "_dara_hkl", None)
            if hkl_info is not None:
                bbox = artist.get_window_extent(renderer)
                cx, cy = inv_axes.transform((0.5 * (bbox.x0 + bbox.x1), 0.5 * (bbox.y0 + bbox.y1)))
                ax_x, ax_y = hkl_info.get("ax_pos") or (float(cx), float(cy))
                hkl_items.append({
                    "id": hkl_info["id"],
                    "hkl": hkl_info["hkl"],
                    "phase_index": hkl_info["phase_index"],
                    "two_theta": hkl_info["two_theta"],
                    "color": hkl_info["color"],
                    "custom": bool(hkl_info["custom"]),
                    "moved": bool(hkl_info["moved"]),
                    "leader": bool(hkl_info["leader"]),
                    "ax_x": round(float(ax_x), 5),
                    "ax_y": round(float(ax_y), 5),
                    "box": _bbox_norm(bbox, fig_w, fig_h),
                })
                continue
            tb_info = getattr(artist, "_dara_textbox", None)
            if tb_info is not None:
                bbox = artist.get_window_extent(renderer)
                text_items.append({**tb_info, "box": _bbox_norm(bbox, fig_w, fig_h)})
        meta_out["hkl_items"] = hkl_items
        meta_out["text_items"] = text_items
        meta_out["strip_labels"] = [
            {"phase_index": idx, "key": key, "box": _bbox_norm(art.get_window_extent(renderer), fig_w, fig_h)}
            for idx, key, art in strip_entries
        ]
        if reflections_meta is not None:
            meta_out["reflections"] = list(reflections_meta)


def _reflection_positions(refinement, names: list[str]) -> dict[str, np.ndarray]:
    """2θ of every reflection per refined phase (empty when peak data are unavailable)."""
    positions: dict[str, np.ndarray] = {name: np.array([]) for name in names}
    try:
        import pandas as pd

        frame = pd.DataFrame(refinement.peak_data)
        if "2theta" not in frame:
            return positions
        for index, name in enumerate(names):
            if "phase" in frame:
                chosen = frame.loc[frame["phase"] == name, "2theta"]
            else:
                chosen = frame.loc[frame.get("phase_idx") == index, "2theta"]
            values = np.asarray(chosen, dtype=float)
            positions[name] = values[np.isfinite(values)]
    except Exception:
        pass
    return positions


HKL_MAX_LABELS = 14
# Okabe-Ito-based palette tuned for crisp contrast (>= 3.37:1 on white) and distinct neighbouring
# grey luminance (0.15, 0.26, 0.18, 0.23, 0.18); yellow and light sky blue are deepened so thin
# Bragg ticks, peak labels and strips read reliably in print and PDF without resembling #D7191C.
# Phases 6 to 8: two violets and a wine (0.07, 0.16, 0.07), the hues left that a red-green-blind reader
# takes neither for one of the five nor for the red calculated curve.
PHASE_COLORS = ["#0072B2", "#C87A00", "#00865E", "#2B8CBE", "#B5568B", "#5935A8", "#6A60D8", "#882255"]
OBSERVED_COLOR = "black"
CALCULATED_COLOR = "#D7191C"
BACKGROUND_COLOR = "#8c8c8c"
DIFFERENCE_COLOR = "#5a5a5a"
FONT_FAMILY = ["Arial", "Helvetica", "DejaVu Sans", "Malgun Gothic"]


def _hkl_text(indices: list[int]) -> str:
    """Miller indices as printed in papers: (110); a negative index gets an overbar; a word space
    between the indices when one has two digits, so (0 16 0) never reads (0160)."""
    parts = [rf"\overline{{{-value}}}" if value < 0 else str(value) for value in indices]
    math = any(value < 0 for value in indices)
    # mathtext drops a plain space: "\ " is the same word space there
    joiner = (r"\ " if math else " ") if any(abs(value) > 9 for value in indices) else ""
    body = joiner.join(parts)
    return f"$({body})$" if math else f"({body})"


def _crop_window(data_low: float, data_high: float, two_theta_min: float | None,
                 two_theta_max: float | None) -> tuple[float, float]:
    """Effective ``(low, high)`` 2θ window clamped to ``[data_low, data_high]``."""
    low = data_low if two_theta_min is None or not np.isfinite(two_theta_min) else max(data_low, float(two_theta_min))
    high = data_high if two_theta_max is None or not np.isfinite(two_theta_max) else min(data_high, float(two_theta_max))
    if not high > low:
        raise ValueError("The requested 2θ window has no usable range to plot")
    return low, high


def _peak_anchor(x, y, position: float, half_window: float = 0.15) -> tuple[float, float]:
    """Anchor ``(px, py)`` directly on the highest true local maximum of ``(x, y)`` within
    ``|x - position| <= half_window``. When no local maximum exists (e.g. a reflection sitting on
    the steep shoulder of a taller neighbouring peak), anchor on the curve at ``position`` instead
    of grabbing the neighbour's flank."""
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=float)
    n = min(x.size, y.size)
    x, y = x[:n], y[:n]
    ok = np.isfinite(x) & np.isfinite(y)
    if not ok.any():
        return float(position), 0.0
    x, y = x[ok], y[ok]
    if x.size == 1:
        return float(position), float(y[0])
    idx = np.flatnonzero(np.abs(x - position) <= half_window)
    if idx.size == 0:
        return float(position), float(np.interp(position, x, y))
    interior = idx[1:-1] if idx.size >= 3 else np.array([], dtype=int)
    local_max = [
        int(i) for i in interior
        if y[i] >= y[i - 1] and y[i] >= y[i + 1] and (y[i] > y[i - 1] or y[i] > y[i + 1])
    ]
    if not local_max:
        for b in (int(idx[0]), int(idx[-1])):
            if 0 < b < x.size - 1 and y[b] >= y[b - 1] and y[b] >= y[b + 1] and (y[b] > y[b - 1] or y[b] > y[b + 1]):
                local_max.append(b)
    if local_max:
        best = max(local_max, key=lambda i: (float(y[i]), -abs(float(x[i]) - position)))
        return float(x[best]), float(y[best])
    return float(position), float(np.interp(position, x, y))


def _hkl_rows_by_phase(refinement, names: list[str], low: float, high: float) -> list[list[tuple[float, str, float]]]:
    """Per refined phase (``names`` order) its reflections inside ``low``–``high`` as ``(2θ, "(hkl)",
    % of the phase's strongest reflection in the whole pattern)``, strongest first."""
    return [[(pos, text, rel) for pos, text, rel, _ in lines]
            for lines in _hkl_rows_detailed(refinement, names, low, high)]


def _hkl_rows_detailed(refinement, names: list[str], low: float, high: float) -> list[list[tuple[float, str, float, list[int]]]]:
    """Like :func:`_hkl_rows_by_phase`, also carrying integer ``[h, k, l]`` for stable interactive IDs."""
    try:
        import pandas as pd

        frame = pd.DataFrame(refinement.peak_data)
        if not {"2theta", "intensity", "h", "k", "l"}.issubset(frame.columns):
            return [[] for _ in names]
        usual = usual_hkl_lookup(refinement)
        per_phase: list[list[tuple[float, str, float, list[int]]]] = []
        for phase_idx, name in enumerate(names):
            if "phase" in frame:
                sub = frame[frame["phase"] == name]
            elif "phase_idx" in frame:
                sub = frame[frame["phase_idx"] == phase_idx]
            else:
                sub = frame if phase_idx == 0 else frame.iloc[0:0]
            strongest = float(sub["intensity"].max()) if len(sub) else 0.0
            sub = sub[(sub["2theta"] >= low) & (sub["2theta"] <= high)].sort_values("intensity", ascending=False)
            rows = []
            for pos, value, h, k, l in zip(sub["2theta"], sub["intensity"], sub["h"], sub["k"], sub["l"]):
                indices = list(usual(name, (int(h), int(k), int(l))))
                rows.append((float(pos), _hkl_text(indices), 100.0 * float(value) / strongest if strongest > 0 else 0.0, indices))
            per_phase.append(rows)
        return per_phase
    except Exception:
        return [[] for _ in names]


def _hkl_labels(refinement, names: list[str], low: float, high: float, min_gap: float) -> list[tuple[float, str]]:
    """(2θ, "(hkl)") of the strongest reflections of all phases, strongest first, at least
    ``min_gap`` degrees apart, so that no two labels overlap."""
    try:
        import pandas as pd

        frame = pd.DataFrame(refinement.peak_data)
        if not {"2theta", "intensity", "h", "k", "l"}.issubset(frame.columns):
            return []
        if "phase" in frame:
            frame = frame[frame["phase"].isin(names)]
        frame = frame[(frame["2theta"] >= low) & (frame["2theta"] <= high)]
        frame = frame.sort_values("intensity", ascending=False)
        picked: list[tuple[float, str]] = []
        usual = usual_hkl_lookup(refinement)
        phases = frame["phase"] if "phase" in frame else [None] * len(frame)
        for position, phase, *indices in zip(frame["2theta"], phases, frame["h"], frame["k"], frame["l"]):
            position = float(position)
            if any(abs(position - other) < min_gap for other, _ in picked):
                continue
            picked.append((position, _hkl_text(list(usual(phase, indices)))))
            if len(picked) == HKL_MAX_LABELS:
                break
        return picked
    except Exception:
        return []


def _clean_ranges(ranges, low: float, high: float) -> list[tuple[float, float]]:
    cleaned = []
    for interval in ranges or []:
        try:
            start, end = float(interval[0]), float(interval[1])
        except (TypeError, ValueError, IndexError, KeyError):
            continue
        if not (np.isfinite(start) and np.isfinite(end)) or end <= low or start >= high:
            continue
        cleaned.append((max(start, low), min(end, high)))
    return cleaned


def radiation_text(wavelength) -> str | None:
    """"Cu Kα" for a lab anode, "λ = 0.7293 Å" for a synchrotron wavelength in nm (DARA's
    setting), ``None`` when unknown."""
    if wavelength is None:
        return None
    try:
        return f"λ = {float(wavelength) * 10:.4f} Å"
    except (TypeError, ValueError):
        name = str(wavelength).strip().capitalize()
        return f"{name} Kα" if name in {"Cu", "Co", "Cr", "Fe", "Mo", "Ag"} else None


def _rc(font_size: float = FONT_SIZE, cjk: bool = False) -> dict:
    """Matplotlib settings of every figure: Arial scaled by width, inward ticks on all sides, no grid."""
    _fix_mathtext_overline()
    cjk_family = _cjk_font() if cjk else None
    font_list = [cjk_family, *FONT_FAMILY] if cjk_family else FONT_FAMILY
    rm_font = cjk_family or "Arial"
    bf_font = f"{cjk_family}:bold" if cjk_family else "Arial:bold"
    return {
        "font.size": font_size,
        "font.family": "sans-serif",
        "font.sans-serif": font_list,
        "axes.linewidth": 0.6,
        "xtick.major.width": 0.6,
        "ytick.major.width": 0.6,
        "xtick.minor.width": 0.5,
        "xtick.major.size": 3,
        "ytick.major.size": 3,
        "xtick.minor.size": 1.5,
        "xtick.direction": "in",
        "ytick.direction": "in",
        "xtick.top": True,
        "ytick.right": True,
        "axes.grid": False,
        "svg.fonttype": "none",
        "svg.hashsalt": "dara-report",
        "pdf.fonttype": 42,
        # Overbars and subscripts in the text font as well
        "mathtext.fontset": "custom",
        "mathtext.rm": rm_font,
        "mathtext.it": "Arial:italic",
        "mathtext.bf": bf_font,
        "axes.unicode_minus": True,
    }


def _save(figure, fmt: str, dpi: int) -> bytes:
    buffer = io.BytesIO()
    if fmt == "png":
        figure.savefig(buffer, format="png", dpi=dpi, metadata={"Software": None})
    elif fmt == "pdf":
        figure.savefig(buffer, format="pdf", metadata={"Creator": "AUTRIX", "Producer": None, "CreationDate": None})
    else:
        figure.savefig(buffer, format="svg", metadata={"Date": None, "Creator": "AUTRIX"})
    return buffer.getvalue()


# ---------------------------------------------------------------------------
# phase-identification figure (measured patterns, reference strips, hkl in phase colours)
# ---------------------------------------------------------------------------

# Filled ●, ▼, ◆, ■, ▲, ✚, ✖ in the phase colours: shape and colour both name the phase. Seven shapes
# on eight colours: two phases of one figure never share both (the pair comes back with the 57th).
PHASE_MARKERS = ["o", "v", "D", "s", "^", "P", "X"]
MARKS_MAX = 8  # the strongest lines only: a phase's peaks are recognised by a few marks
MARK_MIN_RELATIVE = 10.0  # a phase's reflections marked on a pattern: at least 10 % of its strongest
REFERENCE_MIN_RELATIVE = 0.5  # reference bars under 0.5 % are invisible at strip height


def phase_card(name: str) -> str | None:
    """Database record of a reference structure as written on its strip ("COD 9004178", "mp-625394")."""
    try:
        from dara.structure_quality import reference_provenance

        provenance = reference_provenance(name)
    except Exception:
        return None
    database_id, source = provenance.get("database_id"), provenance.get("source")
    if not database_id:
        return None
    return str(database_id) if source == "mp" else f"{str(source).upper()} {database_id}"


def phase_strip_label(name: str, label: str | None = None) -> str:
    """"Zincite, ZnO (P6₃mc)": the phase's label in the identification figure (no database record)."""
    return str(label).replace("$", r"\$") if label else _default_label(name)


def reference_lines(structure, wavelength_a: float, low: float, high: float) -> tuple[np.ndarray, np.ndarray]:
    """``(2θ, relative intensity in %)`` of the reference structure's calculated powder pattern
    (database lattice, no fitted shift) inside ``low``–``high``."""
    from dara.rir import reflection_lines

    lines = reflection_lines(structure, float(wavelength_a), two_theta_max=min(179.0, high + 1.0))
    tt, intensity = np.asarray(lines["two_theta"], float), np.asarray(lines["intensity"], float)
    inside = (tt >= low) & (tt <= high) & np.isfinite(intensity)
    tt, intensity = tt[inside], intensity[inside]
    if not tt.size or not np.nanmax(intensity) > 0:
        return np.array([]), np.array([])
    relative = 100.0 * intensity / np.nanmax(intensity)
    keep = relative >= REFERENCE_MIN_RELATIVE
    return tt[keep], relative[keep]


def _phase_rows(refinement, name: str, low: float, high: float):
    """``(2θ, intensity, h, k, l)`` rows of one phase's reflections in the result, strongest first."""
    try:
        import pandas as pd

        frame = pd.DataFrame(refinement.peak_data)
        if not {"2theta", "intensity", "phase"}.issubset(frame.columns):
            return frame.iloc[0:0]
        frame = frame[(frame["phase"] == name) & (frame["2theta"] >= low) & (frame["2theta"] <= high)]
        return frame.sort_values("intensity", ascending=False)
    except Exception:
        import pandas as pd

        return pd.DataFrame()


def result_lines(refinement, name: str, low: float, high: float) -> tuple[np.ndarray, np.ndarray]:
    """``(2θ, relative intensity in %)`` of a phase's reflections as matched or refined in the result:
    an identification's strips (the positions the page draws), a series strip's fallback when the
    reference structure is not at hand."""
    rows = _phase_rows(refinement, name, low, high)
    if rows.empty:
        return np.array([]), np.array([])
    tt, intensity = rows["2theta"].to_numpy(float), rows["intensity"].to_numpy(float)
    top = float(np.nanmax(intensity)) if intensity.size else 0.0
    if not top > 0:
        return np.array([]), np.array([])
    relative = 100.0 * intensity / top
    keep = relative >= REFERENCE_MIN_RELATIVE
    return tt[keep], relative[keep]


def peak_marks(refinement, name: str, low: float, high: float, merge_deg: float = 0.3) -> np.ndarray:
    """2θ of a phase's peaks marked on its pattern: reflections at its matched or refined positions of
    at least ``MARK_MIN_RELATIVE`` % of its strongest, one mark per ``merge_deg`` (the strongest), at
    most ``MARKS_MAX``."""
    rows = _phase_rows(refinement, name, low, high)
    if rows.empty:
        return np.array([])
    tt, intensity = rows["2theta"].to_numpy(float), rows["intensity"].to_numpy(float)
    top = float(np.nanmax(intensity)) if intensity.size else 0.0
    picked: list[float] = []
    for position, value in zip(tt, intensity):  # strongest first
        if not top > 0 or value < top * MARK_MIN_RELATIVE / 100:
            break
        if all(abs(position - other) >= merge_deg for other in picked):
            picked.append(float(position))
            if len(picked) == MARKS_MAX:
                break
    return np.sort(np.array(picked))


def hkl_candidates(refinement, name: str, low: float, high: float) -> list[tuple[float, str]]:
    """``(2θ, "(hkl)")`` of a phase's marked reflections (``MARK_MIN_RELATIVE``), strongest first."""
    rows = _phase_rows(refinement, name, low, high)
    if rows.empty or not {"h", "k", "l"}.issubset(rows.columns):
        return []
    rows = rows[rows["intensity"] >= float(rows["intensity"].max()) * MARK_MIN_RELATIVE / 100]
    try:
        lattice = refinement.lst_data.phases_results[name].get_structure().lattice
    except Exception:  # noqa: BLE001 - an identification has no refined structure: indices as listed
        lattice = None
    number = space_group_number(name)
    return [(float(position), _hkl_text(list(_usual_hkl((int(h), int(k), int(l)), number, lattice))))
            for position, h, k, l in zip(rows["2theta"], rows["h"], rows["k"], rows["l"])]


STACK_STEP = 1.0  # vertical offset between stacked patterns, in units of one pattern's height
STRIP_MM = 8.0  # one reference strip (its bars); the phase is named in the legend
STRIP_LABEL_MM = 3.8  # the strip's own name row when the phases are named on the strips
GAP_MM = 2.0  # between the lowest pattern and the first strip
HEAD_MM = 6.0  # above the top pattern, besides the legend rows
LEGEND_ROW_MM = 3.4  # one legend row at 7 pt
MARGIN_MM = 13.0  # axis labels, tick labels and the frame outside the plotting area
MAX_HEIGHT_MM = 230.0  # the text height of a journal page: a taller figure is squeezed to it
STRIP_MIN_MM = 4.0  # as far as the bars of a strip are squeezed
PATTERNS_MIN_MM = 25.0  # as far as the patterns are squeezed, all together
LEGEND_ROWS = 6  # phase names in one legend column
LEGEND_STYLE = {"frameon": False, "handlelength": 0.8, "handletextpad": 0.5, "borderaxespad": 0.4, "labelspacing": 0.3}


def _legend_columns(labels: list[str], font_size: float, label_size: float, room_mm: float) -> int:
    """Columns of the phase legend: ``LEGEND_ROWS`` names each, fewer when they are wider than
    ``room_mm`` together (measured: a name is mathtext, its width is not its character count)."""
    columns = -(-len(labels) // LEGEND_ROWS)
    if columns < 2:
        return 1
    import matplotlib
    from matplotlib.backends.backend_agg import FigureCanvasAgg
    from matplotlib.figure import Figure
    from matplotlib.lines import Line2D

    with _RENDER_LOCK, matplotlib.rc_context(_rc(font_size, cjk=_has_cjk(labels))):
        figure = Figure()
        FigureCanvasAgg(figure)
        handles = [Line2D([], []) for _ in labels]
        while columns > 1:
            legend = figure.legend(handles, labels, ncols=columns, fontsize=label_size, **LEGEND_STYLE)
            width_mm = legend.get_window_extent(figure.canvas.get_renderer()).width / figure.dpi * 25.4
            legend.remove()
            if width_mm <= room_mm:
                break
            columns -= 1
    return columns


def interleaved_hkl(per_phase: list[list[tuple[float, str]]]) -> list[tuple[float, str, int]]:
    """``(2θ, "(hkl)", phase index)`` taking each phase's next strongest line in turn (main phase first),
    so a minor phase still gets its strongest lines labelled."""
    out, depth = [], max((len(lines) for lines in per_phase), default=0)
    for rank in range(depth):
        for index, lines in enumerate(per_phase):
            if rank < len(lines):
                out.append((lines[rank][0], lines[rank][1], index))
    return out


def pattern_figure(
    patterns: list[dict],
    phases: list[dict],
    *,
    fmt: Literal["png", "svg", "pdf"],
    dpi: int = 600,
    width_mm: float = 170.0,
    normalize: bool = False,
    radiation: str | None = None,
    hkl: list[tuple[float, str, int]] | None = None,
    excluded_ranges=None,
    annotations=None,
    symbols: bool = False,
    names: str = "legend",
    bars: bool = True,
    two_theta_min: float | None = None,
    two_theta_max: float | None = None,
    custom: dict | None = None,
    meta_out: dict | None = None,
    reflections_meta: list[dict] | None = None,
) -> bytes:
    """Phase-identification figure as PNG, SVG or PDF bytes (deterministic for equal input).

    ``patterns``: in series order, the first at the bottom; each ``{x, y, label, marks}`` with the
    measured 2θ and intensities, the name written at its right end (``None``: none) and ``marks``
    ``{phase index: 2θ array}`` of the peaks marked with that phase's symbol when ``symbols``.
    ``phases``: one reference strip each, top to bottom, ``{label, two_theta, intensity}`` (relative
    intensities), drawn when ``bars``; ``names`` ``legend`` names them in a legend at the upper right,
    ``strips`` on their strips (without strips: in the legend).
    A figure taller than ``MAX_HEIGHT_MM`` (a journal page) is squeezed to it, the strips before the
    patterns; the text keeps its size.
    Without ``normalize`` all patterns share one intensity scale; with it each spans its own
    minimum to maximum. Every pattern is shifted by a constant only, never background-subtracted.
    ``hkl``: ``(2θ, "(hkl)", phase index)`` candidates, strongest first, written over the top pattern
    in the colour of their phase where they do not collide. ``annotations``: the analyst's labels
    (``{two_theta, intensity, text}``) on a single pattern, as plain text.
    """
    if fmt not in {"png", "svg", "pdf"}:
        raise ValueError(f"Unsupported figure format: {fmt}")
    dpi = int(min(max(int(dpi), DPI_RANGE[0]), DPI_RANGE[1]))
    width_mm = float(min(max(float(width_mm), WIDTH_MM_RANGE[0]), WIDTH_MM_RANGE[1]))

    curves = []
    for pattern in patterns:
        x, y = np.asarray(pattern["x"], float), np.asarray(pattern["y"], float)
        n = min(x.size, y.size)
        ok = np.isfinite(x[:n]) & np.isfinite(y[:n])
        if ok.sum() >= 2:
            order = np.argsort(x[:n][ok], kind="stable")
            curves.append((x[:n][ok][order], y[:n][ok][order], pattern))
    if not curves:
        raise ValueError("No pattern has a usable 2θ range to plot")
    data_low = min(float(x[0]) for x, _, _ in curves)
    data_high = max(float(x[-1]) for x, _, _ in curves)
    if not data_high > data_low:
        raise ValueError("No pattern has a usable 2θ range to plot")
    low, high = _crop_window(data_low, data_high, two_theta_min, two_theta_max)
    if two_theta_min is not None or two_theta_max is not None:
        sliced = []
        for x, y, pattern in curves:
            keep = (x >= low) & (x <= high)
            if keep.sum() >= 2:
                sliced.append((x[keep], y[keep], pattern))
        if not sliced:
            raise ValueError("No pattern has a usable 2θ range to plot")
        curves = sliced
    common = max(float(y.max() - y.min()) for _, y, _ in curves) or 1.0
    shown = []
    for index, (x, y, pattern) in enumerate(curves):
        scale = float(y.max() - y.min()) if normalize else common
        shown.append((x, (y - y.min()) / (scale or 1.0) + index * STACK_STEP, float(y.min()), scale or 1.0, pattern))

    base_font = _font_size(width_mm)
    tick_size = _custom_size(custom, "tick_size", base_font, 5.0, 18.0)
    xlabel_size = _custom_size(custom, "xlabel_size", base_font, 5.0, 20.0)
    ylabel_size = _custom_size(custom, "ylabel_size", base_font, 5.0, 20.0)
    legend_size = _custom_size(custom, "legend_size", max(base_font - 1.0, 5.0), 5.0, 18.0)
    hkl_size = _custom_size(custom, "hkl_size", max(base_font - 1.0, 5.0), 5.0, 16.0)
    font_size = base_font
    label_size = legend_size
    font_scale = font_size / FONT_SIZE
    n_phases = len(phases)
    n_strips = n_phases if bars else 0
    phase_name_mode = names if (names in {"legend", "strips", "yaxis"} and bars) else "legend"
    frame_mm = max(width_mm - 14.0 * font_scale, 10.0)
    legend_hidden = bool((custom or {}).get("legend_hidden"))
    legend_pos = _valid_legend_pos(custom)
    phase_entries = []
    shown_phase_labels = []
    for index, phase in enumerate(phases):
        pkey = str(phase.get("key") or index)
        rendered_lbl, plain_lbl = _custom_phase_text(custom, pkey, index, phase["label"])
        shown_phase_labels.append(rendered_lbl)
        phase_entries.append({
            "key": pkey,
            "index": index,
            "default_plain": phase.get("default_plain") or _default_plain_label(pkey),
            "label_plain": plain_lbl,
            "color": PHASE_COLORS[index % len(PHASE_COLORS)],
        })
    legend_cols = (_legend_columns(shown_phase_labels, font_size, legend_size, frame_mm)
                   if n_phases and not legend_hidden and phase_name_mode == "legend" else 0)
    legend_rows = -(-n_phases // legend_cols) if legend_cols else 0
    strip_label_mm = (
        STRIP_LABEL_MM * (legend_size / max(FONT_SIZE - 1.0, 1.0))
        if (n_phases and phase_name_mode == "strips") else 0.0
    )
    min_strip_mm = (
        max(STRIP_MIN_MM, legend_size / 72.0 * 25.4 * 1.45)
        if phase_name_mode == "yaxis" else STRIP_MIN_MM
    )
    head_mm = HEAD_MM + LEGEND_ROW_MM * font_scale * legend_rows  # the legend sits above the top pattern
    stack_mm = (
        width_mm * 0.44 if len(shown) == 1
        else width_mm * 0.55 * min(1 + 0.35 * (len(shown) - 1), 3.0)
    ) + LEGEND_ROW_MM * font_scale * legend_rows
    stack_units = (len(shown) - 1) * STACK_STEP + 1
    # A figure taller than the page is squeezed. The strips give way first: to half the page, and further
    # until every pattern has a line for its name; then the patterns.
    page_mm = MAX_HEIGHT_MM - MARGIN_MM * font_scale
    strips_room_mm = max(page_mm - stack_mm,
                         min(page_mm / 2, page_mm - head_mm - LEGEND_ROW_MM * font_scale * stack_units))
    strip_mm = max(min(STRIP_MM + strip_label_mm, (strips_room_mm - GAP_MM) / max(n_strips, 1)),
                   strip_label_mm + min_strip_mm)
    strips_mm = GAP_MM + n_strips * strip_mm if n_strips else 0.0
    if isinstance(custom, dict) and custom.get("height_ratio") is not None:
        height_ratio = _custom_size(custom, "height_ratio", HEIGHT_RATIO, 0.35, 1.30)
        target_height = min(MAX_HEIGHT_MM, max(45.0, width_mm * height_ratio))
        stack_mm = max(target_height - MARGIN_MM * font_scale - strips_mm, head_mm + PATTERNS_MIN_MM)
    else:
        stack_mm = min(stack_mm, max(page_mm - strips_mm, head_mm + PATTERNS_MIN_MM))
    unit_mm = (stack_mm - head_mm) / stack_units  # mm per unit of intensity
    axes_mm = stack_mm + strips_mm
    height_mm = axes_mm + MARGIN_MM * font_scale
    units = lambda mm: mm / unit_mm  # noqa: E731
    deg_per_mm = (high - low) / frame_mm
    bottom = -units(GAP_MM + n_strips * strip_mm + 0.8) if n_strips else -units(1.0)
    top = stack_units + units(head_mm)

    import matplotlib

    try:
        matplotlib.use("Agg")
    except Exception:
        pass
    from matplotlib.backends.backend_agg import FigureCanvasAgg
    from matplotlib.figure import Figure
    from matplotlib.lines import Line2D
    from matplotlib.ticker import AutoMinorLocator

    colors = [PHASE_COLORS[i % len(PHASE_COLORS)] for i in range(max(n_phases, 1))]
    markers = [PHASE_MARKERS[i % len(PHASE_MARKERS)] for i in range(max(n_phases, 1))]
    cjk_needed = _has_cjk((custom, annotations, shown_phase_labels, [p.get("label") for p in patterns or ()]))
    with _RENDER_LOCK, matplotlib.rc_context(_rc(font_size, cjk=cjk_needed)):
        figure = Figure(figsize=(width_mm / 25.4, height_mm / 25.4), layout="constrained")
        FigureCanvasAgg(figure)
        ax = figure.add_subplot()

        texts = []  # labels the legend must clear
        points = []  # curves and symbols the legend must clear: (x, y) arrays
        heavy_artists = []
        for x, y, _, _, pattern in shown:
            heavy_artists.extend(ax.plot(x, y, color=OBSERVED_COLOR, lw=0.6, zorder=3))
            points.append((x, y))
            placed: list[tuple[float, float]] = []
            if symbols:
                for phase_index, positions in sorted((pattern.get("marks") or {}).items()):
                    if not 0 <= phase_index < n_phases:
                        continue
                    xs, ys = [], []
                    for position in np.asarray(positions, float):
                        near = np.abs(x - position) <= 0.15
                        if not near.any() or not low <= position <= high:
                            continue
                        px, py = _peak_anchor(x, y, float(position), half_window=0.15)
                        level = py + units(1.3)
                        for other_x, other_y in placed:  # a mark of another phase at the same peak: above it
                            if abs(other_x - px) < 1.6 * deg_per_mm and level < other_y + units(1.6):
                                level = other_y + units(1.6)
                        placed.append((px, level))
                        xs.append(px)
                        ys.append(level)
                    heavy_artists.extend(ax.plot(xs, ys, linestyle="none", marker=markers[phase_index], markersize=3.2,
                                                 markeredgewidth=0, color=colors[phase_index], zorder=4))
                    points.append((np.asarray(xs, float), np.asarray(ys, float) + units(0.6)))
            if pattern.get("label"):
                # above the curve and the marks under the whole label (legend_size Arial: about 0.55 em per character)
                start = high - (len(str(pattern["label"])) * 0.55 * legend_size / 72 * 25.4 + 2.0) * deg_per_mm
                tail = x >= start
                level = float(y[tail].max()) if tail.any() else float(y[-1])
                level = max([level] + [height + units(1.0) for px, height in placed if px >= start])
                texts.append(ax.annotate(
                    str(pattern["label"]).replace("$", r"\$"), (high, level), xytext=(-3, 2),
                    textcoords="offset points", ha="right", va="bottom", fontsize=legend_size, zorder=5))

        strip_entries: list[tuple[int, str, object]] = []
        strip_centers: list[float] = []
        for index, phase in enumerate(phases[:n_strips]):
            strip_top = -units(GAP_MM + index * strip_mm)
            base = strip_top - units(strip_mm - 0.4)
            bar = units(strip_mm - strip_label_mm - 1.2)
            strip_centers.append(base + 0.5 * bar)
            tt, relative = np.asarray(phase["two_theta"], float), np.asarray(phase["intensity"], float)
            inside = (tt >= low) & (tt <= high) & np.isfinite(relative)
            heavy_artists.append(ax.hlines(base, low, high, color=colors[index], lw=0.4, zorder=2))
            heavy_artists.append(ax.vlines(tt[inside], base, base + bar * np.clip(relative[inside], 0, 100) / 100,
                                           color=colors[index], lw=0.7, zorder=3))
            if phase_name_mode == "strips":
                label_y = strip_top - units(0.7)
                strip_art = ax.annotate(shown_phase_labels[index], (high, label_y), xytext=(-3 - (6 if symbols else 0), 0),
                                        textcoords="offset points", ha="right", va="top", fontsize=legend_size, zorder=5)
                strip_entries.append((index, phase_entries[index]["key"], strip_art))
                if symbols:
                    heavy_artists.extend(ax.plot([high - 5.5 / 72 * 25.4 * deg_per_mm], [label_y - units(1.35)], linestyle="none",
                                                 marker=markers[index], markersize=3.2, markeredgewidth=0, color=colors[index],
                                                 clip_on=False, zorder=5))
        legend = None
        if legend_rows:
            handles = [Line2D([], [], linestyle="none", marker=markers[index], markersize=3.2 * font_scale, markeredgewidth=0,
                              color=colors[index]) if symbols else
                       Line2D([], [], linestyle="none", marker="|", markersize=7 * font_scale, markeredgewidth=1.2 * font_scale,
                              color=colors[index]) for index in range(n_phases)]
            if legend_pos:
                legend = ax.legend(handles, shown_phase_labels, loc="upper right",
                                   bbox_to_anchor=legend_pos,
                                   fontsize=legend_size, ncols=legend_cols,
                                   **{**LEGEND_STYLE, "borderaxespad": 0.0})
            else:
                legend = ax.legend(handles, shown_phase_labels, loc="upper right", fontsize=legend_size,
                                   ncols=legend_cols, **LEGEND_STYLE)

        for start, end in _clean_ranges(excluded_ranges, low, high):
            ax.axvspan(start, end, color="#d9d9d9", alpha=0.6, lw=0, zorder=0)

        if len(shown) == 1:
            x, y, minimum, scale, _ = shown[0]
            for note in annotations or ():
                try:  # stored task data: a damaged entry is left out, never fails the figure
                    text = str(note["text"])[:120]
                    note_x = float(note["two_theta"])
                    if not low <= note_x <= high:
                        continue
                    position = (note_x, (float(note["intensity"]) - minimum) / scale)
                except (KeyError, TypeError, ValueError):
                    continue
                texts.append(ax.annotate(
                    text.replace("$", r"\$"), position, xytext=(0, 3), textcoords="offset points", ha="center",
                    va="bottom", fontsize=legend_size, color="black", annotation_clip=True,
                    bbox={"boxstyle": "square,pad=0.2", "fc": "white", "ec": "#c9cdc6", "lw": 0.4, "alpha": 0.85},
                    zorder=6,
                ))

        max_pt = max((float(np.nanmax(ys)) for _, ys in points if len(ys)), default=top)
        if np.isfinite(max_pt):
            top = max(top, max_pt + units(3.0))

        ax.set_xlim(low, high)
        ax.set_ylim(bottom, top)
        yaxis_hook = None
        if phase_name_mode == "yaxis" and n_strips:
            ax.set_yticks(strip_centers, shown_phase_labels)

            def _yaxis_hook_pattern():
                arts = _style_yaxis_phase_ticks(ax, 0, colors, tick_size, legend_size)
                return [(i, phase_entries[i]["key"], art) for i, art in enumerate(arts)]

            yaxis_hook = _yaxis_hook_pattern
            strip_entries = yaxis_hook()
        else:
            ax.set_yticks([])  # arbitrary units: no intensity numbers
        ax.tick_params(axis="both", which="major", labelsize=tick_size)
        ax.xaxis.set_minor_locator(AutoMinorLocator())
        default_ylabel = "Intensity (a.u.)"
        default_xlabel = "2θ (°)"
        ax.set_ylabel(default_ylabel, fontsize=ylabel_size)
        ax.set_xlabel(default_xlabel, fontsize=xlabel_size)
        with _hidden_artists(heavy_artists):
            if hkl:
                top, written = _pattern_hkl(figure, ax, shown[-1], hkl, colors, (low, high), deg_per_mm, bottom, top,
                                            HKL_PATTERN_MAX if width_mm >= 120 else HKL_PATTERN_MAX // 2,
                                            label_size=hkl_size, obstacles=list(texts), curves=points)
                texts.extend(written)
            if legend is not None and not legend_pos:
                _clear_legend(figure, ax, legend, texts, points, bottom, top)
            if custom is not None or meta_out is not None:
                top_x, top_y = shown[-1][0], shown[-1][1]
                _apply_interactive_edits(
                    figure, ax, custom=custom, curve_x=top_x, curve_y=top_y, low=low, high=high,
                    colors=colors, label_size=legend_size, legend=legend, legend_hidden=legend_hidden,
                    phase_entries=phase_entries, strip_entries=strip_entries,
                    default_xlabel=default_xlabel, default_ylabel=default_ylabel,
                    reflections_meta=reflections_meta, meta_out=meta_out,
                    xlabel_size=xlabel_size, ylabel_size=ylabel_size,
                    tick_size=tick_size, legend_size=legend_size, hkl_size=hkl_size,
                    base_font=base_font, yaxis_phase_hook=yaxis_hook,
                )
            elif yaxis_hook is not None:
                yaxis_hook()
        return _save(figure, fmt, dpi)


HKL_PATTERN_MAX = 14


def _pattern_hkl(figure, ax, curve, candidates, colors, window, deg_per_mm, bottom, top, most,
                 label_size: float = FONT_SIZE - 1, obstacles=(), curves=()):
    """Miller indices over the top pattern's peaks, placed round-robin by phase (strongest clear line
    per phase first) up to ``most`` so no phase in the legend is starved when its strongest line
    collides with a neighbour's tall peak. Any label crossing another label, an ``obstacles`` text
    or a curve of ``curves`` is left out; the axis top is raised until every kept label fits."""
    x, y = curve[0], curve[1]
    low, high = window
    same = 0.8 * deg_per_mm  # lines this close sit on one peak: its first (strongest) line only
    per_phase_cap = max(most, 8)
    counts: dict[int, int] = {}
    picked: list[tuple[float, float, str, int]] = []
    for position, text, phase in candidates:
        if not low <= position <= high or counts.get(phase, 0) >= per_phase_cap:
            continue
        px, height = _peak_anchor(x, y, position, half_window=0.15)
        if not low <= px <= high:
            continue
        if any(abs(px - other) < same for other, *_ in picked):
            continue
        picked.append((px, height, text, phase, position))
        counts[phase] = counts.get(phase, 0) + 1
    artists = []
    for px, height, text, phase, raw_pos in picked:
        art = ax.annotate(text, (px, height), xytext=(0, 3), textcoords="offset points", rotation=90,
                          rotation_mode="anchor", ha="left", va="center", fontsize=label_size, zorder=5,
                          color=colors[phase % len(colors)])
        parsed = _parse_hkl_text(text)
        if parsed is not None:
            art._dara_hkl = {
                "id": _hkl_id(phase, raw_pos, parsed),
                "hkl": parsed,
                "phase_index": phase,
                "two_theta": round(float(raw_pos), 4),
                "px": float(px),
                "py": float(height),
                "color": colors[phase % len(colors)],
                "custom": False,
                "moved": False,
                "leader": False,
            }
        artists.append((art, phase))
    renderer = figure.canvas.get_renderer()

    def settle(top, items):
        drew_clean = False
        for _ in range(3):  # the axes height settles with the layout: measure, raise the top, measure again
            figure.canvas.draw()
            inverse = ax.transData.inverted()
            needed = max([top] + [inverse.transform((0, label.get_window_extent(renderer).y1))[1] for label, _ in items])
            if needed <= top * 1.0001:
                drew_clean = True
                break
            top = needed + (needed - bottom) * 0.01
            ax.set_ylim(bottom, top)
        return top, drew_clean

    def prune(items, needs_draw=True):
        if needs_draw:
            figure.canvas.draw()
        frame = ax.get_window_extent(renderer)
        taken = [text.get_window_extent(renderer) for text in obstacles]
        points = [ax.transData.transform(np.column_stack([cx, cy])) for cx, cy in curves if len(cx)]
        points = np.vstack(points) if points else np.empty((0, 2))
        queues: dict[int, list] = {}
        for label, phase in items:
            queues.setdefault(phase, []).append(label)
        order = sorted(queues)  # main phase first, cycling fairly across all phases
        kept: list[tuple] = []
        while len(kept) < most and any(queues.values()):
            progressed = False
            for phase in order:
                if len(kept) >= most:
                    break
                queue = queues[phase]
                while queue:
                    label = queue.pop(0)
                    raw = label.get_window_extent(renderer)
                    box = raw.padded(1.0)
                    crossed = ((points[:, 0] > box.x0) & (points[:, 0] < box.x1)
                               & (points[:, 1] > box.y0) & (points[:, 1] < box.y1)).any()
                    inside = frame.x0 - 0.5 <= raw.x0 and raw.x1 <= frame.x1 + 0.5  # not across a side of the frame
                    if inside and not crossed and not any(box.overlaps(other) for other in taken):
                        kept.append((label, phase))
                        taken.append(box)
                        progressed = True
                        break
                    label.remove()
            if not progressed:
                break
        for queue in queues.values():
            for label in queue:
                label.remove()
        return kept

    start = top
    top, drew_clean = settle(top, artists)
    artists = prune(artists, needs_draw=not drew_clean)
    ax.set_ylim(bottom, start)  # room for the labels kept only
    top, drew_clean = settle(start, artists)
    artists = prune(artists, needs_draw=not drew_clean)
    return top, [label for label, _ in artists]


def _clear_legend(figure, ax, legend, texts, points, bottom, top) -> None:
    """Raise the axis top until the legend at the upper right sits above every curve, symbol and
    label under it (it never covers a peak). The data keep a third of the axis height: a legend
    taller than the rest, at a width far under a journal column, covers them instead."""
    renderer = figure.canvas.get_renderer()
    pad = 1.5 * figure.dpi / 72
    tallest = max([float(np.nanmax(ys)) for xs, ys in points if len(xs)] or [top])
    most = bottom + 3.0 * (tallest - bottom)
    for _ in range(5):  # the layout settles with each new top: measure again
        figure.canvas.draw()
        box, frame = legend.get_window_extent(renderer), ax.get_window_extent(renderer)
        highest = frame.y0
        for xs, ys in points:
            if not len(xs):
                continue
            px = ax.transData.transform(np.column_stack([xs, ys]))
            under = (px[:, 0] >= box.x0) & (px[:, 0] <= box.x1)
            if under.any():
                highest = max(highest, float(px[under, 1].max()))
        for text in texts:
            extent = text.get_window_extent(renderer)
            if extent.x1 >= box.x0 and extent.x0 <= box.x1:
                highest = max(highest, float(extent.y1))
        if highest + pad <= box.y0 or top >= most:
            return
        # data scale with the span, labels do not: a slight overshoot, settled by the next pass
        top = min(most, bottom + (top - bottom) * (highest + pad - frame.y0) / max(box.y0 - frame.y0, 1.0))
        ax.set_ylim(bottom, top)


LEGEND_INSIDE_MIN = 0.7  # share of the axis height the pattern keeps under a legend inside the frame
LEGEND_ABOVE_MAX = 0.25  # share of the figure height a legend above the axes may take


def _legend_above(figure, ax, handles, labels, style):
    """Replace the axes legend by one above the axes, right-aligned, in the fewest rows the axes width
    holds (columns filled evenly); ``None`` (nothing changed) when those rows take more than
    ``LEGEND_ABOVE_MAX`` of the figure height."""
    from matplotlib.legend import Legend

    renderer = figure.canvas.get_renderer()
    room = ax.get_window_extent(renderer).width
    place = {"loc": "lower right", "bbox_to_anchor": (1.0, 1.0), "borderaxespad": 0.3, "columnspacing": 1.2, **style}
    for rows in range(1, len(handles) + 1):
        columns = -(-len(handles) // rows)
        box = Legend(ax, handles, labels, ncols=columns, **place).get_window_extent(renderer)  # measured, not attached
        if columns == 1 or box.width <= room:
            if box.height > LEGEND_ABOVE_MAX * figure.bbox.height:
                return None
            return ax.legend(handles, labels, ncols=columns, **place)
    return None


def fit_figure(
    refinement,
    *,
    fmt: Literal["png", "svg", "pdf"],
    dpi: int = 600,
    width_mm: float = 170.0,
    excluded_ranges=None,
    counts_like: bool | None = None,
    phase_labels: dict[str, str] | None = None,
    hkl_labels: bool = False,
    annotations=None,
    radiation: str | None = None,
    references: dict | None = None,
    peaks: str = "hkl",
    names: str = "legend",
    bars: bool = True,
    two_theta_min: float | None = None,
    two_theta_max: float | None = None,
    observed_peaks=None,
    custom: dict | None = None,
    meta_out: dict | None = None,
    include_reflections: bool = True,
) -> bytes:
    """Render the refinement fit as PNG, SVG or PDF bytes (deterministic for equal input).

    ``width_mm``: about 85 for a single journal column, 170 for a double one (the text stays
    7-8 pt). The legend never covers data: the axis top rises above the curves under it, or, where
    that would leave the pattern under ``LEGEND_INSIDE_MIN`` of the height, the legend goes above the axes.
    ``hkl_labels`` writes the Miller indices on the peaks their phase makes (:func:`_draw_hkl_labels`);
    a label that would cross the legend, a curve or a stronger label is left out. ``radiation`` and
    ``references`` are kept for caller compatibility. ``annotations``: the analyst's plot labels
    (``{two_theta, intensity, text}``), written as plain text. An identification (no calculated
    curve) is drawn as a phase-identification figure (:func:`identification_figure`); ``peaks``,
    ``names``, ``bars`` are its style (``names`` supports ``legend``, ``strips``, ``yaxis`` on both).
    """
    if getattr(refinement.plot_data, "y_calc", None) is None:
        return identification_figure(
            refinement, fmt=fmt, dpi=dpi, width_mm=width_mm, excluded_ranges=excluded_ranges,
            phase_labels=phase_labels, annotations=annotations, radiation=radiation,
            references=references, peaks=peaks, names=names, bars=bars,
            two_theta_min=two_theta_min, two_theta_max=two_theta_max,
            observed_peaks=observed_peaks, custom=custom, meta_out=meta_out,
            include_reflections=include_reflections,
        )
    if fmt not in {"png", "svg", "pdf"}:
        raise ValueError(f"Unsupported figure format: {fmt}")
    dpi = int(min(max(int(dpi), DPI_RANGE[0]), DPI_RANGE[1]))
    width_mm = float(min(max(float(width_mm), WIDTH_MM_RANGE[0]), WIDTH_MM_RANGE[1]))

    data = refinement.plot_data
    x = np.asarray(data.x, dtype=float)
    observed = np.asarray(data.y_obs, dtype=float)
    calculated = np.asarray(data.y_calc, dtype=float)
    background = np.asarray(data.y_bkg, dtype=float)
    # each phase's calculated profile above background: which phase makes a peak (hkl labels)
    structs = getattr(data, "structs", None) or {}
    profiles = {name: np.asarray(values, dtype=float) for name, values in structs.items()}
    profiles = {name: values for name, values in profiles.items() if values.shape == x.shape}
    finite_x = x[np.isfinite(x)]
    if finite_x.size < 2 or float(finite_x.max()) <= float(finite_x.min()):
        raise ValueError("The refinement has no usable 2θ range to plot")
    low, high = _crop_window(float(finite_x.min()), float(finite_x.max()), two_theta_min, two_theta_max)
    if two_theta_min is not None or two_theta_max is not None:
        in_window = (x >= low) & (x <= high)
        if int(np.count_nonzero(in_window)) < 2:
            raise ValueError("The refinement has no usable 2θ range to plot")
        x = x[in_window]
        observed = observed[in_window]
        calculated = calculated[in_window]
        background = background[in_window]
        profiles = {name: values[in_window] for name, values in profiles.items()}

    phase_names = list(refinement.lst_data.phases_results)
    phase_name_mode = names if names in {"legend", "strips", "yaxis"} else "legend"
    colors = [PHASE_COLORS[i % len(PHASE_COLORS)] for i in range(max(len(phase_names), 1))]
    labels = {}
    phase_entries = []
    for index, name in enumerate(phase_names):
        base_label = str((phase_labels or {}).get(name) or '').replace('$', r'\$') or _default_label(name)
        rendered_lbl, plain_lbl = _custom_phase_text(custom, name, index, base_label)
        labels[name] = rendered_lbl
        phase_entries.append({
            "key": name,
            "index": index,
            "default_plain": _default_plain_label(name),
            "label_plain": plain_lbl,
            "color": colors[index],
        })
    reflections = _reflection_positions(refinement, phase_names)
    if two_theta_min is not None or two_theta_max is not None:
        reflections = {
            name: pos[(pos >= low) & (pos <= high)] for name, pos in reflections.items()
        }
    spans = _clean_ranges(excluded_ranges, low, high)

    import matplotlib

    try:
        matplotlib.use("Agg")
    except Exception:
        pass
    from matplotlib.backends.backend_agg import FigureCanvasAgg
    from matplotlib.figure import Figure
    from matplotlib.lines import Line2D
    from matplotlib.patches import Patch
    from matplotlib.ticker import AutoMinorLocator, FuncFormatter, MaxNLocator

    base_font = _font_size(width_mm)
    tick_size = _custom_size(custom, "tick_size", base_font, 5.0, 18.0)
    xlabel_size = _custom_size(custom, "xlabel_size", base_font, 5.0, 20.0)
    ylabel_size = _custom_size(custom, "ylabel_size", base_font, 5.0, 20.0)
    legend_size = _custom_size(custom, "legend_size", max(base_font - 1.0, 5.0), 5.0, 18.0)
    hkl_size = _custom_size(custom, "hkl_size", max(base_font - 1.0, 5.0), 5.0, 16.0)
    height_ratio = _custom_size(custom, "height_ratio", HEIGHT_RATIO, 0.35, 1.30)
    width_in = width_mm / 25.4
    font_size = base_font
    label_size = legend_size
    with _RENDER_LOCK, matplotlib.rc_context(_rc(font_size, cjk=_has_cjk((custom, annotations, labels)))):
        figure = Figure(figsize=(width_in, width_in * height_ratio), layout="constrained")
        FigureCanvasAgg(figure)
        ax = figure.add_subplot()

        # The pattern, one tick row per phase under it, then the difference offset below the rows.
        tops = [observed, calculated]
        data_top = float(np.nanmax(np.concatenate([np.ravel(values) for values in tops])))
        data_low = float(np.nanmin(np.concatenate([observed, background])))
        span = max(data_top - min(data_low, 0.0), 1e-9)
        step = 0.055 * span
        # Intensity ticks on the pattern only, not on the tick rows or the offset difference.
        base = max(min(data_low, 0.0), 0.0) if data_low >= 0 else data_low
        yticks = [tick for tick in MaxNLocator(nbins=5).tick_values(base, data_top)
                  if base - 1e-9 <= tick <= data_top]
        approx_ax_mm = max(width_mm * height_ratio * 0.78, 25.0)
        if phase_name_mode == "strips" and phase_names:
            row_step = max(0.095 * span, span * (legend_size / 72.0 * 25.4 + 2.4) / approx_ax_mm)
            rows = [data_low - (index + 1) * row_step for index in range(len(phase_names))]
            floor = (rows[-1] if rows else data_low) - max(step, 0.55 * row_step)
        elif phase_name_mode == "yaxis" and phase_names:
            row_step = max(0.055 * span, span * (legend_size / 72.0 * 25.4 * 1.45) / approx_ax_mm)
            first_row_anchor = min(data_low, min(yticks) if yticks else data_low)
            rows = [first_row_anchor - (index + 1) * row_step for index in range(len(phase_names))]
            floor = (rows[-1] if rows else data_low) - max(0.055 * span, 0.7 * row_step)
        else:
            rows = [data_low - (index + 1) * step for index in range(len(phase_names))]
            floor = (rows[-1] if rows else data_low) - step

        heavy_artists = []
        heavy_artists.extend(ax.plot(x, observed, linestyle="none", marker="o", markersize=1.5, markeredgewidth=0.3,
                                     markerfacecolor="none", markeredgecolor=OBSERVED_COLOR, zorder=3))
        heavy_artists.extend(ax.plot(x, calculated, color=CALCULATED_COLOR, lw=0.7, zorder=4))
        heavy_artists.extend(ax.plot(x, background, color=BACKGROUND_COLOR, lw=0.6, zorder=2))
        difference = observed - calculated
        offset = floor - float(np.nanmax(difference))
        heavy_artists.append(ax.axhline(offset, color="#c8c8c8", lw=0.4, zorder=1))
        heavy_artists.extend(ax.plot(x, difference + offset, color=DIFFERENCE_COLOR, lw=0.6, zorder=3))
        bottom = offset + float(np.nanmin(difference)) - 0.4 * step

        strip_entries: list[tuple[int, str, object]] = []
        for index, name in enumerate(phase_names):
            positions = reflections.get(name)
            if positions is not None and positions.size:
                heavy_artists.extend(ax.plot(
                    positions, np.full(positions.shape, rows[index]),
                    linestyle="none", marker="|", markersize=5, markeredgewidth=0.6,
                    color=colors[index], gid=f"ticks-{index}", zorder=3,
                ))
            if phase_name_mode == "strips":
                strip_art = ax.annotate(
                    labels[name], (high, rows[index]), xytext=(-3, 3.5),
                    textcoords="offset points", ha="right", va="bottom",
                    fontsize=legend_size, color=colors[index], zorder=5,
                )
                strip_entries.append((index, name, strip_art))

        for start, end in spans:
            ax.axvspan(start, end, color="#d9d9d9", alpha=0.6, lw=0, zorder=0)

        ax.set_xlim(low, high)
        top_limit = data_top + 0.06 * span
        ax.set_ylim(bottom, top_limit)
        yaxis_hook = None
        if phase_name_mode == "yaxis" and phase_names:
            use_commas = bool(yticks and max(abs(t) for t in yticks) >= 1000)
            num_labels = [
                (f"{int(round(v)):,}" if abs(v - round(v)) < 1e-6 else f"{v:g}") if use_commas else f"{v:g}"
                for v in yticks
            ]
            ax.set_yticks(list(yticks) + list(rows), num_labels + [labels[n] for n in phase_names])

            def _yaxis_hook_fit():
                arts = _style_yaxis_phase_ticks(ax, len(yticks), colors, tick_size, legend_size)
                return [(i, phase_names[i], art) for i, art in enumerate(arts)]

            yaxis_hook = _yaxis_hook_fit
            strip_entries = yaxis_hook()
        else:
            ax.set_yticks(yticks)
            if yticks and max(abs(t) for t in yticks) >= 1000:
                ax.yaxis.set_major_formatter(FuncFormatter(
                    lambda v, _: f"{int(round(v)):,}" if abs(v - round(v)) < 1e-6 else f"{v:g}"
                ))
        ax.tick_params(axis="both", which="major", labelsize=tick_size)
        ax.xaxis.set_minor_locator(AutoMinorLocator())
        default_ylabel = "Intensity (counts)" if counts_like is not False else "Intensity (a.u.)"
        default_xlabel = "2θ (°)"
        ax.set_ylabel(default_ylabel, fontsize=ylabel_size)
        ax.set_xlabel(default_xlabel, fontsize=xlabel_size)

        legend_hidden = bool((custom or {}).get("legend_hidden"))
        legend_pos = _valid_legend_pos(custom)
        handles = [Line2D([], [], linestyle="none", marker="o", markersize=3, markeredgewidth=0.5,
                          markerfacecolor="none", markeredgecolor=OBSERVED_COLOR),
                   Line2D([], [], color=CALCULATED_COLOR, lw=0.7),
                   Line2D([], [], color=BACKGROUND_COLOR, lw=0.6),
                   Line2D([], [], color=DIFFERENCE_COLOR, lw=0.6)]
        legend_labels = ["Observed", "Calculated", "Background", "Difference"]
        if phase_name_mode == "legend":
            for index, name in enumerate(phase_names):
                handles.append(Line2D([], [], linestyle="none", marker="|", markersize=6, markeredgewidth=0.8,
                                      color=colors[index]))
                legend_labels.append(labels[name])
        if spans:
            handles.append(Patch(facecolor="#d9d9d9", alpha=0.6, lw=0))
            legend_labels.append(EXCLUDED_LABEL)
        legend_style = {"frameon": False, "fontsize": legend_size, "handlelength": 1.4, "labelspacing": 0.3}
        if legend_hidden:
            legend = None
        elif legend_pos:
            legend = ax.legend(handles, legend_labels, loc="upper right",
                               bbox_to_anchor=legend_pos, borderaxespad=0.0,
                               ncols=2 if width_mm < 120 and len(handles) > 5 else 1, **legend_style)
        else:
            legend = ax.legend(handles, legend_labels, loc="upper right", borderaxespad=0.5,
                               ncols=2 if width_mm < 120 and len(handles) > 5 else 1, **legend_style)

        annotation_artists = []
        for note in annotations or ():
            try:  # stored task data: a damaged entry is left out, never fails the figure
                note_x = float(note["two_theta"])
                if not low <= note_x <= high:
                    continue
                text, position = str(note["text"])[:120], (note_x, float(note["intensity"]))
            except (KeyError, TypeError, ValueError):
                continue
            # Plain text: a "$" would start matplotlib mathtext.
            annotation_artists.append(ax.annotate(
                text.replace("$", r"\$"), position,
                xytext=(0, 3), textcoords="offset points", ha="center", va="bottom",
                fontsize=legend_size, color="black", annotation_clip=True,
                # as on the web plot: a light label box keeps the text readable over the curves
                bbox={"boxstyle": "square,pad=0.2", "fc": "white", "ec": "#c9cdc6", "lw": 0.4, "alpha": 0.85}, zorder=6,
            ))

        def place_labels() -> None:
            if hkl_labels:
                _draw_hkl_labels(figure, ax, legend, refinement, phase_names, x, observed, calculated,
                                 (low, high), width_in, bottom, ax.get_ylim()[1], label_size=hkl_size,
                                 colors=colors, obstacles=annotation_artists + [art for _, _, art in strip_entries if phase_name_mode == "strips"],
                                 profiles=profiles, background=background,
                                 **({"user_legend": True} if legend_pos else {}))

        with _hidden_artists(heavy_artists):
            # the legend never covers data: the axis top rises until it sits above the curves, notes and labels under it
            if legend is not None and not legend_pos:
                _clear_legend(figure, ax, legend, annotation_artists, [(x, observed), (x, calculated)], bottom, top_limit)
            place_labels()
            squeezed = legend is not None and not legend_pos and (top_limit - bottom < LEGEND_INSIDE_MIN * (ax.get_ylim()[1] - bottom))
            # a zoom on a tall peak under the legend: the legend goes above the axes when it fits there in a few rows
            above = _legend_above(figure, ax, handles, legend_labels, legend_style) if squeezed else None
            if above is not None:
                strip_keep = {art for _, _, art in strip_entries}
                for text in [text for text in ax.texts if text not in annotation_artists and text not in strip_keep]:
                    text.remove()
                legend = above
                ax.set_ylim(bottom, top_limit)
                place_labels()

            if custom is not None or meta_out is not None:
                refl_meta = (
                    phase_reflections_meta(refinement, phase_names, colors, low, high)
                    if meta_out is not None and include_reflections else None
                )
                _apply_interactive_edits(
                    figure, ax, custom=custom, curve_x=x, curve_y=np.fmax(observed, calculated), low=low, high=high,
                    colors=colors, label_size=legend_size, legend=legend, legend_hidden=legend_hidden,
                    phase_entries=phase_entries, strip_entries=strip_entries,
                    default_xlabel=default_xlabel, default_ylabel=default_ylabel,
                    reflections_meta=refl_meta, meta_out=meta_out,
                    xlabel_size=xlabel_size, ylabel_size=ylabel_size,
                    tick_size=tick_size, legend_size=legend_size, hkl_size=hkl_size,
                    base_font=base_font, yaxis_phase_hook=yaxis_hook,
                )
            elif yaxis_hook is not None:
                yaxis_hook()

        return _save(figure, fmt, dpi)


HKL_MIN_RELATIVE = 3.0  # % of its phase's strongest reflection: a weaker one makes no visible peak
HKL_MIN_SHARE = 0.5  # the labelled phase's share of the calculated intensity above background at the label
HKL_SNAP_DEG = 0.15  # a label snaps to a maximum of its phase's profile this close to the reflection
HKL_PEAK_MATCH_DEG = 0.25  # max distance from an observed peak for an identification hkl label


def _draw_hkl_labels(figure, ax, legend, refinement, names, x, observed, calculated,
                     window, width_in, bottom, top_limit, label_size: float = FONT_SIZE - 1,
                     colors=None, obstacles=(), profiles=None, background=None, user_legend: bool = False) -> None:
    """Miller indices above the strongest reflections, round-robin by phase and coloured by phase.
    A reflection is labelled only on a peak of its own phase: at a maximum of the phase's calculated
    profile (``profiles``, within ``HKL_SNAP_DEG``) where the phase makes at least ``HKL_MIN_SHARE`` of
    the calculated intensity above ``background``, and with at least ``HKL_MIN_RELATIVE`` % of the
    phase's strongest reflection; a phase without its profile is not labelled (one phase: the calculated
    curve above background). The strongest peak of the window is labelled first (by the same rule) and
    the legend raised above that label. The axis top is raised until kept labels fit inside the frame,
    and any label crossing a curve, the legend, an annotation, the frame or an earlier label is left out."""
    low, high = window
    colors = colors or [PHASE_COLORS[i % len(PHASE_COLORS)] for i in range(max(len(names), 1))]
    deg_per_mm = (high - low) / max(width_in * 25.4 - 14.0 * (label_size + 1.0) / FONT_SIZE, 10.0)
    same = 0.8 * deg_per_mm
    net = calculated - (background if background is not None else 0.0)
    top = np.fmax(observed, calculated)
    ok = np.isfinite(x) & np.isfinite(top) & np.isfinite(net)
    x, top, net = x[ok], top[ok], net[ok]
    profiles = profiles or {}
    owns = [np.nan_to_num(np.asarray(profiles[name], dtype=float)[ok]) if name in profiles
            else net if len(names) == 1 else None for name in names]
    rows = _hkl_rows_detailed(refinement, names, low, high)
    picked: list[tuple[float, float, str, int, str, list[int], float]] = []

    def pick(position, text, phase, indices=None) -> None:
        """A label at the maximum of its phase's profile near ``position``, when that phase makes the peak."""
        own = owns[phase]
        if own is None or x.size < 2:
            return
        px, own_at = _peak_anchor(x, own, position, half_window=HKL_SNAP_DEG)
        if not low <= px <= high or any(abs(px - other) < same for other, *_ in picked):
            return
        total = float(np.interp(px, x, net))
        if not (total > 0 and own_at >= HKL_MIN_SHARE * total):
            return
        near = np.abs(x - px) <= HKL_SNAP_DEG
        idx_list = list(indices) if indices is not None else (_parse_hkl_text(text) or [0, 0, 0])
        hid = _hkl_id(phase, position, idx_list)
        picked.append((px, float(top[near].max()) if near.any() else float(np.interp(px, x, top)), text, phase, hid, idx_list, float(position)))

    # the strongest peak of the window keeps its label: the strongest reflection there of the phase that makes it
    middle, left, right = net[1:-1], net[:-2], net[2:]
    inner = np.flatnonzero((middle >= left) & (middle >= right) & (middle > np.minimum(left, right))) + 1
    drawn = [index for index, own in enumerate(owns) if own is not None]
    if inner.size and drawn:
        apex = int(inner[np.argmax(net[inner])])
        main = max(drawn, key=lambda index: owns[index][apex])
        near = [row for row in rows[main] if abs(row[0] - x[apex]) <= HKL_SNAP_DEG]
        if near:
            pick(near[0][0], near[0][1], main, near[0][3])
    strongest = bool(picked)
    per_phase_cap = max(HKL_MAX_LABELS, 8)
    counts: dict[int, int] = {phase: 1 for _, _, _, phase, *_ in picked}
    idx_lookup: dict[tuple[int, float, str], list[int]] = {}
    candidates = []
    for p_idx, lines in enumerate(rows):
        phase_cand = []
        for position, text, relative, indices in lines:
            if relative >= HKL_MIN_RELATIVE:
                phase_cand.append((position, text))
                idx_lookup[(p_idx, float(position), text)] = indices
        candidates.append(phase_cand)
    for position, text, phase in interleaved_hkl(candidates):
        if counts.get(phase, 0) >= per_phase_cap:
            continue
        before = len(picked)
        pick(position, text, phase, idx_lookup.get((phase, float(position), text)))
        counts[phase] = counts.get(phase, 0) + (len(picked) > before)
    if not picked:
        return
    artists = []
    for px, height, text, phase, hid, idx_list, raw_pos in picked:
        art = ax.annotate(
            text, (px, height), xytext=(0, 2), textcoords="offset points",
            rotation=90, rotation_mode="anchor", ha="left", va="center",
            fontsize=label_size, color=colors[phase % len(colors)], zorder=5,
        )
        art._dara_hkl = {
            "id": hid,
            "hkl": list(idx_list),
            "phase_index": phase,
            "two_theta": round(float(raw_pos), 4),
            "px": float(px),
            "py": float(height),
            "color": colors[phase % len(colors)],
            "custom": False,
            "moved": False,
            "leader": False,
        }
        artists.append((art, phase))
    pinned = artists[0][0] if strongest else None
    renderer = figure.canvas.get_renderer()
    gap = 2.0 * figure.dpi / 72  # labels end 2 pt under the frame: at the export resolution they never touch it

    def settle(limit, items):
        drew_clean = False
        for _ in range(3):
            figure.canvas.draw()
            inverse = ax.transData.inverted()
            needed = max([limit] + [inverse.transform((0, label.get_window_extent(renderer).y1 + gap))[1]
                                    for label, _ in items])
            if needed <= limit * 1.0001:
                drew_clean = True
                break
            limit = needed + (needed - bottom) * 0.01
            ax.set_ylim(bottom, limit)
        return limit, drew_clean

    def clear_legend(items) -> bool:
        if legend is not None and not user_legend and any(label is pinned for label, _ in items):
            before = ax.get_ylim()[1]
            _clear_legend(figure, ax, legend, [pinned], [(x, top)], bottom, before)
            return abs(ax.get_ylim()[1] - before) > 1e-12
        return False

    def prune(items, needs_draw=True):
        if needs_draw:
            figure.canvas.draw()
        frame = ax.get_window_extent(renderer)
        taken = ([legend.get_window_extent(renderer)] if legend is not None else []) + [
            obs.get_window_extent(renderer) for obs in obstacles
        ]
        curve_pts = ax.transData.transform(np.column_stack([x, top])) if x.size else np.empty((0, 2))

        def fits(label) -> bool:
            raw_box = label.get_window_extent(renderer)
            box = raw_box.padded(1.0)
            crossed = ((curve_pts[:, 0] > raw_box.x0) & (curve_pts[:, 0] < raw_box.x1)
                       & (curve_pts[:, 1] > raw_box.y0) & (curve_pts[:, 1] < raw_box.y1)).any()
            inside = frame.x0 - 0.5 <= raw_box.x0 and raw_box.x1 <= frame.x1 + 0.5 and raw_box.y1 <= frame.y1 + 0.5
            if inside and not crossed and not any(box.overlaps(other) for other in taken):
                taken.append(box)
                return True
            label.remove()
            return False

        kept = [(label, phase) for label, phase in items if label is pinned and fits(label)]
        queues: dict[int, list] = {}
        for label, phase in items:
            if label is not pinned:
                queues.setdefault(phase, []).append(label)
        order = sorted(queues)
        while len(kept) < HKL_MAX_LABELS and any(queues.values()):
            progressed = False
            for phase in order:
                if len(kept) >= HKL_MAX_LABELS:
                    break
                queue = queues[phase]
                while queue:
                    label = queue.pop(0)
                    if fits(label):
                        kept.append((label, phase))
                        progressed = True
                        break
            if not progressed:
                break
        for queue in queues.values():
            for label in queue:
                label.remove()
        return kept

    start = top_limit
    _, drew_clean = settle(start, artists)
    moved_top = clear_legend(artists)
    artists = prune(artists, needs_draw=(not drew_clean or moved_top))
    ax.set_ylim(bottom, start)
    if artists:
        _, drew_clean = settle(start, artists)
        moved_top = clear_legend(artists)
        prune(artists, needs_draw=(not drew_clean or moved_top))


def _observed_peak_positions(x, y_obs, y_bkg=None) -> np.ndarray:
    """2θ positions of prominent observed peaks in ``(x, y_obs)`` for filtering identification hkl labels."""
    from scipy.ndimage import uniform_filter1d
    from scipy.signal import find_peaks

    x = np.asarray(x, dtype=float)
    y = np.asarray(y_obs, dtype=float)
    n = min(x.size, y.size)
    x, y = x[:n], y[:n]
    ok = np.isfinite(x) & np.isfinite(y)
    if y_bkg is not None:
        bkg = np.asarray(y_bkg, dtype=float)
        if bkg.size >= n:
            bkg = bkg[:n]
            ok = ok & np.isfinite(bkg)
            net = y[ok] - bkg[ok]
        else:
            net = y[ok] - np.nanpercentile(y[ok], 10) if ok.any() else np.array([])
    else:
        net = y[ok] - np.nanpercentile(y[ok], 10) if ok.any() else np.array([])
    x = x[ok]
    if x.size < 3:
        return np.array([], dtype=float)
    step = float(np.median(np.diff(x))) if x.size > 1 else 0.02
    sw = max(1, int(round(0.03 / max(step, 1e-4))))
    smooth = uniform_filter1d(net, size=sw, mode="nearest") if sw > 1 else net
    diffs = np.diff(net)
    sigma = float(np.median(np.abs(diffs - np.median(diffs)))) * 1.4826 / np.sqrt(2.0) if diffs.size else 0.0
    span = float(np.max(smooth) - np.min(smooth))
    if not span > 0:
        return np.array([], dtype=float)
    # Keep noise-based threshold dominant so minor-phase peaks (~0.5–1.5 % of a strong major peak)
    # survive in high-dynamic-range patterns when EFLECH observed_peaks are not passed.
    floor = max(4.5 * sigma, 0.005 * span, 1e-9)
    prom = max(3.0 * sigma, 0.003 * span, 1e-9)
    dist = max(1, int(round(0.08 / max(step, 1e-4))))
    wlen = max(5, int(round(2.0 / max(step, 1e-4))))
    idx, _ = find_peaks(smooth, height=floor, prominence=prom, distance=dist, wlen=wlen)
    return x[idx]


def _identification_hkl_candidates(refinement, phase_names: list[str], low: float, high: float,
                                   obs_peaks: np.ndarray | None) -> list[list[tuple[float, str]]]:
    """Filter each phase's hkl candidates by the screen's stick rule: dominant phase within
    ``HKL_SNAP_DEG`` (at least ``HKL_MIN_SHARE`` of summed reflection intensity) and an observed
    peak within ``HKL_PEAK_MATCH_DEG``."""
    import pandas as pd

    try:
        frame = pd.DataFrame(refinement.peak_data)
    except Exception:  # noqa: BLE001
        frame = pd.DataFrame()
    has_shared = {"phase", "2theta", "intensity"}.issubset(frame.columns)
    if has_shared:
        frame = frame[
            frame["phase"].isin(phase_names)
            & (frame["2theta"] >= low - HKL_SNAP_DEG)
            & (frame["2theta"] <= high + HKL_SNAP_DEG)
        ]
        all_pos = frame["2theta"].to_numpy(float)
        all_int = np.clip(frame["intensity"].to_numpy(float), 0.0, None)
        all_phase = frame["phase"].to_numpy()
    else:
        all_pos = np.array([], dtype=float)
        all_int = np.array([], dtype=float)
        all_phase = np.array([], dtype=object)

    out: list[list[tuple[float, str]]] = []
    for name in phase_names:
        kept: list[tuple[float, str]] = []
        for pos, text in hkl_candidates(refinement, name, low, high):
            if obs_peaks is not None:
                if not obs_peaks.size or not np.any(np.abs(obs_peaks - pos) <= HKL_PEAK_MATCH_DEG):
                    continue
            if has_shared and all_pos.size:
                near = np.abs(all_pos - pos) <= HKL_SNAP_DEG
                total = float(all_int[near].sum())
                own = float(all_int[near & (all_phase == name)].sum())
                if not (total > 0 and own >= HKL_MIN_SHARE * total):
                    continue
            kept.append((pos, text))
        out.append(kept)
    return out


def identification_figure(
    refinement,
    *,
    fmt: Literal["png", "svg", "pdf"],
    dpi: int = 600,
    width_mm: float = 170.0,
    excluded_ranges=None,
    phase_labels: dict[str, str] | None = None,
    annotations=None,
    radiation: str | None = None,
    references: dict | None = None,
    peaks: str = "hkl",
    names: str = "legend",
    bars: bool = True,
    two_theta_min: float | None = None,
    two_theta_max: float | None = None,
    observed_peaks=None,
    custom: dict | None = None,
    meta_out: dict | None = None,
    include_reflections: bool = True,
) -> bytes:
    """Phase-identification figure of one result: the measured pattern (raw), one strip per phase with
    its reflections where the search-match placed them (the positions the page draws and the labels
    use; heights relative to the phase's strongest in the whole range) and its peaks labelled.
    ``references`` is kept for caller compatibility (database positions would sit beside the labels).
    ``peaks``: ``hkl`` (Miller indices of the strongest lines of every phase, in its colour),
    ``symbols`` (one filled symbol per phase) or ``none``; ``names``: ``legend``, ``strips`` or ``yaxis``;
    ``bars``: the strips drawn (see :func:`pattern_figure`)."""
    data = refinement.plot_data
    x = np.asarray(data.x, dtype=float)
    finite_x = x[np.isfinite(x)]
    if finite_x.size < 2 or float(finite_x.max()) <= float(finite_x.min()):
        raise ValueError("The refinement has no usable 2θ range to plot")
    low, high = _crop_window(float(finite_x.min()), float(finite_x.max()), two_theta_min, two_theta_max)
    phase_names = list(refinement.lst_data.phases_results)
    colors = [PHASE_COLORS[i % len(PHASE_COLORS)] for i in range(max(len(phase_names), 1))]
    phases = []
    for name in phase_names:
        tt, relative = result_lines(refinement, name, float(finite_x.min()), float(finite_x.max()))
        phases.append({
            "key": name,
            "default_plain": _default_plain_label(name),
            "label": phase_strip_label(name, (phase_labels or {}).get(name)),
            "two_theta": tt,
            "intensity": relative,
        })
    if peaks == "hkl":
        raw_obs = observed_peaks if observed_peaks is not None else getattr(refinement, "observed_peaks", None)
        obs_arr = (np.asarray(raw_obs, dtype=float) if raw_obs is not None
                   else _observed_peak_positions(x, data.y_obs, getattr(data, "y_bkg", None)))
        hkl = interleaved_hkl(_identification_hkl_candidates(refinement, phase_names, low, high, obs_arr))
    else:
        hkl = None
    marks = ({index: peak_marks(refinement, name, low, high) for index, name in enumerate(phase_names)}
             if peaks == "symbols" else {})
    refl_meta = (
        phase_reflections_meta(refinement, phase_names, colors, low, high)
        if meta_out is not None and include_reflections else None
    )
    return pattern_figure(
        [{"x": x, "y": data.y_obs, "label": None, "marks": marks}], phases, fmt=fmt, dpi=dpi,
        width_mm=width_mm, radiation=radiation, hkl=hkl, excluded_ranges=excluded_ranges,
        annotations=annotations, symbols=peaks == "symbols", names=names, bars=bars,
        two_theta_min=low, two_theta_max=high,
        custom=custom, meta_out=meta_out, reflections_meta=refl_meta,
    )
