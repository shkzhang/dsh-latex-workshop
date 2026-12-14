# Third-Party Notices & Attributions

`dsh-latex-workshop` bundles or adapts data files, viewer assets, and open-source libraries from the following upstream projects. All copyrights and trademarks remain the property of their respective owners.

---

## 1. LaTeX-Workshop (`assets/data/*`, `assets/viewer/latexworkshop.css`)

- **Upstream**: [James-Yu/LaTeX-Workshop](https://github.com/James-Yu/LaTeX-Workshop)
- **License**: MIT License
- **Usage**: Command, environment, package, BibTeX/BibLaTeX, and math symbol completion metadata (`assets/data/*.json`, `assets/data/packages/*.json`), plus viewer stylesheet foundations.
- **Additional upstream data credits** (see [`assets/data/README.md`](assets/data/README.md)):
  - `unimathsymbols.json`: derived from `unimathsymbols.txt` © 2011 Günter Milde, distributed under the LaTeX Project Public License (LPPL-1.3c or later).
  - `assets/data/packages/*.json`: derived from [TeXstudio](https://github.com/texstudio-org/texstudio) `.cwl` completion metadata.

```text
MIT License

Copyright (c) 2016 James Yu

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

---

## 2. Mozilla PDF.js (`assets/pdfjs/*`, `assets/viewer/viewer.*`)

- **Upstream**: [mozilla/pdf.js](https://github.com/mozilla/pdf.js) (`v5.4.394`)
- **License**: Apache License 2.0
- **Usage**: Same-origin interactive PDF rendering, text selection layer, SyncTeX coordinate highlighting, CJK CMap/standard font support, and theme-adaptive preview.

```text
Copyright 2024 Mozilla Foundation

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

---

## 3. KaTeX (`assets/katex/*`)

- **Upstream**: [KaTeX/KaTeX](https://github.com/KaTeX/KaTeX) (`v0.16.47`)
- **License**: MIT License
- **Usage**: Fast client-side LaTeX math formula rendering inside bilingual translation popovers, HTML preview, and inline snippets.

```text
The MIT License (MIT)

Copyright (c) 2013-2020 Khan Academy and other contributors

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

---

## 4. ECDICT (`assets/data/ecdict-index.tsv.gz`)

- **Upstream**: [skywind3000/ECDICT](https://github.com/skywind3000/ECDICT)
- **License**: MIT License
- **Usage**: Bundled core frequency-ranked English–Chinese dictionary index (58,199 words with IPA phonetics, translations, definitions, corpus frequency ranks, and exam tags) and optional full extended dictionary download.

```text
MIT License

Copyright (c) 2017 skywind3000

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

---

## 5. Bundled Client UI Libraries

- **CodeMirror 6** (`@codemirror/*`, `@lezer/*`): MIT License — © Marijn Haverbeke and contributors.
- **Lucide React** (`lucide-react`): ISC License — © Lucide Contributors.
- **ws**: MIT License — © Einar Otto Stangvik and contributors.
