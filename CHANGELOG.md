# Changelog

## 2.0.3 (2026-12-24)

- Chrome Web Store installs no longer check GitHub for new versions. Chrome updates them.

## 2.0.2 (2026-12-13)

- Settings → Courses shows how much of each course's grade has no due dates, such as participation. That share adds no heat, so it explains why a course can look lighter than its grading suggests.
- The README screenshots use generic course names.

## 2.0.1 (2026-12-13)

- At 0° and 100° the gauge needle no longer crosses the reading. The reading sits lower, and the 0 and 100 labels are gone from the dial.
- The README has screenshots of the dashboard in both themes and of the mini thermostat on Canvas.

## 2.0.0 (2026-12-13)

- The toolbar button opens Thermostat as a panel on the page you're on, below the bookmarks bar. Escape, a click outside it or a second click on the button closes it. On pages extensions can't run on, such as chrome:// pages, it falls back to the regular popup.
- Open Thermostat opens the dashboard on the first click. It used to take two.
- The heat map shrinks its cells until the whole term fits its panel, so it no longer scrolls on Windows or at large text sizes.
- New UI font, Red Hat Text, at larger sizes.
- The peak day shows as a warning light built into the gauge face.
- The selected day's date stays pinned in its header, and weeks with only partial hours data are marked.
- When nothing is over the limit, the all-clear light blinks slowly on standby.
- Dark mode uses fainter lines, fields and glow, closer to light mode. Selects get a drawn arrow, and header buttons are centered.
- The popup no longer prints "null" under Open Thermostat when there's no update.
- The README starts with install and update steps, including unzip steps for Windows and Mac.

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
