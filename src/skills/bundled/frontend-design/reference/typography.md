# Typography

Typography carries the personality of the page.

## Choosing typefaces

- Choose deliberately rather than reaching for the default families on every
  project.
- One family is enough; if you use two, make them clearly distinct and give each
  a role (display or headline, body, UI, data).
- Match the voice of the subject: a bank's type should feel different from a
  skate brand's.
- Check available weights and styles before committing; synthetic bold and
  italic read as a tell.

## Scale and rhythm

- Set a clear type scale with intentional weights, widths, and spacing; start
  from the guidance of The Elements of Typographic Style.
- Use the type treatment itself as an active part of the design in headlines
  and display moments, not a neutral delivery vehicle for content.
- Keep sizes purposeful: a handful of steps, not arbitrary values scattered
  across the stylesheet.
- Use tabular figures (font-variant-numeric: tabular-nums) for data that changes
  or aligns in columns.

## Measure and leading

- Default to line lengths under 80 characters; use a max-width around 60–75ch
  for text blocks.
- Serif body text can take slightly longer lines and slightly more line-height
  than sans-serif.
- Tighten leading on large display type; loosen it for small text.

## Loading and fallbacks

- Prefer fallbacks that preserve proportion and set font-display: swap so text
  is never invisible while loading.
- Limit the number of families and weights actually loaded; self-host or use the
  project's existing font pipeline.
- Avoid layout shift: match fallback metrics where the project supports it.

## Avoid

- The typographic tells in reference/anti-defaults.md: single-word headline
  accents, all-caps labels, and decorative labels above content.
