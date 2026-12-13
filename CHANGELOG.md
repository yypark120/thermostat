# Changelog

## 1.0.0 (2026-12-12)

First release.

- Heat index gauge for the next 7 days, a 14-day strip and the next deadlines.
- Thermograph of the whole term with a heat limit you can drag. Alerts fire when a day goes over it.
- Heat map of every day in the term, switchable between remaining work and all work.
- Load is weighted by grade share: Canvas weighted groups, else the syllabus breakdown, else points.
- Reads syllabi (HTML, PDF, Word) for due dates, readings that aren't in Canvas and stated weekly hours, and re-reads them daily.
- Flags dates where Canvas, the syllabus and announcements disagree. Every choice can be undone from the Activity log.
- Mini thermostat floating on the Canvas dashboard, with six spots to drag it to.
- Toolbar popup with the temperature, the 14-day graph and links into the dashboard.
- Light and dark themes, four colorblind palettes, high contrast, item counts on the map and reduced motion.
- Install from GitHub with Git or a release zip. Thermostat checks GitHub for new releases twice a day, and reloads itself when newer files land in its folder.
