"""Runtime CPU-core detection, used to size worker/thread counts portably."""

from __future__ import annotations

import os
import threading
import time

_LOAD_CACHE_TTL_S = 1.5
_LOAD_LOCK = threading.Lock()
_LOAD_CACHE: tuple[float, float] | None = None  # (monotonic_ts, busy_fraction 0..1)


def _positive_env_int(name: str) -> int | None:
    raw = os.environ.get(name, "").strip()
    if raw.isdigit():
        value = int(raw)
        if value > 0:
            return value
    return None


def _sample_cpu_busy(sample_s: float = 0.05) -> float:
    """Return recent external system-wide CPU busy fraction in ``[0.0, 1.0]`` with a short TTL cache.

    Excludes CPU used by this process and its recursive child processes (BGMN/EFLECH)
    so DARA never throttles itself down due to its own parallel work.
    """
    global _LOAD_CACHE
    now = time.monotonic()
    with _LOAD_LOCK:
        if _LOAD_CACHE is not None and (now - _LOAD_CACHE[0]) < _LOAD_CACHE_TTL_S:
            return _LOAD_CACHE[1]
    try:
        import psutil

        self_proc = psutil.Process(os.getpid())
        own_procs = [self_proc]
        try:
            own_procs.extend(self_proc.children(recursive=True))
        except (psutil.Error, OSError):
            pass
        primed = []
        for proc in own_procs:
            try:
                proc.cpu_percent(interval=None)
                primed.append(proc)
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.Error):
                continue
        sys_pct = float(psutil.cpu_percent(interval=sample_s))
        own_pct = 0.0
        for proc in primed:
            try:
                own_pct += float(proc.cpu_percent(interval=None))
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.Error):
                continue
        own_pct /= max(1, detect_cpu_count())
        busy = max(0.0, min(1.0, (sys_pct - own_pct) / 100.0))
    except Exception:  # noqa: BLE001 - sizing is best effort
        busy = 0.0
    with _LOAD_LOCK:
        _LOAD_CACHE = (time.monotonic(), busy)
    return busy


def effective_cpu_budget(reserve_for_ui: bool = True, *, sample_s: float = 0.05) -> int:
    """Usable CPU budget for local DARA work, adapting to core count, live load and free RAM.

    Respects explicit ``DARA_MAX_WORKERS`` or ``DARA_RAY_NUM_CPUS`` overrides when set to a
    positive integer.
    """
    for env_var in ("DARA_MAX_WORKERS", "DARA_RAY_NUM_CPUS"):
        override = _positive_env_int(env_var)
        if override is not None:
            return override
    total = detect_cpu_count()
    headroom = max(1, total - 1) if (reserve_for_ui and total >= 4) else max(1, total)
    busy = _sample_cpu_busy(sample_s=sample_s)
    if busy <= 0.15:
        budget = headroom
    else:
        idle = max(1, int(total * (1.0 - busy)))
        budget = max(min(2, total), min(headroom, idle))
    avail_gb = available_memory_gb()
    if avail_gb is not None:
        mem_cap = max(1, int((avail_gb - _MEMORY_RESERVE_GB) / 0.15))
        budget = min(budget, mem_cap)
    return max(1, budget)


def plan_bgmn_concurrency(
    n_jobs: int,
    budget: int | None = None,
    *,
    max_threads_per_bgmn: int | None = 8,
) -> tuple[int, int]:
    """Return ``(parallel_workers, threads_per_bgmn)`` scaled to ``budget`` and ``n_jobs``.

    Guarantees ``parallel_workers * threads_per_bgmn <= budget`` unless an explicit
    ``DARA_BGMN_N_THREADS`` or ``DARA_SINGLE_BGMN_THREADS`` environment override is set.
    """
    b = effective_cpu_budget() if budget is None else max(1, int(budget))
    if n_jobs <= 1:
        single_override = _positive_env_int("DARA_SINGLE_BGMN_THREADS")
        if single_override is not None:
            return 1, single_override
        threads = b if max_threads_per_bgmn is None else max(1, min(b, max_threads_per_bgmn))
        return 1, threads
    max_parallel = b if b <= 4 else max(2, b // 2)
    parallel = max(1, min(n_jobs, max_parallel))
    cap = b if max_threads_per_bgmn is None else max(1, int(max_threads_per_bgmn))
    threads = max(1, min(cap, b // parallel))
    env_threads = _positive_env_int("DARA_BGMN_N_THREADS")
    if env_threads is not None:
        threads = max(1, min(b, env_threads))
    return parallel, threads


def process_pool_workers(
    n_tasks: int,
    *,
    budget: int | None = None,
    memory_per_worker_gb: float = 0.25,
    max_cap: int = 16,
) -> int:
    """Worker count for CPU-bound Python subprocess pools (stick simulation), capped by RAM."""
    if n_tasks <= 0:
        return 1
    b = effective_cpu_budget() if budget is None else max(1, int(budget))
    avail_gb = available_memory_gb()
    if avail_gb is not None:
        mem_cap = max(1, int((avail_gb - _MEMORY_RESERVE_GB) / memory_per_worker_gb))
        b = min(b, mem_cap)
    return max(1, min(n_tasks, b, max_cap))


def detect_cpu_count() -> int:
    """Detect the number of CPU cores usable by this process.

    Checked in priority order:
        1. SLURM_CPUS_PER_TASK, then SLURM_CPUS_ON_NODE (SLURM-managed jobs).
        2. ``os.sched_getaffinity(0)`` (Linux only; reflects taskset/affinity
           restrictions that ``os.cpu_count()`` ignores).
        3. ``os.cpu_count()``.

    Returns
    -------
        A positive integer. Falls back to 1 if nothing above yields a usable count.
    """
    for env_var in ("SLURM_CPUS_PER_TASK", "SLURM_CPUS_ON_NODE"):
        value = os.environ.get(env_var)
        if value:
            try:
                count = int(value)
            except ValueError:
                count = 0
            if count > 0:
                return count

    if hasattr(os, "sched_getaffinity"):
        count = len(os.sched_getaffinity(0))
        if count > 0:
            return count

    count = os.cpu_count()
    if count:
        return count

    return 1


#: Commit memory one Ray worker needs (measured 0.33-0.56 GB per worker on Windows).
WORKER_MEMORY_GB = 0.6
_MEMORY_RESERVE_GB = 0.5


def available_memory_gb() -> float | None:
    """Memory a new process can still commit, in GB; ``None`` when unknown.

    On Windows this is the free commit charge (RAM plus page file), which is what runs out
    when Ray's plasma store or a worker fails with GetLastError 1450/1455.
    """
    try:
        if os.name == "nt":
            import ctypes

            class _Status(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            status = _Status()
            status.dwLength = ctypes.sizeof(_Status)
            if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
                return None
            return status.ullAvailPageFile / 1024**3
        import psutil

        return psutil.virtual_memory().available / 1024**3
    except Exception:  # noqa: BLE001 - sizing is best effort
        return None


def memory_capped_workers(cpus: int, store_gb: float, available_gb: float | None = None) -> int:
    """``cpus`` reduced so the workers and the object store fit in the free memory (at least 2)."""
    if available_gb is None:
        available_gb = available_memory_gb()
    if available_gb is None:
        return cpus
    fit = int((available_gb - store_gb - _MEMORY_RESERVE_GB) / WORKER_MEMORY_GB)
    return max(1, min(cpus, max(2, fit)))
