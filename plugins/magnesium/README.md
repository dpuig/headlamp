# Magnesium

A light and a dark theme for Headlamp. Surfaces are neutral and nearly square. Orange marks where you
are and what has failed, amber marks what needs attention, and healthy states stay neutral.

Choose **Magnesium Light** or **Magnesium Dark** in Settings → General.

Both themes also change the layout: clusters are on the left, five sections are at the top, and tabs
show the pages of the current section. Choose another theme to get the sidebar back.

The layout, the heading font, the status colors and the link color of the dark theme need a Headlamp
version that supports `layout`, `headingFontFamily` and `status` in `AppTheme`. Older versions keep
their sidebar, and show their own colors and the text font there.

## Develop

```bash
cd plugins/magnesium
npm install
npm start
```

Run `npm run tsc`, `npm run lint` and `CI=true npm run test` before sending a change. The tests check
that the theme's text colors reach a contrast of 4.5:1 (WCAG AA) on the backgrounds they are used on.

## Fonts

The plugin includes two fonts for Latin scripts, both under the SIL Open Font License 1.1. Other
scripts use the system font.

- IBM Plex Sans for text ([LICENSE-IBM-Plex.txt](LICENSE-IBM-Plex.txt))
- Space Grotesk for headings ([LICENSE-Space-Grotesk.txt](LICENSE-Space-Grotesk.txt))
