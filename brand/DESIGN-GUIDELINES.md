# Plexus design guidelines

Version 1.0 / 6 September 2026

Plexus is the product. Retia Labs is the company. This pack exports the identity already used by the website; it does not create a separate Retia Labs logo. Colors, symbol geometry, Outfit typography, and motion timings come from the current site. Clear-space rules, minimum sizes, print guidance, and cross-channel layouts below are recommended extensions for consistent future work.

## Brand character

Futuristic, restrained, collaborative, precise. Build a feeling of connected thought through open space, fine orbital linework, quiet depth, and plain language. The product should feel useful before it feels spectacular.

## Logo system

- Use `plexus-lockup-primary` on dark backgrounds: pale green symbol and off-white wordmark.
- Use `plexus-lockup-dark` on light backgrounds. Use black/white versions for one-color production.
- Use the standalone symbol for avatars, app surfaces, small placements, or contexts already naming Plexus.
- Use the endorsed lockup when introducing the relationship with Retia Labs; omit the endorsement when space is tight.
- Stacked lockups are a new arrangement for narrow, tall placements. The core symbol and wordmark remain unchanged.
- The logo wordmark is lowercase `plexus`. In sentences, write `Plexus` and `Retia Labs`.
- SVG wordmarks are outlined vectors, so they do not depend on installed fonts. Use supplied artwork; do not retype or trace it.
- Reserve clear space of at least one-quarter of the symbol's 32-unit canvas around the full artwork. Transparent logo masters already include 8 units of padding. Add more breathing room in busy compositions.
- Recommended minimum: 24 px visible symbol canvas; 140 px horizontal lockup canvas; 260 px endorsed lockup canvas. In print, start at 8 mm symbol height, 35 mm standard lockup width, and 65 mm endorsed width; proof at actual size.
- Use the existing app-icon export at favicon sizes. It retains the website's dedicated small-size stroke treatment.
- Never stretch, rotate, skew, redraw, add a shadow/glow to, or recolor different line segments of the logo. Keep it off busy imagery. Orbital effects belong to supporting artwork, not the logo itself.
- Fine lines need a production proof for foil, embroidery, engraving, and small print. Increase the size or commission an approved simplified production mark; do not guess at a new stroke weight.

## Color

| Role | Hex | Use |
| --- | --- | --- |
| Background | #080A09 | Main dark canvas |
| Surface | #101310 | Quiet sections and panels |
| Raised surface | #161A16 | Selected depth and nested panels |
| Ink | #EEF1E9 | Headlines and primary text |
| Muted | #969D94 | Secondary body copy and labels |
| Accent | #D5F5A3 | Key actions, symbol, selected state |

The website divider is `rgba(225,239,217,0.12)` on dark surfaces. It is decorative and should not be the only visual cue for a control. Keep accent use selective: mostly dark space, clear text, a small amount of green. For light documents, use #EEF1E9 or white with #080A09 text. Pale green on white is not a readable text pairing.

Digital masters use RGB/sRGB. For physical production, let the printer convert to its actual ICC profile and approve a proof. No unverified Pantone or universal CMYK equivalents are specified.

## Typography

Outfit is the primary family. The pack includes static 400, 440, 500, and 600 TTF instances and Latin/Latin-extended variable WOFF2 files under the bundled SIL Open Font License. Install 400/500/600 for slide and document work; the 440 instance records the logo's precise website weight.

| Role | Starting point | Weight | Leading / tracking |
| --- | --- | --- | --- |
| Large display | 48-80 px web; 48-64 pt slides | 400 | 1.07 / -0.055 em |
| Section heading | 32-57 px web; 28-36 pt slides | 400 | 1.10-1.13 / -0.045 em |
| Body | 16-18 px web; 20-24 pt slides | 400 | 1.5-1.7 / normal |
| Label | 12-14 px web; 14-16 pt slides | 500 | 1.4 / normal |
| Eyebrow | 11-12 px web | 500 | 1.4 / +0.13 em, uppercase |

Fit headlines into two or three intentional lines, and widen the text area before shrinking type. Keep long paragraphs to roughly 45-75 characters per line. Use 600 sparingly for emphasis. Keep monospace for actual code, paths, and technical data. Use another font only for a script Outfit does not support, with a matched visual scale. Use real text for copy; only logo artwork is outlined.

## Layout and UI

