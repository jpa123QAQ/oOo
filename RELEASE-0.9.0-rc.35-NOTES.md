# oOo 0.9.0-rc.35

本地候选构建。README 中的公开发行链接仍指向 RC34。

- 长对话按时间顺序追加时复用消息索引，编辑、乱序等情况保留完整校验和排序。
- 会话列表按需复用旧行。恢复可见后只读核对未发送草稿，避免自动重发。
- 风格滑块实时预览，按需更新样式并合并存储写入。

node scripts/bench-refresh.cjs 使用合成记录检查长对话和会话列表的性能。
node --test scripts/check-refresh35.cjs 检查增量同步和消息去重。
node scripts/check-draft-preview.cjs 通过本机 Edge 与 playwright-core 运行组件测试，不连接真实微信。
