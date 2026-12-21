"""Materials Project key status endpoint (the probe is always replaced)."""

import asyncio

import pytest

from dara.server import mp_router


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    mp_router._cache.clear()
    yield
    mp_router._cache.clear()


def call(refresh=False):
    return asyncio.run(mp_router.mp_key_status(refresh=refresh))


def fake_probe(monkeypatch, behaviour=None):
    calls = []

    def probe(key=None):
        calls.append(key)
        if behaviour is not None:
            raise behaviour

    monkeypatch.setattr(mp_router, "_probe_mp_key", probe)
    return calls


def test_not_configured_makes_no_request(monkeypatch):
    monkeypatch.delenv("MP_API_KEY", raising=False)
    monkeypatch.delenv("DARA_LAUNCHER_WINDOW", raising=False)
    calls = fake_probe(monkeypatch)
    assert call() == {
        "configured": False, "valid": None, "checked_at": None, "error": None,
        "key_hint": "Set your API key in Settings › Materials Project API key…",
    }
    assert calls == []
    monkeypatch.setenv("MP_API_KEY", "")
    assert call()["configured"] is False
    assert calls == []


def test_key_hint_matches_source_and_installed_app(monkeypatch, tmp_path):
    import sys

    monkeypatch.delenv("MP_API_KEY", raising=False)
    monkeypatch.delenv("DARA_LAUNCHER_WINDOW", raising=False)
    hint = "Set your API key in Settings › Materials Project API key…"
    assert mp_router.key_hint() == hint
    assert call()["key_hint"] == hint

    exe = tmp_path / "Program Files" / "DARA" / "DARA.exe"
    monkeypatch.setenv("DARA_LAUNCHER_WINDOW", "12345")
    monkeypatch.setattr(sys, "executable", str(exe.parent / "python" / "python.exe"))
    assert mp_router.key_hint() == hint
    assert call()["key_hint"] == hint

    # Also sent when a configured key is rejected (the UI combines error + key_hint).
    monkeypatch.setenv("MP_API_KEY", "bad-key")
    fake_probe(monkeypatch, RuntimeError("403 Forbidden"))
    rejected = call()
    assert rejected["valid"] is False and rejected["key_hint"] == hint


def test_valid_key_is_cached(monkeypatch):
    monkeypatch.setenv("MP_API_KEY", "secret-key-123")
    calls = fake_probe(monkeypatch)
    first = call()
    assert first["configured"] is True and first["valid"] is True and first["error"] is None
    assert first["checked_at"].endswith("+00:00")
    assert call() == first
    assert len(calls) == 1


def test_refresh_bypasses_cache(monkeypatch):
    monkeypatch.setenv("MP_API_KEY", "secret-key-123")
    calls = fake_probe(monkeypatch)
    call()
    call(refresh=True)
    assert len(calls) == 2


def test_changed_key_is_probed_again(monkeypatch):
    calls = fake_probe(monkeypatch)
    monkeypatch.setenv("MP_API_KEY", "key-one")
    call()
    monkeypatch.setenv("MP_API_KEY", "key-two")
    call()
    assert len(calls) == 2


def test_authentication_failure(monkeypatch):
    monkeypatch.setenv("MP_API_KEY", "secret-key-123")
    fake_probe(monkeypatch, RuntimeError("REST query returned with error status code 403. secret-key-123"))
    result = call()
    assert result["configured"] is True and result["valid"] is False
    assert "rejected" in result["error"]
    assert "secret-key-123" not in str(result)


def test_network_failure_is_undecided_and_hides_key(monkeypatch, caplog):
    monkeypatch.setenv("MP_API_KEY", "secret-key-123")
    fake_probe(monkeypatch, ConnectionError("Failed to connect to api.materialsproject.org with secret-key-123"))
    with caplog.at_level("WARNING", logger=mp_router.__name__):
        result = call()
    assert result["valid"] is None
    # a sentence for the analyst; the exception goes to the server log, key masked
    assert result["error"] == ("Could not reach the Materials Project. "
                               "Check the internet connection, then press Re-check.")
    assert "secret-key-123" not in str(result)
    assert "Failed to connect to api.materialsproject.org with ***" in caplog.text
    assert "secret-key-123" not in caplog.text


