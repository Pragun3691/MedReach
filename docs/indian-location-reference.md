# Indian Administrative Location Reference Dataset

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

## Official Source

- **Primary Authority**: Local Government Directory (LGD), Ministry of Panchayati Raj, Government of India (`https://lgdirectory.gov.in`).
- **Mirror / Extract Used**: Community LGD-aligned JSON extract (`sab99r/Indian-States-And-Districts`), supplemented with verified LGD records for:
  - **Ladakh (UT)** — 8 districts (`Changthang`, `Drass`, `Kargil`, `Leh`, `Nubra`, `Sankoo`, `Sham`, `Zanskar`)
  - **Andaman and Nicobar Islands (UT)** — 3 districts (`Nicobars`, `North and Middle Andaman`, `South Andaman`)
  - **Dadra and Nagar Haveli and Daman and Diu (UT)** — merged 2020 Union Territory (`Dadra and Nagar Haveli`, `Daman`, `Diu`)
- **Retrieval Date**: `2026-11-28`

## Coverage

- **States & Union Territories**: 36 total (28 States and 8 Union Territories)
- **Districts**: 731 districts mapped to their respective States/UTs
- **Cities / Towns / Villages**: Not bundled in this dataset; MedReach preserves manual free-text entry for `city` / `clinicCity` and does not misrepresent district names as city suggestions.

## Licensing & Usage

- Administrative names and hierarchies originate from public Government of India LGD records.
- Community JSON mirror (`sab99r/Indian-States-And-Districts`) is publicly published on GitHub for form/reference use.
- Stored locally inside the repository (`client/src/data/indianLocations.js` and `server/src/data/indianLocations.json`) so location selection and validation require zero external API calls.
