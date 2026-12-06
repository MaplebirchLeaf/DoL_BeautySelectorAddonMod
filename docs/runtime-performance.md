# Runtime and development

BSA stores image blobs in IndexedDB and reads them when an image is requested. Repeated requests for the same image share one read and conversion. The in-memory data URL cache uses an 8 MiB budget on devices reporting at most 4 GiB memory (including an unknown-memory fallback), and 32 MiB otherwise. Reads and conversions run at most two at once on devices reporting at most 4 GiB memory or four CPU threads, and six otherwise. The byte budget conservatively counts UTF-16 strings, including cache keys; it does not include browser-decoded images or DOM-held URLs.

Latest `src` writes win, including direct data/blob URLs and attribute removal. A missing preferred image falls through to the next enabled pack; transient read errors remain retryable. Reapplying an original image path resolves the current pack order. Image buffers and request state remain inside BSA instances.

Startup cleanup uses unique index keys instead of loading every cached image record. It also visits incomplete image groups without metadata, so interrupted imports remain discoverable for retry, upgrades and uninstall cleanup. No database reset is required.

BSA 按需读取 IndexedDB 图片，并合并同一图片的并发请求。低内存设备使用 8 MiB 字符串缓存，其他设备使用 32 MiB；图片读取与转换并发为 2 或 6。预算不包含浏览器解码图片及 DOM 持有的 URL。新路径、直接 data/blob URL 和删除属性均可取消旧结果；首选图片不可用时继续尝试下一图包，暂时读取失败可以重试。启动清理只扫描图片分组的索引键，保留中断导入的恢复与清理能力。

注册美化图包时只登记图片路径。首屏和游戏后续画面按实际请求读取 IndexedDB，未缓存的图片从随游戏加载的压缩包解压并尝试写入 IndexedDB。包名、内容哈希、分类和图片路径共同标识缓存，已有 Blob 可直接复用。图包可离线使用，图片缓存不可用时仍可从原压缩包解压。

符合大小限制的 ZIP 条目使用 WASM 解压并检查长度和 CRC32，共用约 512 KiB 的输入和输出区。WASM 实例在第一张符合条件的未缓存图片被请求时初始化。其他条目和无法运行 WASM 的环境继续使用 ZIP 读取器。

## Checks and builds

Run from this submodule, with ModLoader's declaration and pack tools already built:

```sh
corepack yarn install --immutable
corepack yarn run check
bun run test
corepack yarn run build:ts
corepack yarn run build:webpack
node ../../dist-insertTools/packModZip.js boot.json
```

Webpack defaults to a minified production bundle without source maps. `corepack yarn run webpack:w` selects development mode and external source maps. Type declarations are still emitted during the build. Tests use Bun; `fake-indexeddb` is a development dependency and is not shipped in the mod.

Rust 源码位于 `wasm/image-inflate/`。Webpack 将预编译的 `src/ImageInflate.wasm` 内嵌到插件，解压后双击 HTML 也能使用。修改 Rust 源码后，在本仓库根目录更新 WASM 文件再构建插件。

```sh
rustup target add wasm32-unknown-unknown
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path wasm/image-inflate/Cargo.toml
cp .cache/image-inflate/wasm32-unknown-unknown/release/image_inflate.wasm src/ImageInflate.wasm
```

## Reproducible comparison

```sh
bun run benchmark:images
# Compare a different historical implementation:
bun run benchmark:images d1fb748
```

The comparison loads historical `ModImageStore.ts` directly from Git, runs both versions against the same fake IndexedDB fixtures and removes its temporary source file. It counts storage/conversion operations, not game frame rate or physical-device latency.

Measured against `d1fb748`, with 200 cached images and 100 simultaneous requests for one image:

| Measurement | Before | After |
| --- | ---: | ---: |
| IndexedDB image reads | 100 | 1 |
| Blob-to-data-URL conversions | 100 | 1 |
| Image records returned by warm cleanup value cursors | 300 | 0 |
| Runtime JavaScript bundle bytes | 1,963,137 | 99,157 |

Warm cleanup here means one unchanged-mod cleanup followed by one unchanged installed-mod cleanup. It still reads group index keys. The bundle comparison uses the previous default development build versus the new default production build, with only the Lodash functions used by BSA imported. These numbers are fixture/build measurements; phone and desktop responsiveness still require browser/device profiling.

## 2.100.1

- Fixed stale asynchronous image results, missing-image fallback and retry after transient read failures.
- Added coalesced reads, bounded image caching and key-only cache cleanup.
- Preserved current pack selection when an original image path is reused.
- Reduced the production bundle and removed unused build dependencies.
