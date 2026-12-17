# Shared fixtures

Four valid draft fixtures are currently committed:

- `guest.valid.json` — guest profile using `ageGroup` only.
- `optimizer-guest.valid.json` — minimized optimizer guest input using `ageGroup`.
- `venue.valid.json` — venue geometry and objects.
- `constraint.valid.json` — seating constraint.

Still needed: optimizer request, optimizer result, execution input, seating assignment, revision, event and membership fixtures, plus invalid cases. Keep examples small and synthetic. The 400–500 guest demo dataset belongs under `data/demo/`, not in each unit test.
