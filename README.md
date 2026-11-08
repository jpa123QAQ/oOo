<div align="center">

<img src="./docs/images/ooo-cover.png" alt="oOo — Personal Memory Studio" width="100%" />

### 收藏日常，重读那些值得记住的片刻。

对话、影像、关系与回忆，放进一个属于自己的空间。

**Windows x64** · **15 种界面风格** · **明暗模式** · **0.9.0-rc.9 测试版**

[下载与版本记录](https://github.com/jpa123QAQ/oOo/releases) · [界面一览](#界面一览) · [功能与使用](#功能与使用) · [当前进展](#当前进展) · [署名与许可](#署名与许可)

</div>

---

## 界面一览

让工具融入自己的日常。oOo 提供多套独立首页构图，风格也延伸到聊天、年度报告与 AI 助手。

### 素庭 · 留白里的日常

暖白与银灰构成轻盈的底色，植物浮雕、细线与便笺卡片保留一点自然感。切换深色模式后，空间转为中性石墨灰。

<p align="center"><img src="./docs/images/ooo-still-light.png" alt="素庭：暖白与银灰的独立首页" width="100%" /></p>

<table>
  <tr>
    <td width="50%"><strong>落日 · 给一天留一点余温</strong><br />奶油白与杏桃暖光，宽幅日落构图与紧凑的时光入口。</td>
    <td width="50%"><strong>海盐 · 让思绪舒展</strong><br />浅蓝潮汐、白色留白，以及可切换任务的分栏工作台。</td>
  </tr>
  <tr>
    <td><img src="./docs/images/ooo-sunset-light.png" alt="落日风格首页" width="100%" /></td>
    <td><img src="./docs/images/ooo-coast-light.png" alt="海盐风格首页" width="100%" /></td>
  </tr>
</table>

<details>
<summary><strong>查看素庭深色模式</strong></summary>

<p><img src="./docs/images/ooo-still-dark.png" alt="素庭：石墨灰深色模式" width="100%" /></p>

</details>

风格在 **设置 → 外观 → 界面风格** 中切换。毛玻璃开关与强度可全局设置；AI 助手既可跟随软件，也可单独选择风格。

## 功能与使用

| 空间 | 可以做什么 |
| :--- | :--- |
| 对话档案 | 浏览本机记录，查找文字与相关内容，回看交流片刻。 |
| 光影收藏 | 整理图片与视频，按联系人和时间浏览本地媒体。 |
| 关系与分析 | 查看朋友圈入口、交流统计和活动足迹。 |
| 年度报告 | 将时间、交流和关系编排为对应风格的记忆报告。 |
| AI 助手 | 通过问题与建议整理想法；独立选择界面，切换保留草稿。 |
| 导出与整理 | 选择会话、格式和导出任务，管理自己的本地档案。 |

<table>
  <tr>
    <td width="50%"><strong>助手也可以有自己的样子</strong><br />与主界面分别选择风格，让工作区保持熟悉的节奏。</td>
    <td width="50%"><strong>从记录走向回顾</strong><br />报告封面、正文与选年页保持相应的视觉语言。</td>
  </tr>
  <tr>
    <td><img src="./docs/images/ooo-assistant.png" alt="可独立换肤的 AI 助手" width="100%" /></td>
    <td><img src="./docs/images/ooo-report.png" alt="素庭风格的历史报告封面" width="100%" /></td>
  </tr>
</table>

> 以上截图均使用合成测试账号与测试数据，不含真实聊天。各功能的可用性取决于微信版本、本机数据、连接状态与相关配置。

### 开始使用

1. 从本仓库的 **Releases** 下载 Windows x64 安装包。
2. 安装并打开 oOo，根据引导配置本机数据连接。
3. 在外观设置中选择风格，再进入需要使用的模块。

聊天数据与本地分析默认在这台电脑处理。AI 功能需自行配置模型服务；使用前确认发送给服务的文本和数据范围。

### 开发源码与构建

完整开发源码已归档于本仓库，可直接克隆查看。Releases 中独立提供的 **`oOo-0.9.0-rc.8-source.zip`** 保留了该版本构建时的源码、随附组件、测试夹具与许可证快照。

开发与打包入口见 [REBUILD-NOTES.md](./REBUILD-NOTES.md) 和 [BUILD-REBUILD.ps1](./BUILD-REBUILD.ps1)。原生组件的准备方式与平台支持以源码说明和组件清单为准。

此私有归档仓库未启用自动构建和发布。上游工作流已归档至 `docs/upstream-workflows/`，供后续复核；上传代码或保存版本草稿不会启动这些流程。

## 当前进展

本版本为维护测试版。0.9.0-rc.9 已删除赞助入口、赞助页面与收款二维码，旧地址会自动回到首页。界面完成度与真实业务验收分别记录。

| 已完成的检查 | 范围 |
| :--- | :--- |
| 278 项源码检查 | 前后端类型检查、生产构建与相关组件检查通过。 |
| 60 个侧栏布局场景 | 15 套风格的明暗模式、桌面与小窗口，包含菜单收起和展开。 |
| 导航与弹窗检查 | 旧地址回到首页，底部操作入口保留，更新弹窗安全检查通过。 |
| 5000 条合成会话 | 列表按可见范围渲染，滚动、搜索和键盘选择通过。 |
| 安装后复验 | 5 个核心文件核对，16 项本地模块测试通过。 |

这些检查采用隔离的合成账号与测试库，不代表全部真实业务流程已验收。上一版本的 45 个首页、132 个页面视觉和 30 个通知外观场景保留在历史检查记录中。

<details open>
<summary><strong>使用前需要了解的限制</strong></summary>

- **微信 4.1.15.56 的严格后台发送尚未修复**，文字可能只进入微信草稿。结果未知时请先在微信核对，避免重复发送。
- 完整公众号历史、远程加密媒体与真实联网 AI 等现场流程仍待验收。
- 快照后端的完整数据库备份/恢复及当前群成员名单尚未接通。
- Windows 安装包未签名，未进行干净 Windows 虚拟机验收。

</details>

详细变更、下载附件与 SHA-256 校验值见 [版本记录](https://github.com/jpa123QAQ/oOo/releases)。

## 署名与许可

oOo 基于 [WeFlow](https://github.com/hicccc77/WeFlow) 二次开发。感谢上游作者与所有相关开源项目的贡献。

保留上游署名与 **CC BY-NC-SA 4.0** 许可证，供非商业用途使用。第三方组件继续适用各自许可证，详见 [LICENSE](./LICENSE)、[NOTICE.md](./NOTICE.md)，以及完整源码中的 `resources/rebuild-licenses/`。

---

<p align="center"><sub>oOo · Personal Memory Studio<br />留一点空间，给自己的生活。</sub></p>
