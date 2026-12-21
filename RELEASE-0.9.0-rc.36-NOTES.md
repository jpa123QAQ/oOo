# oOo 0.9.0-rc.36

Windows x64 本地候选版。README 中已有的线上发布链接仍指向此前的公开版本。

- 通知和玻璃组件按指针位置计算边缘反射，保留贴图。处理显卡回退、首帧和关闭时的资源释放。
- 修复窄窗口中设置页被标题栏遮挡、导出操作越界、侧栏内容挤压及多个图标按钮缺少名称。
- 复用同一次文字发送操作中已核对且未变的图块，保留收件人、草稿、回显校验。失败或不确定时不自动提交。
- 更新独立快照的本地语音读取、会话定位和统计缓存处理。

- 多库分页仅读取本页正文，按库批量获取群聊发送者。会话切换直接展示可用消息，避免空结果重复读取，异步预览不能覆盖新消息。

- 玻璃通知使用透明中心、弧形折射和局部聚光，亮暗背景分别计算最低必要底色。桌面通知和界面预览共用透镜参数。
- 日常增量消息可在一次读取中取完时，不再复制整个分库。长历史和导出仍使用独立视图。

## 回归检查

在已有构建环境中运行以下命令。发送计时使用合成图像和本机系统 OCR，不会向微信发送内容。

- node scripts/bench-chat-reads.cjs （内存中的模拟聊天记录）。
- node --test scripts/check-delivery-path.cjs scripts/check-rebuild-glass-pointer.cjs
- python -m unittest discover -s resources/wechat-sender -p "test_*.py"
- 设置 PYTHONPATH 包含 resources/wechat-sender 和测试依赖，运行 python scripts/bench-wechat-canvas.py。
