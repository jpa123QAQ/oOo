<div align="center">

<img src="./docs/images/ooo-cover.png" alt="oOo · Personal Memory Studio" width="100%" />

# 对话不止于当下。

在 Windows 上浏览、检索和导出微信聊天记录。  
从一句话、一张照片，回到当时的那段对话。

**[下载 Windows 版](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.27/oOo-0.9.0-rc.27-Setup.exe)**　 · 　[访问官网](https://jpa123qaq.github.io/ooo-site/)　 · 　[使用指南](https://jpa123qaq.github.io/ooo-site/guide/)　 · 　[更新日志](https://jpa123qaq.github.io/ooo-site/changelog/)

<sub>WINDOWS x64　 /　 0.9.0-rc.27　 /　 星空版 · 候选版本</sub>

</div>

<br />

[![星空版深色首页，黑洞吸积盘与四个常用入口](./docs/images/ooo-starlight-rc27.png)](https://github.com/jpa123QAQ/oOo/releases/tag/v0.9.0-rc.27)

<p align="center"><sub>星空版　·　黑洞 / 仙女座星系 / 船底座星云　　<a href="https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.27/oOo-rc27-starlight.mp4">观看实机演示 ↗</a></sub></p>

## 从一条消息开始

| 找到那句话 | 看看那一年 | 带走你的记录 |
| :--- | :--- | :--- |
| 按关键词检索，回到原会话读前后文。按联系人和日期浏览本地图片与视频。 | 对照聊天频率和活跃时段，在年度报告中回顾过去的日常。 | 按会话选择导出范围和格式，跟踪任务进度，整理本地副本。 |

<table>
<tr><td width="50%"><img src="./docs/images/ooo-chat.png" alt="深色聊天档案" width="100%"></td><td width="50%"><img src="./docs/images/ooo-report.png" alt="素庭年度报告封面" width="100%"></td></tr>
<tr><td><strong>01　对话档案</strong>　 · 　按会话翻阅</td><td><strong>02　年度报告</strong>　 · 　按时间回顾</td></tr>
</table>

## 选择你的工作空间

在 **设置 → 外观 → 界面风格** 中切换 15 种界面，也可以单独设置 AI 助手的风格。深浅模式、玻璃开关和模糊强度可按阅读习惯调整。

<table>
<tr><td width="50%"><img src="./docs/images/ooo-still-light.png" alt="素庭浅色首页" width="100%"></td><td width="50%"><img src="./docs/images/ooo-still-dark.png" alt="素庭深色首页" width="100%"></td></tr>
<tr><td>素庭　 /　暖白</td><td>素庭　 /　石墨灰</td></tr>
<tr><td><img src="./docs/images/ooo-sunset-light.png" alt="落日浅色首页" width="100%"></td><td><img src="./docs/images/ooo-coast-light.png" alt="海盐浅色首页" width="100%"></td></tr>
<tr><td>落日　 /　杏桃暖光</td><td>海盐　 /　浅蓝潮汐</td></tr>
</table>

<details>
<summary><strong>展开查看任务选择、AI 助手与对话练习</strong></summary>

| 任务选择 | AI 助手 |
| :--- | :--- |
| ![空间任务选择](./docs/images/ooo-task-selection.png) | ![AI 助手](./docs/images/ooo-assistant.png) |
| **情感分析** | **AI 克隆** |
| ![情感分析](./docs/images/ooo-relationship.png) | ![模拟对话](./docs/images/ooo-ai-clone.png) |
| ![结合上下文的回复建议](./docs/images/ooo-relationship-advice.png) | ![小窗口的模拟对话](./docs/images/ooo-ai-clone-compact.png) |

</details>

<sub>截图使用合成账号和示例数据。部分截图来自早期版本，实际界面以安装版本为准。</sub>

## 获取 oOo

**[0.9.0-rc.27 · 星空版](https://github.com/jpa123QAQ/oOo/releases/tag/v0.9.0-rc.27)**　 /　 [安装与首次使用](https://jpa123qaq.github.io/ooo-site/guide/)

| 文件 | 用途 | 大小 |
| :--- | :--- | ---: |
| [Windows 安装包](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.27/oOo-0.9.0-rc.27-Setup.exe) | 首次安装或升级，可选择安装路径 | 371.7 MiB |
| [便携版](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.27/oOo-0.9.0-rc.27-Portable.zip) | 完整解压，在目录中运行 `oOo.exe` | 370.9 MiB |
| [源码快照](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.27/oOo-0.9.0-rc.27-source.zip) | 对应本次发布标签 | 58.4 MiB |

[SHA-256 校验文件](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.27/SHA256SUMS.txt)　·　[验收记录](https://github.com/jpa123QAQ/oOo/releases/download/v0.9.0-rc.27/TEST-REPORT.md)　·　[所有版本](https://github.com/jpa123QAQ/oOo/releases)

> 适用于 Windows 10 / 11 x64。此候选版未做数字签名，安装前请核对下载来源与文件校验值。

<details>
<summary>如何用 PowerShell 核验安装包？</summary>

在下载目录运行以下命令，将输出与上方校验文件中的同名条目逐位比对。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\oOo-0.9.0-rc.27-Setup.exe'
```

</details>

## 使用前请了解

- **聊天档案**　只处理你拥有或获准使用的记录。聊天浏览和本地统计在电脑上进行。图片、视频和历史消息的完整程度取决于本机已有数据。
- **微信发送**　兼容模式需要 Windows 中文文字识别组件。请先在微信主窗口打开目标会话，程序会在本机检查标题、输入框和发送按钮。仅支持能够核对的单行普通文字，最多 160 字。结果不确定时先查看微信，避免重复发送。
- **AI 与隐私**　启用模型功能可能将消息发送给你配置的服务。选择全部历史会涉及整段私聊，请先确认授权与服务商的数据政策。模拟对话和情感分析只供参考，无法代表真实人物或判断其心理状态。

## 开发与许可

按版本查阅 [RC27 源码](https://github.com/jpa123QAQ/oOo/tree/v0.9.0-rc.27)、[构建说明](https://github.com/jpa123QAQ/oOo/blob/v0.9.0-rc.27/REBUILD-NOTES.md) 和 [Windows 构建脚本](https://github.com/jpa123QAQ/oOo/blob/v0.9.0-rc.27/BUILD-REBUILD.ps1)。主分支与发行标签可能不同，复现特定版本请使用对应标签。

oOo 基于 [WeFlow](https://github.com/hicccc77/WeFlow) 二次开发。感谢上游作者与开源贡献者。项目保留 **CC BY-NC-SA 4.0** 许可，限非商业用途。详见 [LICENSE](./LICENSE)、[NOTICE](./NOTICE.md)、[第三方许可](https://github.com/jpa123QAQ/oOo/tree/v0.9.0-rc.27/resources/rebuild-licenses) 与 [天文素材署名](https://github.com/jpa123QAQ/oOo/blob/v0.9.0-rc.27/public/ASTRONOMY.txt)。

---

<p align="center"><sub>oOo 是独立第三方软件，与腾讯及微信官方不存在隶属或授权关系。请仅在合法授权范围内使用。</sub></p>
