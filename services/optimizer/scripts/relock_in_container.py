"""Runs INSIDE the Lambda base image (Linux, Python 3.14). Prints a fully pinned requirements file with sha256 hashes.

Called by ``scripts/build_lambda_zip.py relock``. It downloads the wheels that ``pip`` would install for the direct
requirements (``requirements-lambda.in``), then pins every wheel (direct and transitive) to its version and hash, so a
later build installs byte-identical packages or fails.
"""

import hashlib
import pathlib
import subprocess
import sys
import tempfile

requirements_in = sys.argv[1]

with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(
        [sys.executable, "-m", "pip", "download", "--only-binary=:all:", "--no-cache-dir", "--quiet", "-d", tmp, "-r", requirements_in],
        check=True,
        stdout=sys.stderr,
    )
    pins: dict[str, tuple[str, list[str]]] = {}
    for wheel in sorted(pathlib.Path(tmp).glob("*.whl")):
        distribution, version = wheel.name.split("-")[:2]
        name = distribution.lower().replace("_", "-")
        digest = hashlib.sha256(wheel.read_bytes()).hexdigest()
        pins.setdefault(name, (version, []))[1].append(digest)

for name in sorted(pins):
    version, digests = pins[name]
    print(f"{name}=={version} \\")
    print(" \\\n".join(f"    --hash=sha256:{digest}" for digest in sorted(digests)))
