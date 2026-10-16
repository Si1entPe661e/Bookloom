# Bookloom fonts

All font resources are bundled with the frontend; reading does not require a font CDN.

- **Inter Variable**: regular and italic WOFF2 files reused from Readest's `apps/readest-app/public/fonts/` at `78f136ad5cd59ee5197e35a00fe1505433c07362`. Upstream: https://github.com/rsms/inter. Font license: `Inter-OFL.txt` (SIL OFL 1.1). These font assets have their own license, independently of Readest's application code.
- **Noto Sans SC Variable**: `@fontsource-variable/noto-sans-sc@5.3.1`, imported from its packaged `index.css`. Upstream font: https://github.com/notofonts/noto-cjk. Font license: `NotoSansSC-OFL.txt` (SIL OFL 1.1).
- **LXGW WenKai GB Screen**: `lxgw-wenkai-screen-web@1.522.0`, importing only `lxgwwenkaigbscreen/result.css`. Upstream: https://github.com/lxgw/LxgwWenKai-Screen/releases/tag/v1.522. Font license: `LXGW-WenKai-OFL.txt` (SIL OFL 1.1). The web packaging is MIT licensed; the font itself remains under OFL.

Vite bundles the two packages' WOFF2 subsets and rewrites their CSS URLs to local assets. The subsets retain their upstream glyphs and names. The three license files in this directory are also copied into the production build.
