# Source logos of the fetch flow (D-fetchflow1)

The chat's right panel shows where FINORCH reads data from (Outlook, SharePoint, OneDrive, Gmail, Google Drive, your
files). The owner asked for each brand's OFFICIAL icon, taken only from the brand owner's own site, used small and
unaltered, and only where the brand's terms allow this use. This file lists what was read (20 Dec 2026) and what is used.

| Source | Page read (brand owner's own site) | What the terms say | Used now |
|---|---|---|---|
| Outlook, SharePoint, OneDrive | https://learn.microsoft.com/microsoft-365/solutions/architecture-icons-templates (retired page; SVG set at https://go.microsoft.com/fwlink/?linkid=869455) | "Microsoft permits the use of these icons in architectural diagrams, training materials, or documentation." Nothing for use inside a product's own screens. | Neutral monogram tile ("Ol", "Sp", "Od") |
| Outlook, SharePoint, OneDrive | https://www.microsoft.com/en-us/legal/intellectualproperty/trademarks | Logos, app and product icons "can never be used without an express license"; Microsoft product icons are listed as brand assets that need Microsoft's authorization. | (same: monogram tiles) |
| Google Drive | https://developers.google.com/drive/branding | The Drive logo may be used "To indicate that a file is stored in Google Drive"; "You can resize the logo, but don't make any other changes to the logo." Asset linked there: https://www.gstatic.com/images/branding/productlogos/drive_2026/v2/web-64dp/logo_drive_2026_color_2x_web_64dp.png (PNG; no SVG is linked). | Neutral monogram tile ("Gd"): the asset host could not be reached from the build machine (network refused). Allowed use; see SHORTCUTS. |
| Gmail | https://developers.google.com/workspace/marketplace/terms/branding | Covers only an app's own logo ("Don't use Google brand elements ... as the logo for your application") and screenshots; no Gmail icon asset and no permission for use inside another product's screens. | Neutral monogram tile ("Gm") |
| Your files | FINORCH's own icon set (lucide-react `FileUp`, ISC licence, already in THIRD_PARTY_NOTICES.md) | n/a | Upload icon |

To add an official icon later: put the unaltered file in this folder, add its row here with the page and terms, and
name it in `LOGO_SRC` in `apps/web/src/components/chat/FetchFlow.tsx` (the tile goes away for that source only).
