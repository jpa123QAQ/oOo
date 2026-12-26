# oOo 0.9.0-rc.41

Windows x64 本地候选版。README 中已有的线上发布链接仍指向此前的公开版本。

- 设置 → 通知 → 弹窗风格 → 灵动岛。可单独开关常驻灵动岛、音乐与歌词。移除工具区的三圆装饰。
- 空闲时显示时钟，可展开使用聊天、AI 助手、导出、计时和秒表。新消息临时接管显示，结束后回到常驻内容。
- 网易云音乐优先使用 Windows 媒体会话。当客户端仅提供标题时，使用网易云音乐窗口的曲名与歌手，不推测播放进度。其他音乐软件按系统实际提供的信息显示。
- 展开音乐卡片，点击「导入 LRC」选择有权使用的本地 .lrc 文件。支持时间轴跟随、时间偏移调整，无时间轴时支持自主跟词和逐句定位。导入记录仅保存在设备上，可解除关联。
- Windows 媒体组件源码在 native/island 目录，可在Windows 开发环境中从项目根目录运行 powershell -File .\native\island\Build.ps1 重新生成。打包时需将 resources/island/oOo.Media.exe 作为额外资源放在 resources/resources/island。

## 回归检查

在已有构建环境中运行下面的命令。测试使用合成内容。

- node --test scripts/check-rebuild-notification.cjs scripts/check-rebuild-session-performance.cjs scripts/check-rebuild-glass-pointer.cjs scripts/check-rebuild-optical-field.cjs scripts/check-rebuild-optical-parity.cjs
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
