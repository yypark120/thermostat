---
name: verify
description: How to check a Thermostat change by really running it. Use before saying a change is done or committing it.
---

# Verify a Thermostat change

1. `bash scripts/check.sh` runs the unit tests (`TZ=America/Detroit node --test test/*.test.js`). The timezone matters: due dates are bucketed into days in Detroit time.
2. For logic changes (workload, heat, dates, diffs, syllabus parsing), add or update a test in `test/` that fails before the change and passes after. Fixtures are in `test/fixtures.js`; use generic course names, never real course codes.
3. For UI changes, load `extension/` unpacked in Ardia (`chrome://extensions`, Developer mode, Load unpacked; ask John once if it isn't loaded), reload it, and open the dashboard. Check the part that changed in light and dark, and try one input that should fail or show an empty state. Take an `ardia browse screenshot` of the result.
4. Canvas data comes from John's real account (umich.instructure.com). Read it, but don't change anything in Canvas, and keep real course codes out of screenshots meant for the README or LinkedIn.
5. Report the test output and what you looked at.
