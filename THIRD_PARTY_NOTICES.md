# Third-party notices

Code or patterns adapted from other projects. Each row names what was taken, where it lives here and its licence.

| Project | What was taken | Where in this repo | Licence |
|---|---|---|---|
| [electric-sql/pglite](https://github.com/electric-sql/pglite) 0.3.16 | Dependency only (no code copied): Postgres in WASM for the CORE2-0 scenario bench, devDependency of apps/web, never in the app bundle (D-bench1) | `apps/web/src/bench/harness/db.ts` | Apache-2.0 (PGlite) and the PostgreSQL License (Postgres) |
| [jsdom/jsdom](https://github.com/jsdom/jsdom) 29.1.1 | Dependency only (no code copied): the bench's pages; already a devDependency of apps/simulator (D-bench1) | `apps/web/src/bench/harness/browser.ts` | MIT |
| [@wanasapps/zoho-auth](https://www.npmjs.com/package/@wanasapps/zoho-auth) 1.3.1 (`src/dc.js`) and [@wanasapps/zoho-api](https://www.npmjs.com/package/@wanasapps/zoho-api) 1.5.2 (`src/registry.js`), through the owner's vcfo-suite port | Zoho data-centre hosts (accounts, zohoapis, product domains) and the Books / Invoice / CRM / Payroll / People base URLs (D-172) | `apps/web/src/lib/connections/providers/zoho/dc.ts` (MIT header in the file) | MIT (below) |
| [microsoft/presidio](https://github.com/microsoft/presidio) (presidio-analyzer, `InPanRecognizer`, `InAadhaarRecognizer`) | Context word lists for Indian PAN and Aadhaar (a failing check next to these words still counts as an id) | `packages/ai-proxy/src/scan.ts` (`PAN_CONTEXT`, `AADHAAR_CONTEXT`) | MIT (below) |
| [jfrazelle/dotfiles](https://github.com/jfrazelle/dotfiles) `etc/docker/seccomp/chrome.json` | The widely used Docker seccomp profile for Chrome (allow list incl. user-namespace clone/unshare); one key added: `defaultErrnoRet: 38` (ENOSYS) so newer glibc falls back from `clone3` | `apps/browser-host/chrome.json` (docker-compose.yml `security_opt`) | MIT (see the block below; licence text from memory, not checked against the repo) |

## MIT License (microsoft/presidio)

```
MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License (@wanasapps/zoho-auth, @wanasapps/zoho-api)

```
MIT License

Copyright (c) 2026 Wanas Apps

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License (jfrazelle/dotfiles, `etc/docker/seccomp/chrome.json`)

```
MIT License

Copyright (c) TODO(owner): the exact copyright line of github.com/jfrazelle/dotfiles LICENSE (not fetched: no downloads without the owner's yes)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
