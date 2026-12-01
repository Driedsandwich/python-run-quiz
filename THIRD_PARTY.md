# Third-party software

## Browser distribution

| Files or component | Version | License and text |
| --- | --- | --- |
| Pyodide distribution in `vendor/pyodide/` (`pyodide.mjs`, `pyodide.asm.mjs`, `pyodide.asm.wasm`, `python_stdlib.zip`, `pyodide-lock.json`) | 314.0.8 | Mozilla Public License 2.0. The pinned npm archive declares MPL-2.0. A copy of the MPL-2.0 text is in `vendor/pyodide/LICENSE`. Corresponding source is available from the [Pyodide project](https://github.com/pyodide/pyodide). |
| CPython in `pyodide.asm.wasm` and `python_stdlib.zip` | 3.14.2 | Python Software Foundation License Version 2 and historical Python licenses. Text in `vendor/pyodide/LICENSE` under CPython. |
| macholib in `python_stdlib.zip` | 1.0, SVN r789 | MIT or PSF, as stated in `ctypes/macholib/README.ctypes` inside the ZIP. PSF text in `vendor/pyodide/LICENSE`. |
| Expat linked into `pyodide.asm.wasm` | 2.7.3 | MIT. Text in `vendor/pyodide/LICENSE` under Expat. |
| bzip2 linked into `pyodide.asm.wasm` | 1.0.6 | bzip2 BSD variant. Text in `vendor/pyodide/LICENSE` under bzip2. |
| zlib linked into `pyodide.asm.wasm` | 1.3.1 | zlib License. Text in `vendor/pyodide/LICENSE` under zlib. |
| SQLite linked into `pyodide.asm.wasm` | 3.39.0 | Public domain. Notice in `vendor/pyodide/LICENSE` under SQLite. |
| libmpdec linked into `pyodide.asm.wasm` | 2.5.1 | BSD 2-Clause. Text in `vendor/pyodide/LICENSE` under libmpdec. |
| libffi linked into `pyodide.asm.wasm` | Version unverified | MIT-style terms. The available CPython notice is in `vendor/pyodide/LICENSE` under libffi. The exact linked release is unverified. |
| liblzma linked into `pyodide.asm.wasm` | 5.2.2 | License text for this release is unverified. |
| Unicode data in CPython | 16.0.0 | License text for this data release is unverified. |
| Emscripten glue and system libraries in the Pyodide build | 5.0.3 toolchain | The Pyodide lockfile identifies the toolchain. The exact upstream notices for the generated glue and all linked components are unverified from the available distribution. |
| `assets/fonts/DejaVuSans.ttf`, `assets/fonts/DejaVuSans-Bold.ttf`, `assets/fonts/DejaVuSansMono.ttf` | 2.37 | DejaVu Fonts license, including Bitstream Vera and Arev terms. See `assets/fonts/LICENSE.txt` in the original repository. |

## CLI and test dependencies

`npm ci` installs these packages separately. They are used by the Node CLI or tests.

| Package | Version | License | License text after install |
| --- | --- | --- | --- |
| `@sparticuz/chromium` | 153.0.0 | MIT | `node_modules/@sparticuz/chromium/LICENSE` |
| `@types/emscripten` | 1.41.6 | MIT | `node_modules/@types/emscripten/LICENSE` |
| `b4a` | 1.9.0 | Apache-2.0 | `node_modules/b4a/LICENSE` |
| `bare-buffer` | 3.7.3 | Apache-2.0 | `node_modules/bare-buffer/LICENSE` |
| `bare-events` | 2.9.2 | Apache-2.0 | `node_modules/bare-events/LICENSE` |
| `bare-fs` | 4.8.5 | Apache-2.0 | `node_modules/bare-fs/LICENSE` |
| `bare-path` | 3.1.3 | Apache-2.0 | `node_modules/bare-path/LICENSE`, `node_modules/bare-path/NOTICE` |
| `bare-stream` | 2.13.4 | Apache-2.0 | `node_modules/bare-stream/LICENSE` |
| `bare-url` | 2.5.8 | Apache-2.0 | `node_modules/bare-url/LICENSE` |
| `end-of-stream` | 1.4.5 | MIT | `node_modules/end-of-stream/LICENSE` |
| `events-universal` | 1.0.1 | Apache-2.0 | `node_modules/events-universal/LICENSE` |
| `fast-fifo` | 1.3.2 | MIT | `node_modules/fast-fifo/LICENSE` |
| `once` | 1.4.0 | ISC | `node_modules/once/LICENSE` |
| `playwright` | 1.65.1 | Apache-2.0 | `node_modules/playwright/LICENSE`, `node_modules/playwright/NOTICE`, `node_modules/playwright/ThirdPartyNotices.txt` and bundled `*.js.LICENSE` files |
| `playwright-core` | 1.65.1 | Apache-2.0 | `node_modules/playwright-core/LICENSE`, `node_modules/playwright-core/NOTICE`, `node_modules/playwright-core/ThirdPartyNotices.txt` and bundled `*.js.LICENSE` files |
| `pump` | 3.0.4 | MIT | `node_modules/pump/LICENSE` |
| `pyodide` | 314.0.8 | MPL-2.0 | `vendor/pyodide/LICENSE` (MPL text) |
| `streamx` | 2.28.1 | MIT | `node_modules/streamx/LICENSE` |
| `tar-fs` | 3.1.3 | MIT | `node_modules/tar-fs/LICENSE` |
| `tar-stream` | 3.2.2 | MIT | `node_modules/tar-stream/LICENSE` |
| `teex` | 1.0.1 | MIT | `node_modules/teex/LICENSE` |
| `text-decoder` | 1.2.7 | Apache-2.0 | `node_modules/text-decoder/LICENSE` |
| `wrappy` | 1.0.2 | ISC | `node_modules/wrappy/LICENSE` |
| `ws` | 8.23.0 | MIT | `node_modules/ws/LICENSE` |

The `@sparticuz/chromium` install archives also contain the following test assets.

| Asset | Version | License and text |
| --- | --- | --- |
| `bin/chromium.br` (Chromium headless shell) | 153.0.8010.0 | Chromium BSD 3-Clause and bundled component terms. See the [Chromium source license](https://chromium.googlesource.com/chromium/src/+/refs/tags/153.0.8010.0/LICENSE). The complete notice set for this exact binary is unverified. |
| Open Sans regular, bold and italic in `bin/fonts.tar.br` | 3.003 | SIL Open Font License 1.1, identified in the font metadata. [License text](https://scripts.sil.org/OFL). |
| ANGLE and SwiftShader in `bin/swiftshader.tar.br` | Version unverified | The package README identifies the components. Licenses and notices for these test binaries are unverified. |
