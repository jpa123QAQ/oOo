# oOo 0.9.0-rc.44

Windows x64 本地候选版。

- 修改消息和新增纯文本消息共用与当前风格一致的日期时间选择器。支持直接输入、本地日历选取、键盘导航和精确到秒的时间编辑。
- 修改消息时可单独恢复本次打开时的原时间。取消会放弃本次编辑。
- 图片与视频、灵感信箱以及导出定时任务共用日期控件。定时任务继续按分钟配置。
- 调整文字、源码及字段模式的间距、对比度和键盘焦点。统一其他页面的浅色主按钮文字、部分表单控件和深色下拉选项。

## 验证

在安装依赖的 Windows 开发环境中，使用合成输入运行以下检查。界面测试使用本机 Microsoft Edge 和 playwright-core，可用 PLAYWRIGHT_CORE 指定模块路径。OOO_EDITOR_ARTIFACTS 可选，用于保存预览。

- node scripts/check-message-editor.cjs
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
- 打包测试开关 --rebuild-editor-test 配合已有的 --rebuild-theme-test --rebuild-headless-audit --rebuild-conversation-tools-test，仅限 WEFLOW_SYNTHETIC_TEST=1 和全新的隔离测试目录。
