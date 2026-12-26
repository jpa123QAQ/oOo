# oOo 0.9.0-rc.42

Windows x64 本地候选版。README 中已有的线上发布链接仍指向此前的公开版本。

- 修复 Windows 微信未提供独立输入控件时无法只读预连接的问题。仅在明确操作后选择会话，提交前重新检查当前窗口、完整标题、草稿与发送按钮，结果不明时不自动重发。
- 收件人核对优先读取当前备注与昵称，兼容多种联系人字段。同名时停止操作。
- 改进短句、数字、标点、草稿延迟绘制和连续相同气泡的核验。画面兼容模式支持最多 160 个普通单行字符，仍受客户端布局、字体和系统 OCR 支持限制。微信本地回显不代表对方已收取。
- 本地歌词可拖动定位，消息打断后同一首歌延续手动跟词。去除无鼠标移动时误收起的处理。
- 设置 → 通知 → 弹窗风格 → 灵动岛。可单独开关常驻灵动岛、音乐与歌词。移除工具区的三圆装饰。
- 空闲时显示时钟，可展开使用聊天、AI 助手、导出、计时和秒表。新消息临时接管显示，结束后回到常驻内容。
- 网易云音乐优先使用 Windows 媒体会话。当客户端仅提供标题时，使用网易云音乐窗口的曲名与歌手，不推测播放进度。其他音乐软件按系统实际提供的信息显示。
- 展开音乐卡片，点击「导入 LRC」选择有权使用的本地 .lrc 文件。支持时间轴跟随、时间偏移调整，无时间轴时支持自主跟词和逐句定位。导入记录仅保存在设备上，可解除关联。
- Windows 媒体组件源码在 native/island 目录，可在 Windows 开发环境中从项目根目录运行 powershell -File .\native\island\Build.ps1 重新生成。打包时需将 resources/island/oOo.Media.exe 作为额外资源放在 resources/resources/island。

## 回归检查

在已有构建环境中运行下面的命令。测试使用合成内容。

- node --test scripts/check-rebuild-sender.cjs scripts/check-rebuild-sender-pipe.cjs scripts/check-delivery-path.cjs
- python -m unittest discover -s resources/wechat-sender -p test_sender.py
- python -m unittest discover -s resources/wechat-sender -p test_visual_composer.py
- python scripts/check-wechat-canvas-window.py （需 PyQt5 与发送组件依赖）

- node --test scripts/check-rebuild-notification.cjs scripts/check-rebuild-session-performance.cjs scripts/check-rebuild-glass-pointer.cjs scripts/check-rebuild-optical-field.cjs scripts/check-rebuild-optical-parity.cjs
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
