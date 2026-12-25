# Changelog

## 2.0.5 (2026-12-24)

- The heat map always includes today, even when all your work is before or after it.
- When the map is wider than its panel, it opens with today in view instead of at its first week. If you scroll somewhere else, a refresh leaves you there.

## 2.0.4 (2026-12-24)

- The dashboard loads faster, especially on accounts with many assignments. In a test with 3,000 made-up items and a slowed processor, the first render fell from 6.6 s to 1.7 s.
- A refresh that finds many new or moved assignments finishes sooner.
- Each sync asks Canvas once per course for assignments instead of twice.
- The pulsing warning lamp no longer keeps the processor working on an idle dashboard. Its glow stays a little wider when the pulse dims.

## 2.0.3 (2026-12-24)

- The syllabus scan reads several Canvas pages and files at once. In tests against a simulated Canvas, setup scanned about six times faster.
- If the connection drops during a rescan, saved syllabus sources and dates are kept, and the course is tried again later.
- Course loading now paces itself to Canvas's request limit, so accounts with many courses don't lose some of them to refused requests. It can take longer when most of the limit is already used.
- Background refresh reads course announcements a few at a time.
- A course that fails to load keeps its items, so they aren't announced as new later, and its graded quizzes aren't duplicated.
- A slow syllabus re-read or refresh no longer overwrites files you uploaded or choices you saved in the meantime.
- Redrawing Settings no longer brings back old values, which could make course hours you had entered disappear.
- A postponed syllabus scan now resumes, the Syllabi step shows load errors, and ticking an "already in Canvas" date adds it.
- Before the first successful refresh, the popup and the Canvas pill show a dash and the reason instead of "0° Clear".
- The heat index reading no longer overlaps the Peak row on narrow cards, and the "Hours a week" subtitle wraps instead of being cut off.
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
