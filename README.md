# BeautySelectorAddon

让美化包按玩家设置的顺序替换游戏图片。启动时登记路径，画面用到图片才解压。 [图包缓存与构建](docs/runtime-performance.md)

BeautySelectorAddon selects replacement images by pack order and decodes them on demand.

## 图包配置

在 `boot.json` 的 `addonPlugin` 中，将 `modName` 和 `addonName` 都设为 `BeautySelectorAddon`。

| 模式 | `params` | 图片路径 |
| --- | --- | --- |
| 0 | 可选 `type` | 使用根配置的 `imgFileList`，供旧式美化迁移。 |
| 1 | `type` 与 `imgFileList` | ZIP 内路径和游戏路径相同。 |
| 2A | `types` 中的 `type` 与 `imgFileListFile` | 列表里的路径相对于列表文件。 |
| 2B | `types` 中的 `type` 与 `imgDir` | 去掉目录前缀后即为游戏路径。 |

迁移模式 0 时由 BSA 接手 ImageLoaderHook。模式 2 可以混用列表和目录，每项的 `type` 唯一。用 `additionBinaryFile` 或 `additionDir` 把文件放进包里。 [2A 示例](mod/test2/readme.md)

例如，ZIP 里的 `goose/img/coat.png` 替换游戏里的 `img/coat.png`。以下是与美化有关的 `boot.json` 字段。

```json
{
  "additionDir": ["goose"],
  "addonPlugin": [
    {
      "modName": "BeautySelectorAddon",
      "addonName": "BeautySelectorAddon",
      "modVersion": "^2.0.0",
      "params": {
        "types": [{ "type": "Goose", "imgDir": "goose" }]
      }
    }
  ],
  "dependenceInfo": [{ "modName": "BeautySelectorAddon", "version": "^2.0.0" }]
}
```