def test_timeout(monkeypatch):
    monkeypatch.setenv("MP_API_KEY", "secret-key-123")
    monkeypatch.setattr(mp_router, "PROBE_TIMEOUT_SECONDS", 0.05)

    def slow():
        import time

        time.sleep(0.5)

    monkeypatch.setattr(mp_router, "_probe_mp_key", slow)
    result = call()
    assert result["valid"] is None and "did not answer" in result["error"]


def test_route_is_registered():
    paths = {route.path for route in mp_router.router.routes}
    assert {"/api/mp-key/status", "/api/mp-key"}.issubset(paths)


def test_set_and_delete_mp_key(monkeypatch, caplog):
    import os
    from types import SimpleNamespace

    from fastapi import HTTPException
    from pydantic import ValidationError

    monkeypatch.delenv("MP_API_KEY", raising=False)
    persisted = []
    removed = []
    monkeypatch.setattr(mp_router, "_persist_user_mp_key", lambda key: persisted.append(key))
    monkeypatch.setattr(mp_router, "_remove_user_mp_key", lambda: removed.append(True))

    calls = fake_probe(monkeypatch)
    loopback = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"))
    result = asyncio.run(mp_router.set_mp_key(mp_router.MpKeyRequest(api_key="  valid-secret-key-999  "), loopback))
    assert calls == ["valid-secret-key-999"]
    assert persisted == ["valid-secret-key-999"]
    assert os.environ["MP_API_KEY"] == "valid-secret-key-999"
    assert result["configured"] is True and result["valid"] is True
    assert "valid-secret-key-999" not in str(result)

    # Rejection never overwrites existing key
    fake_probe(monkeypatch, RuntimeError("401 Unauthorized valid-secret-key-000"))
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(mp_router.set_mp_key(mp_router.MpKeyRequest(api_key="bad-key-000"), loopback))
    assert exc_info.value.status_code == 400
    assert os.environ["MP_API_KEY"] == "valid-secret-key-999"
    assert persisted == ["valid-secret-key-999"]

    # Offline probe still saves with valid=None and never leaks key in logs
    fake_probe(monkeypatch, ConnectionError("offline offline-secret-key-123"))
    with caplog.at_level("WARNING", logger=mp_router.__name__):
        offline = asyncio.run(mp_router.set_mp_key(mp_router.MpKeyRequest(api_key="offline-secret-key-123"), loopback))
    assert offline["configured"] is True and offline["valid"] is None
    assert "offline-secret-key-123" not in str(offline)
    assert "offline-secret-key-123" not in caplog.text

    # Validation errors -> 422; extra fields rejected by Pydantic
    for bad in ("", "   ", "has space", "key\nnewline", "x" * 257, "nonascii-\u00e9"):
        with pytest.raises(HTTPException) as bad_exc:
            asyncio.run(mp_router.set_mp_key(mp_router.MpKeyRequest(api_key=bad), loopback))
        assert bad_exc.value.status_code == 422
    with pytest.raises(ValidationError):
        mp_router.MpKeyRequest(api_key="ok", extra_field=1)

    # Non-loopback clients refused
    remote = SimpleNamespace(client=SimpleNamespace(host="192.168.1.50"))
    with pytest.raises(HTTPException) as remote_exc:
        asyncio.run(mp_router.set_mp_key(mp_router.MpKeyRequest(api_key="some-key"), remote))
    assert remote_exc.value.status_code == 403

    # Delete removes key & clears env
    deleted = asyncio.run(mp_router.delete_mp_key(loopback))
    assert removed == [True]
    assert "MP_API_KEY" not in os.environ
    assert deleted["configured"] is False and deleted["valid"] is None


def test_sync_worker_mp_key(monkeypatch):
    import sys
    import types

    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.setattr(sys, "platform", "win32")

    class _Key:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    fake_winreg = types.SimpleNamespace(
        HKEY_CURRENT_USER=object(),
        OpenKey=lambda *a, **k: _Key(),
        QueryValueEx=lambda k, name: ("reg-secret-key", 1),
    )
    monkeypatch.setitem(sys.modules, "winreg", fake_winreg)

    env = {}
    mp_router.sync_worker_mp_key(env)
    assert env["MP_API_KEY"] == "reg-secret-key"
