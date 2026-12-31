# Attribution, Data License, and Media Terms (Summary)

> **Summary only:** The root [`LICENSE`](LICENSE) file is the only controlling statement of licensing terms for this repository. If anything here differs from [`LICENSE`](LICENSE), [`LICENSE`](LICENSE) controls.

This repository combines open-source tooling and legacy text with structured exercise data and 3D preview media provided by **MoveKit**, the official exercise media partner for `hasaneyldrm/exercises-dataset`.

> **© MoveKit (https://movekit.com)**

---

## 1. Code, Templates, and Legacy Text Archive (MIT License)

The repository's validation scripts (`scripts/`), adapted browser and setup templates (`index.html`, `setup.html`), prior text-only archive (`legacy/exercises.json`, `legacy/README.md`), and root documentation/config (`README.md`, `NOTICE.md`, `.gitattributes`, `.gitignore`) are licensed under the **MIT License** in root [`LICENSE`](LICENSE). MoveKit claims no rights in `legacy/exercises.json` and gives no assurance about it.

---

## 2. MoveKit Data (`data/`, `legacy/crosswalk.json`, CC BY 4.0)

All MoveKit structured exercise metadata, taxonomies, slices, 13-language names, aliases, descriptions, and step-by-step instructions (`data/`), and legacy ID crosswalks (`legacy/crosswalk.json`) are licensed under **CC BY 4.0**:

> **https://creativecommons.org/licenses/by/4.0/legalcode**

You may use MoveKit Data in personal, educational, and commercial applications provided you keep compliant CC BY 4.0 attribution intact:

```text
Exercise data © MoveKit (https://movekit.com).
Licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
Source: https://github.com/hasaneyldrm/exercises-dataset
Changes: [describe modifications, if any].
```

Each canonical exercise record in [`data/exercises.json`](data/exercises.json) also includes `"attribution": "© MoveKit (https://movekit.com)"`.

---

## 3. MoveKit Media (`videos/`, `images/`, `previews/`)

**Neither the MIT License nor CC BY 4.0 covers MoveKit Media.**

All watermarked **360p (640x360, 20 fps) H.264 MP4** preview clips, watermarked **480x270 WebP** poster thumbnails, and **README animated preview files** (and any copy, frame, excerpt, or re-encoding) are governed by the **MoveKit Media Evaluation License (MoveKit Media Exception)** in the root [`LICENSE`](LICENSE):

> **© MoveKit (https://movekit.com)** (All rights reserved; legal details at https://movekit.com/terms)

- **Permitted use:** Private prototyping, personal learning, and non-commercial evaluation only, not released to the public or to customers. GitHub forks and private local clones are permitted only while keeping `LICENSE`, `NOTICE.md`, and all MoveKit watermarks intact. Public hosting inside the official `hasaneyldrm/exercises-dataset` repository and its official GitHub Pages site is separately authorized by MoveKit.
- **Prohibited use:** Any commercial or production app, website, service, course, ad, published content, or client deliverable (including streaming or hotlinking from GitHub, GitHub Pages, or a CDN); watermark removal, upscaling, or frame extraction; publishing, redistributing, or off-GitHub mirroring; and AI/ML training, prompting, dataset creation, or pose/motion/3D extraction.
- **TDM reservation & disclaimer:** MoveKit expressly reserves all text and data mining rights under Article 4(3) of Directive (EU) 2019/790 and applicable national laws. MoveKit Media is provided "as is", without warranty or medical/training advice, and ends automatically on any breach.

**Cloning or forking this repository does not grant a commercial media license.**

### Commercial Licensing
Every exercise shares the same canonical `id` and `slug` across this repository and MoveKit's commercial 1080p library. For commercial rights and clean unwatermarked 1080p H.264 MP4s, see **https://movekit.com/packs** and **https://movekit.com/license**.
