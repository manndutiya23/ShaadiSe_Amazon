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


def _existing_assignment_problems(request: dict[str, Any]) -> list[dict[str, str]]:
    """A guest or a chair can hold only one assignment; a chair must belong to its table."""
    chairs_of = {t["id"]: {c["id"] for c in t["chairs"]} for t in request["venue"]["tables"]}
    seen_guests: set[str] = set()
    seen_chairs: set[str] = set()
    found: list[dict[str, str]] = []
    for index, assignment in enumerate(request["existingAssignments"]):
        base = f"/existingAssignments/{index}"
        if assignment["guestId"] in seen_guests:
            found.append({"path": f"{base}/guestId", "rule": "duplicateId", "message": "guest has more than one assignment"})
        seen_guests.add(assignment["guestId"])
        chair = assignment.get("chairId")
        if chair is None:
            continue
        if chair in seen_chairs:
            found.append({"path": f"{base}/chairId", "rule": "duplicateId", "message": "chair is assigned more than once"})
        seen_chairs.add(chair)
        table_chairs = chairs_of.get(assignment["tableId"])
        if table_chairs and chair not in table_chairs:  # unknown table or a table without chairs is not checked here
            found.append({"path": f"{base}/chairId", "rule": "unknownChair", "message": "chair does not belong to the table"})
    return found


def validate_request_semantics(request: dict[str, Any]) -> None:
    """Call after schema validation. Raises ContractValidationError on duplicate ids or bad chair links."""
    details = (
        _duplicates(request["guests"], "/guests")
        + _duplicates(request["venue"]["tables"], "/venue/tables")
        + _existing_assignment_problems(request)
    )
    if details:
        raise ContractValidationError(details, len(details))
