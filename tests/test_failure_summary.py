import pytest

from dara.server.failure_summary import summarize_failure


def _tb(last):
    return f'Traceback (most recent call last):\n  File "x.py", line 1, in <module>\n    boom()\n{last}\n'


@pytest.mark.parametrize(
    "text,code",
    [
        ("Job process exited without a completed result. Completed checkpoints are retained.", "interrupted"),
        ("Unexpected shutdown of the worker process.", "interrupted"),
        (_tb("RuntimeError: No peaks are detected in the pattern"), "no_peaks"),
        (_tb("ValueError: No reference CIFs were found for the given elements"), "no_candidates"),
        (_tb("ValueError: No reference structure was found for La(OH)3. Enable Materials Project or add a CIF."), "no_candidates"),
        ("The search-match suggests no phase for this pattern (no candidate explains a significant share of it).", "no_suggestion"),
        (_tb("RuntimeError: Final refinement failed for every candidate."), "final_refinement_failed"),
        (_tb("ValueError: MP_API_KEY is not set"), "mp_key"),
        (_tb("mp_api.client.exceptions.MPRestError: Materials Project request failed: 403 Forbidden"), "mp_key"),
        (_tb("subprocess.TimeoutExpired: Command bgmn timed out after 300 seconds"), "timeout"),
        (_tb("requests.exceptions.ConnectionError: HTTPSConnectionPool(host=www.crystallography.net)"), "network"),
        (_tb("ray.exceptions.RaySystemError: System error: Failed to start the raylet"), "ray"),
        (_tb("MemoryError: Unable to allocate 2.00 GiB for an array"), "memory"),
    ],
)
def test_rules(text, code):
    summary = summarize_failure(text)
    assert summary["code"] == code
    assert summary["title"] and summary["hint"]
    assert len(summary["detail"]) <= 300


def test_bgmn_exit_code_in_title():
    summary = summarize_failure(_tb("RuntimeError: Error in BGMN refinement. The exit code is -1073741819."))
    assert summary["code"] == "bgmn_exit"
    assert "-1073741819" in summary["title"]


def test_empty_and_unknown():
    assert summarize_failure(None) is None
    assert summarize_failure("") is None
    assert summarize_failure("   \n") is None
    unknown = summarize_failure(_tb("KeyError: 'x'"))
    assert unknown["code"] == "unknown"
    assert unknown["title"] == "Analysis stopped by an unexpected error"
    assert unknown["detail"] == "KeyError: 'x'"
    assert summarize_failure("something odd")["title"] == "Analysis failed"


def test_detail_is_truncated():
    assert len(summarize_failure(_tb("ValueError: " + "x" * 1000))["detail"]) == 300


_RAY_FRAMES = (
    '  File "ray/_private/worker.py", line 2667, in get\n'
    "    values, debugger_breakpoint = worker.get_objects(object_refs, timeout=timeout)\n"
    '  File "python/ray/_raylet.pyx", line 3571, in ray._raylet.CoreWorker.get_objects\n'
    '  File "python/ray/_raylet.pyx", line 590, in ray._raylet.check_status\n'
)


def test_ray_get_traceback_ending_in_keyboard_interrupt_is_interrupted():
    summary = summarize_failure(_tb(_RAY_FRAMES + "KeyboardInterrupt"))
    assert summary["code"] == "interrupted"
    assert "Ray" not in summary["title"]


def test_ray_raylet_frames_do_not_trigger_ray_startup_title():
    summary = summarize_failure(_tb(_RAY_FRAMES + "ValueError: unrelated failure"))
    assert summary["code"] == "unknown"
    assert "Ray" not in summary["title"]
    assert summary["title"] == "Analysis stopped by an unexpected error"


def test_ray_startup_signatures_still_match():
    for last in (
        "ray.exceptions.RaySystemError: System error: boom",
        "RuntimeError: Failed to start the dashboard",
        "RuntimeError: Failed to connect to the GCS server",
    ):
        assert summarize_failure(_tb(last))["code"] == "ray"


