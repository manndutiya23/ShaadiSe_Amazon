"""Checks the JSON Schema cannot express (schemas cannot require unique ``id`` values)."""

from __future__ import annotations

from typing import Any

from app.core.contracts import ContractValidationError


def _duplicates(items: list[dict[str, Any]], pointer: str) -> list[dict[str, str]]:
    seen: set[str] = set()
    found: list[dict[str, str]] = []
    for index, item in enumerate(items):
        item_id = item["id"]
        if item_id in seen:
            found.append({"path": f"{pointer}/{index}/id", "rule": "duplicateId", "message": "id is not unique"})
        seen.add(item_id)
    return found


def validate_request_semantics(request: dict[str, Any]) -> None:
    """Call after schema validation. Raises ContractValidationError on duplicate ids."""
    details = _duplicates(request["guests"], "/guests") + _duplicates(request["venue"]["tables"], "/venue/tables")
    if details:
        raise ContractValidationError(details, len(details))
