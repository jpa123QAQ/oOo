# oOo 0.9.0-rc.37

Windows x64 本地候选版。README 中已有的线上发布链接仍指向此前的公开版本。

- 在设置 → 通知 → 弹窗风格切换液态玻璃、毛玻璃、晶体、珍珠、极光和墨色胶囊。独立保存，旧配置保持液态玻璃。
- 在预览下方切换流云、远山、霞光，用“试放通知”查看合成示例。方向键或 Home / End 选择样式。
- 全局毛玻璃关闭时文字使用实色衬底。墨色胶囊始终不透明。透明样式在不支持桌面背景的环境下使用备用底色。
- 适用 Windows 的应用自绘消息弹窗。操作系统管理的通知与其他对话框沿用原设计。

## 回归检查

在已有构建环境中运行下面的命令。测试使用合成内容。

- node --test scripts/check-rebuild-notification.cjs scripts/check-rebuild-glass-pointer.cjs
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
