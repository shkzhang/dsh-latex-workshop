# DSH LaTeX Workshop · 完整使用与技术参考

> **[简体中文](README.zh.md)** · **[English](README.md)** · **[返回仓库首页](../README.md)** · **[发布与站点说明](publishing.zh.md)**

**DSH LaTeX Workshop** 是为 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) 打造的 AI 原生全功能学术写作与 LaTeX 出版插件，将多文件写作工作台、本地 TeX Live / Pandoc 高速编译、PDF.js / HTML 实时分屏预览、三向 SyncTeX、公式保护双语翻译、智能补全（虚拟参数提示 + 内置 ECDICT + AI Tab 虚影）、双向审稿备注、整篇论文版本 Diff 与 18 个原生 Agent 工具深度融为一体。

---

## 目录

1. [安装与升级](#install)
2. [本地 TeX 工具链配置](#toolchain)
3. [双界面工作台与三栏预览](#workbench)
4. [三向 SyncTeX 与双语学术翻译](#sync-translate)
5. [智能补全体系（LaTeX / 词典 / AI）](#completion)
6. [双向审稿备注与整篇论文历史 Diff](#collab-history)
7. [18 个原生 DSH Agent 工具参考](#agent-tools)
8. [6 大标签页可视化设置中心](#settings)
9. [架构概览与开发构建](#architecture)

---

<a id="install"></a>
## 1. 安装与升级

要求 Node.js `>= 22` 与 DeepSeek Harness `0.2.0 – 0.4.x`（完整交互特性推荐 `0.2.2-rc.5+` / `0.3.x` / `0.4.x`）。

### 1.1 DSH 命令行一键安装（推荐）

```sh
dsh plugin add dsh-latex-workshop
# 如需指定 Profile（例如 web）：
dsh plugin --profile web add dsh-latex-workshop
```

### 1.2 DeepSeek Harness Desktop 图形界面安装

打开 **DeepSeek Harness Desktop → 插件 → 添加插件**，输入包名 `dsh-latex-workshop` 安装并启用；按提示完全退出（`Cmd + Q` / `Ctrl + Q`）后重新打开即可加载全部 Host 与 Client 能力。

### 1.3 离线安装包（GitHub Releases）

从 [GitHub Releases](https://github.com/shkzhang/dsh-latex-workshop/releases) 下载对应版本的 `dsh-latex-workshop-<version>.tgz`，执行：

```sh
dsh plugin add ./dsh-latex-workshop-<version>.tgz
```

---

<a id="toolchain"></a>
## 2. 本地 TeX 工具链配置

插件自动识别系统 PATH 及常见 macOS / Linux / Windows 安装路径，并支持在 **设置 → LaTeX 工作坊 → 通用 / 编译** 中自定义 `latex.env.path` 与实时一键环境体检。

| 工具 | 用途 | 安装建议 |
| --- | --- | --- |
| **TeX Live / MacTeX / MiKTeX** (`latexmk`, `pdflatex`, `xelatex`, `lualatex`, `bibtex`, `biber`) | PDF 编译核心引擎 | macOS: `brew install --cask mactex` 或 `basictex`；Linux: `apt install texlive-full` / `latexmk`；Windows: TeX Live / MiKTeX |
| **SyncTeX** (`synctex`) | LaTeX ↔ PDF 精确坐标双向定位 | 随 TeX Live / MacTeX 自动附带 |
| **Pandoc** (`pandoc`) 或 `make4ht` | LaTeX → HTML5 实时编译与双语对照 | macOS: `brew install pandoc`；Linux/Windows: [pandoc.org](https://pandoc.org) |
| **TeXcount / ChkTeX / latexindent**（可选） | 论文字数统计、语法静态检查与自动格式化 | 随完整 TeX Live 附带，按需启用 |

---

<a id="workbench"></a>
## 3. 双界面工作台与三栏预览

### 3.1 会话顶栏全屏工作台（`LaTeX` Tab）

与 DSH 原生「对话 | 轨迹 | 话题 | 画廊」同级，默认自动收起底部对话输入框以最大化写作画布，并通过右下角 **AI 进度悬浮球** 实时查看当前对话 Agent 的运行状态与耗时：

- **上下双区左侧栏**：上方为稳定锚定在论文根目录的项目文件树（支持拖拽移动、上传文件、新建文件/文件夹、重命名、复制/粘贴、删除、图片预览与一键插入 `\includegraphics`、在 Finder/文件管理器中显示）；下方为可拖拽比例调整的功能区（带层级编号的大纲、编译指令、数学符号快捷插入、问题诊断）。
- **接缝折叠按钮与持久化布局**：侧栏接缝处提供一键展开/收起按钮，支持自由拖拽任意相邻视图宽度，并自动记忆当前对话的打开标签、光标行号、滚动位置、PDF 页码与缩放比例。
- **三视图自由组合**：工具栏提供 `LaTeX`、`HTML`、`PDF` 三个独立开关（至少保留一项），支持单栏、双栏（如 `LaTeX + PDF`、`HTML + PDF`）和三栏同屏联动。
- **全局检索与 TODO 待办**：侧栏集成项目级全文搜索与替换（区分大小写 / 正则 / 全词），以及 `% TODO / FIXME / NOTE` 与 `\todo{}` 注释扫描与编辑器内彩色徽标高亮。
- **对话引用无缝桥接**：在 LaTeX 源码、HTML 预览或 PDF 预览中任意选中文本（或双击选词），浮窗支持一键「引用到主对话」或「引用到侧边聊天」，以原生引用卡片插入并可点击回跳高亮。

### 3.2 右侧栏原生「文件」树无缝接管

插件以 `priority: 'extension'` 注册 `*.tex`、`*.ltx`、`*.bib`、`*.cls`、`*.sty`、`*.dtx`、`*.rnw` 等 LaTeX 家族文件：在 DSH 右侧栏「文件」树中点击任意论文文件即可直接进入 CodeMirror 6 LaTeX 编辑器，与主工作台共享同一份状态与缓存，不会占用双份资源；同时支持空闲自动释放后台资源。

---

<a id="sync-translate"></a>
## 4. 三向 SyncTeX 与双语学术翻译

### 4.1 三向实时联动（LaTeX ↔ HTML ↔ PDF）

- 支持配置触发手势为 `Ctrl/Cmd + 单击` 或 `双击`（LaTeX 编辑器可独立设置或跟随预览设置）。
- 任意视图触发定位时，自动联动其余所有处于预览状态的视图：
  - **LaTeX → HTML + PDF**：正向调用 SyncTeX 高亮 PDF 精确坐标框，并同步滚动 HTML 至对应章节/段落。
  - **PDF → LaTeX + HTML**：反向 SyncTeX 跳转至对应子文件与行号，并联动定位 HTML。
  - **HTML → LaTeX + PDF**：基于标题/标签/文本指纹定位源码行号，再驱动 PDF 同步。

### 4.2 公式保护双语翻译（HTML & PDF）

- **内置 4 大翻译引擎 + 自动回退**：支持 Google、Microsoft Azure、OpenAI 兼容 AI 接口以及直接复用当前 DSH 已配置模型（`DSH LLM`）；主引擎失败或限流时可自动切换备用引擎，密钥通过 0600 权限或 DSH Credentials 安全存储。
- **HTML 视口优先渐进翻译**：开启 HTML 翻译后优先翻译当前屏幕可见段落，翻译中显示局部加载动画，内置 KaTeX 完整渲染译文中的行内/行间公式。
- **PDF 划词/点击翻译浮窗**：通过 SyncTeX 反向定位源 LaTeX 块、自动保护数学公式与引用占位符并渲染 KaTeX，提供「固定浮窗」按钮防止误触关闭。
- **自适应预览主题**：PDF 与 HTML 预览默认采用 `auto` 主题，自动跟随 DSH 深色/浅色外观切换，也可手动切换明亮、暗黑、护眼羊皮纸（Sepia）模式。

---

<a id="completion"></a>
## 5. 智能补全体系（LaTeX / 词典 / AI）

### 5.1 LaTeX 语法补全与虚拟参数占位符

- 输入 `\`、`{`、`,`、`/` 即刻零延迟弹出命令、环境、宏包、`\label`、`.bib` 引用与项目文件路径（`\includegraphics` 自动置顶图片与 PDF）。
- **虚拟参数提示不落盘**：选择 `\includegraphics[]{}`、`\cite[]{}` 等带参命令时，灰色斜体 `options` / `name` 仅作为编辑器装饰渲染，绝不写入真实 `.tex` 文档或自动保存。
- **键盘流畅导航**：`Tab` 在候选菜单打开时优先接受候选项，否则跳转至下一编号参数，`Shift+Tab` 回退，`Esc` 一次退出菜单并清除提示；在可选参数位直接输入内容（如 `width=\linewidth`）自动补全方括号，删空后一并移除且可单次撤销。

### 5.2 英语单词补全（内置 ECDICT + 词频/个人高频排序 + 可选 AI 纠错）

- **开箱即用离线词典**：插件直接内置压缩版 MIT 开源 **ECDICT 核心词频版**（58,199 词，仅 3.6 MB，含 IPA 音标、中英文释义与牛津/四六级/雅思/托福/GRE/考研标签）；需要学科冷僻词/专有名词时可在设置页一键下载 **全量扩展词典**（支持随时一键恢复内置核心版）。
- **词典真实词频 + 个人最近高频词（Frecency）**：候选词优先按用户近期高频使用的词汇（7 天半衰期衰减，跨重启持久化）置顶，其次按 ECDICT 现代语料库词频（`frq` + `bnc`）精确排序。
- **可选 AI 单词补全模式**：切换至 AI 来源后支持根据上下文智能联想与拼写纠错，可独立配置更快的 DSH 模型，并具备客户端 + 宿主端双层上下文缓存与前缀收敛复用。

### 5.3 AI 上下文 Tab 虚影补全

- 默认关闭，在 **设置 → 编辑** 中开启并选择任意 DSH 已配置模型即可使用。
- **流式生成与防错接校验**：加载时在光标附近显示极简脉冲星标，待模型流式完成并通过英文首词拼写对齐、完整句末边界与去重检查后才允许 `Tab` 接受（`Cmd/Ctrl + →` 逐词接受，`Esc` 取消）。
- **图表环境结构感知**：在 `figure` / `figure*` / `subfigure` 内 `\includegraphics` 之后的空行触发补全时，自动结合图片名与上下文生成 `\caption{...}` 与全项目去重的 `\label{fig:...}`。
- **上下文缓存与续打零重触发**：用户手动输入与当前虚影预测一致（含刚好打完末尾字符）时，直接切片续显或平滑收尾，绝不重复发起冗余模型请求。

---

<a id="collab-history"></a>
## 6. 双向审稿备注与整篇论文历史 Diff

### 6.1 双向审稿备注（Annotations）

- 支持作者在 LaTeX / PDF / HTML 任意视图添加批注，也支持 AI Agent 通过 `latex_add_annotation` 在审稿时直接把修改建议挂到精确行号。
- 编辑器左侧装订线展示未解决备注标记，鼠标悬停即刻弹出备注浮窗；点击备注行自动联动左侧备注列表滚动定位；标记为「已完成」后自动取消正文高亮。

### 6.2 整篇论文历史快照与 LCS Diff

- 所有版本快照与内容寻址大对象独立存储于 `~/.dsh/dsh-latex-workshop/history/`，**绝不污染你的论文目录或 Git 仓库**。
- 自动保存采用防抖写入，**不会每次自动保存都刷爆版本历史**；仅在变更达到阈值、间隔足够时长、手动打标或 AI 大改前自动记录里程碑。
- 支持整篇论文级别快照（含 `.tex`、`.bib` 与图表文件）、变动文件精准筛选、行级 LCS 差异对比与一键带备份回滚。

---

<a id="agent-tools"></a>
## 7. 18 个原生 DSH Agent 工具参考

开启 `dsh.agentTools.enabled`（默认启用）后，DSH 对话中的智能体可直接调用以下结构化工具协作写论文与修编译错误：

| 类别 | 工具名 | 核心能力 |
| --- | --- | --- |
| **编译与诊断** | `latex_build` | 编译 PDF / HTML / 并行双目标，返回结构化状态、产物路径与解析后的错误/警告 |
| | `latex_diagnostics` | 获取当前工作区结构化 LaTeX / BibTeX / ChkTeX 诊断列表 |
| | `latex_read_log` | 按需读取编译日志尾部用于深度排错 |
| | `latex_clean` | 清理 `.aux` / `.bbl` / `.fls` 等临时辅助文件 |
| **结构与计量** | `latex_project_info` | 探测主入口 `.tex`、论文目录、文件清单与编译状态 |
| | `latex_set_root` | 保存并同步工作区的编译主文件、锁定状态与论文目录 |
| | `latex_outline` | 解析章节层级、图表与标签大纲 |
| | `latex_wordcount` | 运行 TeXcount 统计正文、标题、图注与公式字数 |
| | `latex_checkcites` | 检查未引用文献与未定义 `\cite{}` 键 |
| **定位与协同** | `latex_synctex` | 执行正向（源码→PDF）或反向（PDF→源码）SyncTeX 坐标查询 |
| | `latex_navigate_highlight` | 自动切至 `LaTeX` Tab 并在指定文件与行号范围触发脉冲高亮引导 |
| **审稿备注** | `latex_add_annotation` | 在论文指定行添加 AI 审稿批注（支持问题/建议/待办分类） |
| | `latex_list_annotations` | 查询当前论文全部或按文件/状态筛选的备注列表 |
| | `latex_resolve_annotation` | 将备注标记为已解决并附带处理说明 |
| | `latex_delete_annotation` | 删除指定审稿备注 |
| **版本历史** | `latex_history` | 列出整篇论文历史快照与存储占用统计 |
| | `latex_diff` | 对比任意两个快照或当前工作区的行级差异 |
| | `latex_checkpoint` | 在大幅修改前主动创建带标签的论文安全检查点 |

可直接在对话中要求 Agent 将主文件切换为 `paper/ICML/main.tex`。`latex_set_root` 与工作台主文件选择器使用保存在 `.dsh-latex.json` 中的同一份工作区绑定，`latex_project_info` 可读取当前绑定。将 `root_file` 设为 `null` 可恢复自动识别主文件，将 `paper_dir` 设为空字符串可自动跟随主文件目录。已打开的工作台会立即收到绑定更新。

这 18 个工具向 DSH 返回结构化数据和文本内容块。尚无值的可选字段（如首次编译前的 PDF 修改时间）不出现在结果中。

---

<a id="settings"></a>
## 8. 6 大标签页可视化设置中心

位于 **DeepSeek Harness → 设置 → LaTeX 工作坊**，所有改动即时自动保存并跨活跃/空闲工作区实时生效：

1. **通用（General）**：一键预设方案（XeLaTeX 中文学术 / PDFLaTeX 顶会 / HTML+PDF 并行）、论文目录路径、工具链环境体检、自定义 `PATH`、Agent 工具开关与发消息后自动隐藏输入框。
2. **编译（Compile）**：默认编译指令、自动保存/变更编译、输出目录（默认 `.output`）、可视化自定义 Recipe 编辑器、HTML 编译引擎（Pandoc / make4ht）与 Docker 编译配置。
3. **预览（Preview）**：PDF / HTML 默认主题（`auto` / 明亮 / 暗黑 / 羊皮纸）、SyncTeX 触发手势（`Ctrl/Cmd+Click` / `双击`）与自动同步开关。
4. **翻译（Translate）**：主翻译引擎（Google / Microsoft / OpenAI 兼容 AI / DSH LLM）、失败自动回退引擎、语言对配置与一键连通性测试。
5. **编辑（Editor）**：编辑器字号、预设/自定义字体与实时预览、自动折行、VS Code 风格自动保存延迟、语法补全开关、英语单词补全来源（内置 ECDICT / 全量扩展下载 / AI 独立模型）与 AI Tab 虚影补全模型及触发延迟。
6. **检查（Lint）**：ChkTeX / LaCheck 静态检查、重复 `\label` 检测与 `latexindent` / `tex-fmt` 格式化配置。

---

<a id="architecture"></a>
## 9. 架构概览与开发构建

插件严格遵循 DeepSeek Harness 插件扩展边界，不修改任何 DSH 核心代码：

```text
dsh-latex-workshop/
├── src/
│   ├── index.ts                  # Host 入口：Cordis 服务装配、DSH LLM 桥接、Agent 工具注册
│   ├── host/                     # 同源 HTTP/WS 路由、PDF.js/HTML 预览服务器、配置存储
│   ├── engine/                   # 无头 LaTeX 引擎：编译/诊断/SyncTeX/翻译/历史 Diff/ECDICT/搜索
│   ├── client/                   # React + CodeMirror 6 原生客户端 UI（工作台、编辑器、设置中心）
│   └── shared/                   # 共享类型、默认配置、路由常量与内联上下文分类
├── assets/
│   ├── data/                     # LaTeX 命令/宏包/符号目录 + 内置 3.6MB ECDICT 核心词频索引
│   ├── pdfjs/ & viewer/          # Mozilla PDF.js 5.4.394 同源交互渲染器
│   └── katex/                    # KaTeX 0.16.47 公式渲染资源
├── tests/                        # Vitest 单元测试与真实 TeX Live / Pandoc 端到端集成测试
├── docs/                         # 中英文完整参考文档与发布指南
└── site/                         # GitHub Pages 静态双语项目官网
```

本地开发与验证命令：

```sh
pnpm install --ignore-workspace
pnpm run typecheck
pnpm run build
pnpm run test
```
