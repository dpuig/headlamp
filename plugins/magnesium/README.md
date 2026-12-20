# Magnesium

A light and a dark theme for Headlamp. Surfaces are neutral and nearly square. Orange marks where you
are and what has failed, amber marks what needs attention, and healthy states stay neutral.

Choose **Magnesium Light** or **Magnesium Dark** in Settings → General.

The status colors, and the link color of the dark theme, need a Headlamp version that supports
`status` in `AppTheme`. Older versions show their own colors there.

## Develop

```bash
cd plugins/magnesium
npm install
npm start
```

Run `npm run tsc`, `npm run lint` and `CI=true npm run test` before sending a change. The tests check
that the theme's text colors reach a contrast of 4.5:1 (WCAG AA) on the backgrounds they are used on.

## Fonts

The plugin includes IBM Plex Sans for Latin scripts, under the SIL Open Font License 1.1
([LICENSE-IBM-Plex.txt](LICENSE-IBM-Plex.txt)). Other scripts use the system font.
