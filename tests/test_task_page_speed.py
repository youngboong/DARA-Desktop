"""Task page speed-ups: the same numbers, computed once."""

from types import SimpleNamespace


class _Fit:
    """A refinement stand-in that can be weakly referenced (SimpleNamespace cannot)."""

    def __init__(self):
        self.lst_data = SimpleNamespace(phases_results={})


def test_fixed_metric_d_spacing_is_identical_to_pymatgen():
    from pymatgen.core import Lattice

    from dara.miller import FixedMetric, usual_hkl

    lattice = Lattice.from_parameters(5.1, 7.3, 9.2, 88.0, 101.5, 93.2)
    fixed = FixedMetric(lattice)
    for hkl in [(1, 0, 0), (1, -1, 2), (3, 2, -5), (0, 0, 7)]:
        assert fixed.d_hkl(hkl) == lattice.d_hkl(hkl)
    hexagonal = Lattice.hexagonal(3.25, 5.21)
    assert usual_hkl((1, -1, 0), 186, FixedMetric(hexagonal)) == usual_hkl((1, -1, 0), 186, hexagonal) == (1, 0, 0)


def test_peak_table_is_computed_once_per_fit(monkeypatch):
    from dara.export import peak_list
    from dara.server import api_router

    calls = []

    def fake_rows(refinement, *, wavelength, lattice_by_phase):
        calls.append(wavelength)
        return [{"phase": "A", "h": 1}]

    monkeypatch.setattr(peak_list, "peak_rows", fake_rows)
    fit, document = _Fit(), SimpleNamespace(search_kwargs={"wavelength": "Cu"})
    first = api_router.peak_table(document, fit)
    first[0]["phase"] = None  # a caller's edit does not reach the memo
    assert api_router.peak_table(document, fit) == [{"phase": "A", "h": 1}]
    assert calls == ["Cu"]
    api_router.peak_table(SimpleNamespace(search_kwargs={"wavelength": "Co"}), fit)
    api_router.peak_table(document, _Fit())  # another fit
    assert calls == ["Cu", "Co", "Cu"]
    plain = SimpleNamespace(lst_data=SimpleNamespace(phases_results={}))  # cannot be weakly referenced
    assert api_router.peak_table(document, plain) == api_router.peak_table(document, plain)
    assert calls == ["Cu", "Co", "Cu", "Cu", "Cu"]  # computed each time, never blocked
    del fit
    assert all(entry[0]() is not None for entry in api_router._FIT_MEMO.values())  # dead fits are dropped


def test_hint_worker_pauses_while_requests_are_served(monkeypatch):
    import time

    from dara.server import peak_significance

    monkeypatch.setattr(peak_significance, "BUSY_WAIT_MAX_S", 0.2)
    monkeypatch.setattr(peak_significance, "REQUESTS_IN_FLIGHT", 1)
    started = time.monotonic()
    peak_significance.yield_cpu()
    assert time.monotonic() - started >= 0.2  # bounded wait while a request runs
    monkeypatch.setattr(peak_significance, "REQUESTS_IN_FLIGHT", 0)
    started = time.monotonic()
    peak_significance.yield_cpu()
    assert time.monotonic() - started < 0.15
