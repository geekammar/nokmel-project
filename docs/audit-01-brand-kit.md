# AUDIT-01 — Deep Sapphire v2.0 brand-kit verification

## Source and extraction

- Source zip (on the VPS, outside Git):
  `~/nokmel-assets/deep-sapphire-v2/Nokmel_Deep_Brand_Kit_v2.0.zip`
- Zip SHA-256:
  `7c04840fc335daff52048f27b13ff3ac1e0159a3dc0d9299fbe8bf55b6931ff9`
- Extracted to:
  `~/nokmel-assets/deep-sapphire-v2/Nokmel_Deep_Brand_Kit_v2.0/Nokmel_Deep_Sapphire_Brand_Kit_v2.0`
- The extracted tree is outside the Git repository and is not committed.

Both requested reference folders opened successfully:

- `04_TOKENS_AND_CODE/nokmel.tokens.css`
- `04_TOKENS_AND_CODE/nokmel.palette.json`
- `01_MASTER_VECTOR/nokmel-mark-light-surface.svg`
- `01_MASTER_VECTOR/nokmel-mark-dark-surface.svg`
- `01_MASTER_VECTOR/nokmel-mark-primary-color.svg`

No reference file was unreadable.

## Reference hashes

| File | SHA-256 |
|---|---|
| `04_TOKENS_AND_CODE/nokmel.tokens.css` | `f1b736c5e3b2f4204c4c1934a04151da864ec25bcd2e532b73301b2ac38710a9` |
| `04_TOKENS_AND_CODE/nokmel.palette.json` | `bf9403f9cf341175da859b97097ffe841f9653a4e0e8804d87edc19cf5b337d5` |
| `01_MASTER_VECTOR/nokmel-mark-light-surface.svg` | `dc25b6fb3444cac76e278a80adde38a3370768f68c8215b279db87d12e27fc85` |
| `01_MASTER_VECTOR/nokmel-mark-dark-surface.svg` | `eb3cdacf8572ac34787226953fe473f09a82a5029312e19a44913f07c8ee49ab` |
| `01_MASTER_VECTOR/nokmel-mark-primary-color.svg` | `233cb4af6695434c80e0ec7f6d790a691af704c7ea47809433cc4dbcf535df05` |

The two SVGs copied to `public/` are byte-identical to the light/dark
master-vector files above:

- `public/nokmel-mark-light-surface.svg`
- `public/nokmel-mark-dark-surface.svg`

The kit contains no font binaries. The project uses the installed official
Fontsource packages:

- `@fontsource/alexandria` 5.3.0 — Arabic wordmark basis, Alexandria Bold.
- `@fontsource-variable/geist` 5.3.0 — English UI and English wordmark basis.
- `@fontsource/ibm-plex-sans-arabic` 5.3.0 — Arabic UI.

## Semantic token mapping applied

| Kit role | Value | CSS variable | UI use |
|---|---|---|---|
| primary / action | `#192B50` | `--navy`, `--action` | primary buttons, active nav, headings |
| interactive | `#526CB5` | `--sapphire`, `--focus` | links, secondary interaction, focus ring (light) |
| highlight | `#A9BCE5` | `--frost` | dark-mode action/focus, mark lower path |
| page | `#F5F7FB` | `--page` | app background |
| surface | `#FFFFFF` | `--surface` | cards, headers, panels |
| text | `#1C2940` | `--text` | body text |
| muted | `#606D80` | `--muted` | secondary text |
| border | `#DCE3EE` | `--border` | decorative dividers only |
| control border | derived `#7C90AA` | `--border-control` | inputs, selects, textareas, secondary buttons |
| dark page | `#111B2D` | `--page` (dark) | dark background |
| dark surface | `#202D44` | `--surface` (dark) | dark cards |
| dark text | `#F1F4FB` | `--text` (dark) | dark body text |
| dark action | `#A9BCE5` | `--action` (dark) | dark primary button |
| success / warning / error / info | `#16734C` / `#9A6200` / `#B43D42` / `#245DB0` | status variables | text + icon + labels, never colour alone |

The kit's proposed control border `#91A4BE` measured **2.54:1** on white and
**2.37:1** on the page. Because WCAG 1.4.11 requires 3:1 for non-text controls,
the implementation uses the derived `#7C90AA`:

- on `#FFFFFF`: **3.27:1**
- on `#F5F7FB`: **3.05:1**

The decorative `--border` is still used for dividers, not for input boundaries.

## Contrast results

| Pair | Ratio | Result |
|---|---:|---|
| body `#1C2940` / page `#F5F7FB` | 13.59:1 | PASS |
| muted `#606D80` / page | 4.90:1 | PASS |
| primary `#192B50` / white | 13.97:1 | PASS |
| sapphire `#526CB5` / page | 4.69:1 | PASS (links/focus) |
| frost `#A9BCE5` / navy `#192B50` | 7.33:1 | PASS |
| dark text `#F1F4FB` / `#111B2D` | 15.65:1 | PASS |
| dark muted `#B7C6DC` / `#202D44` | 7.98:1 | PASS |
| dark action `#A9BCE5` / `#202D44` | 7.24:1 | PASS |
| success / white | 5.85:1 | PASS |
| warning / white | 5.10:1 | PASS |
| error / white | 5.70:1 | PASS |
| info / white | 6.43:1 | PASS |
| dark success / `#202D44` | 6.48:1 | PASS |
| dark warning / `#202D44` | 7.81:1 | PASS |
| dark error / `#202D44` | 5.68:1 | PASS |
| dark info / `#202D44` | 6.76:1 | PASS |

Measured in the browser on the final branch: light primary button 13.97:1,
dark primary button 7.33:1, light control border 3.05:1, dark control border
5.93:1. No contrast failures were found in the 64-page responsive matrix.

## Surface-specific Completion Mark

- Light surfaces use `nokmel-mark-light-surface.svg` (navy upper path, Frost
  lower path, `#F5F7FB` baked tile).
- Dark surfaces use `nokmel-mark-dark-surface.svg` (F1F4FB upper path, Frost
  lower path, `#111B2D` baked tile).
- Only one tile image is displayed at a time; the light/dark selector is
  explicit and verified in Chromium and WebKit.
- The mark geometry is never redrawn or replaced by a generic check icon.

## Fonts and wordmark

- Arabic UI: IBM Plex Sans Arabic (verified computed font on `<body>`).
- English UI: Geist Variable (verified computed font on `<body>`).
- Arabic wordmark: Alexandria Bold (verified computed font on the wordmark).
- English wordmark: Geist Semibold (verified computed font on the wordmark).
- The public/auth/admin headers now carry the same Completion Mark lockup as
  the merchant shell, so every surface follows the kit instead of only the
  workspace.

## Limitations from the kit

The kit itself says the SVG is an automatic trace of a raster reference and
that the wordmark files are editable-text templates, not final outlined
lettering. This batch does not claim the trace is a manually cleaned master
logo or that the wordmark is a finished custom lettering deliverable. Those
remain designer follow-ups documented in `00_READ_ME_FIRST/README_AR.md`.
