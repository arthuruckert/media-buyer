# Tool logos (Stack section)

Small marks for the tools listed in the Stack section of index.html. index.html carries the same paths inline
as an SVG sprite (`<symbol id="lg-...">`, coloured with currentColor), so these files are the source copies with
each brand's own colours. They hold only `<path>` elements: no scripts, styles, fonts or external references.

| File | Brand | Source |
| --- | --- | --- |
| meta.svg | Meta | simple-icons 13.21.0 (CC0) |
| tiktok.svg | TikTok | simple-icons 13.21.0 (CC0) |
| googleads.svg | Google Ads | simple-icons 13.21.0 (CC0) |
| googletagmanager.svg | Google Tag Manager | simple-icons 13.21.0 (CC0) |
| googleanalytics.svg | Google Analytics | simple-icons 13.21.0 (CC0) |
| shopify.svg | Shopify | simple-icons 13.21.0 (CC0) |
| clickup.svg | ClickUp | simple-icons 13.21.0 (CC0) |
| claude.svg | Claude | simple-icons 13.21.0 (CC0) |
| triplewhale.svg | Triple Whale | https://www.triplewhale.com/assets/brand/symbol-sky.svg |
| stape.svg | Stape | https://stape.io/favicon.svg |
| sigma.svg | Sigma Computing | https://www.sigmacomputing.com/ (header logo, mark only) |
| motion.svg | Motion | https://motionapp.com/_astro/footer-logo.CCoR4cqN.svg |
| foreplay.svg | Foreplay | https://www.foreplay.co/ (header logo, mark only) |
| trendtrack.svg | Trendtrack | https://www.trendtrack.io/ (header logo mark) |
| monday.svg | monday.com | https://monday.com/ (header logo, mark only) |

Notes:
- simple-icons 13.21.0 is released under CC0 1.0. The vendor marks were fetched on 22 Dec 2026 from each
  vendor's own website (header logo, favicon or footer logo), with only the mark kept and the wordmark removed.
- All logos remain trademarks of their owners. They are shown only to name the tools Arthur works with and do not
  imply any endorsement or partnership.
- Meta features (Advantage+, Catalog/DPA, cost caps, bid caps, CBO/ABO, Meta Pixel, Conversions API,
  Meta Ad Library) use the Meta mark with a short text tag, since they have no logo of their own.
- monday.com: its site draws the mark with an animated gradient; the file uses the three classic brand colours.
- To add a tool: save its mark here with paths only, then copy the same paths into a new symbol in index.html.
