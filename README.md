# Global Livestock Methane Atlas

Static version of the **Global Livestock Methane Atlas**, developed at [LAPIG](https://lapig.iesa.ufg.br/) — Federal University of Goiás (UFG).

**Live site:** https://lapig-ufg.github.io/global-livestock-methane-atlas/

## What is in this repository

- `index.html`, `style.css`, `app.js` — map interface, country and subnational selection, charts and pixel inspection.
- `mitigation.js`, `mitigation-data.json` — methane mitigation dashboard based on the IIASA–GAINS MTFR 2030 estimates.
- `compare.js` — side-by-side comparison of countries, or of states and municipalities within a country.
- `atlas.json` — country boundaries, atlas metadata, annual summaries and the index of the raster pack.
- `maps/` — annual overview rasters (2000–2022).
- `samples/` — sampled values used by the pixel inspector.
- `detail/` — 5 km detail tiles used at close zoom.
- `cost-zones/` — zones used by the pixel-cost layer.
- `admin/` — subnational boundaries and summaries (states and municipalities or equivalents), indexed by `admin/index.json`.
- `world-rgb.webp` — NASA Blue Marble basemap.
- `favicon.svg`, `favicon.ico`, `favicon-16.png`, `favicon-32.png`, `apple-touch-icon.png` — site icons.
- `social-card.png` — 1200 × 630 Open Graph/WhatsApp preview image.

## Run locally

```sh
python -m http.server 8000
```

Then open <http://localhost:8000/>. The map data is downloaded with `fetch` and decompressed with `DecompressionStream`, so the site must be served over HTTP or HTTPS; opening `index.html` directly from disk will not work.

## Deployment

The site is published with GitHub Pages from the `main` branch, repository root. The `.nojekyll` file disables Jekyll processing so the static files are served as-is.

## Sources and credits

- Livestock headcounts: Global Pasture Watch (Parente et al., 2026), adjusted to FAOSTAT national totals. [doi:10.7717/peerj.21494](https://doi.org/10.7717/peerj.21494)
- Mitigation estimates: Höglund-Isaksson et al. (2026), IIASA–GAINS methane emissions, mitigation potential and costs, v4.1c. [doi:10.5281/zenodo.21372813](https://doi.org/10.5281/zenodo.21372813) — CC BY-NC-SA.
- Boundaries: geoBoundaries and Natural Earth.
- Imagery: NASA Blue Marble / GIBS.

This is a preview version; some features and estimates may change before the official release.
