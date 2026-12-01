from dara.refine import single_refinement_threads, with_single_refinement_threads


def test_default_uses_all_cores_but_one(monkeypatch):
    monkeypatch.delenv("DARA_SINGLE_BGMN_THREADS", raising=False)
    monkeypatch.setattr("os.cpu_count", lambda: 12)
    assert single_refinement_threads() == 11
    monkeypatch.setattr("os.cpu_count", lambda: 1)
    assert single_refinement_threads() == 1


def test_env_override_and_kwargs_copy(monkeypatch):
    monkeypatch.setenv("DARA_SINGLE_BGMN_THREADS", "4")
    kwargs = {"refinement_params": {"wmin": 10, "n_threads": 1}, "wavelength": "Cu"}
    out = with_single_refinement_threads(kwargs)
    assert out["refinement_params"] == {"wmin": 10, "n_threads": 4}
    assert out["wavelength"] == "Cu"
    assert kwargs["refinement_params"]["n_threads"] == 1  # the caller's dict is untouched
    assert with_single_refinement_threads({})["refinement_params"] == {"n_threads": 4}


def test_small_batches_share_the_cores():
    from dara.search.tree import BGMN_N_THREADS, batch_threads

    assert batch_threads(3, total_cpus=12) == 4
    assert batch_threads(1, total_cpus=12) == 12
    assert batch_threads(40, total_cpus=12) == BGMN_N_THREADS  # full batch: one thread each
    assert batch_threads(0, total_cpus=12) == BGMN_N_THREADS


def test_request_never_exceeds_the_real_cluster(monkeypatch):
    import dara.search.tree as tree

    monkeypatch.setattr(tree, "RAY_NUM_CPUS", 12)
    monkeypatch.setattr(tree.ray, "cluster_resources", lambda: {"CPU": 10.0})
    assert tree.cluster_threads(1) == 10  # not 12: a 12-CPU task would never be scheduled
    assert tree.cluster_threads(3) == 3
    monkeypatch.setattr(tree.ray, "cluster_resources", lambda: {"CPU": 2.0})
    assert tree.cluster_threads(1) == 2
    assert tree.cluster_threads(40) <= 2

    def not_initialised():
        raise RuntimeError("ray is not initialized")

    monkeypatch.setattr(tree.ray, "cluster_resources", not_initialised)
    assert tree.cluster_threads(1) == 12


def test_small_cluster_runs_several_refinements_per_worker(monkeypatch):
    import dara.search.tree as tree

    monkeypatch.setattr(tree, "RAY_NUM_CPUS", 12)
    monkeypatch.setattr(tree.ray, "cluster_resources", lambda: {"CPU": 2.0})  # memory-capped cluster
    assert tree.bgmn_slots_per_worker() == 3  # 2 workers x 3 BGMN: half the cores
    assert tree.bgmn_slots_per_worker(cpus=12) == 1  # full cluster: one refinement per worker

    calls = []

    class Remote:
        def options(self, num_cpus):
            self.num_cpus = num_cpus
            return self

        def remote(self, pattern, chunk, wavelength, profile, phase_params, params, timeout):
            calls.append((self.num_cpus, len(chunk), params["n_threads"]))
            return [f"fit{len(calls)}-{i}" for i in range(len(chunk))]

    monkeypatch.setattr(tree, "remote_refine_chunk", Remote())
    monkeypatch.setattr(tree.ray, "get", lambda handles: handles)
    out = tree.batch_refinement("p.xy", [["a"]] * 30)
    assert len(out) == 30 and calls == [(1, 3, 1)] * 10
    calls.clear()
    tree.batch_refinement("p.xy", [["a"]] * 4)
    assert calls == [(1, 3, 1), (1, 1, 1)]
    calls.clear()
    tree.batch_refinement("p.xy", [["a"]])
    assert calls == [(2, 1, 6)]  # a lone fit gets the spare cores as BGMN threads
    monkeypatch.setattr(tree.ray, "cluster_resources", lambda: {"CPU": 8.0})
    assert tree.bgmn_slots_per_worker() == 1  # 8 workers: one fit per worker, as before
