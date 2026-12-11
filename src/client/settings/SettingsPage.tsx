/**
 * 7-tab Visual Settings Center for `dsh-latex-workshop`.
 * Registered in both `settings.section` (top-level Settings rail, compatible with dsh-settings-plus)
 * and `plugins.bundle.config` (one-click from Plugins manager).
 */
import { useEffect, useState } from 'react'
import { DEFAULT_CONFIG, PRESET_PROFILES } from '../../shared/defaults.js'
import type {
  AutoBuildMode,
  LatexRecipeConfig,
  LatexWorkshopConfig,
  PreviewTheme,
  SidebarOpenMode,
  ToolEnvCheck,
  TranslationEngineName,
  ViewMode,
} from '../../shared/types.js'
import { latexApi } from '../api.js'
import { tText, type PluginLang } from '../i18n.js'

type SettingsTab = 'presets' | 'compile' | 'preview' | 'translate' | 'editor' | 'lint' | 'import'

export interface CredentialsRemoteLike {
  set?(ref: string, value: string): Promise<unknown>
}

export interface SettingsPageProps {
  lang: PluginLang
  credentials?: CredentialsRemoteLike
}

export function SettingsPage({ lang, credentials }: SettingsPageProps) {
  const [tab, setTab] = useState<SettingsTab>('presets')
  const [config, setConfig] = useState<LatexWorkshopConfig>(() => structuredClone(DEFAULT_CONFIG))
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [envTools, setEnvTools] = useState<ToolEnvCheck[]>([])
  const [envLoading, setEnvLoading] = useState(false)

  // Translation test state
  const [testingPrimary, setTestingPrimary] = useState(false)
  const [primaryTestRes, setPrimaryTestRes] = useState<string | null>(null)
  const [testingFallback, setTestingFallback] = useState(false)
  const [fallbackTestRes, setFallbackTestRes] = useState<string | null>(null)
  const [primaryKeyInput, setPrimaryKeyInput] = useState('')
  const [fallbackKeyInput, setFallbackKeyInput] = useState('')

  // VS Code Import/Export & All-keys search
  const [importText, setImportText] = useState('')
  const [keySearch, setKeySearch] = useState('')
  const [newRecipeName, setNewRecipeName] = useState('')
  const [newRecipeTools, setNewRecipeTools] = useState('xelatex, bibtex, xelatex, xelatex')

  const notify = (msg: string): void => {
    setToast(msg)
    setTimeout(() => setToast(prev => (prev === msg ? null : prev)), 3200)
  }

  useEffect(() => {
    void latexApi.getConfig()
      .then(res => { setConfig(res.config); setLoading(false) })
      .catch(() => setLoading(false))
    void refreshEnv()
  }, [])

  const refreshEnv = async (): Promise<void> => {
    setEnvLoading(true)
    try {
      const res = await latexApi.envCheck()
      setEnvTools(res.tools)
    } catch { /* ignore */ }
    finally { setEnvLoading(false) }
  }

  const updateField = <K extends keyof LatexWorkshopConfig>(key: K, value: LatexWorkshopConfig[K]): void => {
    setConfig(prev => ({ ...prev, [key]: value }))
  }

  const saveAll = async (overrideConfig?: LatexWorkshopConfig): Promise<void> => {
    setSaving(true)
    try {
      const target = overrideConfig ?? config
      // Store typed API keys securely through DSH credentials service if available
      if (primaryKeyInput.trim()) {
        const eng = target['html.translation.engine']
        const ref = eng === 'microsoft'
          ? 'dsh-latex-workshop.microsoft.apiKey'
          : 'dsh-latex-workshop.ai.apiKey'
        if (credentials?.set) {
          await credentials.set(ref, primaryKeyInput.trim())
        } else if (eng === 'microsoft') {
          target['html.translation.microsoft'].apiKey = primaryKeyInput.trim()
        } else if (eng === 'ai') {
          target['html.translation.ai'].apiKey = primaryKeyInput.trim()
        }
        setPrimaryKeyInput('')
      }
      if (fallbackKeyInput.trim()) {
        const eng = target['html.translation.fallback.engine']
        const ref = eng === 'microsoft'
          ? 'dsh-latex-workshop.fallback.microsoft.apiKey'
          : 'dsh-latex-workshop.fallback.ai.apiKey'
        if (credentials?.set) {
          await credentials.set(ref, fallbackKeyInput.trim())
        } else if (eng === 'microsoft') {
          target['html.translation.fallback.microsoft'].apiKey = fallbackKeyInput.trim()
        } else if (eng === 'ai') {
          target['html.translation.fallback.ai'].apiKey = fallbackKeyInput.trim()
        }
        setFallbackKeyInput('')
      }
      const res = await latexApi.saveConfig(target, 'global')
      setConfig(res.config)
      notify(tText(lang, 'savedToast'))
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const applyPreset = async (patch: Partial<LatexWorkshopConfig>, name: string): Promise<void> => {
    const merged = { ...config, ...patch }
    setConfig(merged)
    await saveAll(merged)
    notify(`${name} ✓`)
  }

  const runTranslateTest = async (isFallback: boolean): Promise<void> => {
    const engine = isFallback ? config['html.translation.fallback.engine'] : config['html.translation.engine']
    if (isFallback) setTestingFallback(true)
    else setTestingPrimary(true)
    try {
      const res = await latexApi.testTranslation(engine, isFallback, config)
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

  const handleImportVsCode = async (): Promise<void> => {
    try {
      const parsed = JSON.parse(importText) as Record<string, unknown>
      const res = await latexApi.importVsCodeConfig(parsed)
      setConfig(res.config)
      notify(`Imported ${res.importedKeys.length} LaTeX-Workshop key(s)`)
    } catch (err) {
      notify(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleExportVsCode = async (): Promise<void> => {
    try {
      const exported = await latexApi.exportVsCodeConfig()
      setImportText(JSON.stringify(exported, null, 2))
      notify('Exported VS Code JSON below')
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err))
    }
  }

  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'presets', label: tText(lang, 'secPresets') },
    { id: 'compile', label: tText(lang, 'secCompile') },
    { id: 'preview', label: tText(lang, 'secPreview') },
    { id: 'translate', label: tText(lang, 'secTranslate') },
    { id: 'editor', label: tText(lang, 'secEditor') },
    { id: 'lint', label: tText(lang, 'secLint') },
    { id: 'import', label: tText(lang, 'secImport') },
  ]

  if (loading) {
    return <div className="dsh-lw-settings">Loading LaTeX Workshop settings…</div>
  }

  return (
    <div className="dsh-lw-settings">
      <div className="dsh-lw-settings-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>{tText(lang, 'settingsTitle')}</h2>
          <p style={{ margin: '4px 0 0', opacity: 0.72, fontSize: 12.5 }}>{tText(lang, 'settingsSubtitle')}</p>
        </div>
        <button type="button" className="dsh-lw-btn primary" disabled={saving} onClick={() => { void saveAll() }}>
          {saving ? tText(lang, 'saving') : tText(lang, 'saveSettings')}
        </button>
      </div>

      {toast ? (
        <div style={{ padding: '8px 12px', borderRadius: 8, background: 'rgba(37, 99, 235, 0.12)', color: '#2563eb', fontSize: 12.5 }}>
          {toast}
        </div>
      ) : null}

      <div className="dsh-lw-settings-tabs">
        {tabs.map(item => (
          <button
            key={item.id}
            type="button"
            className={`dsh-lw-btn ${tab === item.id ? 'active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Presets & Toolchain Health */}
      {tab === 'presets' ? (
        <>
          <div className="dsh-lw-settings-card">
            <strong>{lang === 'zh' ? '一键场景预设' : 'One-Click Presets'}</strong>
            <div className="dsh-lw-preset-grid">
              {PRESET_PROFILES.map(p => (
                <button
                  key={p.id}
                  type="button"
                  className="dsh-lw-preset-card"
                  onClick={() => { void applyPreset(p.patch, lang === 'zh' ? p.nameZh : p.nameEn) }}
                >
                  <strong style={{ fontSize: 13 }}>{lang === 'zh' ? p.nameZh : p.nameEn}</strong>
                  <span style={{ fontSize: 11.5, opacity: 0.75 }}>{lang === 'zh' ? p.descriptionZh : p.descriptionEn}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="dsh-lw-settings-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong>{lang === 'zh' ? '本机 TeX / Pandoc / SyncTeX 工具链健康自检' : 'Local Toolchain Health Check'}</strong>
              <button type="button" className="dsh-lw-btn" disabled={envLoading} onClick={() => { void refreshEnv() }}>
                {tText(lang, 'envRefresh')}
              </button>
            </div>
            <div className="dsh-lw-env-grid">
              {envTools.map(tool => (
                <div
                  key={tool.name}
                  style={{
                    padding: '6px 9px',
                    borderRadius: 6,
                    border: '1px solid var(--border-color, rgba(148,163,184,0.28))',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                  title={tool.resolvedPath || 'Not found in PATH'}
                >
                  <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{tool.name}</span>
                  <span className={`dsh-lw-badge ${tool.available ? 'ok' : 'error'}`}>
                    {tool.available ? '✓' : '✗'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {/* TAB 2: Compile & Visual Recipe Builder */}
      {tab === 'compile' ? (
        <>
          <div className="dsh-lw-settings-card">
            <strong>{lang === 'zh' ? '基础编译选项' : 'Core Compilation'}</strong>
            <div className="dsh-lw-form-row">
              <label>{lang === 'zh' ? '输出目录 (latex.outDir)' : 'Output Directory (latex.outDir)'}</label>
              <input className="dsh-lw-input" value={config['latex.outDir']} onChange={e => updateField('latex.outDir', e.target.value)} />
            </div>
            <div className="dsh-lw-form-row">
              <label>{lang === 'zh' ? '默认编译配方' : 'Default Recipe'}</label>
              <select className="dsh-lw-input" value={config['latex.recipe.default']} onChange={e => updateField('latex.recipe.default', e.target.value)}>
                <option value="first">first</option>
                <option value="lastUsed">lastUsed</option>
                {config['latex.recipes'].map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
              </select>
            </div>
            <div className="dsh-lw-form-row">
              <label>{lang === 'zh' ? '自动编译触发时机' : 'Auto-Build Trigger'}</label>
              <select className="dsh-lw-input" value={config['latex.autoBuild.run']} onChange={e => updateField('latex.autoBuild.run', e.target.value as AutoBuildMode)}>
                <option value="onFileChange">onFileChange（文件变更即编，兼容 Agent 改稿）</option>
                <option value="onSave">onSave（仅手动保存时编）</option>
                <option value="never">never（仅手动点击编译）</option>
              </select>
            </div>
            <div className="dsh-lw-form-row">
              <label>{lang === 'zh' ? '并行编译 HTML + PDF' : 'Parallel HTML + PDF Build'}</label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={config['htmlPdf.build.parallel.enabled']} onChange={e => updateField('htmlPdf.build.parallel.enabled', e.target.checked)} />
                <span>{lang === 'zh' ? '点击「编译」时同时生成 PDF 与 Pandoc/make4ht HTML' : 'Build PDF and HTML simultaneously'}</span>
              </label>
            </div>
            <div className="dsh-lw-form-row">
              <label>{lang === 'zh' ? 'HTML 编译配方 / 输出目录' : 'HTML Recipe / OutDir'}</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <select className="dsh-lw-input" value={config['html.recipe']} onChange={e => updateField('html.recipe', e.target.value)}>
                  <option value="pandoc">pandoc</option>
                  <option value="make4ht">make4ht</option>
                </select>
                <input className="dsh-lw-input" value={config['html.outDir']} onChange={e => updateField('html.outDir', e.target.value)} placeholder=".output" />
              </div>
            </div>
            <div className="dsh-lw-form-row">
              <label>Docker 编译模式</label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={config['docker.enabled']} onChange={e => updateField('docker.enabled', e.target.checked)} />
                <input className="dsh-lw-input" value={config['docker.image.latex']} onChange={e => updateField('docker.image.latex', e.target.value)} placeholder="texlive/texlive:latest" />
              </div>
            </div>
          </div>

          <div className="dsh-lw-settings-card">
            <strong>{lang === 'zh' ? '可视化 Recipe 编排' : 'Visual Recipe List'}</strong>
            {config['latex.recipes'].map((recipe, idx) => (
              <div key={recipe.name + idx} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border-color, rgba(148,163,184,0.25))' }}>
                <span style={{ fontWeight: 600, minWidth: 160 }}>{recipe.name}</span>
                <span style={{ flex: 1, fontFamily: 'monospace', fontSize: 12, opacity: 0.8 }}>{recipe.tools.join(' → ')}</span>
                <button
                  type="button"
                  className="dsh-lw-btn"
                  disabled={idx === 0}
                  onClick={() => {
                    const next = [...config['latex.recipes']]
                    ;[next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!]
                    updateField('latex.recipes', next)
                  }}
                >↑</button>
                <button
                  type="button"
                  className="dsh-lw-btn danger"
                  onClick={() => {
                    updateField('latex.recipes', config['latex.recipes'].filter((_, i) => i !== idx))
                  }}
                >×</button>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <input className="dsh-lw-input" placeholder="新配方名称 (如 xelatex+biber)" value={newRecipeName} onChange={e => setNewRecipeName(e.target.value)} />
              <input className="dsh-lw-input" placeholder="工具链 (逗号分隔，如 xelatex, biber, xelatex)" value={newRecipeTools} onChange={e => setNewRecipeTools(e.target.value)} />
              <button
                type="button"
                className="dsh-lw-btn"
                onClick={() => {
                  if (!newRecipeName.trim()) return
                  const tools = newRecipeTools.split(',').map(s => s.trim()).filter(Boolean)
                  if (tools.length === 0) return
                  const next: LatexRecipeConfig[] = [...config['latex.recipes'], { name: newRecipeName.trim(), tools }]
                  updateField('latex.recipes', next)
                  setNewRecipeName('')
                }}
              >+ 添加</button>
            </div>
          </div>
        </>
      ) : null}

      {/* TAB 3: View, Sidebar Multi-File Mode & SyncTeX */}
      {tab === 'preview' ? (
        <div className="dsh-lw-settings-card">
          <strong>{lang === 'zh' ? 'DSH 双表面与多文件联动设置' : 'DSH Dual-Surface & Multi-File Layout'}</strong>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '右侧「文件」树点击 .tex 打开方式' : 'Sidebar Files Click Behavior'}</label>
            <select className="dsh-lw-input" value={config['dsh.sidebar.openMode']} onChange={e => updateField('dsh.sidebar.openMode', e.target.value as SidebarOpenMode)}>
              <option value="native-tabs">模式 A：DSH 原生多 Tab + 分屏预览（推荐）</option>
              <option value="workbench-tabs">模式 B：统一聚合进 LaTeX 工作台标签栏</option>
            </select>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '侧边栏默认视图' : 'Sidebar Default View'}</label>
            <select className="dsh-lw-input" value={config['dsh.sidebar.defaultView']} onChange={e => updateField('dsh.sidebar.defaultView', e.target.value as ViewMode)}>
              <option value="pdf">PDF</option>
              <option value="html">HTML</option>
              <option value="latex">LaTeX</option>
              <option value="latex-pdf">LaTeX + PDF</option>
              <option value="html-pdf">HTML + PDF</option>
            </select>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '会话顶栏 Tab 默认视图' : 'Full Tab Default View'}</label>
            <select className="dsh-lw-input" value={config['dsh.tab.defaultView']} onChange={e => updateField('dsh.tab.defaultView', e.target.value as ViewMode)}>
              <option value="latex-pdf">LaTeX + PDF</option>
              <option value="html-pdf">HTML + PDF</option>
              <option value="latex-html">LaTeX + HTML</option>
              <option value="triple">三栏（LaTeX + HTML + PDF）</option>
              <option value="pdf">仅 PDF</option>
              <option value="html">仅 HTML</option>
              <option value="latex">仅 LaTeX</option>
            </select>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? 'PDF / HTML 预览主题' : 'Preview Theme'}</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <select className="dsh-lw-input" value={config['view.pdf.theme']} onChange={e => updateField('view.pdf.theme', e.target.value as PreviewTheme)}>
                <option value="normal">PDF: 浅色</option>
                <option value="dark">PDF: 深色</option>
                <option value="sepia">PDF: 护眼</option>
              </select>
              <select className="dsh-lw-input" value={config['html.theme']} onChange={e => updateField('html.theme', e.target.value as PreviewTheme)}>
                <option value="normal">HTML: 浅色</option>
                <option value="dark">HTML: 深色</option>
                <option value="sepia">HTML: 护眼</option>
              </select>
            </div>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? 'PDF 反向 SyncTeX 触发方式' : 'Reverse SyncTeX Trigger'}</label>
            <select className="dsh-lw-input" value={config['view.pdf.synctex.keybinding']} onChange={e => updateField('view.pdf.synctex.keybinding', e.target.value as 'ctrl-click' | 'double-click')}>
              <option value="ctrl-click">Ctrl / Cmd + 单击</option>
              <option value="double-click">双击 PDF</option>
            </select>
          </div>
          <div className="dsh-lw-form-row">
            <label>SyncTeX 可执行路径</label>
            <input className="dsh-lw-input" value={config['synctex.path']} onChange={e => updateField('synctex.path', e.target.value)} />
          </div>
        </div>
      ) : null}

      {/* TAB 4: Translation & Fallback */}
      {tab === 'translate' ? (
        <>
          <div className="dsh-lw-settings-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong>{lang === 'zh' ? '主翻译引擎（HTML 双语对照 + PDF 翻译浮层）' : 'Primary Translation Engine'}</strong>
              <button type="button" className="dsh-lw-btn" disabled={testingPrimary} onClick={() => { void runTranslateTest(false) }}>
                {testingPrimary ? tText(lang, 'testing') : tText(lang, 'testConn')}
              </button>
            </div>
            {primaryTestRes ? <div style={{ fontSize: 12, color: primaryTestRes.startsWith('OK') ? '#16a34a' : '#dc2626' }}>{primaryTestRes}</div> : null}

            <div className="dsh-lw-form-row">
              <label>{lang === 'zh' ? '默认启用 HTML / PDF 翻译' : 'Enable HTML / PDF Translation'}</label>
              <div style={{ display: 'flex', gap: 16 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={config['html.translation.enabled']} onChange={e => updateField('html.translation.enabled', e.target.checked)} />
                  <span>HTML 翻译</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={config['view.pdf.translation.enabled']} onChange={e => updateField('view.pdf.translation.enabled', e.target.checked)} />
                  <span>PDF 翻译浮层</span>
                </label>
              </div>
            </div>

            <div className="dsh-lw-form-row">
              <label>{lang === 'zh' ? '主引擎' : 'Primary Engine'}</label>
              <select className="dsh-lw-input" value={config['html.translation.engine']} onChange={e => updateField('html.translation.engine', e.target.value as TranslationEngineName)}>
                <option value="google">Google Translate（免费免 Key）</option>
                <option value="microsoft">Microsoft Translator</option>
                <option value="ai">AI（OpenAI 兼容接口）</option>
                <option value="dsh">DSH 内置模型（直接复用当前配置）</option>
              </select>
            </div>

            <div className="dsh-lw-form-row">
              <label>{lang === 'zh' ? '源语言 → 目标语言' : 'Source → Target Language'}</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="dsh-lw-input" value={config['html.translation.sourceLanguage']} onChange={e => updateField('html.translation.sourceLanguage', e.target.value)} placeholder="auto" />
                <input className="dsh-lw-input" value={config['html.translation.targetLanguage']} onChange={e => updateField('html.translation.targetLanguage', e.target.value)} placeholder="zh-CN" />
              </div>
            </div>

            {config['html.translation.engine'] === 'ai' ? (
              <>
                <div className="dsh-lw-form-row">
                  <label>AI Base URL</label>
                  <input className="dsh-lw-input" value={config['html.translation.ai'].baseUrl} onChange={e => updateField('html.translation.ai', { ...config['html.translation.ai'], baseUrl: e.target.value })} />
                </div>
                <div className="dsh-lw-form-row">
                  <label>AI Model</label>
                  <input className="dsh-lw-input" value={config['html.translation.ai'].model ?? ''} onChange={e => updateField('html.translation.ai', { ...config['html.translation.ai'], model: e.target.value })} />
                </div>
                <div className="dsh-lw-form-row">
                  <label>AI API Key（安全凭据）</label>
                  <input type="password" className="dsh-lw-input" placeholder="留空保留已保存 Key" value={primaryKeyInput} onChange={e => setPrimaryKeyInput(e.target.value)} />
                </div>
              </>
            ) : null}

            {config['html.translation.engine'] === 'microsoft' ? (
              <>
                <div className="dsh-lw-form-row">
                  <label>Microsoft Region</label>
                  <input className="dsh-lw-input" value={config['html.translation.microsoft'].region ?? ''} onChange={e => updateField('html.translation.microsoft', { ...config['html.translation.microsoft'], region: e.target.value })} />
                </div>
                <div className="dsh-lw-form-row">
                  <label>Microsoft API Key</label>
                  <input type="password" className="dsh-lw-input" placeholder="留空保留已保存 Key" value={primaryKeyInput} onChange={e => setPrimaryKeyInput(e.target.value)} />
                </div>
              </>
            ) : null}
          </div>

          <div className="dsh-lw-settings-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                <input type="checkbox" checked={config['html.translation.fallback.enabled']} onChange={e => updateField('html.translation.fallback.enabled', e.target.checked)} />
                <span>{lang === 'zh' ? '启用失败自动回退引擎' : 'Enable Fallback Engine'}</span>
              </label>
              <button type="button" className="dsh-lw-btn" disabled={testingFallback || !config['html.translation.fallback.enabled']} onClick={() => { void runTranslateTest(true) }}>
                {testingFallback ? tText(lang, 'testing') : tText(lang, 'testConn')}
              </button>
            </div>
            {fallbackTestRes ? <div style={{ fontSize: 12, color: fallbackTestRes.startsWith('OK') ? '#16a34a' : '#dc2626' }}>{fallbackTestRes}</div> : null}

            {config['html.translation.fallback.enabled'] ? (
              <>
                <div className="dsh-lw-form-row">
                  <label>{lang === 'zh' ? '回退引擎' : 'Fallback Engine'}</label>
                  <select className="dsh-lw-input" value={config['html.translation.fallback.engine']} onChange={e => updateField('html.translation.fallback.engine', e.target.value as TranslationEngineName)}>
                    <option value="google">Google Translate</option>
                    <option value="microsoft">Microsoft Translator</option>
                    <option value="ai">AI（OpenAI 兼容接口）</option>
                    <option value="dsh">DSH 内置模型</option>
                  </select>
                </div>
                {config['html.translation.fallback.engine'] === 'ai' ? (
                  <>
                    <div className="dsh-lw-form-row">
                      <label>Fallback AI Base URL / Model</label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input className="dsh-lw-input" value={config['html.translation.fallback.ai'].baseUrl} onChange={e => updateField('html.translation.fallback.ai', { ...config['html.translation.fallback.ai'], baseUrl: e.target.value })} />
                        <input className="dsh-lw-input" value={config['html.translation.fallback.ai'].model ?? ''} onChange={e => updateField('html.translation.fallback.ai', { ...config['html.translation.fallback.ai'], model: e.target.value })} />
                      </div>
                    </div>
                    <div className="dsh-lw-form-row">
                      <label>Fallback AI Key</label>
                      <input type="password" className="dsh-lw-input" placeholder="留空保留已保存 Key" value={fallbackKeyInput} onChange={e => setFallbackKeyInput(e.target.value)} />
                    </div>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        </>
      ) : null}

      {/* TAB 5: Editor & Intellisense */}
      {tab === 'editor' ? (
        <div className="dsh-lw-settings-card">
          <strong>{lang === 'zh' ? '编辑器、补全与 Agent 协同' : 'Editor, Intellisense & Agent Tools'}</strong>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '编辑器字号 (px)' : 'Editor Font Size (px)'}</label>
            <input type="number" min={10} max={24} className="dsh-lw-input" value={config['dsh.editor.fontSize']} onChange={e => updateField('dsh.editor.fontSize', Number(e.target.value) || 13)} />
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '自动换行 / 编译前自动保存' : 'Word Wrap / Auto-save on Build'}</label>
            <div style={{ display: 'flex', gap: 16 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={config['dsh.editor.wordWrap']} onChange={e => updateField('dsh.editor.wordWrap', e.target.checked)} />
                <span>自动换行</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={config['dsh.editor.autoSaveOnBuild']} onChange={e => updateField('dsh.editor.autoSaveOnBuild', e.target.checked)} />
                <span>编译前保存全部修改</span>
              </label>
            </div>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '智能补全 & 大纲联动' : 'Intellisense & Outline'}</label>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={config['intellisense.enabled']} onChange={e => updateField('intellisense.enabled', e.target.checked)} />
                <span>启用补全</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={config['view.outline.floats.enabled']} onChange={e => updateField('view.outline.floats.enabled', e.target.checked)} />
                <span>大纲包含图表</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={config['view.outline.sync.viewer']} onChange={e => updateField('view.outline.sync.viewer', e.target.checked)} />
                <span>大纲点击同步预览</span>
              </label>
            </div>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '注册原生 DSH Agent 工具' : 'Expose Native Agent Tools'}</label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={config['dsh.agentTools.enabled']} onChange={e => updateField('dsh.agentTools.enabled', e.target.checked)} />
              <span>允许 AI Agent 调用 latex_build / latex_diagnostics / latex_outline 等工具</span>
            </label>
          </div>
        </div>
      ) : null}

      {/* TAB 6: Lint, Format & Clean */}
      {tab === 'lint' ? (
        <div className="dsh-lw-settings-card">
          <strong>{lang === 'zh' ? '语法检查、格式化与辅助文件清理' : 'Linting, Formatting & Cleaner'}</strong>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '启用检查器' : 'Linters'}</label>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={config['linting.chktex.enabled']} onChange={e => updateField('linting.chktex.enabled', e.target.checked)} />
                <span>ChkTeX</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={config['linting.lacheck.enabled']} onChange={e => updateField('linting.lacheck.enabled', e.target.checked)} />
                <span>LaCheck</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={config['linting.duplicateLabel.enabled']} onChange={e => updateField('linting.duplicateLabel.enabled', e.target.checked)} />
                <span>重复 Label 检查</span>
              </label>
            </div>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? 'LaTeX 格式化工具' : 'LaTeX Formatter'}</label>
            <select className="dsh-lw-input" value={config['formatting.latex']} onChange={e => updateField('formatting.latex', e.target.value as 'latexindent' | 'tex-fmt' | 'none')}>
              <option value="latexindent">latexindent</option>
              <option value="tex-fmt">tex-fmt</option>
              <option value="none">关闭</option>
            </select>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? 'BibTeX 自动按键排序' : 'Sort BibTeX Entries'}</label>
            <input type="checkbox" checked={config['bibtex-format.sort.enabled']} onChange={e => updateField('bibtex-format.sort.enabled', e.target.checked)} />
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '清理方式' : 'Clean Method'}</label>
            <select className="dsh-lw-input" value={config['latex.clean.method']} onChange={e => updateField('latex.clean.method', e.target.value as 'glob' | 'latexmk')}>
              <option value="glob">glob（按下方后缀清单清理）</option>
              <option value="latexmk">latexmk -c</option>
            </select>
          </div>
          <div className="dsh-lw-form-row">
            <label>{lang === 'zh' ? '清理后缀清单' : 'Clean File Globs'}</label>
            <input
              className="dsh-lw-input"
              value={config['latex.clean.fileTypes'].join(', ')}
              onChange={e => updateField('latex.clean.fileTypes', e.target.value.split(',').map(s => s.trim()).filter(Boolean))}
            />
          </div>
        </div>
      ) : null}

      {/* TAB 7: VS Code Import/Export & Searchable All Keys */}
      {tab === 'import' ? (
        <>
          <div className="dsh-lw-settings-card">
            <strong>{lang === 'zh' ? '一键导入 / 导出 VS Code settings.json' : 'Import / Export VS Code settings.json'}</strong>
            <textarea
              className="dsh-lw-textarea"
              placeholder='粘贴包含 "latex-workshop.*": ... 的 JSON 片段'
              value={importText}
              onChange={e => setImportText(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="dsh-lw-btn primary" onClick={() => { void handleImportVsCode() }}>
                {tText(lang, 'importVsCode')}
              </button>
              <button type="button" className="dsh-lw-btn" onClick={() => { void handleExportVsCode() }}>
                {tText(lang, 'exportVsCode')}
              </button>
            </div>
          </div>

          <div className="dsh-lw-settings-card">
            <strong>{lang === 'zh' ? '高级配置全文检索' : 'Search All Configuration Keys'}</strong>
            <input
              className="dsh-lw-input"
              placeholder="输入键名筛选（如 synctex / html / translation / bibtex）…"
              value={keySearch}
              onChange={e => setKeySearch(e.target.value)}
            />
            <div style={{ maxHeight: 260, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {Object.entries(config)
                .filter(([k]) => k !== 'extra' && (!keySearch.trim() || k.toLowerCase().includes(keySearch.trim().toLowerCase())))
                .map(([k, v]) => (
                  <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, padding: '4px 6px', borderBottom: '1px solid var(--border-color, rgba(148,163,184,0.16))' }}>
                    <code style={{ fontWeight: 600 }}>latex-workshop.{k}</code>
                    <code style={{ opacity: 0.78, maxWidth: '55%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                    </code>
                  </div>
                ))}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
