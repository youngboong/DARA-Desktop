import asyncio
import hmac
import importlib
import logging
import multiprocessing
import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from dara.server import peak_significance, presence
from dara.server.api_router import router
from dara.server.comparison_router import router as comparison_router
from dara.server.review_router import router as review_router
from dara.server.selected_refinement_router import router as selected_refinement_router
from dara.server.task_control_router import router as task_control_router
from dara.server.instrument_router import router as instrument_router
from dara.server.candidate_comparison_router import router as candidate_comparison_router
from dara.server import quick_refine
from dara.server.quick_refine import router as quick_refine_router
from dara.server.versions_router import router as versions_router
from dara.server.update_router import router as update_router
from dara.server.annotations_router import router as annotations_router
from dara.server import identification_router
from dara.server.setting import get_dara_server_settings
from dara.server.worker import mark_running_jobs_as_fizzled, set_wake_event, worker_process

try:
    multiprocessing.set_start_method("spawn")
except RuntimeError:
    pass

_worker_process = None
_uvicorn_server = None


def _request_exit():
    """Ask uvicorn to shut down gracefully (runs the lifespan cleanup)."""
    if _uvicorn_server is not None:
        _uvicorn_server.should_exit = True


def _must_revalidate_frontend(path: str, content_type: str) -> bool:
    """Return whether a Gatsby entry/manifest can reference changing hashes."""
    normalized = path.replace("\\", "/").lstrip("/")
    return (
        content_type.startswith("text/html")
        or normalized in ("chunk-map.json", "vite-manifest.json")
        or normalized.startswith("page-data/")
    )


class FrontendStaticFiles(StaticFiles):
    """Serve hashed assets normally while preventing stale Gatsby entrypoints."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        content_type = response.headers.get("content-type", "")
        if _must_revalidate_frontend(path, content_type):
            # A cached HTML/page-data file can point at JavaScript chunks from a
            # previous build and leave an already-open browser tab completely
            # blank after deployment.
            response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response


def _warm_key_indexes():
    """Read the record keys in the background, so the first opened task does not wait for it."""
    try:
        from dara.server.utils import warm_key_indexes

        warm_key_indexes()
    except Exception:
        logging.getLogger("dara.server.app").debug("Key index warm-up failed", exc_info=True)


@asynccontextmanager
async def launch_worker_process(app: FastAPI):
    """Context manager to launch the worker process."""
    global _worker_process  # noqa: PLW0603
    try:
        # One write of EFLECH/PATH on the main thread; worker threads never touch the environment.
        from dara.bgmn_worker import ensure_bgmn_env

        ensure_bgmn_env(Path(__file__).resolve().parents[1] / "bgmn" / "BGMNwin")
        quick_refine.recover_interrupted()
        mark_running_jobs_as_fizzled(identification=True)  # left RUNNING by a stopped server
    except Exception:
        logging.getLogger("dara.server.app").debug("Quick-refine start-up failed", exc_info=True)
    stop_event = multiprocessing.Event()
    wake_event = multiprocessing.Event()
    set_wake_event(wake_event)
    _worker_process = multiprocessing.Process(target=worker_process, daemon=True,
        args=(stop_event, get_dara_server_settings().model_dump(), wake_event))
    _worker_process.start()
    threading.Thread(target=_warm_key_indexes, name="dara-key-index", daemon=True).start()
    idle_watch = None
    if presence.idle_shutdown_enabled():
        idle_watch = asyncio.create_task(presence.watchdog(_request_exit))
    try:
        yield
    finally:
        if idle_watch is not None:
            idle_watch.cancel()
        try:
            quick_refine.shutdown()
        except Exception:
            logging.getLogger("dara.server.app").debug("Quick-refine shutdown failed", exc_info=True)
        try:
            from dara.server import peak_significance

            peak_significance.shutdown()  # abort a running trace-hint simulation
        except Exception:
            logging.getLogger("dara.server.app").debug("Hint worker shutdown failed", exc_info=True)
        # A console Ctrl+C also reaches the worker process; Event.set() then blocks forever
        # waiting for the dead process to wake up, so it must not run on the shutdown thread.
        def _signal_stop():
            stop_event.set()
            wake_event.set()

        setter = threading.Thread(target=_signal_stop, daemon=True)
        setter.start()
        setter.join(timeout=2)
        _worker_process.join(timeout=1 if setter.is_alive() else 15)
        if _worker_process.is_alive():
            print("Terminating worker process...")
            _worker_process.terminate()


app = FastAPI(lifespan=launch_worker_process)

# Mount the frontend directory to the root path
frontend_dir = Path(__file__).parent / "ui" / "public"
app.include_router(router)
app.include_router(comparison_router)
app.include_router(review_router)
app.include_router(selected_refinement_router)
app.include_router(task_control_router)
app.include_router(instrument_router)
app.include_router(candidate_comparison_router)
app.include_router(quick_refine_router)
app.include_router(versions_router)
app.include_router(update_router)
app.include_router(annotations_router)
app.include_router(presence.router)
app.include_router(identification_router.router)
app.middleware("http")(identification_router.refuse_refinement_tools)  # 409 for refinement-only tools


@app.middleware("http")
async def _count_requests(request, call_next):
    """Let the background trace-hint worker pause while requests are being served."""
    peak_significance.REQUESTS_IN_FLIGHT += 1
    try:
        return await call_next(request)
    finally:
        peak_significance.REQUESTS_IN_FLIGHT -= 1


@app.middleware("http")
async def _enforce_api_token(request, call_next):
    """Enforce optional Bearer / X-API-Key authentication for remote LAN API access."""
    expected = (os.environ.get("DARA_API_TOKEN") or "").strip()
    path = request.url.path
    if expected and path.startswith("/api/") and path != "/api/health":
        auth = request.headers.get("authorization") or ""
        supplied = ""
        if auth.lower().startswith("bearer "):
            supplied = auth[7:].strip()
        if not supplied:
            supplied = (request.headers.get("x-api-key") or "").strip()
        if not supplied or not hmac.compare_digest(supplied, expected):
            return JSONResponse({"detail": "Invalid or missing API token."}, status_code=401)
    return await call_next(request)


_OPTIONAL_ROUTERS = (
    "dara.server.export_router",             # W2
    "dara.server.reference_library_router",  # W1
    "dara.server.mp_router",                 # W1
    "dara.server.series_router",             # W3
    "dara.server.peak_candidates_router",    # PP WS-B
    "dara.server.retry_router",              # PP WS-B
    "dara.server.quick_rank_router",         # quick ranking (search-match)
    "dara.server.structure_library_router",  # structure library packs
    "dara.server.cell_refinement_router",    # cell refinement / 2theta correction
)
for _module_name in _OPTIONAL_ROUTERS:
    try:
        app.include_router(importlib.import_module(_module_name).router)
    except ModuleNotFoundError as exc:
        if exc.name != _module_name:
            raise
        logging.getLogger("dara.server.app").warning(
            "Optional router %s is not available", _module_name
        )

app.mount(
    "", FrontendStaticFiles(directory=frontend_dir.as_posix(), html=True), name="frontend"
)


def launch_app():
    """Main function to run the FastAPI application."""
    import uvicorn

    global _uvicorn_server  # noqa: PLW0603
    setting = get_dara_server_settings()
    config = uvicorn.Config(
        app,
        host=setting.host,
        port=setting.port,
        workers=1,
        timeout_graceful_shutdown=1,
    )
    _uvicorn_server = uvicorn.Server(config)
    _uvicorn_server.run()
