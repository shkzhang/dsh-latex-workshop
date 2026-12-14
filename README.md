<div align="center">

<img src="assets/latex-workshop-color.svg" width="84" height="84" alt="DSH LaTeX Workshop" />

# DSH LaTeX Workshop

### **写论文，在 AI 的主场 · 在 DeepSeek Harness 里完成全链路学术写作**

把 **Overleaf 级多文件 LaTeX 工作台、三向 SyncTeX 实时预览、保留公式的双语翻译、AI Tab 续写与 5.8 万词学术词典、双向备注、全论文版本对比与 18 个原生 Agent 工具** 直接搬进 DeepSeek Harness。

<p>
  <strong>简体中文</strong> ·
  <a href="README.en.md">English</a> ·
  <a href="https://shkzhang.github.io/dsh-latex-workshop/">项目官网</a> ·
  <a href="docs/README.zh.md">完整文档</a>
</p>

<p>
  <a href="https://www.npmjs.com/package/dsh-latex-workshop"><img src="https://img.shields.io/npm/v/dsh-latex-workshop?style=flat-square&color=6366f1&label=npm" alt="npm version" /></a>
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-Plugin-6366f1?style=flat-square" alt="DeepSeek Harness 插件" />
  <img src="https://img.shields.io/badge/Agent%20Tools-18%20Built--in-10b981?style=flat-square" alt="18 个原生 Agent 工具" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT 许可" /></a>
</p>

<br />

<img src="assets/showcase/demo-tour.gif" alt="DSH LaTeX Workshop 全链路功能巡礼：Overleaf 级写作工作台、三栏联动、AI 补全与行内备注、全论文差异对比及六标签可视化设置中心" width="100%" />

</div>

<br />

## 核心特色

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📝 Overleaf 级工作台 &amp; 原生「文件」树融合</h3>
      <p>自带稳定项目目录树、编号大纲、项目搜索与替换、TODO 追踪、指令配方与 LaTeX 符号面板；原生接管 <code>.tex / .bib / .cls / .sty</code>，支持对话区全屏 <code>LaTeX</code> 标签页与右侧栏双入口状态实时同步。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🔄 三向 SyncTeX 联动 &amp; 保留公式的双语翻译</h3>
      <p>单栏 / 双栏 / <strong>LaTeX + Pandoc HTML5 + PDF.js</strong> 三栏自由切换，支持双击或 <code>⌘/Ctrl+Click</code> 双向精准定位；PDF / HTML 双语翻译与悬浮窗完整保留 KaTeX 数学公式，优先翻译当前视野段落。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>⚡ 三层智能补全：命令参数 + 学术词典 + AI Tab</h3>
      <p>LaTeX 命令、环境、引用与路径即时补全，灰色斜体虚拟参数提示不写入源码、支持 <code>Tab / Shift+Tab</code> 跳槽；内置 <strong>58,199 词 ECDICT</strong> 词频与中英释义补全；可选开启上下文驱动的 <strong>AI Tab 虚影续写</strong>与配图自动 <code>\caption</code>。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🤖 18 个原生 Agent 工具、双向备注 &amp; 全论文版本对比</h3>
      <p>AI 可直接编译论文、读取错误诊断、统计字数、检查未用引用、跳转高亮并写下批注；作者与 AI 共用可折叠行内备注；智能节流生成全论文（含图表）语义标签快照，一键查看变更文件列表与 LCS 红绿行级差异。</p>
    </td>
  </tr>
</table>

<br />

## 核心引擎与能力矩阵

<div align="center">
<table>
  <tr>
    <td align="center" width="108"><img src="assets/icons/texlive.svg" width="40" height="40" alt="TeX Live" /><br /><sub><strong>TeX Live</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/pdfjs.svg" width="40" height="40" alt="PDF.js" /><br /><sub><strong>PDF.js</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/pandoc.svg" width="40" height="40" alt="Pandoc HTML5" /><br /><sub><strong>Pandoc</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/synctex.svg" width="40" height="40" alt="3-Way SyncTeX" /><br /><sub><strong>SyncTeX</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/translate.svg" width="40" height="40" alt="学术双语翻译" /><br /><sub><strong>双语翻译</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/ai-tab.svg" width="40" height="40" alt="AI Tab 续写" /><br /><sub><strong>AI Tab</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/ecdict.svg" width="40" height="40" alt="ECDICT 学术词典" /><br /><sub><strong>ECDICT</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/agent.svg" width="40" height="40" alt="18 原生 Agent 工具" /><br /><sub><strong>18 Tools</strong></sub></td>
  </tr>
