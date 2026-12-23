# oOo 0.9.0-rc.39

Windows x64 本地候选版。README 中已有的线上发布链接仍指向此前的公开版本。

- 设置 → 通知 → 弹窗风格，新增「流光」预览背景。液态玻璃采用连续弧面，晶体采用分段斜切面和局部棱彩。
- 预览与 WebGL 共享折射图，Windows 原生玻璃保留系统合成路径，配合相同的边缘光影和材质参数。原生面板的折射形状受接口限制。
- 重用现有背景明暗统计为文字补充局部对比度。静止时无需重绘折射图。
- 包含已有的消息发送组件响应优化。没有变更数据授权。

## 回归检查

在已有构建环境中运行下面的命令。测试使用合成内容。

- node --test scripts/check-rebuild-glass-pointer.cjs scripts/check-rebuild-optical-field.cjs scripts/check-rebuild-optical-parity.cjs
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
- node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
