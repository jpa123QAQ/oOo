# oOo 0.9.0-rc.43

Windows x64 本地候选版。公开下载地址以官网为准。

- 在聊天页切换会话时分别保留文字草稿。离开聊天页、切换账号或退出时清除。附件须重新选择。若提交结果不明，请先在微信核对，应用不会自动重复发送。
- 保护暂时不可读或格式不兼容的 AI 模拟存档，提示保存失败。切换模型后需要重新确认授权。
- 改进长时间运行及系统唤醒后的灵动岛音乐恢复，歌词导入错误不再一直遮挡旧歌词。修复显示器变化后通知背景未释放。
- 防止切换自定义主题时旧图片导入结果写入新主题。隐藏未编辑的初始占位卡。

- 年度报告与双人报告导出时锁定页码，避免切页或重复提交。检查完整页数及图片，失败时回收本次创建的不完整文件。

- 双人报告完善封面粒子、空样本提示、键盘翻页与减少动画适配。报告导出不包含操作按钮。

- 我的足迹首次打开先显示加载状态。刷新今天的记录时同步更新截止时间。

## 验证

在现有构建环境执行以下检查。测试使用合成输入。

- node --test scripts/check-continuity.cjs scripts/check-rebuild-composer.cjs scripts/check-rebuild-session-performance.cjs
- node scripts/check-module-wallpapers.cjs
- node scripts/check-custom-studio.cjs
- node scripts/check-draft-preview.cjs
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
