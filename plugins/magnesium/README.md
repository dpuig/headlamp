# Magnesium

A light and a dark theme for Headlamp. Surfaces are neutral and nearly square, and orange marks only
where you are, so that status colors stand out.

Choose **Magnesium Light** or **Magnesium Dark** in Settings → General.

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
