# ChartLane design principles

ChartLane is for analysts who build views all day and for viewers who open them a few times a week. These principles
guide the interface. They describe ChartLane's own design; the values live in `frontend/src/theme/`.

## 1. Familiar layout, no retraining

Analysts already know the drag-and-drop way of building charts: a field list on the left, shelves for columns and rows,
a marks card for colour, size, label, detail and tooltip, filter and page cards, and a tab per sheet at the bottom.
ChartLane keeps that well-established arrangement so people can be productive on day one, and puts its effort into
being fast and predictable rather than into a new layout.

- **Data pane** on the left: dimensions first, then measures, folders and hierarchies collapsible. Field rows are plain
  text with a small type glyph, not buttons.
- **Shelves** (Columns, Rows) run full width above the view; the view takes all remaining space.
- **Cards column** (Pages, Filters, Marks, legends) between the data pane and the view.
- **Sheet tabs** at the bottom, with the data source tab first.
- The **chart picker** suggests chart types for the selected fields and explains what each one needs.

## 2. The data is the colour

Chrome is quiet so charts stand out: neutral greys with equal red, green and blue, thin 1 px borders, almost square
corners, no drop shadows on panels. Colour in the chrome is reserved for meaning:

- Field pills are **blue for discrete** fields and **green for continuous** fields, solid fill with white text, so the
  role of a field is visible at a glance and before it is dropped.
- Red outlines mean an error the user must fix; amber means a warning.

## 3. Dense but readable

Analysts work with many fields and many sheets. Base text is 12 px, controls are 24 px high, card padding and gaps
are 6 px. The interface fits a 1440 x 900 screen without scrolling the main panels. Font stacks use widely available
system fonts (Arial, Helvetica Neue, Helvetica, sans-serif); ChartLane bundles no fonts.

## 4. Compatible palettes

Imported workbooks name their colour palettes, so ChartLane provides palettes under the same names with the same
colour order, plus its own defaults. A workbook keeps its colours when it moves to ChartLane.

## 5. Every action is undoable and visible

Every change to a sheet goes through one undo stack. Dialogs have OK, Cancel and, where it helps, Apply. A status bar
shows the number of marks, rows and columns, and the sum of the selected measure.

## 6. Accessible by default

Every control has a label for screen readers, focus is always visible, and colour is never the only signal (pills also
differ by glyph, errors also have text). Contrast meets WCAG AA for text.

## 7. Own artwork only

All icons and glyphs are ChartLane's own or come from openly licensed icon sets listed in THIRD_PARTY_NOTICES.
No screenshots, icons, fonts or text are copied from other products.
