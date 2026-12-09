# Self-hosted fonts

Loaded through `next/font/local` in `src/app/fonts.ts`, so `next build` never fetches Google Fonts and
builds are reproducible offline.

Every family is licensed under the **SIL Open Font License 1.1 (OFL)**. Each folder keeps its `OFL.txt`,
which carries the copyright notice and license text the OFL requires to travel with the files.

| Folder | Family | Files | Copyright (from `OFL.txt`) |
|---|---|---|---|
| `plusjakartasans/` | Plus Jakarta Sans | `PlusJakartaSans-Variable.ttf` (wght axis) | The Plus Jakarta Sans Project Authors |
| `inter/` | Inter | `Inter-Variable.ttf` (opsz, wght axes) | The Inter Project Authors |
| `tirobangla/` | Tiro Bangla | Regular, Italic | The Indigo Project Authors |
| `hindsiliguri/` | Hind Siliguri | Regular, Medium, SemiBold, Bold | Indian Type Foundry |
| `ibmplexmono/` | IBM Plex Mono | Regular, Medium, SemiBold, Bold | IBM Corp. |

Source: `https://github.com/google/fonts/tree/main/ofl/<folder>` (main branch, downloaded 2026-12-09).
The two variable fonts were renamed from `PlusJakartaSans[wght].ttf` and `Inter[opsz,wght].ttf`; no file
was modified otherwise. To update, download the same paths again and keep the `OFL.txt` files.
