# Light Dunes: colour and type tokens

The live values are the CSS variables in `src/index.css`. This file mirrors them; change both together.

## Palette

| Name | Hex | Role |
|---|---|---|
| Sand light | `#FAF5EC` | light canvas, theme colour |
| Sand | `#D9B98A` | dunes, quiet fills |
| Sun gold | `#E9A23B` | highlights; dark-mode accent |
| Clay | `#B5642A` | brand clay: icons, large text, email accents |
| Clay deep | `#9A5222` | buttons and small links (white on it is 5.8:1) |
| Ink brown | `#3B2A1D` | text |
| Oasis teal | `#1F6F6B` | **icon background only** |

## App CSS variables (space-separated RGB)

| Variable | Light | Dark |
|---|---|---|
| `--canvas` | `250 245 236` | `28 21 16` |
| `--canvas-sunk` | `243 236 224` | `21 16 12` |
| `--panel` | `255 253 248` | `38 29 22` |
| `--fg` | `59 42 29` | `243 231 212` |
| `--accent` | `154 82 34` | `233 162 59` |
| `--accent-deep` | `122 63 24` | `244 197 106` |
| `--on-accent` | `255 255 255` | `28 21 16` |

Text on an accent fill always uses `text-on-accent`, never `text-white`: white on sun gold is unreadable.

## Type

- **Fraunces 600**: headings and the wordmark (`font-display`).
- **DM Sans 400 / 500 / 600**: body and interface (`font-sans`).
- Both load from Google Fonts. Fallbacks: Georgia, serif and system-ui, sans-serif.
