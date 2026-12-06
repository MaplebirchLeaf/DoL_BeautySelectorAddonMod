# 运行时与构建 / Runtime and development

## 图包加载与缓存

1. 注册时读取 ZIP 的文件路径或模组的图片列表。
2. 请求图片时，先检查内存中的 data URL，再按模组名、包内容哈希、美化分类和路径查找 IndexedDB 中的 Blob。
3. 缓存缺失时从随游戏加载的压缩包解压。图片可立即显示，同时尝试把 Blob 写入 IndexedDB。旧版已保存的 Blob 继续可用。

同图的并发请求共用一次读取和转换。浏览器报告的内存不超过 4 GiB 时，data URL 缓存上限为 8 MiB，其余为 32 MiB。内存未知时按 4 GiB 处理。内存不超过 4 GiB 或 CPU 线程数不超过四时，并发上限为二，其余为六。这是插件保留的字符串预算，按 UTF-16 计入缓存键和 URL；浏览器解码后的图片与 DOM 持有的 URL 另占内存。

符合大小限制的 JSZip DEFLATE 条目用 WASM 解压并校验字节数和 CRC32。输入和输出区合计约 512 KiB，在第一张符合条件的未缓存图片被请求时分配。其他条目使用压缩包读取器；浏览器限制 WASM 或图片库时，仍能从随游戏提供的压缩包读图。

图片路径变化、直接设置 data/blob URL 或清除属性时，以最新的写入为准。首选图包缺图或暂时不可读时，继续尝试下一启用图包。清理旧包时扫描 IndexedDB 的分组索引键，也覆盖缺少元数据的部分导入。

## Pack loading and cache

Registration indexes paths. Each request checks the data URL cache, then retrieves the Blob from IndexedDB using the mod name, archive hash, pack type, and path. A cache miss decodes the image from the bundled archive and attempts to store the Blob. Existing cached Blobs are reused.

Concurrent requests for the same path share one lookup and conversion. The plugin retains up to 8 MiB of UTF-16 cache keys and data URLs on devices reporting at most 4 GiB of memory or no memory estimate, and up to 32 MiB on others. It runs at most two requests at a time on devices reporting at most 4 GiB of memory or four CPU threads, and six on others. Browser-decoded images and DOM-held URLs use additional memory.

Eligible JSZip DEFLATE entries use WASM with output length and CRC32 checks. The shared input and output buffers total about 512 KiB and are allocated on the first eligible cache miss. The archive reader also supports other entries and environments that restrict WASM or image storage. Latest image writes take precedence, unavailable images fall back to the next enabled pack, and cleanup uses index keys for both complete and interrupted imports.

## 构建与检查 / Build and checks

先构建 ModLoader 的类型声明、打包工具和 ModSubUiAngularJs 的类型声明，再从本仓库根目录执行以下命令。Build those prerequisites in the parent ModLoader checkout before running these commands here.

```sh
corepack yarn install --immutable
corepack yarn run check
bun run test
corepack yarn run build:ts
corepack yarn run build:webpack
node ../../dist-insertTools/packModZip.js boot.json
```

Webpack 内嵌已提交的 `src/ImageInflate.wasm`，因此正常构建直接使用该文件。修改 `wasm/image-inflate/` 的 Rust 源码后，重新生成 WASM 再打包。Webpack embeds the checked-in binary. Run Cargo when regenerating it from the Rust source.

```sh
rustup target add wasm32-unknown-unknown
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path wasm/image-inflate/Cargo.toml
cp .cache/image-inflate/wasm32-unknown-unknown/release/image_inflate.wasm src/ImageInflate.wasm
```

Webpack 默认输出压缩后的生产包。开发监听可用 `corepack yarn run webpack:w`。Production builds are minified. The watch command uses development mode and external source maps.

## 性能回归 / Performance checks

测试覆盖并发请求合并、已保存图片重用、存储不可用时的离线读取，以及改包和卸载后的缓存清理。测试使用 Bun 和开发依赖 `fake-indexeddb`。The suite checks request coalescing, persistent hits, offline archive reads without image storage, and cleanup after pack updates or removal.

```sh
bun run benchmark:images
bun run benchmark:images d1fb748
```

对照命令使用指定 Git 提交和当前代码，在同一组 fake IndexedDB 数据上统计读取与转换次数。浅克隆需先取到作为基线的提交。真实整合包的正常与限速启动数据、离线测试条件见 [DoL-Thalia 验证记录](https://github.com/MaplebirchLeaf/DoL-Thalia/blob/main/docs/runtime-verification.md)。The fixture benchmark compares storage operations. The linked DoL-Thalia report covers actual browser startup, offline playback checks, and the mobile emulation setup.
