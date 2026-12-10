// 仓颉 · 插件自有设置存储。
//
// 插件不读写 profile 的 cordis.patch.yml（那是用户层），所有可调项落在
// 自己的 settings.json：
//   <DSH_HOME>/cangjie/settings.json
// 目录可用 DSH_CANGJIE_HOME 覆盖，供测试与多实例使用。
//
// 解析出的技能正文写到 <HOME>/skill/cangjie.md，作为技能预览路径与
// locator —— 让面板/预览看到的就是运行时真正装载的那份内容。

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 插件数据根目录。 */
export const HOME = process.env.DSH_CANGJIE_HOME || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'cangjie')

export const SETTINGS_FILE = join(HOME, 'settings.json')
export const SKILL_FILE = join(HOME, 'skill', 'cangjie.md')
export const TEMPLATE_FILE = fileURLToPath(new URL('../assets/cangjie/cangjie.md.tmpl', import.meta.url))

/** 去掉末尾分隔符，让模板里 `{{ASSETS}}/x` 拼出干净路径而不是 `...\/x`。 */
function trimNoTrailingSlash(p) {
  return p.replace(/[\\/]+$/, '')
}

export const ASSETS_DIR = trimNoTrailingSlash(fileURLToPath(new URL('../assets/cangjie/', import.meta.url)))

/** 默认设置。所有路径都能在设置面板里改。 */
export function defaultSettings() {
  return {
    pythonPath: 'python',
    workspaceRoot: join(HOME, 'workspace'),
    outputRoot: join(HOME, 'dist'),
    // 转写运行时：ffmpeg / ffprobe / whisper 模型都落在这里，由面板「一键配置」填充。
    runtimeDir: join(HOME, 'runtime'),
    // 一键配置要下载的 whisper 模型；目标技能也可以在 distill.target.json 里另指。
    whisperModel: 'medium',
    // 模型下载源；留空时用环境变量 HF_ENDPOINT，再缺省走国内镜像。
    hfEndpoint: '',
    // ffmpeg 压缩包下载源；留空用内置的两个官方构建源，网络慢时可换成镜像。
    ffmpegSource: '',
    // 视频号解析模式：builtin=内置元宝 Cookie；external=自建解析服务（备用方案）。
    sphMode: 'builtin',
    // 外部解析服务主/备地址，如 http://127.0.0.1:8051/api/v1/parse（media-parser）。
    // 主失败自动切备；两个地址在面板分别填写，这里也兼容逗号分隔的旧写法。
    sphEndpoint: '',
    sphEndpointBackup: '',
    // 编译/预演时给脚本留的秒数；大书编译会久一些。
    timeoutSeconds: 600,
    // 激活时是否去 GitHub 比对上游版本（只提示，不覆盖）。关掉就完全不发网络请求。
    checkUpdates: true,
    // 蒸馏用的模型：OpenAI 兼容地址 + 模型名。密钥另存 secrets.json，不在这里。
    // llmMode: host=复用 DSH 宿主当前模型（默认，不用配密钥）；direct=直连下面的地址。
    llmMode: 'host',
    modelBaseUrl: 'https://api.deepseek.com/v1',
    modelName: 'deepseek-chat',
    // 额外请求头（中转站常要渠道 ID 之类）。存 { 头名: 值 }，不存密钥。
    modelHeaders: {},
  }
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 只保留合法的 `头名: 值`；头名不合法或值为空的行直接丢弃。 */
export function normalizeHeaders(input) {
  if (input === undefined) return null
  let obj = input
  if (typeof input === 'string') {
    obj = {}
    for (const raw of input.split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const at = line.indexOf(':')
      if (at <= 0) continue
      const name = line.slice(0, at).trim()
      const value = line.slice(at + 1).trim()
      if (name && value) obj[name] = value
    }
  }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return {}
  const out = {}
  for (const [name, value] of Object.entries(obj)) {
    // HTTP 头名只允许 token 字符，避免写进非法头把请求搞坏
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) continue
    // authorization 走密钥框，不从这进，避免两处冲突
    if (name.toLowerCase() === 'authorization') continue
    const v = String(value ?? '').trim()
    if (v) out[name] = v
  }
  return out
}

