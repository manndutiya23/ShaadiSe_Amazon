"""Rules of the Lambda build script that do not need Docker: file selection, determinism, package checks, lock file."""

import importlib.util
import re
import zipfile
from pathlib import Path

import pytest

OPTIMIZER = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_lambda_zip", OPTIMIZER / "scripts" / "build_lambda_zip.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def good_files():
    return {name: b"{}" if name.startswith(build.SCHEMA_PREFIX) else b"x" for name in build.REQUIRED}


# --- text normalisation ----------------------------------------------------------------------------------------------


def test_crlf_is_turned_into_lf_for_python_and_json_only(tmp_path):
    (tmp_path / "a.py").write_bytes(b"x = 1\r\ny = 2\r\n")
    (tmp_path / "b.json").write_bytes(b'{\r\n"a": 1}\r\n')
    (tmp_path / "c.so").write_bytes(b"\x00\r\n\x01")

    assert build.normalised(tmp_path / "a.py") == b"x = 1\ny = 2\n"
    assert build.normalised(tmp_path / "b.json") == b'{\n"a": 1}\n'
    assert build.normalised(tmp_path / "c.so") == b"\x00\r\n\x01"  # binary files are never touched


# --- zip determinism -------------------------------------------------------------------------------------------------


def test_zip_bytes_do_not_depend_on_insertion_order(tmp_path):
    files = {"b/two.py": b"2", "a/one.py": b"1", "c.json": b"{}"}
    reordered = dict(reversed(list(files.items())))

    build.write_zip(files, tmp_path / "one.zip")
    build.write_zip(reordered, tmp_path / "two.zip")

    assert (tmp_path / "one.zip").read_bytes() == (tmp_path / "two.zip").read_bytes()


def test_zip_entries_have_fixed_time_system_and_permissions(tmp_path):
    build.write_zip({"a.py": b"1", "z/b.py": b"2"}, tmp_path / "x.zip")

    with zipfile.ZipFile(tmp_path / "x.zip") as archive:
        assert archive.namelist() == ["a.py", "z/b.py"]  # sorted
        for info in archive.infolist():
            assert info.date_time == (1980, 1, 1, 0, 0, 0)
            assert info.create_system == 3
            assert info.external_attr >> 16 == 0o100644


def test_zip_content_round_trips(tmp_path):
    build.write_zip({"app/handler.py": b"print('hi')\n"}, tmp_path / "x.zip")

    assert zipfile.ZipFile(tmp_path / "x.zip").read("app/handler.py") == b"print('hi')\n"


# --- what is collected -----------------------------------------------------------------------------------------------


@pytest.fixture()
def collected(tmp_path):
    site = tmp_path / "site"
    (site / "fastapi" / "__pycache__").mkdir(parents=True)
    (site / "bin").mkdir()
    (site / "fastapi" / "__init__.py").write_bytes(b"A = 1\r\n")
    (site / "fastapi" / "__pycache__" / "x.cpython-314.pyc").write_bytes(b"pyc")
    (site / "fastapi" / "stale.pyc").write_bytes(b"pyc")
    (site / "bin" / "tool").write_bytes(b"#!/bin/sh")
    return build.collect(site)


def test_dependencies_are_included_without_caches_or_scripts(collected):
    assert collected["fastapi/__init__.py"] == b"A = 1\n"
    assert not any("__pycache__" in n or n.endswith(".pyc") or n.startswith("bin/") for n in collected)


def test_app_code_is_included_but_not_tests_tools_or_dev_files(collected):
    assert "app/handler.py" in collected and "app/solver/assign.py" in collected
    assert not any(n.startswith(("tests/", "tools/", "scripts/", ".venv/")) for n in collected)
    assert not any(n.endswith((".md", ".txt", ".in", ".lock")) for n in collected if n.startswith("app/"))


def test_all_canonical_schemas_are_copied_from_the_shared_folder(collected):
    shared = sorted(p.name for p in build.SCHEMA_SRC.glob("*.schema.json"))
    packed = sorted(n.split("/")[-1] for n in collected if n.startswith("app/contract_schemas/"))

    assert packed == shared
    assert build.missing_references(collected) == []
    for name in shared:  # byte-for-byte the canonical content (after LF normalisation), no edits
        assert collected[f"app/contract_schemas/{name}"] == (build.SCHEMA_SRC / name).read_bytes().replace(b"\r\n", b"\n")


