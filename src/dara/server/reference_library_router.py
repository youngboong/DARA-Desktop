"""Library of user-supplied reference CIFs, stored next to the server database.

Files live in ``<db folder>/reference-cifs/<id>.cif`` with a ``registry.json``
index. Analyses can pull library entries in through ``load_library_cifs``.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import threading
import uuid
import logging
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from dara.cif import Cif
from dara.server.setting import get_dara_server_settings
from dara.structure_quality import validate_cif

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api")

MAX_CIF_BYTES = 5 * 1024 * 1024
_ID_PATTERN = re.compile(r"^[0-9a-f]{32}$")
_FATAL_CODES = {"no_sites", "negative_or_zero_lattice"}
_lock = threading.Lock()


def library_directory() -> Path:
    """Folder holding the library (created on demand by the writers)."""
    return Path(get_dara_server_settings().montydb_path).resolve().parent / "reference-cifs"


def _registry_path() -> Path:
    return library_directory() / "registry.json"


def _read_registry() -> list[dict]:
    try:
        data = json.loads(_registry_path().read_text(encoding="utf-8"))
        items = data.get("items", [])
        return items if isinstance(items, list) else []
    except (OSError, ValueError):
        return []


def _atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp_name = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as temp_file:
            temp_file.write(data)
        os.replace(temp_name, path)
    except BaseException:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise


def _write_registry(items: list[dict]) -> None:
    payload = json.dumps({"items": items}, indent=1, ensure_ascii=False).encode("utf-8")
    _atomic_write(_registry_path(), payload)


def _describe(content: bytes, filename: str) -> dict:
    """Parse a CIF and return ``formula``, ``spacegroup_number`` and validation issues."""
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "candidate.cif"
        path.write_bytes(content)
        try:
            cif = Cif.from_file(path)
        except Exception as exc:
            raise HTTPException(400, f"The CIF could not be used: it could not be read ({exc}).")
        if not cif.data:
            raise HTTPException(400, "The CIF could not be used: it contains no data block.")

        issues = validate_cif(path)
        for issue in issues:
            if issue["code"] in _FATAL_CODES:
                raise HTTPException(400, f"The CIF could not be used: {issue['message']}")

        formula = None
        spacegroup = None
        canonical_ref = None
        try:
            structure = cif.to_structure()
            formula = structure.composition.reduced_formula
            from pymatgen.symmetry.analyzer import SpacegroupAnalyzer

            try:
                spacegroup = int(SpacegroupAnalyzer(structure, symprec=0.1).get_space_group_number())
            except Exception:
                spacegroup = None
            canonical_ref = str(cif.name)
        except Exception as exc:
            # Over-occupied sites and similar quirks are kept as warnings, but a file from
            # which no structure can be built for no recognised reason is useless to BGMN too.
            if any(issue["code"] == "parse_error" for issue in issues):
                raise HTTPException(
                    400,
                    "The CIF could not be used: no crystal structure could be built from it "
                    f"({type(exc).__name__}). Check the cell parameters and atom sites.",
                )
    # The user chose to supply this file: keep every remaining issue as a warning.
    validation = [{**issue, "severity": "warning"} for issue in issues]
    return {
        "formula": formula,
        "spacegroup_number": spacegroup,
        "ref": canonical_ref or Path(filename).stem,
        "validation": validation,
    }


@router.get("/reference-cifs")
async def list_reference_cifs():
    with _lock:
        items = _read_registry()
    return {"items": sorted(items, key=lambda item: item.get("added_at", ""), reverse=True)}


@router.post("/reference-cifs")
async def add_reference_cif(file: UploadFile = File(...), note: str = Form("")):
    content = await file.read(MAX_CIF_BYTES + 1)
    if len(content) > MAX_CIF_BYTES:
        raise HTTPException(413, "The CIF is larger than 5 MB.")
    if not content.strip():
        raise HTTPException(400, "The CIF could not be used: the file is empty.")
    filename = Path(file.filename or "reference.cif").name
    details = _describe(content, filename)
    digest = hashlib.sha256(content).hexdigest()

    with _lock:
        items = _read_registry()
        for existing in items:
            if existing.get("sha256") == digest:
                return JSONResponse(
                    status_code=409,
                    content={"message": "This CIF is already in the library.", "id": existing["id"]},
                )
        item_id = uuid.uuid4().hex
        item = {
            "id": item_id,
            "filename": filename,
            "ref": details["ref"],
            "formula": details["formula"],
            "spacegroup_number": details["spacegroup_number"],
            "sha256": digest,
            "added_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "note": note,
            "validation": details["validation"],
        }
        _atomic_write(library_directory() / f"{item_id}.cif", content)
        try:
            _write_registry([*items, item])
        except BaseException:
            try:
                (library_directory() / f"{item_id}.cif").unlink()
            except OSError:
                pass
            raise
    return item


@router.delete("/reference-cifs/{item_id}")
async def delete_reference_cif(item_id: str):
    if not _ID_PATTERN.match(item_id):
        raise HTTPException(404, "Reference CIF not found")
    with _lock:
        items = _read_registry()
        if not any(item.get("id") == item_id for item in items):
            raise HTTPException(404, "Reference CIF not found")
        _write_registry([item for item in items if item.get("id") != item_id])
        try:
            (library_directory() / f"{item_id}.cif").unlink()
        except OSError:
            pass
    return {"deleted": item_id}


def load_library_cifs(ids: list[str]) -> list[Cif]:
    """Parsed library CIFs in the order given; ``KeyError(id)`` for an unknown id."""
    with _lock:
        known = {item.get("id") for item in _read_registry()}
    cifs: list[Cif] = []
    for item_id in ids:
        if not isinstance(item_id, str) or not _ID_PATTERN.match(item_id) or item_id not in known:
            raise KeyError(item_id)
        path = library_directory() / f"{item_id}.cif"
        if not path.is_file():
            raise KeyError(item_id)
        cifs.append(Cif.from_file(path))
    return cifs


def library_candidates(ids: list[str]) -> list:
    """Search-match candidates (``lib:<id>``) of library CIFs, in the order given; ``KeyError(id)``
    for an unknown id. Formula and space group come from the registry (read when the CIF was added)."""
    from dara.search.quick_rank import Candidate, _reduced

    with _lock:
        known = {item.get("id"): item for item in _read_registry()}
    out = []
    for item_id in dict.fromkeys(ids):
        item = known.get(item_id) if isinstance(item_id, str) and _ID_PATTERN.match(item_id) else None
        path = library_directory() / f"{item_id}.cif"
        if item is None or not path.is_file():
            raise KeyError(item_id)
        number = item.get("spacegroup_number")
        out.append(Candidate(
            source=f"lib:{item_id}", formula=_reduced(item.get("formula") or path.stem),
            spacegroup=int(number) if number is not None else None, path=path,
        ))
    return out


# --------------------------------------------------------------------------- reference search
_COD_QUERY = re.compile(r"^\s*(?:cod[\s_:-]*)?(\d{5,9})\s*$", re.IGNORECASE)
_MP_QUERY = re.compile(r"^\s*((?:mp|mvc)-\d{1,9})\s*$", re.IGNORECASE)
_COD_ROWS_BY_ID: dict | None = None
SEARCH_LIMIT = 30


def _cod_rows_by_id() -> dict:
    """``{cod id: (formula, id, sg, e_hull)}`` over the whole preparsed COD index (built once)."""
    global _COD_ROWS_BY_ID
    if _COD_ROWS_BY_ID is None:
        from dara.structure_db import shared_cod_database

        index = {}
        for rows in shared_cod_database().preparsed_info.values():
            for row in rows:
                index.setdefault(str(row[1]), row)
        _COD_ROWS_BY_ID = index
    return _COD_ROWS_BY_ID


def _spacegroup_symbol(number) -> str | None:
    if number is None:
        return None
    try:
        from dara.plot import spacegroup_symbol

        sg_int = int(number)
        return spacegroup_symbol(sg_int) if sg_int > 0 else None
    except Exception:
        return None


def _cod_item(row) -> dict:
    from dara.structure_db import cod_cache_dir, is_valid_cif_file

    formula, code, sg, e_hull = row
    sg_int = int(sg) if str(sg).isdigit() else None
    return {
        "ref": f"{formula}_{sg}_(cod_{code})-0",
        "source": f"cod:{code}",
        "database": "COD",
        "database_id": str(code),
        "formula": formula,
        "spacegroup_number": sg_int,
        "spacegroup_symbol": _spacegroup_symbol(sg_int),
        "e_hull": e_hull,
        "cached": is_valid_cif_file(cod_cache_dir() / f"{code}.cif"),
    }


def _mp_item(row: dict) -> dict:
    from dara.structure_db import is_valid_cif_file, mp_cache_dir

    material_id, formula = str(row["material_id"]), str(row["formula"])
    spacegroup = row.get("spacegroup")
    sg_int = int(spacegroup) if str(spacegroup).isdigit() else None
    e_hull = row.get("e_above_hull")
    suffix = "" if e_hull is None else f"-{round(1000 * float(e_hull))}"
    return {
        # the name the normal search gives this structure (structure_db._document_to_cif)
        "ref": f"{formula}_{spacegroup if spacegroup is not None else 'unknown'}_(mp_{material_id}){suffix}",
        "source": f"mp:{material_id}",
        "database": "MP",
        "database_id": material_id,
        "formula": formula,
        "spacegroup_number": sg_int,
        "spacegroup_symbol": _spacegroup_symbol(sg_int),
        "e_hull": e_hull,
        "cached": is_valid_cif_file(mp_cache_dir() / f"{material_id}.cif"),
    }


def _mp_rows(reduced: str) -> list[dict]:
    """Materials Project rows of a reduced formula: the downloaded structure library first (offline),
    else one formula query when a key is set (``[]`` when neither answers)."""
    import json

    from dara.structure_db import MaterialsProjectDatabase, mp_cache_dir

    rows: dict[str, dict] = {}
    for path in sorted(mp_cache_dir().glob("library-rows-*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for row in data.get("rows") or []:
            if row.get("material_id") and _reduced(row.get("formula")) == reduced:
                rows.setdefault(str(row["material_id"]), row)
    if rows or not os.environ.get("MP_API_KEY"):
        return list(rows.values())
    try:
        db = MaterialsProjectDatabase()
        for doc in db._query(formulas=[reduced], max_structures=20):
            structure = db._doc_value(doc, "structure")
            row = db._index_row(doc, structure.composition if structure is not None else None)
            row["e_above_hull"] = row.get("e_above_hull", db._doc_value(doc, "energy_above_hull"))
            if _reduced(row.get("formula")) == reduced:
                rows.setdefault(row["material_id"], row)
    except Exception:  # noqa: BLE001 - offline or a bad key: the COD and library results stand
        logger.info("Reference search: Materials Project query failed", exc_info=True)
    return list(rows.values())


def _mp_rows_by_id(material_id: str) -> list[dict]:
    """Materials Project row(s) matching ``material_id`` (local index/cache first, optional API)."""
    from dara.structure_db import MaterialsProjectDatabase, is_valid_cif_file, mp_cache_dir

    target = material_id.strip().lower()
    rows: dict[str, dict] = {}
    cache_dir = mp_cache_dir()
    for path in sorted(cache_dir.glob("library-rows-*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for row in data.get("rows") or []:
            rid = str(row.get("material_id") or "").lower()
            if rid == target:
                rows.setdefault(rid, row)
    if not rows:
        cif_path = cache_dir / f"{target}.cif"
        if is_valid_cif_file(cif_path):
            try:
                cif = Cif.from_file(cif_path)
                structure = cif.to_structure()
                from pymatgen.symmetry.analyzer import SpacegroupAnalyzer

                try:
                    sg = int(SpacegroupAnalyzer(structure, symprec=0.1).get_space_group_number())
                except Exception:
                    sg = None
                rows[target] = {
                    "material_id": target,
                    "formula": structure.composition.reduced_formula,
                    "spacegroup": sg,
                    "e_above_hull": None,
                }
            except Exception:  # noqa: BLE001
                logger.info("Reference search: cached MP CIF %s could not be read", target, exc_info=True)
    if rows or not os.environ.get("MP_API_KEY"):
        return list(rows.values())
    try:
        db = MaterialsProjectDatabase()
        for doc in db._query(material_ids=[target], max_structures=5, deduplicate=False):
            structure = db._doc_value(doc, "structure")
            row = db._index_row(doc, structure.composition if structure is not None else None)
            row["e_above_hull"] = row.get("e_above_hull", db._doc_value(doc, "energy_above_hull"))
            rid = str(row.get("material_id") or "").lower()
            if rid:
                rows.setdefault(rid, row)
    except Exception:  # noqa: BLE001 - offline or a bad key
        logger.info("Reference search: Materials Project id lookup failed", exc_info=True)
    return list(rows.values())


def _library_ref(item: dict) -> str:
    """Canonical ``cif.name`` for a library entry so ``existingOf`` matches the refined phase."""
    if item.get("ref"):
        return str(item["ref"])
    item_id = str(item.get("id") or "")
    path = library_directory() / f"{item_id}.cif"
    if _ID_PATTERN.match(item_id) and path.is_file():
        try:
            return str(Cif.from_file(path).name)
        except Exception:  # noqa: BLE001
            pass
    return Path(item.get("filename") or item_id).stem


def search_references(query: str) -> list[dict]:
    """Reference library entries, COD index rows and Materials Project structures for a formula
    (``Fe2O3``), a COD id, or a Materials Project id (``mp-19770``)."""
    from pymatgen.core import Composition

    from dara.structure_db import shared_cod_database

    query = (query or "").strip()
    if not query:
        return []
    found = _COD_QUERY.match(query)
    if found:
        row = _cod_rows_by_id().get(found.group(1))
        return [_cod_item(row)] if row else []
    mp_found = _MP_QUERY.match(query)
    if mp_found:
        return [_mp_item(row) for row in _mp_rows_by_id(mp_found.group(1).lower())]
    try:
        composition = Composition(query)
    except Exception:  # noqa: BLE001 - not a formula
        raise HTTPException(
            422,
            "Enter a chemical formula (for example Fe2O3), a COD id, or a Materials Project id (for example mp-19770).",
        )
    reduced = composition.reduced_formula
    with _lock:
        library = _read_registry()
    items = [
        {
            "ref": _library_ref(item), "source": f"library:{item['id']}",
            "database": "Library", "database_id": item.get("filename"), "formula": item.get("formula"),
            "spacegroup_number": item.get("spacegroup_number"),
            "spacegroup_symbol": _spacegroup_symbol(item.get("spacegroup_number")),
            "e_hull": None, "cached": True,
        }
        for item in library
        if _reduced(item.get("formula")) == reduced
    ]
    # Index formulas are spelled in several ways (Y(HO)3, Mg0.5H0.5O2): compare reduced compositions,
    # so La(OH)3, LaH3O3 and La(HO)3 find the same rows.
    rows = [row for row in shared_cod_database().preparsed_info.get(composition.chemical_system, [])
            if row[0] == reduced or _reduced(row[0]) == reduced]
    # most stable first; rows without an energy last
    rows.sort(key=lambda row: (row[3] is None, row[3] if row[3] is not None else 0, str(row[1])))
    mp = sorted(_mp_rows(reduced), key=lambda row: (row.get("e_above_hull") is None, row.get("e_above_hull") or 0))
    return (items + [_cod_item(row) for row in rows] + [_mp_item(row) for row in mp])[:SEARCH_LIMIT]


def _reduced(formula) -> str | None:
    from pymatgen.core import Composition

    try:
        return Composition(str(formula)).reduced_formula
    except Exception:  # noqa: BLE001
        return None


@router.get("/reference-search")
async def reference_search(q: str = ""):
    import asyncio

    return {"query": q, "items": await asyncio.to_thread(search_references, q)}


@router.post("/reference-search/mp/{material_id}")
async def fetch_mp_reference(material_id: str):
    """Download Materials Project structure ``material_id`` into the local cache."""
    import asyncio

    from dara.structure_db import MaterialsProjectDatabase, is_valid_cif_file, mp_cache_dir

    if not re.fullmatch(r"(?:mp|mvc)-\d{1,9}", material_id):
        raise HTTPException(404, "Unknown Materials Project id")
    if not is_valid_cif_file(mp_cache_dir() / f"{material_id}.cif"):
        try:
            await asyncio.to_thread(MaterialsProjectDatabase().download_to_cache, [material_id], "queries")
        except Exception as exc:  # noqa: BLE001 - no key, offline, unknown id
            raise HTTPException(502, f"Materials Project download failed: {exc}")
        if not is_valid_cif_file(mp_cache_dir() / f"{material_id}.cif"):
            raise HTTPException(502, "Materials Project returned no structure for this id")
    return {"material_id": material_id, "cached": True}


@router.post("/reference-search/cod/{code}")
async def fetch_cod_reference(code: str):
    """Download COD entry ``code`` into the local cache, so a quick refinement can use it."""
    import asyncio

    from dara.structure_db import CODDownloadError, cod_cache_dir, shared_cod_database

    if not re.fullmatch(r"\d{5,9}", code):
        raise HTTPException(404, "Unknown COD id")
    try:
        await asyncio.to_thread(shared_cod_database()._ensure_cached, [code], cod_cache_dir())
    except CODDownloadError as exc:
        raise HTTPException(502, str(exc))
    return {"code": code, "cached": True}