/** 只接受面板能改的四项；其它字段原样丢弃，避免旧版本残留键。 */
export function normalizeSettings(input, base = defaultSettings()) {
  const next = { ...base }
  const pythonPath = clean(input?.pythonPath)
  if (pythonPath) next.pythonPath = pythonPath
  const workspaceRoot = clean(input?.workspaceRoot)
  if (workspaceRoot) next.workspaceRoot = resolve(workspaceRoot)
  const outputRoot = clean(input?.outputRoot)
  if (outputRoot) next.outputRoot = resolve(outputRoot)
  const runtimeDir = clean(input?.runtimeDir)
  if (runtimeDir) next.runtimeDir = resolve(runtimeDir)
  const whisperModel = clean(input?.whisperModel)
  if (whisperModel) next.whisperModel = whisperModel
  if (typeof input?.hfEndpoint === 'string') next.hfEndpoint = input.hfEndpoint.trim().replace(/\/+$/, '')
  if (typeof input?.ffmpegSource === 'string') next.ffmpegSource = input.ffmpegSource.trim()
  if (input?.sphMode === 'builtin' || input?.sphMode === 'external') next.sphMode = input.sphMode
  if (typeof input?.sphEndpoint === 'string') next.sphEndpoint = input.sphEndpoint.trim()
  if (typeof input?.sphEndpointBackup === 'string') next.sphEndpointBackup = input.sphEndpointBackup.trim()
  if (Number.isFinite(input?.timeoutSeconds)) {
    next.timeoutSeconds = Math.max(30, Math.min(3600, Math.round(input.timeoutSeconds)))
  }
  if (typeof input?.checkUpdates === 'boolean') next.checkUpdates = input.checkUpdates
  if (input?.llmMode === 'host' || input?.llmMode === 'direct') next.llmMode = input.llmMode
  const baseUrl = clean(input?.modelBaseUrl)
  if (baseUrl) next.modelBaseUrl = baseUrl.replace(/\/+$/, '')
  const modelName = clean(input?.modelName)
  if (modelName) next.modelName = modelName
  const headers = normalizeHeaders(input?.modelHeaders)
  if (headers !== null) next.modelHeaders = headers
  return next
}

async function readJson(file) {
  try {
    const raw = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** 读设置；文件缺失或损坏时回默认值，不抛。 */
export async function loadSettings() {
  const stored = await readJson(SETTINGS_FILE)
  return normalizeSettings(stored ?? {}, defaultSettings())
}

/** 原子写设置：先写临时文件再 rename，避免半截 JSON。 */
export async function saveSettings(patch) {
  const current = await loadSettings()
  const next = normalizeSettings(patch ?? {}, current)
  await mkdir(HOME, { recursive: true })
  const tmp = `${SETTINGS_FILE}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  await rename(tmp, SETTINGS_FILE)
  return next
}

/** 读技能正文模板。模板里的占位符由 materializeSkill 替换。 */
export async function readTemplate() {
  return readFile(TEMPLATE_FILE, 'utf8')
}

/**
 * 把设置渲染进技能正文并落盘，返回最终正文。
 * 每次保存设置后重跑一次，保证模型读到的路径与面板一致。
 */
export async function materializeSkill(settings) {
  const template = await readTemplate()
  const body = template
    .replaceAll('{{PYTHON}}', settings.pythonPath)
    .replaceAll('{{ASSETS}}', ASSETS_DIR)
    .replaceAll('{{WORKSPACE}}', settings.workspaceRoot)
    .replaceAll('{{OUTPUT}}', settings.outputRoot)
    .replaceAll('{{HOME}}', HOME)
  // 技能正文引用的三个目录先建出来：模型按正文里的路径找东西时不该撞空目录。
  await mkdir(join(HOME, 'skill'), { recursive: true })
  await mkdir(settings.workspaceRoot, { recursive: true })
  await mkdir(settings.outputRoot, { recursive: true })
  const tmp = `${SKILL_FILE}.${process.pid}.tmp`
  await writeFile(tmp, body, 'utf8')
  await rename(tmp, SKILL_FILE)
  return body
}