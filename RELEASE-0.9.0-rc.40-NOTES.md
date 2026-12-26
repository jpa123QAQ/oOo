# oOo 0.9.0-rc.40

Windows x64 本地候选版。README 中已有的线上发布链接仍指向此前的公开版本。

- 设置 → 通知 → 弹窗风格 → 灵动岛。悬停或轻点展开，向上轻扫收起。两条不同会话通知重叠时，可点小岛或横向轻扫切换。仅在通知期间显示，原有六种风格及普通弹窗位置保留。
- 聊天列表在数据变更时分组排序，连续输入只过滤；修复仅折叠、免打扰或发送者变化时状态未同步的问题。
- 合并通知设置读取，处理连发通知超时恢复和窗口隐藏后的背景释放。灵动岛不需要玻璃背景采样。

## 回归检查

在已有构建环境中运行下面的命令。测试使用合成内容。

- node --test scripts/check-rebuild-notification.cjs scripts/check-rebuild-session-performance.cjs scripts/check-rebuild-glass-pointer.cjs scripts/check-rebuild-optical-field.cjs scripts/check-rebuild-optical-parity.cjs
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
