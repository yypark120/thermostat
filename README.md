# Thermostat

A Chrome extension that shows how much work lands on each day and week across all your Canvas courses and syllabi. It alerts you when an assignment is added, moved or removed, when Canvas, the syllabus and an announcement disagree about a date, and when a day runs hotter than a heat limit you set.

Built for the University of Michigan's Canvas (`umich.instructure.com`). Everything stays in Chrome's local storage. There is no server, account or analytics.

Version 2.0.5. See [CHANGELOG.md](CHANGELOG.md).

<img src="docs/screenshots/overview.png" alt="The Thermostat dashboard during finals week: the heat index gauge at 100 degrees with the peak day light on Thursday, the term's thermograph crossing the 75 degree heat limit, a heat map of every day in the term, and the selected day's exams">

<table><tr>
<td><img src="docs/screenshots/overview-dark.png" alt="The same dashboard in the dark theme"></td>
<td><img src="docs/screenshots/canvas.png" alt="The Canvas dashboard with the mini thermostat in the bottom right corner, reading 100 degrees: Full boil this week"></td>
</tr></table>

The screenshots use one real term's due dates and grade weights, with generic course names and assignment titles.

## Install

Install Thermostat from the [Chrome Web Store](https://chromewebstore.google.com/detail/thermostat/encnmhbhadomlcpbgbllgkampefagfbi), then follow the setup that opens. Chrome keeps it up to date.

You can also load it by hand in Chrome or another Chromium browser (Edge, Brave, Arc). Whichever way you download it, Chrome needs the folder that has `manifest.json` directly inside it.

**From the release zip (no Git needed)**

1. Download `thermostat-<version>.zip` from the [latest release](https://github.com/yypark120/thermostat/releases/latest). Use that file, not GitHub's "Source code" links.
2. Unzip it somewhere it can stay (not Downloads, if you clean that out). You want the folder named `thermostat` with `manifest.json` in it. This zip has no `extension` folder.
   - **Windows:** right-click the zip and choose **Extract All**. Opening the zip by double-clicking only shows its contents and doesn't extract it. Extract All makes `thermostat-<version>\thermostat`; the inner `thermostat` is the folder to pick.
   - **Mac:** double-click the zip. It makes a `thermostat` folder next to it.
3. Open `chrome://extensions` and turn on **Developer mode** (top right).
4. Choose **Load unpacked** and pick the `thermostat` folder.
5. Follow the setup that opens.

**With Git (easiest to keep updated)**

1. Clone the repository somewhere it can stay:
   ```
   git clone https://github.com/yypark120/thermostat.git
   ```
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and pick `thermostat/extension`, the folder inside the clone that has `manifest.json`.
4. Follow the setup that opens.

The green **Code → Download ZIP** button and the release's "Source code" zips work the same way as the clone: pick the `extension` folder inside them.

If Chrome says "Manifest file is missing or unreadable", you picked a folder one level too high or too low. Pick the one with `manifest.json` directly inside.

Chrome may show a "Disable developer mode extensions" warning on startup. Choose Keep or close it; Thermostat keeps working.

## Update

Chrome Web Store installs update on their own. The rest of this section is for copies loaded by hand.

A copy loaded by hand checks GitHub for a new release twice a day. When one is out, the dashboard's top bar says "Version X is out", Settings shows it next to the version number, and you get one notification.

- **With Git:** run `git pull` in the `thermostat` folder.
- **Release zip:** extract the new zip and copy the files from its `thermostat` folder into your existing `thermostat` folder, replacing them. Chrome keeps loading the folder you first picked, so the new files have to go there.
  - **Windows:** choose **Extract All** and give it the same destination as last time, then choose **Replace the files in the destination**.
  - **Mac:** double-clicking makes a new `thermostat 2` folder instead of replacing anything. Drag the files from it into your old `thermostat` folder and choose **Replace**.

Thermostat notices the new files and reloads itself at its next Canvas check (every 30 minutes by default), or right away the next time Chrome starts or you open the dashboard. To apply it immediately, press the reload arrow on Thermostat's card in `chrome://extensions`.

Don't remove the extension to update it: removing it deletes your settings, syllabi and history.

## What you see

- **Heat index.** A dial from 0 to 100 for the next seven days. 100 is the heaviest seven days of the term, so the number is relative. The last quarter of the dial is the redline.
- **Thermograph.** A chart of every day of the term, with a draggable **heat limit**. Thermostat alerts you when a day in the next two weeks goes over it.
- **Heat map.** One cell per day, sized to fill its panel. It always includes today, and when it is too wide to fit, it opens with today in view. Click a day to see what is due.
- **Dates to check.** Places where Canvas, a syllabus file and an announcement give different dates. For each you can use the other date or keep Canvas's. If a newer announcement already matches Canvas, the difference is marked explained instead.
- **Hours outside class.** A weekly total across your courses. Thermostat takes the figure a syllabus states ("10–11 hours per week"). If the syllabus gives only credits, it estimates 2 hours per credit, the UM standard. You can set or override each course's hours in Settings.
- **Readings.** Readings listed in a syllabus schedule are added to the map, due the morning of the class they are for. Turn them off in Settings.
- **Activity.** One log, grouped by day: Canvas changes (new, moved, re-pointed, removed), dates an announcement moved, and your own date choices, each of which can be undone. Canvas changes also send a notification and set the badge.
- **Toolbar panel** with the heat index, the next seven days and a shortcut (`Alt+Shift+T`) to open the dashboard. On web pages it opens on the page itself at the top right, below the bookmarks bar; Escape or a click on the page closes it. Pages Chrome doesn't let extensions touch, such as `chrome://` pages, get Chrome's usual popup.
- **Mini thermostat on Canvas**: a small pill floating at the edge of the Canvas dashboard (only the dashboard, so it never covers assignments or quizzes) with the heat index and a one-line read on it ("Chill out.", "You're on fire!"). Click it for the next three deadlines, days over your limit, dates to check and when the data was last updated. Drag it and six spots appear (top, middle or bottom of either side); it drops into the nearest. It floats instead of joining Canvas's layout, so it works alongside dashboard mods like BetterCampus. It checks Canvas when the page loads or you open it, at most once every 10 minutes. Turn it off in Settings → Display or with "Hide on Canvas".

Load is an estimate: each item's share of the course grade times a multiplier for its kind of work (exam ×3, project and paper ×2, homework ×1.2, quiz and reading ×1, discussion ×0.5), spread over the days before it is due. It is not hours. Settings → Heat scale → "See the math" has the full table.

## Setup

The first run opens a four-step setup:

1. **Connect Canvas.** Grants access to `umich.instructure.com` and checks that you are signed in.
2. **Choose your courses.** Courses with dated assignments are on. Courses with no deadlines are listed but off.
3. **Import syllabi.** For each course, Thermostat reads the syllabus tab, the home page, pages linked from it, and linked or searched PDF and Word files. Upload a file by hand for any course, or skip this and do it later in Settings. After setup, the dashboard re-checks syllabi once a day, so a syllabus edited mid-term is picked up. Files that have not changed are not downloaded again.
4. **Finishing up.** Notifications and how often to check Canvas.

## Accessibility

Settings has an Accessibility panel:

- **Heat colors by type of color vision:** standard; protanopia or protanomaly (yellow to navy); deuteranopia or deuteranomaly (blue scale); tritanopia or tritanomaly (pink to crimson); monochromacy (grayscale). Each scale avoids the colors that type confuses and steps steadily from light to dark.
- **Item counts on the map**, so color is never the only signal.
- **High contrast**, which strengthens text and borders and removes the paper texture.
- **Reduce motion.** Thermostat also follows your system setting.

Light and dark themes follow your system by default. Browser zoom works at any level.

## Design

The look follows Dia and Ardia: warm paper, a serif reserved for the big numbers, pill-shaped controls, and heat as the one saturated color. Fonts are bundled locally and licensed under the SIL Open Font License (see `extension/fonts`): Red Hat Text for all text, chosen for its legibility at small sizes, and upright Fraunces only for large numerals (the dial, stat values, setup titles).

## Limits

- Date extraction is pattern matching and will miss or misread some lines. The review step exists for that.
- Old Word (`.doc`) and PowerPoint files are listed but not read. Save them as PDF or `.docx` and upload them.
- Announcements that give a date only as "next week" or "tomorrow" are not read. Weekday names are, relative to the day posted.
- Readings are read from schedule tables and "Read: …" lines. A reading cell that a PDF merges into the topic column can lose part of its text.
- Weekly hours are only as good as the syllabus. Most syllabi state no figure, so expect to fill some in.
- Grade weights run high early in a term, because only posted assignments count.

## Develop

```
npm test               # unit tests on synthetic Canvas responses and sample syllabus text
npm run icons          # regenerate extension/icons
scripts/package.sh     # build dist/thermostat-<version>.zip and -store.zip (for the Chrome Web Store)
```

To release: bump `version` in `extension/manifest.json` and `package.json`, add a section to `CHANGELOG.md`, commit, then tag and push (`git tag -a v1.2.0 -m "Thermostat 1.2.0" && git push origin v1.2.0`). The release workflow runs the tests, checks the tag matches the manifest, and publishes the release with the zip attached.

`extension/vendor/pdfjs` is a copy of pdf.js 4.10, used only to read text from PDFs.

## License

MIT. Red Hat Text and Fraunces are under the SIL Open Font License 1.1 (`extension/fonts`). pdf.js is under the Apache License 2.0 (`extension/vendor/pdfjs`).