def test_a_stale_local_schema_copy_is_ignored_in_favour_of_the_canonical_files(tmp_path, monkeypatch):
    fake = tmp_path / "optimizer"
    (fake / "app" / "contract_schemas").mkdir(parents=True)
    (fake / "app" / "handler.py").write_bytes(b"h = 1\n")
    (fake / "app" / "contract_schemas" / "stale.schema.json").write_bytes(b'{"old": true}')
    monkeypatch.setattr(build, "OPTIMIZER_DIR", fake)

    files = build.collect(tmp_path / "empty-site")

    assert "app/contract_schemas/stale.schema.json" not in files
    packed = [n for n in files if n.startswith("app/contract_schemas/")]
    assert "app/handler.py" in files and len(packed) == len(list(build.SCHEMA_SRC.glob("*.schema.json")))


# --- package checks --------------------------------------------------------------------------------------------------


def test_a_good_package_has_no_problems():
    assert build.problems(good_files()) == []


@pytest.mark.parametrize("name", ["app/handler.py", "mangum/__init__.py", "app/contract_schemas/optimization-request.schema.json"])
def test_missing_required_files_are_reported(name):
    files = good_files()
    del files[name]

    assert any("missing" in p or "schemas" in p for p in build.problems(files))


@pytest.mark.parametrize(
    "name", ["tests/test_x.py", "uvicorn/main.py", "tools/benchmark.py", "app/__pycache__/a.pyc", "app/.env", "bin/uvicorn", ".venv/x"]
)
def test_files_that_must_not_ship_are_reported(name):
    files = good_files()
    files[name] = b"x"

    assert any(name in p for p in build.problems(files))


def test_a_schema_that_another_schema_refers_to_must_be_packaged(collected):
    del collected["app/contract_schemas/chair.schema.json"]

    assert build.missing_references(collected) == ["https://shaadise.dev/schemas/chair.schema.json"]


def test_a_relative_reference_is_resolved_against_the_schema_id():
    files = good_files()
    files["app/contract_schemas/a.schema.json"] = (
        b'{"$id": "https://shaadise.dev/schemas/a.schema.json", "items": [{"$ref": "gone.schema.json#/x"}, {"$ref": "#/y"}]}'
    )

    assert build.problems(files) == [
        "missing schema referred to by another schema: https://shaadise.dev/schemas/gone.schema.json"
    ]


# --- the dependency lock -----------------------------------------------------------------------------------------------


def lock_entries():
    text = (OPTIMIZER / "requirements-lambda.x86_64.lock").read_text(encoding="utf-8")
    blocks = re.split(r"\n(?=[A-Za-z0-9_.-]+==)", "\n".join(l for l in text.splitlines() if not l.startswith("#")).strip())
    return {b.split("==")[0]: b for b in blocks}


def test_every_locked_package_is_pinned_with_a_sha256_hash():
    entries = lock_entries()

    assert len(entries) >= 10
    for name, block in entries.items():
        assert re.match(rf"{re.escape(name)}==\d[\w.]*", block), name
        assert re.search(r"--hash=sha256:[0-9a-f]{64}", block), f"{name} has no hash"


def test_the_lock_contains_every_direct_runtime_dependency_at_the_same_version():
    entries = lock_entries()
    direct = re.findall(r"^([A-Za-z0-9_.-]+)==([\d.]+)$", (OPTIMIZER / "requirements-lambda.in").read_text(), re.M)

    assert {name for name, _ in direct} == {"fastapi", "mangum", "jsonschema"}
    for name, version in direct:
        assert entries[name].startswith(f"{name}=={version}")


def test_local_development_server_is_not_packaged():
    assert not any(name.startswith(("uvicorn", "uvloop", "httptools", "watchfiles", "pytest")) for name in lock_entries())


def test_lambda_versions_match_the_frozen_stack_in_requirements():
    runtime = (OPTIMIZER / "requirements.txt").read_text()
    for name, block in lock_entries().items():
        if name in {"fastapi", "mangum", "jsonschema"}:
            version = block.split("==")[1].split()[0]
            assert f"{name}=={version}" in runtime, name


def test_compiled_caches_inside_app_are_never_packed(tmp_path, monkeypatch):
    fake = tmp_path / "optimizer"
    (fake / "app" / "solver" / "__pycache__").mkdir(parents=True)
    (fake / "app" / "handler.py").write_bytes(b"h = 1\n")
    (fake / "app" / "solver" / "a.py").write_bytes(b"a = 1\n")
    (fake / "app" / "solver" / "__pycache__" / "a.cpython-314.pyc").write_bytes(b"pyc")
    (fake / "app" / "stray.pyc").write_bytes(b"pyc")
    monkeypatch.setattr(build, "OPTIMIZER_DIR", fake)

    files = build.collect(tmp_path / "empty-site")

    assert "app/solver/a.py" in files
    assert not any("__pycache__" in n or n.endswith(".pyc") for n in files)