</table>
</div>

---

## 界面亮点聚焦

### 1. Overleaf 级多文件写作工作台（深色 / 浅色 / 护眼自适应）
固定左侧项目文件树与编号大纲（支持拖拽移动、重命名、新建目录、复制路径与一键插图），顶部提供连贯式多文件标签页与快捷格式栏；内置 PDF.js 预览支持滚动位置保持、Auto 自适应主题、页码直达与在 Finder 中显示。

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/showcase/workbench-hero-dark.png" alt="聚焦展示：深色 Overleaf 级 LaTeX 写作工作台与实时 PDF.js 预览" width="100%" />
      <p align="center"><strong>深色沉浸工作台</strong><br /><sub>目录树、编号大纲、CodeMirror 6 源码编辑器与深色 PDF 预览同屏协作。</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/showcase/workbench-hero-light.png" alt="聚焦展示：浅色学术纸张主题 LaTeX 写作工作台" width="100%" />
      <p align="center"><strong>浅色学术纸张主题</strong><br /><sub>跟随宿主 Auto 主题自动切换，也可独立设定浅色 / 深色 / 护眼羊皮纸。</sub></p>
    </td>
  </tr>
</table>

### 2. 三栏联动阅读（LaTeX + Pandoc HTML5 + PDF）与保留公式的双语翻译
开启三栏视图即可同时对照 LaTeX 源码、Pandoc/make4ht 渲染的响应式 HTML5 与最终排版 PDF；矢量 TikZ 图自动转换为高清预览。划词或整页双语翻译完整渲染 KaTeX 公式，支持 DSH-LLM / Google / Microsoft / OpenAI 兼容后端与故障自动回退，翻译悬浮窗支持图钉固定。

<p align="center">
  <img src="assets/showcase/focus-3pane-translate.png" alt="聚焦展示：LaTeX、Pandoc HTML5 与 PDF.js 三栏实时联动与矢量图表渲染" width="96%" />
</p>

### 3. 三层智能补全与双向行内备注协作
- **虚拟参数提示**：输入 `\includegraphics`、`\frac` 等命令后，以灰色斜体虚拟装饰提示参数位置（不会写入保存文本），按 `Tab` / `Shift+Tab` 在参数槽之间跳转，在可选项中输入内容自动补齐方括号，按 `Esc` 清除提示。
- **学术英文单词补全**：内置 **58,199 词 ECDICT** 核心词典（3.6 MB，离线秒级响应），按词频与用户最近高频使用排序，侧边实时显示音标、考试标签与中英释义；支持一键在线下载全量扩展词典或切换 AI 上下文单词补全。
- **AI Tab 虚影续写**：按需在设置中绑定任意 DSH 模型，生成期间光标旁呈现星芒动画与预览，校验通过后显示接受提示——`Tab` 接受整段、`⌘/Ctrl+→` 逐词接受、`Esc` 放弃；在 `figure` 环境中还会基于图片文件名智能建议 `\caption{...}` 与 `\label{fig:...}`。
- **作者与 AI 双向备注**：行内绿色 `NOTE` 徽标悬停即可查看批注内容，左侧备注面板与正文双向定位，标记已解决后自动取消高亮。

<p align="center">
  <img src="assets/showcase/focus-completion-notes.png" alt="聚焦展示：作者与 AI 双向行内备注、AI Tab 虚影续写与 ECDICT 学术词典补全" width="96%" />
</p>

### 4. 全论文快照、语义标签与 LCS 红绿行级对比
不再把每次自动保存都堆成杂乱历史——通过智能变更节流自动生成包含 `.tex / .bib` 与图片资源的**整篇论文快照**，也可随时打上语义标签（如 `Refined Routing Equation`、`Camera Ready`）。打开历史面板默认高亮展示**仅变更文件**，逐行呈现 LCS 红绿差异并支持单文件或整篇一键回滚。

<p align="center">
  <img src="assets/showcase/focus-history-diff.png" alt="聚焦展示：全论文历史版本时间线、仅变更文件筛选与 LCS 红绿行级差异对比" width="94%" />
</p>

