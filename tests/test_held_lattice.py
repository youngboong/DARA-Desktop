"""A phase refined with a fixed lattice shows the cell BGMN held, not the CIF's own cell."""

from types import SimpleNamespace

import pytest
from pymatgen.core import Lattice, Structure
from pymatgen.symmetry.analyzer import SpacegroupAnalyzer

from dara.cif import Cif
from dara.server.api_router import _phase_refinement_details

SPECS = {"lattice_range": 0.02, "k1": "0_0^1", "k2": "0_0^0.001", "b1": "0_0^0.05"}


def _held(name, number, reference):
    """Phase details of one phase whose listing carries no lattice (held at the database values)."""
    listing = (
        f"BGMN\nLocal parameters and GOALs for phase {name}\nSpacegroupNo={number}\nUNIT=NM\n"
        "k1=UNDEF\nk2=0.000289+-0.000034\nB1=0\nGEWICHT=SPHAR4, MeanValue(GEWICHT)=0.269123\n"
    )
    phase = SimpleNamespace(
        gewicht=(0.269, 0.01), a=None, b=None, c=None, alpha=None, beta=None, gamma=None,
        xray_density=5.0, rphase=10.0, unit="NM", model_extra={"B1": 0},
    )
    lst = SimpleNamespace(rp=3.0, rpb=4.0, r=5.0, rwp=12.0, rexp=2.9, d=1.8, rho=7.0,
                          num_steps=12, phases_results={name: phase}, raw_lst=listing)
    refinement = SimpleNamespace(lst_data=lst, plot_data=SimpleNamespace(x=[10.0, 20.0, 30.0]))
    details = _phase_refinement_details(refinement, spec=lambda _, key: SPECS[key],
                                        references=[Cif.from_structure(reference, filename=name)])
    lattice = details[name]["lattice_parameters"]
    assert {item["state"] for item in lattice.values()} == {"fixed_reference"}
    return [lattice[key]["value"] for key in ("a", "b", "c", "alpha", "beta", "gamma")]


def test_primitive_materials_project_cell_is_shown_as_the_conventional_cell():
    spinel = Structure.from_spacegroup("Fd-3m", Lattice.cubic(8.4545), ["Mn", "Cr", "O"],
                                       [[0.125, 0.125, 0.125], [0.5, 0.5, 0.5], [0.26, 0.26, 0.26]])
    primitive = SpacegroupAnalyzer(spinel).get_primitive_standard_structure()  # as Materials Project stores it
    assert primitive.lattice.alpha == pytest.approx(60.0)
    assert _held("MnCr2O4_227_(mp_mp-28226)-0", 227, primitive) == pytest.approx([8.4545] * 3 + [90.0] * 3)


def test_a_stored_version_with_a_held_cell_is_recomputed(monkeypatch):
    """Versions store their summary: one saved with the CIF's own (primitive) cell is recomputed on read."""
    from collections import OrderedDict

    from dara.server import api_router, versions

    def phase(state, value):
        return {"refinement_status": {}, "preferred_orientation": {"reduced_by_bgmn": False},
                "lattice_parameters": {"a": {"value": value, "esd": None, "state": state, "unit": "Å"}}}

    monkeypatch.setattr(api_router, "_VERSION_ENRICHED", OrderedDict())
    monkeypatch.setattr(versions, "renumber_version_confidence", lambda document, summary: summary)
    monkeypatch.setattr(versions, "load_version", lambda uuid, number: {"version": number})
    monkeypatch.setattr(versions, "build_version_summary",
                        lambda task, document, record: {"phase_details": {"P": phase("fixed_reference", 8.4545)}})
    stored = {"rwp": 9.1, "phase_details": {"P": phase("fixed_reference", 5.97822)}}
    out = api_router.enrich_version_summary({"uuid": "t"}, None, {"version": 6}, stored)
    assert out["phase_details"]["P"]["lattice_parameters"]["a"]["value"] == 8.4545 and out["rwp"] == 9.1
    refined = {"phase_details": {"P": phase("refined", 8.4645)}}
    assert api_router.enrich_version_summary({"uuid": "t"}, None, {"version": 7}, refined) is refined  # as stored


MP_SPINEL = "MnCr2O4_227_(mp_mp-28226)-0"


SPINEL_SITES = [([0.0] * 3, "Mn", 8), ([0.625] * 3, "Cr", 16), ([0.385] * 3, "O", 32)]  # origin choice 1


def _spinel_cells():
    """MnCr2O4 (Fd-3m, Z = 8): the conventional cell and the primitive one Materials Project stores."""
    spinel = Structure.from_spacegroup("Fd-3m", Lattice.cubic(8.4545), [element for _, element, _ in SPINEL_SITES],
                                       [xyz for xyz, _, _ in SPINEL_SITES])
    assert spinel.composition.reduced_formula == "MnCr2O4" and len(spinel) == 56
    return spinel, SpacegroupAnalyzer(spinel).get_primitive_standard_structure()


