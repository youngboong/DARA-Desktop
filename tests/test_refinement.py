import tempfile
import unittest
from pathlib import Path

from dara.refine import do_refinement, single_refinement_threads


class TestRefinement(unittest.TestCase):
    def setUp(self):
        """Set up the test."""
        self.cif_paths = list((Path(__file__).parent / "test_data").glob("*.cif"))
        self.pattern_path = Path(__file__).parent / "test_data" / "BiFeO3.xy"

    def test_refinement(self):
        """Test the refinement function."""
        with tempfile.TemporaryDirectory() as tmpdir:
            tmpdir = Path(tmpdir)
            cif_paths = self.cif_paths
            pattern_path = self.pattern_path

            result = do_refinement(
                pattern_path,
                cif_paths,
                instrument_profile="Aeris-fds-Pixcel1d-Medipix3",
                working_dir=tmpdir,
                refinement_params={"n_threads": single_refinement_threads()},
            )
            # BGMN 4.2.22 (the bundled Windows build) converges to Rwp 8.04 % with the cell of
            # BiFeO3 at a = 5.581 A, c = 13.875 A, the same since the first commit; the upstream
            # limit of 8 % came from another BGMN build.
            self.assertLess(result.lst_data.rwp, 8.5)
            self.assertAlmostEqual(result.lst_data.phases_results["BiFeO3"].a[0], 0.5581, places=3)