Use a 4/8 px rhythm with 16, 24, 32, 48, 64, 96, 128, and 160 px jumps. The website's desktop content width is 1248 px, with 56 px outer gutters; mobile gutters are 20-24 px. Its major desktop sections use 160 px top and bottom space. Adapt that rhythm to the available canvas rather than scaling a web screenshot into a slide.

Prefer one dominant idea per composition, asymmetric balance, wide headlines, and generous space. Use thin dividers and coherent grids. Panels are reserved for content that belongs together. Control radius: 6 px. Panel radius: about 12 px. Do not turn every item into a rounded card.

Primary actions use dark text on pale green. Secondary actions are quiet text or outlines. Keep labels concrete. Controls should be easy to hit; use 44 px touch targets when possible. Provide visible keyboard focus, semantic structure, text alternatives for meaningful artwork, and textual state labels alongside color.

For important text, target at least 4.5:1 contrast; use 3:1 for large text and meaningful control boundaries. Test the actual background, including any imagery or transparency. The dark website pairs in this pack exceed those text targets; the faint decorative divider does not.

## Artwork and motion

Use orbital ellipses, translucent wireframe spheres, restrained connection lines, and a few purposeful nodes. Keep artwork outside reading paths. The logo remains a crisp, static mark. Avoid generic robot heads, circuitry wallpaper, rainbow neon, dense particle fields, and decorative terminal text.

The site's interaction transitions are 250 ms; content reveals are about 850 ms; hero entrance is 1000 ms with 120 ms stagger. Use ease-out for arrivals, low travel distances, and subtle opacity. The site uses scroll pinning and text scrubbing in selected areas; these are optional effects for future work, not requirements on every page. Limit hover movement to roughly 2-4 px. Slow ambient movement should stay secondary to content.

Respect reduced-motion settings and provide a way to pause persistent animation. Keep reading order, important content, and actions usable without animation. Never use flashing or motion as the only sign of status.

## Voice and claims

Write clearly and concretely: shared tasks, shared context, teammates, coding agents. Explain what someone can do before naming implementation details. Use short sentences and a confident, calm tone.

Existing headline: “Great minds. Shared context.”
Existing descriptor: “Your team and your coding agents, in one workspace.”
Existing supporting line: “Independent minds. Connected work.”
Current conversion: “Join early access.” Public address: https://tryplexus.dev.

Keep the current early-access status explicit. Do not add download links, invented customer quotes, fabricated traction, unsupported security certifications, or YC/fundraising references. Clearly label illustrative product workflows and planned support. Treat the example social templates as reusable launch artwork, not proof that the IDE is publicly available.

## Applications

- Social avatar: use the square avatar asset; its symbol stays inside a circular crop.
- Social post: use the 1080 x 1080 square example or 1200 x 630 landscape example. These are reusable canvas sizes, not promises about every platform's current crop. Keep essential content 64 px from the edges and check the destination preview.
- Presentation: use a 16:9 canvas, 5-7% margins, one clear headline, restrained green, and a small lockup. Use diagrams and real product screenshots when useful.
- Documents and email: prefer the dark lockup on a light background for long reading. Put a small PNG in email because SVG support varies by client. Include real text and a clickable URL alongside it.
- Merchandise: use the one-color master and a proof from the maker. Keep type and fine geometry large enough for the material.
- Company materials: use Retia Labs as the author/company and Plexus as its product. The endorsed logo expresses that relationship; it is not a company logo replacement.

## File choice and handoff

Use SVG for scalable design work and web. Use PNG for presentations, documents, social uploads, and tools that do not accept SVG. Use the vector PDF for a print handoff and ask the printer to confirm its profile, scale, and line reproduction. Transparent masters are named by their foreground colors; `primary`, `white`, and `lime` require a dark placement.

`tokens/plexus.tokens.json` is a portable reference. `tokens/plexus.css` is a starter stylesheet with a relative font path. `BRAND-PROMPT.md` is a brief to give another designer or assistant. `source/` contains reproducible asset-build scripts. This bundle does not alter the live app, deployment, secrets, or product behavior.

Before delivery: verify the logo variant against the background, clear space, legible type, real claims, current CTA, mobile/crop behavior, accessibility, reduced motion, and absence of obsolete Quorum branding. Inspect the exported file at its intended size.

## Provenance

Source files: components/plexus/orbit-art.tsx; components/nav.tsx; app/globals.css; app/icon.svg; app/opengraph-image.tsx; components/plexus-page.tsx. Font source: installed @fontsource-variable/outfit, with the bundled Outfit OFL text. Core identity follows those files; new cross-channel rules are recommendations in this guide.
