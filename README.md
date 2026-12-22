# Web App

Browser-only tracker. **public/app.config.js** uses `export default {`. Exact matches on a fresh copy:
- `name: "Tidylist"`, `tagline: "A calm place for everything on your plate."`, `look: "paper"`, `icon: "check"`
- `placeholder: "What needs doing?"`, `options: ["Low", "Medium", "High"]`, `target: 5`

Static ES modules. Freecode preview serves `public/index.html` with no install or build. On Linux serve public/ on $PORT. Stock freecode.jsonc selects Worker, wrangler.jsonc serves ./public. Use these exact matches first. Read individual files for missing context.

For a new domain start with one type, a required text field and a list screen. Keep field keys consistent across samples and blocks. Existing records live under `storageKey: "tidylist-1"` in localStorage. Migrate existing records when changing schema.
Custom widget: **public/custom.js** exports blocks and css. Palette: **public/theme.css** (`--accent`, `--on-accent`, `--bg`, `--card`, `--ink`). Leave engine, HTML and manifests alone for ordinary trackers.

- **Data and screens:** `public/index.html` loads engine/app.js. It renders `screens` as hash routes (Today → #/today). Start with `name: "Today"` and `title: "Tasks"` in app.config.js. Built-in blocks are list, stats, chart and checkoff.
- **Custom UI:** add a method inside `export const blocks = {` in public/custom.js and register its name in a screen's blocks. `goal(options, api) {` is the working example. Return a DOM element. The API below supplies data, forms and rendering helpers. Keep the existing goal method while a screen uses it. For custom styling extend the exported css string. No engine import needed.

## app.config.js

```js
export default {
  name: "Tidylist", tagline: "One line under the first title.",
  icon: "check",        // logo and tab icon
  look: "paper",        // paper | punch | bubble | terminal | studio
  currency: "USD",
  storageKey: "tidylist-1", // new projects only. Preserve existing data on later edits
  types: { task: { label: "Task", plural: "Tasks",
    fields: { title: { type: "text", label: "Title", required: true } },
    sample: [{ title: "Plan the week" }] } },
  screens: [{ name: "Today", icon: "home", blocks: [{ block: "list", type: "task" }] }],
};
```

Icons: home list chart check calendar star heart book money flame clock user leaf bolt cart dumbbell note.
Looks: paper (warm serif notebook), punch (loud poster, thick outlines), bubble (soft rounded violet), terminal (monospace green), studio (quiet neutral blue). Preview with `?look=punch` in the address.
One screen shows no tabs; two to five become tabs.

### Fields

`name: { type, label, required, default, placeholder }`. The **first field is the record's title**.

| type | extras |
| --- | --- |
| `text`, `longtext` | |
| `number` | `unit: "min"`, `min`, `max` |
| `money` | shown in `currency` |
| `date` | `default: "today"` |
| `select` | `options: [...]`, `tones: [...]` chip colours from blue amber green violet red gray |
| `checkbox` | |
| `rating` | 1 to 5 stars |

In samples, dates may be `"today"`, `"today-3"`, `"today+7"`. For check-offs: `checked: [0, 1, 2]` (ticked today, 1 and 2 days ago).

### `where` (works in every block)

`{ done: false }`, `{ status: ["Reading", "Next"] }` (any of), `{ notes: "empty" }`, and for dates: `today`, `past`, `future`, `this-week`, `this-month`, `this-year`, `last-7-days`, `last-30-days`, e.g. `{ date: "this-month" }`.

### Blocks

Every block takes `type`, `title`, `where`, and `half: true` (two halves sit side by side).

**list**: records with add, edit, delete (click a row), undo.
`{ block: "list", type: "task", show: ["due", "priority"], check: "done", group: "due", per: "when", sort: "-due", search: true, filters: ["priority", "done"], total: "amount", layout: "table", add: false, empty: "Nothing yet." }`
- `show`: fields after the title. `check`: a checkbox field shown as a tick.
- `group`: a select, checkbox or date field. For dates `per` is `day`, `week`, `month`, `year` or `when` (Earlier / Today / Upcoming).
- `sort`: a field, `-` for descending. `filters`: select, checkbox or rating fields. `total`: sums a number or money field.
- `layout: "table"` for columns instead of rows.

**stats**: big numbers.
`{ block: "stats", type: "task", items: [{ label: "Open", calc: "count", where: { done: false }, hint: "still to do" }] }`
- `calc`: `count`, `sum`, `avg`, `min`, `max` (these four need `field`), `percent` (share of records matching `where`, with a ring), `checked-today`, `streak`, `best-streak`.

**chart**: bars.
- By category: `{ block: "chart", type: "expense", by: "category", calc: "sum", field: "amount" }`
- Over time: `{ block: "chart", type: "expense", by: "date", per: "month", last: 6, calc: "sum", field: "amount" }` (`per`: day, week, month, year)
- Check-offs over time: `{ block: "chart", type: "habit", by: "checked", per: "day", last: 14 }`

**checkoff**: a row per record, a button for each recent day, current and best streak.
`{ block: "checkoff", type: "habit", days: 7, show: ["goal"] }`

## Custom blocks (`public/custom.js`)

```js
export const blocks = {
  myBlock(options, api) { return api.card(options.title, api.el("p", {}, "Hello")); },
};
export const css = `.my-class { color: var(--accent); }`;
```

Use it as `{ block: "myBlock", ... }`; `options` is that object. It runs again after every change. `api`:

- `records(type, where)` array; each record has `id`, its fields, and `checked` (`{ "2026-01-31": true }`)
- `add(type, record)`, `update(type, id, changes)`, `remove(type, id)`, `toggleCheck(type, id, date)`
- `openForm(type)` add dialog, `openForm(type, record)` edit dialog, `addButton(type)`
- `calc({ type, calc, field, where })` number, `calcText(...)` the same as text, `streak(record)` gives `{ current, best }`
- `format(type, field, value)` text, `show(type, field, value)` element (chip, stars)
- `el("div.class", { onclick }, ...children)`, `icon("flame")`, `card(title, ...children)`, `empty(text)`, `toast(text)`
- `day()` today as `"2026-01-31"`, `day(-1)` yesterday, `friendly(date)`
