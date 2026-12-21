# oOo 0.9.0-rc.38

Windows x64 本地候选版。README 中已有的线上发布链接仍指向此前的公开版本。

- 启动页采用双主题星空、金属三环与日出弧线，按照真实启动事件更新进度。跟随系统减少动态效果的设置，页面不可见时停止动画循环。
- 首次使用弹窗精简为用户协议和隐私条款。设置 → 关于保留使用说明与协议入口，移除致谢区块。随包署名和许可证文件保留。
- 沿用既有消息弹窗和连接设置，不更改用户数据。

## 回归检查

在已有构建环境中运行下面的命令。测试使用合成内容。

- node --test scripts/check-rebuild-splash.cjs
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