### 5. 六标签可视化设置中心与生态一键迁移
告别手改冗长 JSON：六大清晰分类覆盖**常规与环境体检、编译指令、预览与 SyncTeX、双语翻译、编辑器与智能补全、诊断与代码规范**。一键检测本机 16 项 TeX/Pandoc 工具链并支持自定义 `PATH`，同时支持从 VS Code `settings.json` 一键导入/导出配置。

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/showcase/focus-settings-general.png" alt="聚焦展示：六标签可视化设置中心、一键工作流预设与 16 项工具链体检" width="100%" />
      <p align="center"><strong>一键预设 &amp; 16 项工具链实时体检</strong><br /><sub>快速切换学术编译预设，实时诊断本机 TeX / Pandoc / ChkTeX 路径。</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/showcase/focus-settings-ai.png" alt="聚焦展示：编辑器字体、自动保存、内置 ECDICT 词典与 AI Tab 模型配置" width="100%" />
      <p align="center"><strong>词典补全 &amp; AI Tab 模型配置</strong><br /><sub>独立配置自动保存、内置/扩展词典、单词补全来源与 AI 续写模型。</sub></p>
    </td>
  </tr>
</table>

---

## 极简上手

要求 **DeepSeek Harness `0.2.0+`** 与 Node.js `>= 22.19`。详见[安装与环境配置文档](docs/README.zh.md#install)。

### 第一步：安装插件

**方式一：DSH 命令行一键安装（推荐）**

```sh
dsh plugin add dsh-latex-workshop
# 如需指定 Profile（例如 web）：
dsh plugin --profile web add dsh-latex-workshop
```

**方式二：桌面端图形界面安装**

打开 **DeepSeek Harness Desktop → 插件 → 添加插件**，输入包名 `dsh-latex-workshop` 安装并启用（如提示重启，重新打开 Desktop 即可）。

### 第二步：确认本机 TeX 工具链

- 建议安装 **TeX Live**（macOS 推荐 [MacTeX](https://www.tug.org/mactex/)，Windows 推荐 TeX Live / MiKTeX），确保 `latexmk`、`pdflatex` / `xelatex`、`bibtex` / `biber` 可用。
- 如需 **HTML5 三栏联动预览**，建议额外安装 [Pandoc](https://pandoc.org/)（或 `make4ht`）。
- 打开工作台右上角 **设置 → 常规**，点击 **重新检测环境** 即可一览 16 项工具链状态；若工具位于非默认目录，可直接在设置中填写自定义 `PATH`。

### 第三步：在论文目录里开启 AI 协同写作

在任意包含 `.tex` 论文源码的目录中打开 DSH 对话，点击顶部 **`LaTeX`** 标签页（或在右侧 **文件** 树中点击任意 `.tex` 文件）即可进入写作工作台。你可以直接对 AI 说：

> *“帮我编译一下论文，修复所有编译警告和未定义引用，再把 Method 里的推导精简一版，并在改动处留下行内备注。”*

---

## 开源致谢与说明

DSH LaTeX Workshop 是一个独立的开源 DeepSeek Harness 插件，基于 MIT 协议发布。本项目的实现得益于多个优秀的开源项目与学术工具，包括但不限于：

- **[LaTeX-Workshop](https://github.com/James-Yu/LaTeX-Workshop)**（MIT）— 编译指令模型、补全数据结构与生态灵感来源
- **[Mozilla PDF.js](https://github.com/mozilla/pdf.js)**（Apache-2.0）— 内置高质量 PDF 渲染与文本层引擎
- **[KaTeX](https://github.com/KaTeX/KaTeX)**（MIT）— 翻译悬浮窗与 HTML 视图中的快速数学公式排版
- **[ECDICT](https://github.com/skywind3000/ECDICT)**（MIT）— 内置离线学术英汉词典与词频数据
- **[CodeMirror 6](https://codemirror.net/)**（MIT）与 **unimathsymbols**（LPPL-1.3c+）— 现代源码编辑体验与 LaTeX 数学符号库

完整的第三方许可文本与版权声明请查阅 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 支持与反馈

<div align="center">
  <a href="https://github.com/shkzhang/dsh-latex-workshop">
    <img src="assets/showcase/star-cta.gif" alt="喜欢 DSH LaTeX Workshop？点个 Star 支持一下！" width="86%" />
  </a>
</div>

---

## 更多资源

- 📖 **[完整使用与技术参考](docs/README.zh.md)** — 编译指令、三向 SyncTeX、18 个原生 Agent 工具、智能补全契约、双向备注与架构说明
- 🌍 **[English README](README.en.md)** · **[Full English Reference](docs/README.md)**
- 🚀 **[发布与运维指南](docs/publishing.zh.md)** — 一键发版脚本、npm OIDC Trusted Publishing 与 GitHub Pages 配置
- ⚖️ **[第三方开源许可声明](THIRD_PARTY_NOTICES.md)** · 基于 **[MIT License](LICENSE)** 开源
