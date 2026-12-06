# BeautySelectorAddon

让 ModLoader 按玩家选择的优先顺序使用多个美化图包。注册时只建立路径索引，请求图片时再从游戏包解压，已缓存的图片从 IndexedDB 读取。解压后的 DoL-Thalia ZIP 可以离线打开。加载顺序、内存预算和构建方法见[运行时说明](docs/runtime-performance.md)。

BeautySelectorAddon resolves replacement images from enabled packs in priority order. It indexes image paths at startup and decodes each image on demand. Cached images come from IndexedDB. The extracted DoL-Thalia game ZIP works offline. See the [runtime guide](docs/runtime-performance.md) for the cache, build steps, and tests.

## 配置模式

在 `boot.json` 的 `addonPlugin` 中，将 `modName` 和 `addonName` 都设为 `BeautySelectorAddon`。用 `params` 选择模式。

| 模式 | `params` | 图片来源 |
| --- | --- | --- |
| 0 | 可选的 `type` | 读取模组根配置的 `imgFileList`，适用于迁移旧式美化。此模式由 BSA 接管图片加载。 |
| 1 | `type` 和 `imgFileList` | 列出与游戏原始图片路径一致的 ZIP 成员。 |
| 2A | `types` 中的 `type` 和 `imgFileListFile` | 列表中的路径相对于列表文件所在目录，也用作游戏图片的匹配路径。 |
| 2B | `types` 中的 `type` 和 `imgDir` | 扫描目录中的图片，去掉目录前缀后得到游戏图片的匹配路径。 |

迁移模式 0 的旧模组时，移除对应的 ImageLoaderHook 依赖，由 BSA 接管图片加载。模式 2 的各项可混用 2A 与 2B，每项使用一种来源和唯一的 `type`。模式 1 和 2 的图片及列表文件可通过 `additionBinaryFile` 或 `additionDir` 打包。

## Configuration

Set `modName` and `addonName` to `BeautySelectorAddon`. Mode 0 uses the top-level `imgFileList` for legacy packs and takes over from ImageLoaderHook. Mode 1 puts `type` and `imgFileList` in `params`. Mode 2 puts its entries in `params.types`. Each entry uses either a list relative to the list file (2A) or a directory whose prefix is removed from the lookup paths (2B). Include the files with `additionBinaryFile` or `additionDir`.

## 配置示例

以下片段展示美化包所需的字段。完整的 `boot.json` 还需要填写模组名和版本。 [类型 2A 范例](mod/test2/readme.md)

### 类型 0

```json5
{
  "imgFileList": [
    "img/aaa.png",
    "img/bbb.png"
  ],
  "addonPlugin": [
    {
      "modName": "BeautySelectorAddon",
      "addonName": "BeautySelectorAddon",
      "modVersion": "^2.0.0",
      "params": {
        "type": "ACustomBeautyType",
        // "imgFileList": [],   // <======= this not exist
      }
    }
  ],
  "dependenceInfo": [
    {
      "modName": "BeautySelectorAddon",
      "version": "^2.0.0"
    }
    //  在type0模式下，不能使用 ImageLoaderHook
    //    {
    //      "modName": "ModLoader DoL ImageLoaderHook",
    //      "version": "^2.3.0"
    //    }
  ]
}
```

```
root--+
      |-boot.json
      |-img---+
              |-aaa.png
              |-bbb.png
```

### 类型 1

```json5
{
  "imgFileList": [
    // 下面出现了的图片不要放这里，这里的图片给 ImageLoaderHook 使用
    // dont place here if the image file is placed in follow, this place are used by ImageLoaderHook
  ],
  "additionBinaryFile": [
    "img/aaa.png",
    "img/bbb.png"
  ],
  "addonPlugin": [
    {
      "modName": "BeautySelectorAddon",
      "addonName": "BeautySelectorAddon",
      "modVersion": "^2.0.0",
      "params": {
        "type": "ACustomBeautyType",
        "imgFileList": [
          "img/aaa.png",
          "img/bbb.png"
        ],
      }
    }
  ],
  "dependenceInfo": [
    {
      "modName": "BeautySelectorAddon",
      "version": "^2.0.0"
    }
  ]
}
```

```
root--+
      |-boot.json
      |-img---+
              |-aaa.png
              |-bbb.png
```

### 类型 2

同一份配置可以列出多个类型。A 使用图片列表，B 使用图片目录。

```json5
{
  "imgFileList": [
    // 下面出现了的图片不要放这里，这里的图片给 ImageLoaderHook 使用
    // don't place here if the image file is placed in follow, this place are used by ImageLoaderHook
  ],
  "additionBinaryFile": [
    // 可以使用 additionBinaryFile 列出所有文件
    "typeA/imgFileListFileA.json",
    "typeA/img/aaa.png",
    "typeA/img/bbb.png",
    "typeB/imgFileListFileB.json",
    "typeB/img/aaa.png",
    "typeB/img/bbb.png",
  ],
  "additionDir": [
    // 也可以使用 additionDir 包含指定的整个目录下所有文件
    "typeA",
    "typeB",
    
    "typeC"
  ],
  "addonPlugin": [
    {
      "modName": "BeautySelectorAddon",
      "addonName": "BeautySelectorAddon",
      "modVersion": "^2.0.0",
      "params": {
        "types": [
          // type2A
          {
            "type": "TypeA",
            "imgFileListFile": "typeA/imgFileListFileA.json",
          },
          {
            "type": "TypeB",
            "imgFileListFile": "typeB/imgFileListFileB.json",
          },
          // type2B
          // 特别地，提供一种不需要编写 imgFileListFile.json 的方式
          // 使用 `imgDir` 而不是 `imgFileListFile` 来指定图片根目录，这样会自动扫描目录下的所有文件并索引为图片
          // 请注意，在这种情况下，这个目录下的所有文件都会被打包到zip中，并在浏览器请求时读取并加载其中的任何文件到内存，所以请不要放不属于图片的文件，或不需要使用的文件
          {
            "type": "TypeC",
            "imgDir": "typeC/path/to/dir",
          }
          // 请注意， `imgFileListFile` 与 `imgDir` 二选一， 不能同时存在
        ]
      }
    }
  ],
  "dependenceInfo": [
    {
      "modName": "BeautySelectorAddon",
      "version": "^2.0.0"
    }
  ]
}
```

imgFileListFile.json :

```json5
[  
  // 相对路径，相对于此文件所在目录的路径
  // relative path , relative to this file's directory
  "img/aaa.png",
  "img/bbb.png",
  // ... 和游戏原始图片路径一样的路径
]
```

```
root---+
       |-boot.json
       |
       |-typeA---+
       |         |-imgFileListFileA.json 
       |         |-img---+
       |                 |-aaa.png
       |                 |-bbb.png
       |
       |
       |-typeB---+
       |         |-imgFileListFileB.json 
       |         |-img---+
       |                 |-aaa.png
       |                 |-bbb.png
       |-typeC---+
       |         |-path-+
       |                |-to-+
       |                     |-dir-+
       |                           |-aaa.png
       |                           |-bbb.png
       |                           |-ccc.png
       |

```
