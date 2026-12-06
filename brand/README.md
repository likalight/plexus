# Plexus brand kit

Start with `pdf/Plexus-Design-Guidelines.pdf` for the visual guide, or `DESIGN-GUIDELINES.md` for detailed searchable rules.

## Choose a logo

| Placement | File prefix |
| --- | --- |
| Dark website, deck, or social canvas | plexus-lockup-primary |
| Light document or white background | plexus-lockup-dark |
| One-color printing | plexus-lockup-black / plexus-lockup-white |
| Company endorsement | plexus-endorsed-primary / plexus-endorsed-dark |
| Narrow composition | plexus-stacked-primary / dark / white |
| Small familiar placement | plexus-symbol-* |
| Profile image | plexus-avatar-dark / plexus-avatar-light |
| Favicon or app icon | plexus-app-icon-* |

`primary` is a pale green symbol with off-white wordmark. `dark` is #080A09, `black` is pure black, `white` is pure white, and `lime` is #D5F5A3. White, lime, and primary transparent files need a dark background. PNG masters include padding for clear space; do not crop to the artwork edge.

## Contents

- `svg/`: vector masters; wordmarks are outlines, no font installation needed.
- `png/`: transparent high-resolution masters, plus opaque avatars/app icons.
- `templates/`: outlined SVG + PNG social examples (1200x630 and 1080x1080).
- `pdf/`: 8-page visual guide and a vector logo sheet for production handoff.
- `fonts/`: Outfit 400/440/500/600 TTF, Latin and Latin-extended variable WOFF2, and OFL license.
- `tokens/`: portable CSS/JSON tokens. Copy or adapt font paths for the destination project.
- `BRAND-PROMPT.md`: reusable brief for other designers or assistants.
- `source/`: generators. Run from this website checkout; Python needs fontTools + Brotli + reportlab. Run PNG rendering with Sharp.
- `manifest.json`: dimensions, asset filenames, and source geometry.

The logo and palette match the current Plexus website. New application examples and clear-space/minimum-size rules are recommended extensions. Retia Labs is the company; this kit does not redesign its company identity. Fonts retain their original OFL license.

Generated locally on 2026-09-06. App source, deployment, and secrets are not part of this bundle.
