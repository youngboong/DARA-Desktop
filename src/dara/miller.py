"""Symmetry-equivalent Miller indices: the representative (hkl) a paper writes.

One rule for the report figures, the fit plot's reflection ticks and the reflection list; one text
for them in sentences and hovers (:func:`hkl_text`).
"""

from __future__ import annotations

import re
from functools import lru_cache

import numpy as np


def laue_generators(number: int) -> list[np.ndarray]:
    """Generators of the Laue group of space group ``number`` acting on (h, k, l), standard setting
    (monoclinic b unique, hexagonal axes); trigonal groups keep Friedel pairs only (their axes vary)."""
    ops = [-np.eye(3, dtype=int)]
    two_b, two_a = np.diag([-1, 1, -1]), np.diag([1, -1, -1])
    four, six = np.array([[0, -1, 0], [1, 0, 0], [0, 0, 1]]), np.array([[0, -1, 0], [1, 1, 0], [0, 0, 1]])
    swap = np.array([[0, 1, 0], [1, 0, 0], [0, 0, 1]])
    three = np.array([[0, 0, 1], [1, 0, 0], [0, 1, 0]])
    if 3 <= number <= 15:
        ops.append(two_b)
    elif 16 <= number <= 74:
        ops += [two_a, two_b]
    elif 75 <= number <= 142:
        ops += [four] + ([two_a] if number >= 89 else [])
    elif 168 <= number <= 194:
        ops += [six] + ([swap] if number >= 177 else [])
    elif 195 <= number <= 230:
        ops += [three, np.diag([-1, -1, 1])] + ([swap] if number >= 207 else [])
    return ops


class FixedMetric:
    """``lattice.d_hkl`` with the reciprocal metric tensor built once: pymatgen rebuilds two
    reciprocal lattices on every call, the bulk of a peak list's time. Same arithmetic."""

    def __init__(self, lattice):
        self.g_star = lattice.reciprocal_lattice_crystallographic.metric_tensor

    def d_hkl(self, miller_index) -> float:
        hkl = np.array(miller_index)
        return 1 / ((np.dot(np.dot(hkl, self.g_star), hkl.T)) ** (1 / 2))


@lru_cache(maxsize=65536)
def _preferred_equivalent(hkl: tuple[int, int, int], number: int) -> tuple[int, int, int]:
    seen, todo = {hkl}, [hkl]
    generators = laue_generators(number)
    while todo:
        current = np.array(todo.pop())
        for op in generators:
            image = tuple(int(value) for value in op @ current)
            if image not in seen:
                seen.add(image)
                todo.append(image)
    return max(seen, key=lambda item: (sum(value >= 0 for value in item), item))


def usual_hkl(hkl: tuple[int, int, int], number: int, lattice) -> tuple[int, int, int]:
    """The symmetry-equivalent indices a paper writes: (100) rather than (1-10) for ZnO, preferring
    non-negative and then larger leading indices. Kept as listed unless the refined lattice confirms
    the same d-spacing (a phase refined in another setting is left alone)."""
    if lattice is None or not number:
        return hkl
    best = _preferred_equivalent(hkl, number)
    try:
        if not isinstance(lattice, FixedMetric):
            lattice = FixedMetric(lattice)
        same = abs(float(lattice.d_hkl(best)) - float(lattice.d_hkl(hkl))) <= 1e-4 * float(lattice.d_hkl(hkl))
    except Exception:  # noqa: BLE001
        same = False
    return best if same else hkl


def hkl_text(indices) -> str:
    """Miller indices in text for a person, using crystallographic overbars (combining macron U+0304):
    (110), (221̄); indices are spaced only when an index has two digits: (1 0 10), (1̄0̄ 0 2).
    Files for programs keep ASCII."""
    values = [int(value) for value in indices]
    spaced = any(abs(value) > 9 for value in values)
    return "(" + (" " if spaced else "").join(
        "".join(f"{ch}\u0304" for ch in str(-value)) if value < 0 else str(value) for value in values
    ) + ")"


def hkl_html(indices) -> str:
    """Miller indices as HTML with CSS overline spans for negative indices, matching Plotly labels
    and report HTML: (110), (10<span style="text-decoration:overline">4</span>); spaced only when an
    index has two digits."""
    values = [int(value) for value in indices]
    spaced = any(abs(value) > 9 for value in values)
    return "(" + (" " if spaced else "").join(
        f'<span style="text-decoration:overline">{-value}</span>' if value < 0 else str(value) for value in values
    ) + ")"


def space_group_number(name: str) -> int:
    """Space group number of a reference name such as ``ZnO_186_(cod_9004178)-0`` (0 if none)."""
    found = re.search(r"_(\d{1,3})(?:_\(|$)", str(name or ""))
    return int(found.group(1)) if found else 0


def refined_lattice(refinement, name: str):
    """Refined ``Lattice`` of phase ``name`` (``None`` when the listing has no structure for it)."""
    try:
        return refinement.lst_data.phases_results[name].get_structure().lattice
    except Exception:  # noqa: BLE001 - e.g. an identification: indices stay as listed
        return None


def usual_hkl_lookup(refinement):
    """``f(phase, (h, k, l)) -> (h, k, l)`` with the usual indices of ``refinement``'s phases (lattices cached)."""
    lattices: dict = {}

    def lookup(phase, hkl):
        if phase not in lattices:
            lat = refined_lattice(refinement, phase)
            lattices[phase] = FixedMetric(lat) if lat is not None else None
        return usual_hkl(tuple(int(value) for value in hkl), space_group_number(phase), lattices[phase])

    return lookup