def test_ray_start_up_and_memory_failures_are_temporary_and_paths_stay_in_the_traceback():
    startup = summarize_failure(_tb(
        "Exception: The current node timed out during startup. This could happen because some of the "
        "raylet failed to startup or the GCS has become overloaded."))
    assert startup["code"] == "ray" and startup["temporary"] is True
    memory = summarize_failure(_tb(
        "ray.exceptions.OutOfMemoryError: Task was killed due to the node running low on memory."))
    assert memory["code"] == "ray_memory" and memory["temporary"] is True
    crashed = summarize_failure(_tb("ray.exceptions.WorkerCrashedError: The worker died unexpectedly while "
                                    "executing this task."))
    assert crashed["code"] == "ray_memory"
    assert summarize_failure(_tb("ValueError: unrelated"))["temporary"] is False
    timeout = summarize_failure(_tb(
        "subprocess.TimeoutExpired: Command '['C:/Users/a/dara/bgmn/BGMNwin/eflech', "
        "'C:/Users/a/AppData/Local/Temp/tmpj1/control.sav']' timed out after 1800 seconds"))
    assert timeout["detail"] == "subprocess.TimeoutExpired: Command '['eflech', 'control.sav']' timed out after 1800 seconds"
    denied = summarize_failure(_tb("PermissionError: [Errno 13] Permission denied: 'C:\\Users\\a\\Temp\\tmpzo'"))
    assert denied["detail"] == "PermissionError: [Errno 13] Permission denied: 'tmpzo'"
    assert summarize_failure(_tb("RuntimeError: 1106/1185 a/b/c done"))["detail"] == "RuntimeError: 1106/1185 a/b/c done"


def test_detail_prefers_exception_line_over_trailing_link():
    text = (
        "Traceback (most recent call last):\n"
        '  File "x.py", line 1, in <module>\n'
        "pydantic_core._pydantic_core.ValidationError: 1 validation error for Foo\n"
        "bar\n"
        "  Input should be a valid integer [type=int_parsing, input_value='x']\n"
        "    For further information visit https://errors.pydantic.dev/2.7/v/int_parsing\n"
    )
    summary = summarize_failure(text)
    assert summary["detail"].startswith("pydantic_core._pydantic_core.ValidationError")
    assert "errors.pydantic.dev" not in summary["detail"]
    assert summary["title"] == "Analysis stopped by an unexpected error"
    # No exception-looking line -> previous behaviour (last non-empty line).
    assert summarize_failure("something odd\nlast words")["detail"] == "last words"


# --- remedies -------------------------------------------------------------------------------

from dara.server.failure_summary import REMEDY_LABELS, remedy_changes  # noqa: E402

_ALL_CODES = [
    "interrupted", "no_peaks", "no_candidates", "final_refinement_failed", "mp_key",
    "bgmn_exit", "timeout", "network", "ray", "memory", "unknown", "eflech_timeout", "no_suggestion",
]


def _base(**overrides):
    settings = {
        "analysis_mode": "elemental", "use_cod": True, "use_mp": True, "max_mp_structures": 100,
        "candidate_prefilter": False, "screening_timeout_s": None, "max_analysis_minutes": None,
        "_additional_cif_count": 0,
    }
    settings.update(overrides)
    return settings


@pytest.mark.parametrize(
    "text,code",
    [
        ("Unexpected shutdown of the worker process.", "interrupted"),
        (_tb("RuntimeError: No peaks are detected in the pattern"), "no_peaks"),
        (_tb("ValueError: No reference CIFs were found for the given elements"), "no_candidates"),
        (_tb("RuntimeError: Final refinement failed for every candidate."), "final_refinement_failed"),
        (_tb("ValueError: MP_API_KEY is not set"), "mp_key"),
        (_tb("RuntimeError: Error in BGMN refinement. The exit code is -1."), "bgmn_exit"),
        (_tb("subprocess.TimeoutExpired: Command bgmn timed out after 300 seconds"), "timeout"),
        (_tb("subprocess.TimeoutExpired: Command '['C:/x/eflech.exe', 'a.xy']' timed out after 1800 seconds"),
         "eflech_timeout"),
        (_tb("RuntimeError: eflech peak detection timed out after 1800 s"), "eflech_timeout"),
        (_tb("requests.exceptions.ConnectionError: HTTPSConnectionPool(host=x)"), "network"),
        (_tb("ray.exceptions.RaySystemError: System error: Failed to start the raylet"), "ray"),
        (_tb("MemoryError: Unable to allocate 2.00 GiB for an array"), "memory"),
        (_tb("KeyError: 'x'"), "unknown"),
    ],
)
def test_every_summary_has_a_remedy_key(text, code):
    summary = summarize_failure(text)
    assert summary["code"] == code and "remedy" in summary
    assert summary["remedy"] is None  # without the task's settings no fix can be confirmed
    expected = {"label": REMEDY_LABELS[code]} if code in REMEDY_LABELS else None
    assert summarize_failure(text, _base(screening_timeout_s=300.0))["remedy"] == expected


