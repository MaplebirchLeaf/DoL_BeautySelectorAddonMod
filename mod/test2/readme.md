# 类型 2A 范例

[boot.json](boot.json) 定义了 TypeB 和 TypeC 两套美化，并通过 `additionDir` 把它们的目录打包。

[TypeB/files.json](TypeB/files.json) 与 [TypeC/files.json](TypeC/files.json) 各自列出游戏的图片路径。打包时把素材放在列表文件旁。例如，TypeC 列表中的 `img/body/tan/under_upper/bikini/0.png` 对应 ZIP 内的 `TypeC/img/body/tan/under_upper/bikini/0.png`。

给目录补齐列表中的素材后即可打包。注册只会索引已有图片，实际显示时再按需读取。 [其余配置模式](../../README.md#配置模式)
