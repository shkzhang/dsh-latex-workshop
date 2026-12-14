/**
 * Redesigned Visual Settings Center modeled directly on `plugins/dsh-claude-style`:
 * - Full-width pill tab strip with Lucide icons
 * - Flat horizontal setting rows separated by 0.5px hairlines (no heavy cards)
 * - Native iOS toggle switches, segmented pill controls, dark-adapted inputs,
 *   and instant auto-save with subtle status feedback
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  Code2,
  Download,
  Eye,
  Hammer,
  Languages,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { DEFAULT_CONFIG, PRESET_PROFILES } from '../../shared/defaults.js'
import type {
  AutoBuildMode,
  DictionaryStatus,
  DshModelGroup,
  EditorAutoSaveMode,
  LatexRecipeConfig,
  LatexWorkshopConfig,
  PreviewTheme,
  SidebarOpenMode,
  ToolEnvCheck,
  TranslationEngineName,
  WordCompletionSource,
} from '../../shared/types.js'
import { latexApi } from '../api.js'
import type { PluginLang } from '../i18n.js'

type SettingsTab = 'general' | 'compile' | 'preview' | 'translate' | 'editor' | 'lint'

export interface CredentialsRemoteLike {
  set?(ref: string, value: string): Promise<unknown>
}

export interface SettingsPageProps {
  lang: PluginLang
  credentials?: CredentialsRemoteLike
}

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="dsh-lw-switch"
      onClick={() => onChange(!checked)}
    >
      <span className="dsh-lw-switch-thumb" />
    </button>
  )
}

function SegmentedPills<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (next: T) => void
}) {
  return (
    <div className="dsh-lw-seg-pills" role="radiogroup">
      {options.map(opt => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          className={`dsh-lw-seg-pill ${value === opt.value ? 'active' : ''}`}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

function SettingRow({
  label,
  desc,
  badge,
  stacked,
  children,
}: {
  label: string
  desc?: string
  badge?: string
  stacked?: boolean
  children: ReactNode
}) {
  return (
    <div className={`dsh-lw-srow ${stacked ? 'stacked' : ''}`}>
      <div className="dsh-lw-srow-meta">
        <div className="dsh-lw-srow-label">
          <span>{label}</span>
          {badge ? <span className="dsh-lw-badge root">{badge}</span> : null}
        </div>
        {desc ? <div className="dsh-lw-srow-desc">{desc}</div> : null}
      </div>
      <div className={stacked ? undefined : 'dsh-lw-srow-control'}>
        {children}
      </div>
    </div>
  )
}

export function SettingsPage({ lang, credentials }: SettingsPageProps) {
  const isZh = lang === 'zh'
  const [tab, setTab] = useState<SettingsTab>('general')
  const [config, setConfig] = useState<LatexWorkshopConfig>(() => structuredClone(DEFAULT_CONFIG))
  const [loading, setLoading] = useState(true)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [envTools, setEnvTools] = useState<ToolEnvCheck[]>([])
  const [envLoading, setEnvLoading] = useState(false)
  const [dshModels, setDshModels] = useState<DshModelGroup[]>([])
  const [dshModelsAvailable, setDshModelsAvailable] = useState(true)
  const [modelsLoading, setModelsLoading] = useState(false)
  const [dictStatus, setDictStatus] = useState<DictionaryStatus | null>(null)
  const [dictBusy, setDictBusy] = useState(false)

  const [testingPrimary, setTestingPrimary] = useState(false)
  const [primaryTestRes, setPrimaryTestRes] = useState<string | null>(null)
  const [testingFallback, setTestingFallback] = useState(false)
  const [fallbackTestRes, setFallbackTestRes] = useState<string | null>(null)
  const [primaryKeyInput, setPrimaryKeyInput] = useState('')
  const [fallbackKeyInput, setFallbackKeyInput] = useState('')

  const [newRecipeName, setNewRecipeName] = useState('')
  const [newRecipeTools, setNewRecipeTools] = useState('xelatex, bibtex, xelatex, xelatex')
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoSaveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const keyAutoSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestConfigRef = useRef<LatexWorkshopConfig>(config)
  latestConfigRef.current = config

  useEffect(() => {
    void latexApi.getConfig()
      .then(res => { setConfig(res.config); setLoading(false) })
      .catch(() => setLoading(false))
    void refreshEnv()
    void refreshDshModels(false)
    void refreshDictionaryStatus()
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      if (autoSaveDebounceRef.current) clearTimeout(autoSaveDebounceRef.current)
      if (keyAutoSaveRef.current) clearTimeout(keyAutoSaveRef.current)
    }
  }, [])

  useEffect(() => {
    if (!dictStatus?.downloading) return
    const timer = setInterval(() => {
      void latexApi.dictionaryStatus()
        .then(st => setDictStatus(st))
        .catch(() => {})
    }, 650)
    return () => clearInterval(timer)
  }, [dictStatus?.downloading])

  const refreshDictionaryStatus = async (): Promise<void> => {
    try {
      const st = await latexApi.dictionaryStatus()
      setDictStatus(st)
    } catch { /* ignore */ }
  }

  const handleDownloadDictionary = async (): Promise<void> => {
    setDictBusy(true)
    try {
      const st = await latexApi.dictionaryDownload()
      setDictStatus(st)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setDictBusy(false)
    }
  }

  const handleDeleteDictionary = async (): Promise<void> => {
    setDictBusy(true)
    try {
      const st = await latexApi.dictionaryDelete()
      setDictStatus(st)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setDictBusy(false)
    }
  }

  const refreshEnv = async (): Promise<void> => {
    setEnvLoading(true)
    try {
      const res = await latexApi.envCheck()
      setEnvTools(res.tools)
    } catch { /* ignore */ }
    finally { setEnvLoading(false) }
  }

  const refreshDshModels = async (forceRefresh = false): Promise<void> => {
    setModelsLoading(true)
    try {
      const res = await latexApi.listDshModels(forceRefresh)
      setDshModels(res.providers ?? [])
      setDshModelsAvailable(Boolean(res.available))
    } catch {
      setDshModels([])
      setDshModelsAvailable(false)
    } finally {
      setModelsLoading(false)
    }
  }

  const persistConfig = async (next: LatexWorkshopConfig): Promise<LatexWorkshopConfig> => {
    if (autoSaveDebounceRef.current) {
      clearTimeout(autoSaveDebounceRef.current)
      autoSaveDebounceRef.current = null
    }
    setSaveState('saving')
    try {
      const res = await latexApi.saveConfig(next, 'global')
      latestConfigRef.current = res.config
      setConfig(res.config)
      setSaveState('saved')
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => setSaveState('idle'), 2000)
      return res.config
    } catch (err) {
      setSaveState('error')
      setStatusMsg(err instanceof Error ? err.message : String(err))
      return next
    }
  }

  // Immediate save for switches / pills / selects
  const setAndSave = <K extends keyof LatexWorkshopConfig>(key: K, value: LatexWorkshopConfig[K]): void => {
    const next = { ...latestConfigRef.current, [key]: value }
    latestConfigRef.current = next
    setConfig(next)
    void persistConfig(next)
  }

  // Debounced auto-save for text / number inputs (also flushed on blur)
  const setAutoSave = <K extends keyof LatexWorkshopConfig>(key: K, value: LatexWorkshopConfig[K]): void => {
    const next = { ...latestConfigRef.current, [key]: value }
    latestConfigRef.current = next
    setConfig(next)
    setSaveState('saving')
    if (autoSaveDebounceRef.current) clearTimeout(autoSaveDebounceRef.current)
    autoSaveDebounceRef.current = setTimeout(() => {
      autoSaveDebounceRef.current = null
      void persistConfig(latestConfigRef.current)
    }, 450)
  }

  const saveSecretKey = async (isFallback: boolean, rawValue?: string): Promise<LatexWorkshopConfig> => {
    const val = (rawValue ?? (isFallback ? fallbackKeyInput : primaryKeyInput)).trim()
    if (!val) return latestConfigRef.current
    const cur = latestConfigRef.current
    const eng = isFallback ? cur['html.translation.fallback.engine'] : cur['html.translation.engine']
    const targetKey = isFallback
      ? (eng === 'microsoft' ? 'html.translation.fallback.microsoft' : 'html.translation.fallback.ai')
      : (eng === 'microsoft' ? 'html.translation.microsoft' : 'html.translation.ai')
    const ref = isFallback
      ? (eng === 'microsoft' ? 'dsh-latex-workshop.fallback.microsoft.apiKey' : 'dsh-latex-workshop.fallback.ai.apiKey')
      : (eng === 'microsoft' ? 'dsh-latex-workshop.microsoft.apiKey' : 'dsh-latex-workshop.ai.apiKey')

    // Best-effort mirror to DSH credentials service if supported, AND always persist into 0600 plugin config store.
    if (credentials?.set) {
      void credentials.set(ref, val).catch(() => {})
    }
    const next: LatexWorkshopConfig = {
      ...cur,
      [targetKey]: { ...cur[targetKey], apiKey: val },
    }
    const saved = await persistConfig(next)
    if (isFallback) setFallbackKeyInput('')
    else setPrimaryKeyInput('')
    return saved
  }

  const handleKeyInputChange = (isFallback: boolean, val: string): void => {
    if (isFallback) setFallbackKeyInput(val)
    else setPrimaryKeyInput(val)
    if (keyAutoSaveRef.current) clearTimeout(keyAutoSaveRef.current)
    if (val.trim().length > 0) {
      setSaveState('saving')
      keyAutoSaveRef.current = setTimeout(() => {
        keyAutoSaveRef.current = null
        void saveSecretKey(isFallback, val)
      }, 700)
    }
  }

  const runTranslateTest = async (isFallback: boolean): Promise<void> => {
    if (isFallback) setTestingFallback(true)
    else setTestingPrimary(true)
    try {
      // Flush any unsaved key & config edits before testing!
      if (keyAutoSaveRef.current) {
        clearTimeout(keyAutoSaveRef.current)
        keyAutoSaveRef.current = null
      }
      let effective = await persistConfig(latestConfigRef.current)
      const pendingKey = (isFallback ? fallbackKeyInput : primaryKeyInput).trim()
      if (pendingKey) {
        effective = await saveSecretKey(isFallback, pendingKey)
      }
      const engine = isFallback ? effective['html.translation.fallback.engine'] : effective['html.translation.engine']
      const res = await latexApi.testTranslation(engine, isFallback, effective)
      const text = res.ok
        ? `OK (${res.latencyMs}ms): "${res.sample ?? ''}"`
        : `Failed (${res.latencyMs}ms): ${res.error ?? 'error'}`
      if (isFallback) setFallbackTestRes(text)
      else setPrimaryTestRes(text)
    } catch (err) {
      const text = `Error: ${err instanceof Error ? err.message : String(err)}`
      if (isFallback) setFallbackTestRes(text)
      else setPrimaryTestRes(text)
    } finally {
      if (isFallback) setTestingFallback(false)
      else setTestingPrimary(false)
    }
  }

  const tabs: Array<{ id: SettingsTab; label: string; icon: ReactNode }> = [
    { id: 'general', label: isZh ? '通用' : 'General', icon: <SlidersHorizontal size={14} /> },
    { id: 'compile', label: isZh ? '编译' : 'Compile', icon: <Hammer size={14} /> },
    { id: 'preview', label: isZh ? '预览' : 'Preview', icon: <Eye size={14} /> },
    { id: 'translate', label: isZh ? '翻译' : 'Translate', icon: <Languages size={14} /> },
    { id: 'editor', label: isZh ? '编辑' : 'Editor', icon: <Code2 size={14} /> },
    { id: 'lint', label: isZh ? '检查' : 'Lint', icon: <ShieldCheck size={14} /> },
  ]

  if (loading) {
    return <div className="dsh-lw-settings">{isZh ? '正在加载 LaTeX 工作坊设置…' : 'Loading settings…'}</div>
  }

  const activePresetId = PRESET_PROFILES.find(p =>
    p.patch['latex.recipe.default'] === config['latex.recipe.default']
    && Boolean(p.patch['htmlPdf.build.parallel.enabled']) === Boolean(config['htmlPdf.build.parallel.enabled']),
  )?.id

  return (
    <div className="dsh-lw-settings">
      {/* Header matching dsh-claude-style */}
      <div className="dsh-lw-settings-header">
        <h2 className="dsh-lw-settings-title">{isZh ? 'LaTeX 工作坊' : 'LaTeX Workshop'}</h2>
        <span className="dsh-lw-settings-saved">
          {saveState === 'saving' ? (isZh ? '保存中…' : 'Saving…')
            : saveState === 'saved' ? <><Check size={13} /> {isZh ? '已自动保存' : 'Saved'}</>
            : statusMsg ?? ''}
        </span>
      </div>

      {/* Full-width equal-share pill tab bar */}
      <div className="dsh-lw-settings-tabstrip" role="tablist">
        {tabs.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`dsh-lw-settings-tab ${tab === item.id ? 'active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: General (Presets + Paper Dir + Toolchain) */}
      {tab === 'general' ? (
        <div className="dsh-lw-settings-rows">
          <SettingRow
            label={isZh ? '工作流预设' : 'Workflow Presets'}
            desc={isZh ? '一键切换常用学术编译引擎与预览模式，点击即刻生效。' : 'One-click presets for common academic LaTeX workflows.'}
            stacked
          >
            <div className="dsh-lw-preset-grid">
              {PRESET_PROFILES.map(p => (
                <button
                  key={p.id}
                  type="button"
                  className={`dsh-lw-preset-card ${activePresetId === p.id ? 'active' : ''}`}
                  onClick={() => {
                    const next = { ...config, ...p.patch }
                    setConfig(next)
                    void persistConfig(next)
                  }}
                >
                  <strong style={{ fontSize: 13 }}>{isZh ? p.nameZh : p.nameEn}</strong>
                  <span style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.45 }}>
                    {isZh ? p.descriptionZh : p.descriptionEn}
                  </span>
                </button>
              ))}
            </div>
          </SettingRow>

          <SettingRow
            label={isZh ? '默认论文子目录' : 'Default Paper Directory'}
            desc={isZh ? '限定内置文件树仅显示该目录内的论文文件；留空则自动跟随当前主 .tex 文件所在目录。' : 'Restrict built-in tree to this folder; leave empty to auto-follow root .tex directory.'}
          >
            <input
              className="dsh-lw-input compact"
              placeholder={isZh ? '自动跟随主文件目录' : 'Auto from root .tex'}
              value={config['dsh.paperDir']}
              onChange={e => setAutoSave('dsh.paperDir', e.target.value)}
              onBlur={() => { void persistConfig(latestConfigRef.current) }}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? '发送消息后自动收起对话框' : 'Auto-Hide Composer After Sending'}
            desc={isZh ? '在 LaTeX 工作台发送对话消息后，自动隐藏底部输入框并恢复为右下角悬浮按钮模式。' : 'Automatically collapse the bottom chat composer back to the floating orb button after sending a message.'}
          >
            <ToggleSwitch
              checked={config['dsh.composer.autoHideOnSend'] !== false}
              onChange={v => setAndSave('dsh.composer.autoHideOnSend', v)}
              label="Auto-hide composer after send"
            />
          </SettingRow>

          <SettingRow
            label={isZh ? '引用到侧边聊天的目标插件' : 'Side Chat Quote Target'}
            desc={isZh
              ? '当同时启用 dsh-side-chat 与 dsh-better-sidebar 时可选择目标；若仅启用其中一个插件，会自动直接使用该插件而无需选择。'
              : 'Choose target when both dsh-side-chat and dsh-better-sidebar are active; when only one is active, it is used automatically.'}
          >
            <select
              className="dsh-lw-select"
              value={config['dsh.quote.sideChatTarget'] ?? 'ask'}
              onChange={e => setAndSave('dsh.quote.sideChatTarget', e.target.value as 'ask' | 'side-chat' | 'better-sidebar')}
            >
              <option value="ask">{isZh ? '每次选择（仅双插件同时存在时）' : 'Ask each time (when both installed)'}</option>
              <option value="side-chat">{isZh ? '优先侧边对话 (dsh-side-chat)' : 'Side Chat (dsh-side-chat)'}</option>
              <option value="better-sidebar">{isZh ? '优先增强侧边栏 (dsh-better-sidebar)' : 'Better Sidebar (dsh-better-sidebar)'}</option>
            </select>
          </SettingRow>

          <SettingRow
            label={isZh ? '本机工具链检测' : 'Local Toolchain Status'}
            desc={isZh ? '自动探测 TeX Live、Pandoc、SyncTeX 与辅助工具在 PATH 中的可用状态。' : 'Detected TeX Live, Pandoc, SyncTeX, and helper binaries in PATH.'}
            stacked
          >
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
              <button type="button" className="dsh-lw-btn subtle" disabled={envLoading} onClick={() => { void refreshEnv() }}>
                <RefreshCw size={12} />
                <span>{isZh ? '重新检测' : 'Re-check'}</span>
              </button>
            </div>
            <div className="dsh-lw-env-grid">
              {envTools.map(tool => (
                <div key={tool.name} className="dsh-lw-env-chip" title={tool.resolvedPath || 'Not found'}>
                  <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{tool.name}</span>
                  <span className={`dsh-lw-badge ${tool.available ? 'ok' : 'error'}`}>
                    {tool.available ? '✓' : '✗'}
                  </span>
                </div>
              ))}
            </div>
          </SettingRow>
        </div>
      ) : null}

      {/* TAB 2: Compile & Recipes */}
      {tab === 'compile' ? (
        <div className="dsh-lw-settings-rows">
          <SettingRow
            label={isZh ? '输出目录 (latex.outDir)' : 'Output Directory'}
            desc={isZh ? 'PDF、SyncTeX 与辅助构建产物存放目录，默认 .output 保持源码整洁。' : 'Directory for PDF and auxiliary files (default: .output).'}
          >
            <input
              className="dsh-lw-input compact"
              value={config['latex.outDir']}
              onChange={e => setAutoSave('latex.outDir', e.target.value)}
              onBlur={() => { void persistConfig(latestConfigRef.current) }}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? '自定义工具链 PATH (latex.env.path)' : 'Custom Toolchain PATH (latex.env.path)'}
            desc={isZh
              ? '补充 TeX Live / MiKTeX / Pandoc / SyncTeX 所在目录以兼容不同系统（macOS/Linux 用 : 或换行分隔，Windows 用 ; 分隔，优先于系统 PATH）。'
              : 'Extra directories prepended to PATH for TeX Live / MiKTeX / Pandoc (separate with : on macOS/Linux, ; on Windows, or newlines).'}
            stacked
          >
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                className="dsh-lw-input"
                style={{ flex: 1, fontFamily: 'monospace', fontSize: 12 }}
                placeholder={isZh ? '例如：/Library/TeX/texbin:/opt/homebrew/bin 或 C:\\texlive\\2025\\bin\\windows' : 'e.g. /Library/TeX/texbin:/opt/homebrew/bin or C:\\texlive\\2025\\bin\\windows'}
                value={config['latex.env.path'] ?? ''}
                onChange={e => setAutoSave('latex.env.path', e.target.value)}
                onBlur={() => {
                  void persistConfig(latestConfigRef.current).then(() => refreshEnv())
                }}
              />
              <button
                type="button"
                className="dsh-lw-btn subtle"
                disabled={envLoading}
                onClick={() => {
                  void persistConfig(latestConfigRef.current).then(() => refreshEnv())
                }}
                title={isZh ? '保存并重新检测工具链' : 'Save & Re-check Toolchain'}
              >
                <RefreshCw size={12} />
                <span>{isZh ? '检测' : 'Check'}</span>
              </button>
            </div>
          </SettingRow>

          <SettingRow
            label={isZh ? '默认编译指令' : 'Default Build Command'}
            desc={isZh ? '点击「编译」或自动构建时优先使用的工具链指令。' : 'Build command chain executed by default on build.'}
          >
            <select
              className="dsh-lw-sselect compact"
              value={config['latex.recipe.default']}
              onChange={e => setAndSave('latex.recipe.default', e.target.value)}
            >
              <option value="first">{isZh ? '列表第一项 (first)' : 'First command'}</option>
              <option value="lastUsed">{isZh ? '上次使用 (lastUsed)' : 'Last used'}</option>
              {config['latex.recipes'].map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
            </select>
          </SettingRow>

          <SettingRow
            label={isZh ? '自动编译时机' : 'Auto-Build Trigger'}
            desc={isZh ? '「文件变更」可自动感知 Agent 改稿并实时重编刷新预览。' : 'When automatic compilation runs.'}
          >
            <SegmentedPills<AutoBuildMode>
              value={config['latex.autoBuild.run']}
              options={[
                { value: 'onFileChange', label: isZh ? '文件变更' : 'On Change' },
                { value: 'onSave', label: isZh ? '仅保存' : 'On Save' },
                { value: 'never', label: isZh ? '手动' : 'Manual' },
              ]}
              onChange={v => setAndSave('latex.autoBuild.run', v)}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? 'HTML + PDF 并行编译' : 'Parallel HTML + PDF Build'}
            desc={isZh ? '开启后每次编译同时生成 PDF 与 Pandoc/make4ht HTML5 预览。' : 'Build PDF and HTML simultaneously.'}
          >
            <ToggleSwitch
              checked={config['htmlPdf.build.parallel.enabled']}
              onChange={v => setAndSave('htmlPdf.build.parallel.enabled', v)}
              label="Parallel HTML + PDF"
            />
          </SettingRow>

          <SettingRow
            label={isZh ? 'HTML 编译引擎' : 'HTML Engine'}
            desc={isZh ? 'Pandoc 速度极快且自带会议模板宏清洗；make4ht 兼容复杂宏包。' : 'Tool used for HTML5 compilation.'}
          >
            <SegmentedPills
              value={config['html.recipe'] === 'make4ht' ? 'make4ht' : 'pandoc'}
              options={[
                { value: 'pandoc', label: 'Pandoc' },
                { value: 'make4ht', label: 'make4ht' },
              ]}
              onChange={v => setAndSave('html.recipe', v)}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? 'Docker 容器编译' : 'Docker Build'}
            desc={isZh ? '启用后通过指定 TeX 镜像在容器内执行编译命令。' : 'Run LaTeX tools inside a Docker image.'}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {config['docker.enabled'] ? (
                <input
                  className="dsh-lw-input compact"
                  placeholder="texlive/texlive:latest"
                  value={config['docker.image.latex']}
                  onChange={e => setAutoSave('docker.image.latex', e.target.value)}
                  onBlur={() => { void persistConfig(latestConfigRef.current) }}
                />
              ) : null}
              <ToggleSwitch
                checked={config['docker.enabled']}
                onChange={v => setAndSave('docker.enabled', v)}
                label="Docker"
              />
            </div>
          </SettingRow>

          <SettingRow
            label={isZh ? '编译指令队列管理' : 'Build Command Pipeline'}
            desc={isZh ? '调整顺序或添加自定义多步编译指令（如 xelatex → biber → xelatex）。' : 'Reorder or add multi-step build commands.'}
            stacked
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {config['latex.recipes'].map((recipe, idx) => (
                <div key={recipe.name + idx} className="dsh-lw-recipe-item">
                  <span style={{ fontWeight: 500, minWidth: 150 }}>{recipe.name}</span>
                  <span style={{ flex: 1, fontFamily: 'monospace', fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' }}>
                    {recipe.tools.join(' → ')}
                  </span>
                  <button
                    type="button"
                    className="dsh-lw-btn icon-only"
                    disabled={idx === 0}
                    onClick={() => {
                      const next = [...config['latex.recipes']]
                      ;[next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!]
                      setAndSave('latex.recipes', next)
                    }}
                  >↑</button>
                  <button
                    type="button"
                    className="dsh-lw-btn icon-only danger"
                    onClick={() => setAndSave('latex.recipes', config['latex.recipes'].filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <input className="dsh-lw-input" style={{ flex: 1 }} placeholder={isZh ? '指令名称' : 'Command name'} value={newRecipeName} onChange={e => setNewRecipeName(e.target.value)} />
                <input className="dsh-lw-input" style={{ flex: 2 }} placeholder="xelatex, bibtex, xelatex, xelatex" value={newRecipeTools} onChange={e => setNewRecipeTools(e.target.value)} />
                <button
                  type="button"
                  className="dsh-lw-btn primary"
                  onClick={() => {
                    if (!newRecipeName.trim()) return
                    const tools = newRecipeTools.split(',').map(s => s.trim()).filter(Boolean)
                    if (tools.length === 0) return
                    const next: LatexRecipeConfig[] = [...config['latex.recipes'], { name: newRecipeName.trim(), tools }]
                    setAndSave('latex.recipes', next)
                    setNewRecipeName('')
                  }}
                >
                  <Plus size={13} />
                  <span>{isZh ? '添加' : 'Add'}</span>
                </button>
              </div>
            </div>
          </SettingRow>
        </div>
      ) : null}

      {/* TAB 3: Preview & Files Linkage */}
      {tab === 'preview' ? (
        <div className="dsh-lw-settings-rows">
          <SettingRow
            label={isZh ? '右侧「文件」树点击 .tex 打开方式' : 'Sidebar Files Click Mode'}
            desc={isZh ? '原生多 Tab 支持 DockKit 自由分屏；聚合工作台将多文件统一收在单个标签页内。' : 'How .tex files opened from DSH Files tree are hosted.'}
          >
            <SegmentedPills<SidebarOpenMode>
              value={config['dsh.sidebar.openMode']}
              options={[
                { value: 'native-tabs', label: isZh ? '原生多 Tab' : 'Native Tabs' },
                { value: 'workbench-tabs', label: isZh ? '聚合工作台' : 'Unified' },
              ]}
              onChange={v => setAndSave('dsh.sidebar.openMode', v)}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? 'PDF 默认预览主题' : 'Default PDF Theme'}
            desc={isZh ? '控制 PDF.js 预览页面的默认滤镜色调，自动模式会随当前界面明暗主题实时切换。' : 'Color filter for PDF.js viewport. Auto adapts to the current UI theme.'}
          >
            <SegmentedPills<PreviewTheme>
              value={config['view.pdf.theme']}
              options={[
                { value: 'auto', label: isZh ? '自动' : 'Auto' },
                { value: 'normal', label: isZh ? '浅色' : 'Light' },
                { value: 'dark', label: isZh ? '深色' : 'Dark' },
                { value: 'sepia', label: isZh ? '护眼' : 'Sepia' },
              ]}
              onChange={v => setAndSave('view.pdf.theme', v)}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? 'HTML 默认预览主题' : 'Default HTML Theme'}
            desc={isZh ? '控制 Pandoc / make4ht HTML 预览界面的默认配色，自动模式会随当前界面明暗主题实时切换。' : 'Color scheme for HTML5 preview. Auto adapts to the current UI theme.'}
          >
            <SegmentedPills<PreviewTheme>
              value={config['html.theme']}
              options={[
                { value: 'auto', label: isZh ? '自动' : 'Auto' },
                { value: 'normal', label: isZh ? '浅色' : 'Light' },
                { value: 'dark', label: isZh ? '深色' : 'Dark' },
                { value: 'sepia', label: isZh ? '护眼' : 'Sepia' },
              ]}
              onChange={v => setAndSave('html.theme', v)}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? '三视图双向同步手势（PDF / HTML）' : 'Sync Gesture (PDF & HTML)'}
            desc={isZh ? '在 PDF 或 HTML 预览中触发三视图同步的手势（自动同步其余已打开视图）。' : 'Gesture to trigger 3-way sync from PDF or HTML preview.'}
          >
            <SegmentedPills<'ctrl-click' | 'double-click'>
              value={config['view.pdf.synctex.keybinding']}
              options={[
                { value: 'ctrl-click', label: 'Ctrl/Cmd + 单击' },
                { value: 'double-click', label: isZh ? '双击' : 'Double-Click' },
              ]}
              onChange={v => setAndSave('view.pdf.synctex.keybinding', v)}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? 'LaTeX 源码同步触发手势' : 'LaTeX Editor Sync Gesture'}
            desc={isZh ? '在 LaTeX 源码编辑器中触发同步到 PDF / HTML 预览的手势，默认跟随上方配置。' : 'Gesture in LaTeX editor to sync visible HTML & PDF previews.'}
          >
            <SegmentedPills<'follow' | 'ctrl-click' | 'double-click'>
              value={config['dsh.editor.synctex.keybinding'] ?? 'follow'}
              options={[
                { value: 'follow', label: isZh ? '跟随上方' : 'Follow Above' },
                { value: 'ctrl-click', label: 'Ctrl/Cmd + 单击' },
                { value: 'double-click', label: isZh ? '双击' : 'Double-Click' },
              ]}
              onChange={v => setAndSave('dsh.editor.synctex.keybinding', v)}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? 'SyncTeX 可执行路径' : 'SyncTeX Executable'}
            desc={isZh ? '通常留作 synctex 即可从 TeX Live PATH 自动定位。' : 'Path to synctex binary.'}
          >
            <input
              className="dsh-lw-input compact"
              value={config['synctex.path']}
              onChange={e => setAutoSave('synctex.path', e.target.value)}
              onBlur={() => { void persistConfig(latestConfigRef.current) }}
            />
          </SettingRow>
        </div>
      ) : null}

      {/* TAB 4: Translation & Fallback */}
      {tab === 'translate' ? (
        <div className="dsh-lw-settings-rows">
          <SettingRow
            label={isZh ? '默认开启 HTML 双语翻译' : 'HTML Bilingual Translation'}
            desc={isZh ? '在 HTML 预览的段落与标题下方自动插入译文对照。' : 'Show inline translations below HTML paragraphs.'}
          >
            <ToggleSwitch
              checked={config['html.translation.enabled']}
              onChange={v => setAndSave('html.translation.enabled', v)}
              label="HTML translation"
            />
          </SettingRow>

          <SettingRow
            label={isZh ? '启用 PDF 翻译浮层' : 'PDF Translation Overlay'}
            desc={isZh ? '在 PDF 预览中按 Alt+单击或开启翻译按钮即可保护公式并翻译当前段落。' : 'Translate clicked PDF paragraphs via SyncTeX.'}
          >
            <ToggleSwitch
              checked={config['view.pdf.translation.enabled']}
              onChange={v => setAndSave('view.pdf.translation.enabled', v)}
              label="PDF translation overlay"
            />
          </SettingRow>

          <SettingRow
            label={isZh ? '主翻译引擎' : 'Primary Engine'}
            desc={primaryTestRes ?? (isZh ? '支持免费 Google、Microsoft、OpenAI 兼容接口或直接复用 DSH 模型。' : 'Select primary translation backend.')}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <SegmentedPills<TranslationEngineName>
                value={config['html.translation.engine']}
                options={[
                  { value: 'google', label: 'Google' },
                  { value: 'microsoft', label: 'Microsoft' },
                  { value: 'ai', label: 'AI API' },
                  { value: 'dsh', label: 'DSH' },
                ]}
                onChange={v => setAndSave('html.translation.engine', v)}
              />
              <button type="button" className="dsh-lw-btn subtle" disabled={testingPrimary} onClick={() => { void runTranslateTest(false) }}>
                {testingPrimary ? '…' : (isZh ? '测试' : 'Test')}
              </button>
            </div>
          </SettingRow>

          <SettingRow
            label={isZh ? '源语言 / 目标语言' : 'Source / Target Language'}
            desc={isZh ? '例如 auto → zh-CN 或 en → zh-CN。' : 'Language codes such as auto and zh-CN.'}
          >
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="dsh-lw-input"
                style={{ width: 92 }}
                value={config['html.translation.sourceLanguage']}
                onChange={e => setAutoSave('html.translation.sourceLanguage', e.target.value)}
                onBlur={() => { void persistConfig(latestConfigRef.current) }}
              />
              <input
                className="dsh-lw-input"
                style={{ width: 92 }}
                value={config['html.translation.targetLanguage']}
                onChange={e => setAutoSave('html.translation.targetLanguage', e.target.value)}
                onBlur={() => { void persistConfig(latestConfigRef.current) }}
              />
            </div>
          </SettingRow>

          {config['html.translation.engine'] === 'ai' ? (
            <>
              <SettingRow label="AI Base URL" desc={isZh ? 'OpenAI 兼容 Chat Completions 地址，输入后自动保存。' : 'OpenAI-compatible endpoint URL (auto-saved).'}>
                <input
                  className="dsh-lw-input compact"
                  value={config['html.translation.ai'].baseUrl}
                  onChange={e => setAutoSave('html.translation.ai', { ...latestConfigRef.current['html.translation.ai'], baseUrl: e.target.value })}
                  onBlur={() => { void persistConfig(latestConfigRef.current) }}
                />
              </SettingRow>
              <SettingRow
                label="AI Model & API Key"
                badge={config['html.translation.ai'].apiKey === '***' ? (isZh ? 'Key 已保存' : 'Key Saved') : undefined}
                desc={isZh ? '密钥以仅当前用户可读权限 (0600) 安全保存，输入后自动保存，点击测试即刻生效。' : 'Model name and API key (auto-saved securely with 0600 permissions).'}
              >
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="dsh-lw-input"
                    style={{ width: 130 }}
                    placeholder="gpt-4o-mini"
                    value={config['html.translation.ai'].model ?? ''}
                    onChange={e => setAutoSave('html.translation.ai', { ...latestConfigRef.current['html.translation.ai'], model: e.target.value })}
                    onBlur={() => { void persistConfig(latestConfigRef.current) }}
                  />
                  <input
                    type="password"
                    className="dsh-lw-input"
                    style={{ width: 160 }}
                    placeholder={config['html.translation.ai'].apiKey === '***'
                      ? (isZh ? '已保存（输入新值覆盖）' : 'Saved (enter to replace)')
                      : (isZh ? '输入 API Key 自动保存' : 'Enter API key')}
                    value={primaryKeyInput}
                    onChange={e => handleKeyInputChange(false, e.target.value)}
                    onBlur={() => { void saveSecretKey(false) }}
                  />
                </div>
              </SettingRow>
            </>
          ) : null}

          {config['html.translation.engine'] === 'microsoft' ? (
            <SettingRow
              label="Microsoft Region & Key"
              badge={config['html.translation.microsoft'].apiKey === '***' ? (isZh ? 'Key 已保存' : 'Key Saved') : undefined}
              desc={isZh ? 'Azure Cognitive Services 区域与订阅密钥，输入后自动保存。' : 'Azure region and subscription key.'}
            >
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="dsh-lw-input"
                  style={{ width: 110 }}
                  placeholder="eastasia"
                  value={config['html.translation.microsoft'].region ?? ''}
                  onChange={e => setAutoSave('html.translation.microsoft', { ...latestConfigRef.current['html.translation.microsoft'], region: e.target.value })}
                  onBlur={() => { void persistConfig(latestConfigRef.current) }}
                />
                <input
                  type="password"
                  className="dsh-lw-input"
                  style={{ width: 160 }}
                  placeholder={config['html.translation.microsoft'].apiKey === '***'
                    ? (isZh ? '已保存（输入新值覆盖）' : 'Saved (enter to replace)')
                    : (isZh ? '输入新 Key 自动保存' : 'New API key')}
                  value={primaryKeyInput}
                  onChange={e => handleKeyInputChange(false, e.target.value)}
                  onBlur={() => { void saveSecretKey(false) }}
                />
              </div>
            </SettingRow>
          ) : null}

          <SettingRow
            label={isZh ? '失败自动回退引擎' : 'Automatic Fallback Engine'}
            desc={fallbackTestRes ?? (isZh ? '主引擎网络异常或限流时自动切换至备用引擎。' : 'Switch to a backup engine if primary fails.')}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {config['html.translation.fallback.enabled'] ? (
                <>
                  <SegmentedPills<TranslationEngineName>
                    value={config['html.translation.fallback.engine']}
                    options={[
                      { value: 'google', label: 'Google' },
                      { value: 'microsoft', label: 'MS' },
                      { value: 'ai', label: 'AI' },
                      { value: 'dsh', label: 'DSH' },
                    ]}
                    onChange={v => setAndSave('html.translation.fallback.engine', v)}
                  />
                  <button type="button" className="dsh-lw-btn subtle" disabled={testingFallback} onClick={() => { void runTranslateTest(true) }}>
                    {testingFallback ? '…' : (isZh ? '测试' : 'Test')}
                  </button>
                </>
              ) : null}
              <ToggleSwitch
                checked={config['html.translation.fallback.enabled']}
                onChange={v => setAndSave('html.translation.fallback.enabled', v)}
                label="Fallback engine"
              />
            </div>
          </SettingRow>

          {config['html.translation.fallback.enabled'] && config['html.translation.fallback.engine'] === 'ai' ? (
            <SettingRow
              label="Fallback AI Key"
              badge={config['html.translation.fallback.ai'].apiKey === '***' ? (isZh ? 'Key 已保存' : 'Key Saved') : undefined}
              desc={isZh ? '回退 AI 接口密钥，输入后自动保存。' : 'Secret key for fallback AI engine.'}
            >
              <input
                type="password"
                className="dsh-lw-input compact"
                placeholder={config['html.translation.fallback.ai'].apiKey === '***'
                  ? (isZh ? '已保存（输入新值覆盖）' : 'Saved (enter to replace)')
                  : (isZh ? '输入新 Key 自动保存' : 'New fallback API key')}
                value={fallbackKeyInput}
                onChange={e => handleKeyInputChange(true, e.target.value)}
                onBlur={() => { void saveSecretKey(true) }}
              />
            </SettingRow>
          ) : null}
        </div>
      ) : null}

      {/* TAB 5: Editor & Agent */}
      {tab === 'editor' ? (
        <div className="dsh-lw-settings-rows">
          <SettingRow
            label={isZh ? '源码编辑器字号' : 'Editor Font Size'}
            desc={isZh ? '调整 CodeMirror 6 LaTeX 编辑器的代码字号。' : 'Font size for CodeMirror 6 editor.'}
          >
            <SegmentedPills
              value={String(config['dsh.editor.fontSize'])}
              options={[
                { value: '12', label: '12px' },
                { value: '13', label: '13px' },
                { value: '14', label: '14px' },
                { value: '15', label: '15px' },
                { value: '16', label: '16px' },
              ]}
              onChange={v => setAndSave('dsh.editor.fontSize', Number(v))}
            />
          </SettingRow>

          <SettingRow
            label={isZh ? '源码编辑器字体' : 'Editor Font Family'}
            desc={isZh ? '选择预设等宽/学术衬线字体，或直接输入本机已安装的 CSS font-family（留空使用系统等宽字体）。' : 'Choose a preset monospace/serif stack or enter any locally installed CSS font-family.'}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', maxWidth: 420 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {[
                  { label: isZh ? '系统等宽' : 'System Mono', value: '' },
                  { label: 'JetBrains Mono', value: "'JetBrains Mono', ui-monospace, Menlo, monospace" },
                  { label: 'Fira Code', value: "'Fira Code', ui-monospace, Menlo, monospace" },
                  { label: 'SF Mono', value: "'SF Mono', Menlo, Monaco, Consolas, monospace" },
                  { label: 'Georgia 衬线', value: "Georgia, 'Noto Serif SC', 'Songti SC', serif" },
                  { label: isZh ? '无衬线' : 'Sans', value: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif" },
                ].map(opt => {
                  const active = (config['dsh.editor.fontFamily'] ?? '') === opt.value
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      className={`dsh-lw-notes-pill ${active ? 'active' : ''}`}
                      onClick={() => setAndSave('dsh.editor.fontFamily', opt.value)}
                      title={opt.value || (isZh ? '恢复系统默认等宽字体' : 'Default system monospace')}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
              <input
                className="dsh-lw-input"
                placeholder={isZh ? "自定义字体，例如: 'Maple Mono', 'PingFang SC', monospace" : "Custom CSS font-family, e.g. 'JetBrains Mono', monospace"}
                value={config['dsh.editor.fontFamily'] ?? ''}
                onChange={e => setAutoSave('dsh.editor.fontFamily', e.target.value)}
                onBlur={() => { void persistConfig(latestConfigRef.current) }}
              />
              <div
                style={{
                  padding: '6px 10px',
                  borderRadius: 6,
                  border: '0.5px solid var(--dsw-alias-border-l2)',
                  background: 'var(--dsw-alias-bg-layer1)',
                  fontSize: config['dsh.editor.fontSize'] || 13,
                  fontFamily: (config['dsh.editor.fontFamily'] ?? '').trim()
                    || 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace',
                  color: 'var(--dsw-alias-label-primary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {`\\section{Introduction} $E = mc^2$ — ${isZh ? '论文写作字体实时预览' : 'Live LaTeX Font Preview'}`}
              </div>
            </div>
          </SettingRow>

          <SettingRow label={isZh ? '自动折行' : 'Word Wrap'} desc={isZh ? '长段落自动在视口内折行显示，减少横向滚动。' : 'Wrap long LaTeX lines.'}>
            <ToggleSwitch checked={config['dsh.editor.wordWrap']} onChange={v => setAndSave('dsh.editor.wordWrap', v)} label="Word wrap" />
          </SettingRow>

          <SettingRow
            label={isZh ? '自动保存模式' : 'Auto Save'}
            desc={isZh ? '类似 VS Code：编辑停止指定时间后自动保存，或在切换标签 / 失焦时自动保存（不会因高频自动保存刷爆论文版本历史）。' : 'VS Code-style auto-save: save after an idle delay or when editor loses focus.'}
          >
            <SegmentedPills<EditorAutoSaveMode>
              value={config['dsh.editor.autoSave'] ?? 'afterDelay'}
              options={[
                { value: 'off', label: isZh ? '关闭' : 'Off' },
                { value: 'afterDelay', label: isZh ? '延迟自动保存' : 'After Delay' },
                { value: 'onFocusChange', label: isZh ? '失焦时保存' : 'On Focus Change' },
              ]}
              onChange={v => setAndSave('dsh.editor.autoSave', v)}
            />
          </SettingRow>

          {(config['dsh.editor.autoSave'] ?? 'afterDelay') === 'afterDelay' ? (
            <SettingRow
              label={isZh ? '自动保存延迟 (ms)' : 'Auto Save Delay (ms)'}
              desc={isZh ? '停止输入后等待多少毫秒自动写入磁盘（范围 200 ~ 60000 ms，默认 1000 ms）。' : 'Idle delay in milliseconds before saving changes (200–60000 ms).'}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <SegmentedPills
                  value={String(config['dsh.editor.autoSaveDelay'] ?? 1000)}
                  options={[
                    { value: '500', label: '500ms' },
                    { value: '1000', label: '1s' },
                    { value: '2000', label: '2s' },
                    { value: '5000', label: '5s' },
                  ]}
                  onChange={v => setAndSave('dsh.editor.autoSaveDelay', Number(v))}
                />
                <input
                  type="number"
                  min={200}
                  max={60000}
                  step={100}
                  className="dsh-lw-input"
                  style={{ width: 88 }}
                  value={config['dsh.editor.autoSaveDelay'] ?? 1000}
                  onChange={e => {
                    const n = Number(e.target.value)
                    if (Number.isFinite(n)) {
                      setAutoSave('dsh.editor.autoSaveDelay', Math.max(200, Math.min(60000, Math.round(n))))
                    }
                  }}
                  onBlur={() => { void persistConfig(latestConfigRef.current) }}
                />
              </div>
            </SettingRow>
          ) : null}

          <SettingRow label={isZh ? '编译前自动保存修改' : 'Auto-Save Before Build'} desc={isZh ? '点击编译时自动保存所有未存盘的 .tex / .bib 标签页。' : 'Save dirty buffers before compiling.'}>
            <ToggleSwitch checked={config['dsh.editor.autoSaveOnBuild']} onChange={v => setAndSave('dsh.editor.autoSaveOnBuild', v)} label="Auto save" />
          </SettingRow>

          <SettingRow label={isZh ? '智能补全（语法 / 括号 / 路径 / 引用）' : 'LaTeX Intellisense'} desc={isZh ? '支持 LaTeX 语法、括号与环境自动配对、项目文件路径（\\input / \\includegraphics / \\bibliography）及 \\label / .bib 补全。' : 'Enable syntax, bracket/env pairing, file path, ref, and citation completion.'}>
            <ToggleSwitch checked={config['intellisense.enabled']} onChange={v => setAndSave('intellisense.enabled', v)} label="Intellisense" />
          </SettingRow>

          <SettingRow
            label={isZh ? '英语单词补全与释义提示' : 'English Word Completion & Definitions'}
            desc={isZh ? '默认启用：输入英文单词时以语法补全同款弹窗展示候选词、音标与中英文释义（支持本地词典或 AI 上下文纠错补全）。' : 'Enabled by default: shows word candidates with IPA phonetics and definitions in the autocomplete popup (local dictionary or AI contextual mode).'}
            badge={config['dsh.completion.dictionary.enabled'] !== false
              ? ((config['dsh.completion.dictionary.source'] ?? 'dictionary') === 'ai'
                ? 'AI'
                : (dictStatus?.installed ? 'ECDICT' : (isZh ? '内置学术词库' : 'Built-in')))
              : undefined}
          >
            <ToggleSwitch
              checked={config['dsh.completion.dictionary.enabled'] !== false}
              onChange={v => setAndSave('dsh.completion.dictionary.enabled', v)}
              label="English word completion"
            />
          </SettingRow>

          {config['dsh.completion.dictionary.enabled'] !== false ? (
            <>
              <SettingRow
                label={isZh ? '单词补全来源' : 'Word Completion Source'}
                desc={isZh
                  ? '「词典」模式零延迟离线检索本地词库与文档词汇；「AI」模式结合上下文智能联想并自动容错拼写错误。'
                  : 'Dictionary mode performs instant offline prefix lookup; AI mode suggests context-aware and typo-tolerant words.'}
              >
                <SegmentedPills<WordCompletionSource>
                  value={config['dsh.completion.dictionary.source'] ?? 'dictionary'}
                  options={[
                    { value: 'dictionary', label: isZh ? '词典' : 'Dictionary' },
                    { value: 'ai', label: 'AI' },
                  ]}
                  onChange={v => setAndSave('dsh.completion.dictionary.source', v)}
                />
              </SettingRow>

              {(config['dsh.completion.dictionary.source'] ?? 'dictionary') === 'dictionary' ? (
                <SettingRow
                  label={isZh ? '开源英汉词典（ECDICT）' : 'Open-Source Dictionary (ECDICT)'}
                  desc={isZh
                    ? '已内置核心词频版 ECDICT（5.8 万常用/学术/考纲词，仅 3.6 MB，按真实词频 + 最近高频使用排序，离线开箱即用）；如需冷僻词或学科专有名词，可下载全量扩展版。'
                    : 'Core frequency-ranked ECDICT (58k words, 3.6 MB) is bundled offline out of the box and ranked by corpus frequency + your recent usage. Optionally download the full extended edition for rare/specialized terms.'}
                >
                  <div className="dsh-lw-dict-card">
                    <div className="dsh-lw-dict-meta">
                      <span style={{ fontWeight: 600 }}>
                        {dictStatus?.installed
                          ? (dictStatus.bundled
                            ? (isZh
                              ? `已内置核心词频版 ECDICT（${dictStatus.wordCount.toLocaleString()} 词 · ${(dictStatus.diskBytes / (1024 * 1024)).toFixed(2)} MB）`
                              : `Bundled Core ECDICT (${dictStatus.wordCount.toLocaleString()} words · ${(dictStatus.diskBytes / (1024 * 1024)).toFixed(2)} MB)`)
                            : (isZh
                              ? `已安装全量扩展词典（${dictStatus.wordCount.toLocaleString()} 词 · ${(dictStatus.diskBytes / (1024 * 1024)).toFixed(1)} MB，含冷僻/专业词）`
                              : `Full Extended ECDICT installed (${dictStatus.wordCount.toLocaleString()} words · ${(dictStatus.diskBytes / (1024 * 1024)).toFixed(1)} MB)`))
                          : (isZh
                            ? `当前使用内置学术词库（${dictStatus?.builtinCount ?? 230} 词）`
                            : `Using built-in academic dictionary (${dictStatus?.builtinCount ?? 230} words)`)}
                      </span>
                      <span style={{ fontSize: 10.5, color: 'var(--lw-fg-tertiary)' }}>MIT</span>
                    </div>

                    {dictStatus?.downloading ? (
                      <>
                        <div className="dsh-lw-dict-progress-track">
                          <div
                            className={`dsh-lw-dict-progress-bar ${dictStatus.totalBytes > 0 ? '' : 'indeterminate'}`}
                            style={
                              dictStatus.totalBytes > 0
                                ? { width: `${Math.min(100, Math.round((dictStatus.downloadedBytes / dictStatus.totalBytes) * 100))}%` }
                                : undefined
                            }
                          />
                        </div>
                        <div className="dsh-lw-dict-sub">
                          {dictStatus.phase === 'indexing'
                            ? (isZh
                              ? `正在构建全量词典索引（已解析 ${dictStatus.parsedCount.toLocaleString()} 词）…`
                              : `Building full extended index (${dictStatus.parsedCount.toLocaleString()} words)…`)
                            : (isZh
                              ? `正在下载全量词典：已接收 ${(dictStatus.downloadedBytes / (1024 * 1024)).toFixed(1)} MB · 已解析 ${dictStatus.parsedCount.toLocaleString()} 词…`
                              : `Downloading full dictionary: ${(dictStatus.downloadedBytes / (1024 * 1024)).toFixed(1)} MB · ${dictStatus.parsedCount.toLocaleString()} words…`)}
                        </div>
                      </>
                    ) : null}

                    {dictStatus?.error && !dictStatus.downloading ? (
                      <div style={{ fontSize: 11.5, color: '#dc2626' }}>
                        {isZh ? `下载失败：${dictStatus.error}` : `Download failed: ${dictStatus.error}`}
                      </div>
                    ) : null}

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={`dsh-lw-btn ${dictStatus?.edition === 'full' ? 'subtle' : 'primary'}`}
                        disabled={dictBusy || Boolean(dictStatus?.downloading)}
                        onClick={() => { void handleDownloadDictionary() }}
                      >
                        {dictStatus?.downloading ? <Loader2 size={12} className="dsh-lw-spin" /> : <Download size={12} />}
                        <span>
                          {dictStatus?.downloading
                            ? (isZh ? '下载中…' : 'Downloading…')
                            : dictStatus?.edition === 'full'
                              ? (isZh ? '重新下载全量扩展词典' : 'Redownload Full Edition')
                              : (isZh ? '下载全量扩展词典（含冷僻词/专业词）' : 'Download Full Extended Dictionary')}
                        </span>
                      </button>
                      {dictStatus?.installed && !dictStatus.bundled && !dictStatus.downloading ? (
                        <button
                          type="button"
                          className="dsh-lw-btn subtle"
                          disabled={dictBusy}
                          onClick={() => { void handleDeleteDictionary() }}
                        >
                          <Trash2 size={12} />
                          <span>{dictStatus.bundledWordCount ? (isZh ? '恢复内置核心版' : 'Restore Bundled Core') : (isZh ? '移除扩展词典' : 'Remove')}</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                </SettingRow>
              ) : (
                <SettingRow
                  label={isZh ? '单词补全 AI 模型（独立配置）' : 'Word Completion AI Model'}
                  desc={isZh
                    ? '为「AI 单词补全」单独选择响应更快的 DSH 模型（带上下文缓存，同上下文瞬间命中）；留空则跟随 Tab 补全模型或自动选用首个可用模型。'
                    : 'Choose a dedicated fast DSH model for AI word completion (with context caching). Leave empty to follow the Tab AI model or auto-select.'}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <select
                      className="dsh-lw-sselect"
                      style={{ minWidth: 220, maxWidth: 290 }}
                      value={
                        config['dsh.completion.dictionary.ai.provider'] && config['dsh.completion.dictionary.ai.model']
                          ? `${config['dsh.completion.dictionary.ai.provider']}::${config['dsh.completion.dictionary.ai.model']}`
                          : ''
                      }
                      onChange={e => {
                        const val = e.target.value
                        let provider = ''
                        let model = ''
                        if (val.includes('::')) {
                          const idx = val.indexOf('::')
                          provider = val.slice(0, idx)
                          model = val.slice(idx + 2)
                        }
                        const next: LatexWorkshopConfig = {
                          ...latestConfigRef.current,
                          'dsh.completion.dictionary.ai.provider': provider,
                          'dsh.completion.dictionary.ai.model': model,
                        }
                        latestConfigRef.current = next
                        setConfig(next)
                        void persistConfig(next)
                      }}
                    >
                      <option value="">
                        {dshModelsAvailable
                          ? (isZh ? '跟随 Tab 补全模型 / 自动' : 'Follow Tab AI / Auto')
                          : (isZh ? '未检测到可用 DSH 模型' : 'No DSH models available')}
                      </option>
                      {config['dsh.completion.dictionary.ai.provider'] &&
                      config['dsh.completion.dictionary.ai.model'] &&
                      !dshModels.some(
                        g =>
                          g.id === config['dsh.completion.dictionary.ai.provider'] &&
                          g.models.some(m => m.id === config['dsh.completion.dictionary.ai.model']),
                      ) ? (
                        <option value={`${config['dsh.completion.dictionary.ai.provider']}::${config['dsh.completion.dictionary.ai.model']}`}>
                          {config['dsh.completion.dictionary.ai.provider']} / {config['dsh.completion.dictionary.ai.model']}
                        </option>
                      ) : null}
                      {dshModels.map(group => (
                        <optgroup key={group.id} label={group.name}>
                          {group.models.map(m => (
                            <option key={`${group.id}::${m.id}`} value={`${group.id}::${m.id}`}>
                              {m.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="dsh-lw-btn icon-only"
                      disabled={modelsLoading}
                      onClick={() => { void refreshDshModels(true) }}
                      title={isZh ? '刷新 DSH 模型列表' : 'Refresh DSH models'}
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>
                </SettingRow>
              )}
            </>
          ) : null}

          <SettingRow
            label={isZh ? 'AI 上下文智能补全（Tab 虚影）' : 'AI Contextual Inline Completion (Tab Ghost Text)'}
            desc={isZh ? '类似 VS Code / Cursor 的 Tab 虚影补全：默认关闭，开启后在输入停顿时调用所选 DSH 模型预测后续 LaTeX 内容，按 Tab 接受、Esc 取消。' : 'Cursor/VS Code-style inline ghost-text suggestions powered by a DSH model (disabled by default). Press Tab to accept, Esc to dismiss.'}
            badge={config['dsh.completion.ai.enabled'] ? (isZh ? '已开启' : 'ON') : undefined}
          >
            <ToggleSwitch
              checked={Boolean(config['dsh.completion.ai.enabled'])}
              onChange={v => setAndSave('dsh.completion.ai.enabled', v)}
              label="AI inline completion"
            />
          </SettingRow>

          {config['dsh.completion.ai.enabled'] ? (
            <>
              <SettingRow
                label={isZh ? 'Tab 补全 AI 模型（DSH 已配置模型）' : 'Tab AI Completion Model (DSH)'}
                desc={isZh
                  ? '供 Tab 虚影补全使用；直接复用 DeepSeek Harness 已配置的模型列表，留空则自动选用首个可用模型。'
                  : 'Used for Tab inline ghost completion. Leave empty to use the first available DSH model.'}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <select
                    className="dsh-lw-sselect"
                    style={{ minWidth: 220, maxWidth: 290 }}
                    value={
                      config['dsh.completion.ai.provider'] && config['dsh.completion.ai.model']
                        ? `${config['dsh.completion.ai.provider']}::${config['dsh.completion.ai.model']}`
                        : ''
                    }
                    onChange={e => {
                      const val = e.target.value
                      let provider = ''
                      let model = ''
                      if (val.includes('::')) {
                        const idx = val.indexOf('::')
                        provider = val.slice(0, idx)
                        model = val.slice(idx + 2)
                      }
                      const next: LatexWorkshopConfig = {
                        ...latestConfigRef.current,
                        'dsh.completion.ai.provider': provider,
                        'dsh.completion.ai.model': model,
                      }
                      latestConfigRef.current = next
                      setConfig(next)
                      void persistConfig(next)
                    }}
                  >
                    <option value="">
                      {dshModelsAvailable
                        ? (isZh ? '自动（首个可用 DSH 模型）' : 'Auto (First available DSH model)')
                        : (isZh ? '未检测到可用 DSH 模型' : 'No DSH models available')}
                    </option>
                    {config['dsh.completion.ai.provider'] &&
                    config['dsh.completion.ai.model'] &&
                    !dshModels.some(
                      g =>
                        g.id === config['dsh.completion.ai.provider'] &&
                        g.models.some(m => m.id === config['dsh.completion.ai.model']),
                    ) ? (
                      <option value={`${config['dsh.completion.ai.provider']}::${config['dsh.completion.ai.model']}`}>
                        {config['dsh.completion.ai.provider']} / {config['dsh.completion.ai.model']}
                      </option>
                    ) : null}
                    {dshModels.map(group => (
                      <optgroup key={group.id} label={group.name}>
                        {group.models.map(m => (
                          <option key={`${group.id}::${m.id}`} value={`${group.id}::${m.id}`}>
                            {m.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="dsh-lw-btn icon-only"
                    disabled={modelsLoading}
                    onClick={() => { void refreshDshModels(true) }}
                    title={isZh ? '刷新 DSH 模型列表' : 'Refresh DSH models'}
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>
              </SettingRow>

              {config['dsh.completion.ai.enabled'] ? (
                <SettingRow
                  label={isZh ? 'AI 补全触发延迟' : 'AI Completion Trigger Delay'}
                  desc={isZh ? '输入停顿多久后触发一次虚影补全请求（延迟越短响应越快，但请求次数更多）。' : 'Idle debounce delay before requesting an inline AI suggestion.'}
                >
                  <SegmentedPills
                    value={String(config['dsh.completion.ai.debounceMs'] ?? 250)}
                    options={[
                      { value: '180', label: '180ms' },
                      { value: '250', label: '250ms' },
                      { value: '450', label: '450ms' },
                      { value: '700', label: '700ms' },
                    ]}
                    onChange={v => setAndSave('dsh.completion.ai.debounceMs', Number(v))}
                  />
                </SettingRow>
              ) : null}
            </>
          ) : null}

          <SettingRow label={isZh ? '大纲包含图表并联动预览' : 'Outline Floats & Sync'} desc={isZh ? '在大纲中展示 Figure / Table，点击章节时同步滚动 PDF 与 HTML。' : 'Include figures/tables and sync preview on outline click.'}>
            <ToggleSwitch
              checked={config['view.outline.sync.viewer']}
              onChange={v => {
                const next = { ...config, 'view.outline.sync.viewer': v, 'view.outline.floats.enabled': v }
                setConfig(next)
                void persistConfig(next)
              }}
              label="Outline sync"
            />
          </SettingRow>

          <SettingRow label={isZh ? '向 AI Agent 暴露原生 LaTeX 工具' : 'Expose Agent LaTeX Tools'} desc={isZh ? '允许 Agent 直接调用 latex_build、latex_diagnostics、latex_outline 与 latex_wordcount。' : 'Allow DSH Agent to compile and inspect LaTeX projects.'}>
            <ToggleSwitch checked={config['dsh.agentTools.enabled']} onChange={v => setAndSave('dsh.agentTools.enabled', v)} label="Agent tools" />
          </SettingRow>
        </div>
      ) : null}

      {/* TAB 6: Lint, Format & Clean */}
      {tab === 'lint' ? (
        <div className="dsh-lw-settings-rows">
          <SettingRow label="ChkTeX" desc={isZh ? '启用 ChkTeX 静态语法与排版建议检查。' : 'Run ChkTeX linter.'}>
            <ToggleSwitch checked={config['linting.chktex.enabled']} onChange={v => setAndSave('linting.chktex.enabled', v)} label="ChkTeX" />
          </SettingRow>

          <SettingRow label="LaCheck" desc={isZh ? '启用 LaCheck 括号与环境匹配检查。' : 'Run LaCheck linter.'}>
            <ToggleSwitch checked={config['linting.lacheck.enabled']} onChange={v => setAndSave('linting.lacheck.enabled', v)} label="LaCheck" />
          </SettingRow>

          <SettingRow label={isZh ? '跨文件重复 Label 检查' : 'Duplicate Label Detection'} desc={isZh ? '扫描整个论文 \\input 依赖图，及时标出冲突的 \\label。' : 'Detect duplicate \\label definitions across included files.'}>
            <ToggleSwitch checked={config['linting.duplicateLabel.enabled']} onChange={v => setAndSave('linting.duplicateLabel.enabled', v)} label="Duplicate label" />
          </SettingRow>

          <SettingRow label={isZh ? 'LaTeX 代码格式化工具' : 'LaTeX Formatter'} desc={isZh ? '点击工具栏「格式化」时调用的外部格式化器。' : 'External LaTeX formatter.'}>
            <SegmentedPills<'latexindent' | 'tex-fmt' | 'none'>
              value={config['formatting.latex']}
              options={[
                { value: 'latexindent', label: 'latexindent' },
                { value: 'tex-fmt', label: 'tex-fmt' },
                { value: 'none', label: isZh ? '关闭' : 'Off' },
              ]}
              onChange={v => setAndSave('formatting.latex', v)}
            />
          </SettingRow>

          <SettingRow label={isZh ? 'BibTeX 自动按键排序' : 'Sort BibTeX Entries'} desc={isZh ? '格式化 .bib 文件时按引用键字母顺序排列条目。' : 'Sort .bib entries alphabetically when formatting.'}>
            <ToggleSwitch checked={config['bibtex-format.sort.enabled']} onChange={v => setAndSave('bibtex-format.sort.enabled', v)} label="Sort BibTeX" />
          </SettingRow>

          <SettingRow label={isZh ? '辅助文件清理方式' : 'Aux File Clean Method'} desc={isZh ? '选择按后缀通配符清理或调用 latexmk -c。' : 'How auxiliary files are removed.'}>
            <SegmentedPills<'glob' | 'latexmk'>
              value={config['latex.clean.method']}
              options={[
                { value: 'glob', label: 'Glob 清单' },
                { value: 'latexmk', label: 'latexmk -c' },
              ]}
              onChange={v => setAndSave('latex.clean.method', v)}
            />
          </SettingRow>

          <SettingRow label={isZh ? '清理后缀清单' : 'Clean Globs'} desc={isZh ? '逗号分隔的通配符列表（如 *.aux, *.log, *.bbl），输入后自动保存。' : 'Comma-separated glob patterns.'} stacked>
            <input
              className="dsh-lw-input"
              value={config['latex.clean.fileTypes'].join(', ')}
              onChange={e => setAutoSave('latex.clean.fileTypes', e.target.value.split(',').map(s => s.trim()).filter(Boolean))}
              onBlur={() => { void persistConfig(latestConfigRef.current) }}
            />
          </SettingRow>
        </div>
      ) : null}
    </div>
  )
}