def test_no_remedy_when_the_saved_settings_already_hold_the_fix():
    missing = _tb("ValueError: No reference CIFs were found for this analysis.")
    assert summarize_failure(missing, _base(use_cod=True, use_mp=False))["remedy"] is None
    assert summarize_failure(missing, _base(use_cod=False, use_mp=False))["remedy"] == {
        "label": "Retry with COD enabled and more MP structures"
    }
    timeout = _tb("subprocess.TimeoutExpired: Command bgmn timed out after 300 seconds")
    assert summarize_failure(timeout, _base(screening_timeout_s=1200.0))["remedy"] is None  # at the maximum
    assert summarize_failure(_tb("ValueError: MP_API_KEY is not set"), _base(use_mp=False))["remedy"] is None


def test_remedy_labels_are_exactly_the_actionable_codes():
    assert set(REMEDY_LABELS) == {
        "timeout", "mp_key", "network", "memory", "no_candidates", "final_refinement_failed",
    }
    assert REMEDY_LABELS["timeout"] == "Retry with longer time limits"
    assert REMEDY_LABELS["mp_key"] == REMEDY_LABELS["network"] == "Retry without Materials Project"


@pytest.mark.parametrize(
    "code,settings,expected",
    [
        ("timeout", _base(), {"screening_timeout_s": 2400.0}),
        ("timeout", _base(screening_timeout_s=300.0, max_analysis_minutes=60.0),
         {"screening_timeout_s": 600.0, "max_analysis_minutes": 90.0}),
        ("timeout", _base(screening_timeout_s=5000.0, max_analysis_minutes=1200.0),
         {"screening_timeout_s": 7200, "max_analysis_minutes": 1440}),
        ("mp_key", _base(), {"use_mp": False}),
        ("network", _base(), {"use_mp": False}),
        ("mp_key", _base(use_cod=False), {"use_mp": False, "use_cod": True}),
        ("mp_key", _base(use_cod=False, _additional_cif_count=2), {"use_mp": False}),
        ("mp_key", _base(analysis_mode="reaction"), None),
        ("network", _base(use_mp=False), None),
        ("memory", _base(max_mp_structures=200), {"max_mp_structures": 50, "candidate_prefilter": True}),
        ("memory", _base(max_mp_structures=30), {"max_mp_structures": 30, "candidate_prefilter": True}),
        ("memory", _base(use_mp=False), {"candidate_prefilter": True}),
        ("no_candidates", _base(use_cod=False, max_mp_structures=100),
         {"use_cod": True, "max_mp_structures": 300}),
        ("no_candidates", _base(max_mp_structures=500), {"use_cod": True, "max_mp_structures": 500}),
        ("no_candidates", _base(use_mp=False), {"use_cod": True}),
        ("final_refinement_failed", _base(),
         {"refinement_controls": {"lattice": "refine", "lattice_percent": 3}}),
        ("interrupted", _base(), None),
        ("no_peaks", _base(), None),
        ("bgmn_exit", _base(), None),
        ("ray", _base(), None),
        ("unknown", _base(), None),
        ("not-a-code", _base(), None),
    ],
)
def test_remedy_changes_table(code, settings, expected):
    before = dict(settings)
    assert remedy_changes(code, settings) == expected
    assert settings == before  # pure


def test_titles_and_hints_name_no_engine():
    exit_code = summarize_failure(_tb("RuntimeError: Error in BGMN refinement. The exit code is -1."))
    assert exit_code["title"] == "Refinement failed (exit code -1)"
    peaks = summarize_failure(_tb("RuntimeError: eflech peak detection timed out after 1800 s"))
    assert peaks["title"] == "Peak detection timed out"
    for summary in (exit_code, peaks):
        for word in ("BGMN", "EFLECH", "EPS2", "GrainSize"):
            assert word not in summary["title"] and word not in summary["hint"]


def test_missing_mp_key_hint_says_how_to_enter_a_key(monkeypatch, tmp_path):
    import sys

    monkeypatch.delenv("DARA_LAUNCHER_WINDOW", raising=False)
    expected = ("Set your API key in Settings › Materials Project API key… "
                "Or rerun without Materials Project, using COD or reference CIFs.")
    assert summarize_failure(_tb("ValueError: MP_API_KEY is not set"))["hint"] == expected

    exe = tmp_path / "DARA" / "DARA.exe"
    monkeypatch.setenv("DARA_LAUNCHER_WINDOW", "98765")
    monkeypatch.setattr(sys, "executable", str(exe.parent / "python" / "python.exe"))
    installed = summarize_failure(_tb("mp_api.client.exceptions.MPRestError: 403 Forbidden"))["hint"]
    assert installed == expected
