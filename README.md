<div align="center">

<img src="./docs/images/ooo-cover.png" alt="oOo — Personal Memory Studio" width="100%" />

### 收藏日常，重读那些值得记住的片刻。

对话、影像、关系与回忆，放进一个属于自己的空间。

**Windows x64** · **15 种界面风格** · **明暗模式** · **[0.9.0-rc.15](./RELEASE-0.9.0-rc.15-NOTES.md)**

[下载与版本记录](../../releases) · [界面一览](#界面一览) · [功能与使用](#功能与使用) · [署名与许可](#署名与许可)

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
| 情感分析 | 在全部历史至最近一周的范围内观察交流节奏。 |
| AI 克隆 | 从本机完整私聊提取好友的表达样本。 |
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

### 从交流记录开始

<table>
  <tr><td width="50%"><strong>情感分析</strong><br />查看互动节奏，再决定下一句怎么说。</td>
      <td width="50%"><strong>AI 克隆</strong><br />参考表达习惯，在独立页面练习对话。</td></tr>
  <tr><td><img src="./docs/images/ooo-relationship.png" alt="情感分析界面" width="100%" /></td>
      <td><img src="./docs/images/ooo-ai-clone.png" alt="AI 克隆模拟对话界面" width="100%" /></td></tr>
</table>

<details>
<summary><strong>查看更多实机界面</strong></summary>

| 默认首页 | AI 助手 |
| :---: | :---: |
| <img src="./docs/images/ooo-home-default.png" alt="排版微调后的默认首页" width="480" /> | <img src="./docs/images/ooo-assistant-default.png" alt="默认 AI 助手界面" width="480" /> |


| 模块 | 界面 |
| :--- | :--- |
| 回复建议 | <img src="./docs/images/ooo-relationship-advice.png" alt="情感分析的上下文回复建议" width="660" /> |
| 小窗口对话 | <img src="./docs/images/ooo-ai-clone-compact.png" alt="紧凑窗口的 AI 克隆对话" width="660" /> |
| 空间任务 | <img src="./docs/images/ooo-task-selection.png" alt="空间任务选择界面" width="660" /> |
| 聊天档案 | <img src="./docs/images/ooo-chat.png" alt="深色聊天档案界面" width="660" /> |

</details>

### 开始使用

1. 从本仓库的 **Releases** 下载 Windows x64 安装包。
2. 安装并打开 oOo，根据引导配置本机数据连接。
3. 在外观设置中选择风格，再进入需要使用的模块。

聊天数据与本地分析默认在这台电脑处理。AI 功能需自行配置模型服务；使用前确认发送给服务的文本和数据范围。

### 开发源码与构建

完整开发源码已归档于本仓库，可直接克隆查看。Releases 中独立提供的 **`oOo-0.9.0-rc.15-source.zip`** 保留了该版本构建时的源码、随附组件、测试夹具与许可证快照。

开发与打包入口见 [REBUILD-NOTES.md](./REBUILD-NOTES.md) 和 [BUILD-REBUILD.ps1](./BUILD-REBUILD.ps1)。原生组件的准备方式与平台支持以源码说明和组件清单为准。

此私有归档仓库未启用自动构建和发布。上游工作流已归档至 `docs/upstream-workflows/`，供后续复核；上传代码或保存版本草稿不会启动这些流程。


## 署名与许可

oOo 基于 [WeFlow](https://github.com/hicccc77/WeFlow) 二次开发。感谢上游作者与所有相关开源项目的贡献。

保留上游署名与 **CC BY-NC-SA 4.0** 许可证，供非商业用途使用。第三方组件继续适用各自许可证，详见 [LICENSE](./LICENSE)、[NOTICE.md](./NOTICE.md)，以及完整源码中的 `resources/rebuild-licenses/`。

---

<p align="center"><sub>oOo · Personal Memory Studio<br />留一点空间，给自己的生活。</sub></p>
