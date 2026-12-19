"""Canonical contract validation.

The JSON Schemas in ``packages/contracts/schemas/`` are the single source of truth.
This module only *loads* them (it never redefines a shared shape) and validates
optimizer requests and results against them with JSON Schema Draft 2020-12.

Where the schemas are found (first match wins):

1. ``SHAADISE_SCHEMA_DIR`` environment variable.
2. ``app/contract_schemas`` next to this package. The Lambda build step copies the
   canonical schemas here; the folder is not committed (no duplicate definitions).
3. ``packages/contracts/schemas`` in the repository (local development and tests).
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource

REQUEST_SCHEMA_ID = "https://shaadise.dev/schemas/optimization-request.schema.json"
RESULT_SCHEMA_ID = "https://shaadise.dev/schemas/optimization-result.schema.json"
EXECUTION_INPUT_SCHEMA_ID = "https://shaadise.dev/schemas/optimization-execution-input.schema.json"

_APP_DIR = Path(__file__).resolve().parents[1]
_REPO_SCHEMA_DIR = _APP_DIR.parents[2] / "packages" / "contracts" / "schemas"

_MAX_DETAILS = 20

_RFC3339 = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$", re.IGNORECASE
)


class ContractValidationError(Exception):
    """Raised when a payload does not match a canonical schema.

    ``details`` never contains submitted values (only JSON pointers and rule names),
    so guest data cannot leak into error responses or logs.
    """

    def __init__(self, details: list[dict[str, str]], total: int) -> None:
        super().__init__(f"{total} schema violation(s)")
        self.details = details
        self.total = total


def schema_dir() -> Path:
    override = os.environ.get("SHAADISE_SCHEMA_DIR")
    candidates = [Path(override)] if override else []
    candidates += [_APP_DIR / "contract_schemas", _REPO_SCHEMA_DIR]
    for candidate in candidates:
        if candidate.is_dir() and any(candidate.glob("*.schema.json")):
            return candidate
    raise FileNotFoundError(
        "Canonical contract schemas not found. Set SHAADISE_SCHEMA_DIR or run from the repository."
    )


def _is_rfc3339_date_time(value: object) -> bool:
    if not isinstance(value, str) or not _RFC3339.match(value):
        return False
    try:
        datetime.fromisoformat(value.upper().replace("Z", "+00:00"))
    except ValueError:
        return False
    return True


def _format_checker() -> FormatChecker:
    checker = FormatChecker()
    checker.checks("date-time")(_is_rfc3339_date_time)
    return checker


@lru_cache(maxsize=1)
def _registry() -> Registry:
    registry: Registry = Registry()
    for path in sorted(schema_dir().glob("*.schema.json")):
        contents = json.loads(path.read_text(encoding="utf-8"))
        registry = registry.with_resource(contents["$id"], Resource.from_contents(contents))
    return registry


@lru_cache(maxsize=None)
def _validator(schema_id: str) -> Draft202012Validator:
    registry = _registry()
    schema = registry.get_or_retrieve(schema_id).value.contents
    return Draft202012Validator(schema, registry=registry, format_checker=_format_checker())


def loaded_schema_ids() -> list[str]:
    return sorted(uri for uri in _registry())


def _pointer(path: Any) -> str:
    return "/" + "/".join(str(part) for part in path) if path else "/"


def _safe_message(error: Any) -> str:
    # Only keep jsonschema's own message where it names properties, never values.
    if error.validator in ("required", "additionalProperties"):
        return str(error.message)
    return f"value violates the '{error.validator}' rule"


def _validate(schema_id: str, payload: Any) -> None:
    errors = sorted(
        _validator(schema_id).iter_errors(payload),
        key=lambda e: (_pointer(e.absolute_path), str(e.validator)),
    )
    if errors:
        details = [
            {"path": _pointer(e.absolute_path), "rule": str(e.validator), "message": _safe_message(e)}
            for e in errors[:_MAX_DETAILS]
        ]
        raise ContractValidationError(details, len(errors))


def validate_against(schema_id: str, payload: Any) -> None:
    """Validate ``payload`` against any canonical schema by its ``$id``."""
    _validate(schema_id, payload)


def validate_request(payload: Any) -> None:
    """Validate an OptimizationRequest. Raises ContractValidationError."""
    _validate(REQUEST_SCHEMA_ID, payload)


def validate_result(payload: Any) -> None:
    """Validate an OptimizationResult. Raises ContractValidationError."""
    _validate(RESULT_SCHEMA_ID, payload)


def validate_execution_input(payload: Any) -> None:
    """Validate an OptimizationExecutionInput S3 reference. Raises ContractValidationError."""
    _validate(EXECUTION_INPUT_SCHEMA_ID, payload)


@dataclass(frozen=True)
class SchemaInfo:
    directory: str
    count: int


def schema_info() -> SchemaInfo:
    directory = schema_dir()
    return SchemaInfo(str(directory), len(list(directory.glob("*.schema.json"))))
