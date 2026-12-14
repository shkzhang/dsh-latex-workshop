# DSH LaTeX Workshop · 一键发布与官网部署说明

## 一键推送 GitHub + 发布 GitHub Release + 发布 npm

仓库内置零外部 CLI 依赖的一键发布脚本 [`scripts/release.mjs`](../scripts/release.mjs)，在同一流程中完成 **TypeScript 类型检查、生产产物构建、打包 `.tgz`、推送 GitHub 代码与 Tag、创建/更新 GitHub Release 并上传 `.tgz` 离线安装包、以及发布同一个 `.tgz` 到 npm（`dsh-latex-workshop`）**。

在插件根目录 `plugins/dsh-latex-workshop` 下执行：

```sh
# 1. 最常用：代码已 git commit 后，自动递增 patch 版本（或续发当前未发布的 0.1.0）并一键推送 GitHub + Release + npm
pnpm run release

# 2. 如果工作区还有未提交修改，一条命令连同提交一起发布：
pnpm run release -- -m "feat: 优化补全与双语预览体验"

# 3. 指定递增 minor / major 或指定精确版本号：
pnpm run release -- minor
pnpm run release -- 0.2.0

# 4. 传入 npm 二次验证动态口令（OTP），或仅发部分渠道：
pnpm run release -- --otp=123456
pnpm run release -- --skip-npm              # 仅推送 GitHub + 发 GitHub Release
pnpm run release -- --skip-github-release   # 仅推送 GitHub + 发 npm

# 5. 预演检查（只跑类型检查、构建和打包清单预览，不修改远端）：
pnpm run release -- --dry-run
```

### 断点续发保护

如果某次发布时 GitHub 代码和 GitHub Release 已经成功，但最后一步 `npm publish` 因浏览器二次验证未及时点击而中断，**无需修改版本号**——直接再次运行 `pnpm run release`，脚本会自动识别当前 `HEAD` 已对齐 `v<version>` 且 npm 尚未收录该版本，直接跳过升版并补完 `npm publish`。

### GitHub Actions OIDC Trusted Publishing（可选）

如果已在 npmjs.com 为 `dsh-latex-workshop` 配置了 GitHub Actions OIDC Trusted Publisher（关联仓库 `shkzhang/dsh-latex-workshop`、工作流 `publish.yml`、环境 `npm`），则只需运行：

```sh
pnpm run release -- --skip-npm
```

创建并发布 GitHub Release 后，[`.github/workflows/publish.yml`](../.github/workflows/publish.yml) 会自动下载校验同一个 `.tgz` 并通过 OIDC 带 provenance 发布到 npm。

---

## 项目官网（GitHub Pages）预览与自动部署

- **本地预览**：在仓库根目录执行 `python3 -m http.server 8765 --bind 127.0.0.1 --directory site`，浏览器打开 `http://127.0.0.1:8765/`（默认简体中文首页，英文页为 `/en.html`）。
- **自动部署**：每次向 `main` 推送 `site/` 或品牌图标变更时，[`.github/workflows/pages.yml`](../.github/workflows/pages.yml) 会自动将 `site/` 部署至 `https://shkzhang.github.io/dsh-latex-workshop/`，并将 `<!-- repository-links -->` 占位符替换为当前仓库源码与参考文档链接。首次启用时请在 GitHub 仓库 **Settings → Pages → Source** 中选择 **GitHub Actions**。
