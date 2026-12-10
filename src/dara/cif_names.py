"""Name helpers for reference CIFs (phase names such as ``Fe3O4_227_(cod_9002316)-0``)."""

from __future__ import annotations


def cif_stem(cif) -> str:
    """File name of a CIF (``Cif`` object or string) without ``.cif``.

    Only a trailing ``.cif`` is removed. ``Path.stem`` would also cut a dot inside the
    phase name, e.g. ``Na12.67P4O64.67_165_(cod_9007527)-0`` -> ``Na12.67P4O64``.
    """
    name = str(getattr(cif, "filename", cif) or "")
    return name[:-4] if name.lower().endswith(".cif") else name


def strip_none(name) -> str:
    """Drop the ``-None`` suffix of names made for a missing energy above hull."""
    text = str(name or "")
    return text[:-5] if text.endswith("-None") else text


def unique_stems(names) -> list[str]:
    """``names`` with ``_2``, ``_3``, ... added to repeats, so each CIF gets its own file.

    Compared case-insensitively: ``Fe2O3.cif`` and ``fe2o3.cif`` are one file on Windows.
    """
    used: set[str] = set()
    stems = []
    for name in names:
        stem, n = str(name), 1
        while stem.casefold() in used:
            n += 1
            stem = f"{name}_{n}"
        used.add(stem.casefold())
        stems.append(stem)
    return stems
