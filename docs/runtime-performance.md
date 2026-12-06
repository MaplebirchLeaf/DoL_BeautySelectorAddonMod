# 图包缓存与构建

BSA 按模组名、包哈希、美化分类和路径找缓存。请求同一张图时共用一次读取，缺失时才解压并尝试写入 IndexedDB。首选图包读不到时试下一套。WASM 或图片缓存不可用时，仍可从离线包读取。

设备报告的内存不超过 4 GiB 或未知时，data URL 缓存用 8 MiB，否则用 32 MiB。内存不超过 4 GiB 或 CPU 不超过四线程时并发为二，其余为六。这个预算管 BSA 保留的字符串。

从本仓库根目录运行。先构建 ModLoader 和 ModSubUiAngularJs 的类型声明及 ModLoader 打包工具。

```sh
corepack yarn install --immutable
corepack yarn run check
bun run test
corepack yarn run build:ts
corepack yarn run build:webpack
node ../../dist-insertTools/packModZip.js boot.json
```

Webpack 会嵌入 `src/ImageInflate.wasm`。改动解压器后再重编。 [Rust 源码](../wasm/image-inflate/src/lib.rs)

```sh
rustup target add wasm32-unknown-unknown
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path wasm/image-inflate/Cargo.toml
cp .cache/image-inflate/wasm32-unknown-unknown/release/image_inflate.wasm src/ImageInflate.wasm
```

`bun run benchmark:images` 对照 Git 历史中的缓存操作次数。 [整合包启动实测](https://github.com/MaplebirchLeaf/DoL-Thalia/blob/main/docs/runtime-verification.md)