def test_standardized_lattice_is_the_conventional_cell(monkeypatch):
    from dara import utils

    conventional, primitive = _spinel_cells()
    assert len(primitive) == 14 and len(conventional) == 56
    assert utils.standardized_lattice(primitive).parameters == pytest.approx((8.4545,) * 3 + (90.0,) * 3)

    def no_symmetry(structure):
        raise ValueError("no symmetry found")

    monkeypatch.setattr(utils, "SpacegroupAnalyzer", no_symmetry)
    assert utils.standardized_lattice(primitive) is primitive.lattice  # the CIF's own cell


def test_refined_cif_of_a_held_materials_project_phase_has_the_conventional_cell(tmp_path):
    """The listing's 56 sites belong to the conventional cell: the CIF (and the seed of the next
    sequential member, also built by phase_structure) has a = 8.4545 and the spinel density."""
    from pymatgen.io.cif import CifParser

    from dara.export.refined_cif import phase_structure, refined_cif_text
    from dara.result import PhaseResult

    _, primitive = _spinel_cells()
    phase = PhaseResult(  # as BGMN lists a phase whose lattice it held: no A=, atoms in the str's cell
        SpacegroupNo=227, HermannMauguin="F4_1/d-32/m", XrayDensity=4.9, Rphase=3.0, UNIT="NM", GEWICHT=0.9,
        atom_positions=[{"multiplicity": count, "xyz": xyz, "species": {element: 1.0}, "refined": {}}
                        for xyz, element, count in SPINEL_SITES],
    )
    refinement = SimpleNamespace(lst_data=SimpleNamespace(phases_results={MP_SPINEL: phase}, raw_lst=""))
    reference = Cif.from_structure(primitive, filename=MP_SPINEL)

    structure, from_reference = phase_structure(MP_SPINEL, refinement, reference)
    assert not from_reference and len(structure) == 56
    assert structure.lattice.a == pytest.approx(8.4545) and structure.density == pytest.approx(4.90, abs=0.01)

    text, folder = refined_cif_text(MP_SPINEL, refinement, meta={"task_id": 7}, reference_cif=reference)
    path = tmp_path / "back.cif"
    path.write_text(text)
    back = CifParser(str(path)).parse_structures(primitive=False)[0]
    assert folder == "refined_cifs" and len(back) == 56
    assert back.lattice.abc == pytest.approx((8.4545,) * 3) and back.density == pytest.approx(4.90, abs=0.01)


def test_lattice_change_of_a_materials_project_phase_is_measured_in_the_conventional_cell():
    from dara.server import confidence as cf

    _, primitive = _spinel_cells()
    cifs = [Cif.from_structure(primitive, filename=MP_SPINEL)]
    refinement = SimpleNamespace(lst_data=SimpleNamespace(phases_results={MP_SPINEL: None}))
    assert cf.reference_lattices_for(refinement, cifs)[MP_SPINEL] == pytest.approx({"a": 8.4545, "b": 8.4545, "c": 8.4545})

    def change(lattice):
        details = {MP_SPINEL: {"weight_percent": 90.0, "weight_esd_percent": 3.0, "lattice_parameters": lattice}}
        evidence = cf.build_evidence("final", None, None, refinement, {"rwp": 2.6}, details,
                                     {MP_SPINEL: {"spacegroup_number": 227}}, cifs=cifs)
        return cf._lattice_change_pct(evidence, MP_SPINEL)

    held = {key: {"value": value, "esd": None, "state": "fixed_reference"}
            for key, value in zip(("a", "b", "c", "alpha", "beta", "gamma"), (8.4545,) * 3 + (90.0,) * 3)}
    assert change(held) == pytest.approx(0.0, abs=1e-6)
    refined = {"a": {"value": 8.60, "esd": 0.001, "state": "refined"}}  # 1.7 %: the computed-lattice rule applies
    assert change(refined) == pytest.approx(1.72, abs=0.01)


def test_orthorhombic_axes_keep_the_setting_of_the_space_group():
    # Pnma with b the long axis: a cell sorted a < b < c would no longer be Pnma
    perovskite = Structure.from_spacegroup(
        "Pnma", Lattice.orthorhombic(5.5, 7.7, 5.4), ["Ca", "Ti", "O", "O"],
        [[0.03, 0.25, 0.99], [0, 0, 0.5], [0.48, 0.25, 0.09], [0.29, 0.04, 0.71]],
    )
    assert _held("CaTiO3_62_(cod_1)-0", 62, perovskite) == pytest.approx([5.5, 7.7, 5.4, 90.0, 90.0, 90.0])
