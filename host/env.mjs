// 仓颉 · 转写运行时（Python 依赖 / faster-whisper / ffmpeg+ffprobe / whisper 模型）。
//
// 面板上「一键配置」按的就是这里：每项先探测、缺了才装，全程可轮询进度，
// 失败保留原始报错。装到哪由设置里的「运行时目录」决定，默认
// <DSH_HOME>/cangjie/runtime；CANGJIE_RUNTIME / CANGJIE_FFMPEG /
// CANGJIE_WHISPER_MODELS 环境变量优先。
//
// 所有下载走流式写入，先写 .part 再改名，中途失败不会留下半截可执行文件。

import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { HOME, loadSettings } from './store.mjs'

/** ffmpeg 静态包下载源，按顺序尝试；都是官方/长期维护的 Windows 构建。 */
const FFMPEG_SOURCES = [
  { url: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip', label: 'gyan.dev essentials' },
  { url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip', label: 'BtbN win64-gpl' },
]

const JOB_FILE = join(HOME, 'env-job.json')
const MODEL_REPO = (model) => `Systran/faster-whisper-${model}`

let activeJob = null
let persistTimer = null

/** 运行时目录：环境变量 > 设置 > 插件数据目录下的 runtime。 */
export function resolveRuntime(settings) {
  const dir = process.env.CANGJIE_RUNTIME || settings?.runtimeDir || join(HOME, 'runtime')
  return {
    dir,
    bin: join(dir, 'bin'),
    models: process.env.CANGJIE_WHISPER_MODELS || join(dir, 'whisper-models'),
    ffmpeg: process.env.CANGJIE_FFMPEG || join(dir, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
    ffprobe: join(dir, 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'),
  }
}

function quoteDetail(text) {
  return String(text ?? '').trim().split(/\r?\n/)[0]?.slice(0, 300) ?? ''
}

/**
 * 跑一个命令，边跑边回调输出（下载/pip 的进度要从 stdout 里读）。
 * 与 runner.runCommand 的区别：这里要自定义 env（HF_HOME / HF_ENDPOINT）。
 */
function runStreaming(command, args, { env, onOutput, timeoutSeconds = 60 } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...(env || {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (err) {
      resolve({ exitCode: -1, stdout: '', stderr: String(err?.message || err), timedOut: false })
      return
    }
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const feed = (chunk) => {
      const text = String(chunk)
      onOutput?.(text)
      return text
    }
    child.stdout?.on('data', (c) => {
      const text = feed(c)
      if (stdout.length < 256 * 1024) stdout += text
    })
    child.stderr?.on('data', (c) => {
      const text = feed(c)
      if (stderr.length < 256 * 1024) stderr += text
    })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, Math.max(5, timeoutSeconds) * 1000)
    if (typeof timer.unref === 'function') timer.unref()
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ exitCode: -1, stdout, stderr: `${stderr}${err?.message || String(err)}`, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ exitCode: typeof code === 'number' ? code : -1, stdout, stderr, timedOut })
    })
  })
}

// ------------------------------------------------------------ 探测

async function probeFfmpeg(file) {
  if (!existsSync(file)) return { ok: false, detail: `未安装：${file}` }
  const r = await runStreaming(file, ['-version'], { timeoutSeconds: 15 })
  const version = r.exitCode === 0 ? quoteDetail(r.stdout) : ''
  return r.exitCode === 0 ? { ok: true, detail: version || file } : { ok: false, detail: quoteDetail(r.stderr) || file }
}

async function probePython(pythonPath) {
  const r = await runStreaming(pythonPath, ['-c', 'import sys;print(sys.version.split()[0])'], { timeoutSeconds: 30 })
  return r.exitCode === 0
    ? { ok: true, detail: `Python ${quoteDetail(r.stdout)}` }
    : { ok: false, detail: quoteDetail(r.stderr) || '无法执行 python' }
}

async function probeWhisper(pythonPath) {
  const r = await runStreaming(pythonPath, ['-c', 'import faster_whisper;print(faster_whisper.__version__)'], { timeoutSeconds: 60 })
  return r.exitCode === 0
    ? { ok: true, detail: `faster-whisper ${quoteDetail(r.stdout)}` }
    : { ok: false, detail: '未安装：python -m pip install faster-whisper' }
}

async function probeYtdlp(pythonPath) {
  const r = await runStreaming(pythonPath, ['-m', 'yt_dlp', '--version'], { timeoutSeconds: 30 })
  return r.exitCode === 0
    ? { ok: true, detail: `yt-dlp ${quoteDetail(r.stdout)}` }
    : { ok: false, detail: '未安装：python -m pip install -U yt-dlp（只有贴链接转写才需要）' }
}

/** 模型可能落在 HF 缓存布局（snapshots/）或普通目录（model.bin）。 */
export async function probeModel(modelsDir, model) {
  const prefer = join(modelsDir, `models--Systran--faster-whisper-${model}`, 'snapshots')
  const candidates = [prefer, join(modelsDir, model), join(modelsDir, `models--Systran--faster-whisper-${model}`)]
  for (const dir of candidates) {
    if (!existsSync(dir)) continue
    const found = await findFile(dir, 'model.bin', 4)
    if (found) return { ok: true, detail: found, dir }
  }
  const installed = []
  try {
    for (const name of await readdir(modelsDir)) {
      if (name.startsWith('models--Systran--faster-whisper-')) installed.push(name.replace('models--Systran--faster-whisper-', ''))
    }
  } catch {
    // 目录还不存在：没有已装模型
  }
  return {
    ok: false,
    detail: installed.length ? `没找到 ${model}；已装：${installed.join(', ')}` : `没找到 ${model}；${modelsDir} 为空`,
    installed,
  }
}

async function findFile(dir, name, depth) {
  if (depth <= 0) return null
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isFile() && entry.name === name) return full
    if (entry.isDirectory()) {
      const hit = await findFile(full, name, depth - 1)
      if (hit) return hit
    }
  }
  return null
}

/** 面板初始探测：转写环境四件套 + 当前运行时目录。 */
export async function probeEnv() {
  const settings = await loadSettings()
  const paths = resolveRuntime(settings)
  const python = await probePython(settings.pythonPath)
  const whisper = python.ok ? await probeWhisper(settings.pythonPath) : { ok: false, detail: 'Python 不可用，未探测' }
  const ffmpeg = await probeFfmpeg(paths.ffmpeg)
  const ytdlp = python.ok ? await probeYtdlp(settings.pythonPath) : { ok: false, detail: 'Python 不可用，未探测' }
  const ffprobe = await probeFfmpeg(paths.ffprobe)
  const model = await probeModel(paths.models, settings.whisperModel)
  return {
    runtime: paths,
    python: { ...python, command: settings.pythonPath },
    whisper,
    ytdlp,
    ffmpeg,
    ffprobe,
    model: { ...model, name: settings.whisperModel },
    job: activeJob,
  }
}

// ------------------------------------------------------------ 安装任务

function newJob(model) {
  return {
    id: `env-${Date.now().toString(36)}`,
    state: 'running',
    model,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    current: '',
    error: null,
    steps: [
      { id: 'python', label: 'Python', state: 'pending', detail: '' },
      { id: 'whisper', label: 'faster-whisper', state: 'pending', detail: '' },
      { id: 'ytdlp', label: 'yt-dlp（在线视频用）', state: 'pending', detail: '' },
      { id: 'ffmpeg', label: 'ffmpeg / ffprobe', state: 'pending', detail: '' },
      { id: 'model', label: 'whisper 模型', state: 'pending', detail: '' },
      { id: 'verify', label: '复核', state: 'pending', detail: '' },
    ],
  }
}

function stepOf(job, id) {
  return job.steps.find((s) => s.id === id)
}

function mark(job, id, state, detail, progress) {
  const step = stepOf(job, id)
  if (!step) return
  step.state = state
  if (detail !== undefined) step.detail = detail
  if (progress !== undefined) step.progress = progress
  job.current = state === 'running' ? step.label : job.current
  schedulePersist()
}

function schedulePersist() {
  if (!activeJob) return
  if (persistTimer) return
  persistTimer = setTimeout(() => {
    persistTimer = null
    const snapshot = activeJob
    if (!snapshot) return
    void writeFile(JOB_FILE, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8').catch(() => {})
  }, 400)
}

function fail(job, message) {
  job.state = 'failed'
  job.error = String(message || '未知错误')
  job.finishedAt = new Date().toISOString()
  schedulePersist()
  return job
}

async function downloadToFile(url, dest, onProgress) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`下载失败：HTTP ${res.status} ${url}`)
  const total = Number(res.headers.get('content-length') || 0)
  const part = `${dest}.part`
  await mkdir(dirname(dest), { recursive: true })
  let received = 0
  const counter = new Transform({
    transform(chunk, _enc, done) {
      received += chunk.length
      onProgress?.(received, total)
      done(null, chunk)
    },
  })
  await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(part))
  await rename(part, dest)
  return { bytes: received, total }
}

/**
 * 只补 ffprobe（ffmpeg 已在）。下载官方包、只取 ffprobe.exe 落到 bin，
 * 不动已有的 ffmpeg.exe；失败不致命——转写脚本已支持 ffprobe 缺失时降级。
 */
async function fillFfprobe(paths, settings, job) {
  const zip = join(HOME, 'cache', `ffprobe-${process.pid}.zip`)
  await mkdir(join(HOME, 'cache'), { recursive: true })
  const custom = String(settings.ffmpegSource || '').trim()
  const sources = custom ? [{ url: custom, label: '自定义源' }, ...FFMPEG_SOURCES] : FFMPEG_SOURCES
  let lastError = null
  for (const source of sources) {
    try {
      mark(job, 'ffmpeg', 'running', `下载 ${source.label}…`, { received: 0, total: 0 })
      await downloadToFile(source.url, zip, (received, total) => {
        stepOf(job, 'ffmpeg').detail = `下载 ${source.label}：${mb(received)}${total ? ` / ${mb(total)}` : ''}`
        if (total) stepOf(job, 'ffmpeg').progress = { received, total }
        schedulePersist()
      })
      mark(job, 'ffmpeg', 'running', '解压并取出 ffprobe…')
      await extractFfmpeg(zip, join(HOME, 'cache'), paths.bin)
      const probe = await probeFfmpeg(paths.ffprobe)
      if (probe.ok) return mark(job, 'ffmpeg', 'done', `已补齐 ffprobe：${paths.bin}`)
      lastError = new Error('解压后 ffprobe 仍不可执行')
    } catch (err) {
      lastError = err
    } finally {
      await rm(zip, { force: true }).catch(() => {})
    }
  }
  // 补不齐不算失败：转写脚本对 ffprobe 缺失已降级处理
  mark(job, 'ffmpeg', 'done', `ffmpeg 可用，ffprobe 未补齐（${lastError?.message || '未知错误'}）；转写仍可进行`)
}

/** 解压 zip 并挑出 ffmpeg/ffprobe：优先 bsdtar，失败退回 PowerShell Expand-Archive。 */
async function extractFfmpeg(zipFile, workDir, binDir) {
  const out = join(workDir, 'ffmpeg')
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  let extraction = await runStreaming('tar', ['-xf', zipFile, '-C', out], { timeoutSeconds: 300 })
  if (extraction.exitCode !== 0) {
    const ps = await runStreaming(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zipFile}' -DestinationPath '${out}' -Force`],
      { timeoutSeconds: 600 },
    )
    if (ps.exitCode !== 0) throw new Error(`解压失败：${quoteDetail(extraction.stderr) || quoteDetail(ps.stderr)}`)
  }
  await mkdir(binDir, { recursive: true })
  let found = 0
  for (const exe of ['ffmpeg.exe', 'ffprobe.exe']) {
    const hit = await findFile(out, exe, 5)
    if (!hit) continue
    await copyFile(hit, join(binDir, exe))
    found += 1
  }
  await rm(out, { recursive: true, force: true }).catch(() => {})
  if (found === 0) throw new Error('压缩包里没找到 ffmpeg.exe / ffprobe.exe')
  return found
}

/**
 * 一键配置：探测缺什么补什么，全流程落盘到运行时目录。
 * @param {{model?:string, only?:string[], force?:boolean}} options
 */
export async function installEnv(options = {}) {
  if (activeJob && activeJob.state === 'running') return { reused: true, job: activeJob }

  const settings = await loadSettings()
  const paths = resolveRuntime(settings)
  const model = String(options.model || settings.whisperModel || 'medium')
  const job = newJob(model)
  const optionalMissing = []
  activeJob = job
  const only = Array.isArray(options.only) && options.only.length ? new Set(options.only) : null
  const wanted = (id) => !only || only.has(id)

  void (async () => {
    try {
      await mkdir(paths.bin, { recursive: true })
      await mkdir(paths.models, { recursive: true })

      // 1) Python
      if (wanted('python')) {
        mark(job, 'python', 'running', '正在探测…')
        const py = await probePython(settings.pythonPath)
        if (!py.ok) return fail(job, `Python 不可用（${settings.pythonPath}）：${py.detail}`)
        mark(job, 'python', 'done', py.detail)
      } else mark(job, 'python', 'skipped', '已跳过')

      // 2) faster-whisper
      if (wanted('whisper')) {
        const fw = await probeWhisper(settings.pythonPath)
        if (fw.ok) mark(job, 'whisper', 'done', fw.detail)
        else {
          mark(job, 'whisper', 'running', 'pip install faster-whisper…')
          const r = await runStreaming(settings.pythonPath, ['-m', 'pip', 'install', '-U', 'faster-whisper'], {
            timeoutSeconds: 1800,
            onOutput: (text) => {
              const line = String(text).trim().split(/\r?\n/).filter(Boolean).pop()
              if (line) stepOf(job, 'whisper').detail = line.slice(0, 200)
            },
          })
          if (r.exitCode !== 0) return fail(job, `pip install faster-whisper 失败：${quoteDetail(r.stderr) || `退出码 ${r.exitCode}`}（Python 3.14 目前常缺 wheel，可把 Python 路径指向 3.13 的解释器再试）`)
          const after = await probeWhisper(settings.pythonPath)
          if (!after.ok) return fail(job, `pip 跑完了但导入不到 faster_whisper：${after.detail}`)
          mark(job, 'whisper', 'done', after.detail)
        }
      } else mark(job, 'whisper', 'skipped', '已跳过')

      // 2.5) yt-dlp：贴链接转写才需要，装不上不算失败
      if (wanted('ytdlp')) {
        const y = await probeYtdlp(settings.pythonPath)
        if (y.ok && !options.force) mark(job, 'ytdlp', 'done', y.detail)
        else {
          mark(job, 'ytdlp', 'running', 'pip install -U yt-dlp…')
          const r = await runStreaming(settings.pythonPath, ['-m', 'pip', 'install', '-U', 'yt-dlp'], {
            timeoutSeconds: 900,
            onOutput: (text) => {
              const line = String(text).trim().split(/\r?\n/).filter(Boolean).pop()
              if (line) stepOf(job, 'ytdlp').detail = line.slice(0, 200)
            },
          })
          const after = await probeYtdlp(settings.pythonPath)
          if (r.exitCode !== 0 || !after.ok) {
            mark(job, 'ytdlp', 'failed', `装不上（${quoteDetail(r.stderr) || `退出码 ${r.exitCode}`}）；只有贴链接转写需要它，本地文件不受影响`)
            optionalMissing.push('yt-dlp')
          } else mark(job, 'ytdlp', 'done', after.detail)
        }
      } else mark(job, 'ytdlp', 'skipped', '已跳过')

      // 3) ffmpeg / ffprobe
      if (wanted('ffmpeg')) {
        const haveFfmpeg = existsSync(paths.ffmpeg)
        const haveFfprobe = existsSync(paths.ffprobe)
        // ffmpeg 在但 ffprobe 缺失也要补齐：部分技能脚本会硬调 ffprobe，
        // 缺了会在转写时抛 FileNotFoundError（WinError 2）。
        if (haveFfmpeg && haveFfprobe && !options.force) {
          mark(job, 'ffmpeg', 'done', `已存在：${paths.bin}`)
        } else if (haveFfmpeg && !haveFfprobe && !options.force) {
          mark(job, 'ffmpeg', 'running', '补齐 ffprobe（复用已下载的 ffmpeg 包或重新下载）…')
          await fillFfprobe(paths, settings, job)
        } else {
          mark(job, 'ffmpeg', 'running', '下载 ffmpeg…')
          const zip = join(HOME, 'cache', `ffmpeg-${process.pid}.zip`)
          await mkdir(join(HOME, 'cache'), { recursive: true })
          let lastError = null
          let ok = false
          const custom = String(settings.ffmpegSource || '').trim()
          const sources = custom ? [{ url: custom, label: '自定义源' }, ...FFMPEG_SOURCES] : FFMPEG_SOURCES
          for (const source of sources) {
            try {
              mark(job, 'ffmpeg', 'running', `下载 ${source.label}…`, { received: 0, total: 0 })
              const got = await downloadToFile(source.url, zip, (received, total) => {
                stepOf(job, 'ffmpeg').detail = `下载 ${source.label}：${mb(received)}${total ? ` / ${mb(total)}` : ''}`
                if (total) stepOf(job, 'ffmpeg').progress = { received, total }
                schedulePersist()
              })
              mark(job, 'ffmpeg', 'running', `解压 ${source.label}（${mb(got.bytes)}）…`)
              await extractFfmpeg(zip, join(HOME, 'cache'), paths.bin)
              ok = true
              break
            } catch (err) {
              lastError = err
            } finally {
              await rm(zip, { force: true }).catch(() => {})
            }
          }
          if (!ok) return fail(job, `ffmpeg 下载/解压失败：${lastError?.message || '未知错误'}`)
          const probe = await probeFfmpeg(paths.ffmpeg)
          if (!probe.ok) return fail(job, `装完仍跑不起来：${probe.detail}`)
          mark(job, 'ffmpeg', 'done', probe.detail)
        }
      } else mark(job, 'ffmpeg', 'skipped', '已跳过')

      // 4) whisper 模型
      if (wanted('model')) {
        const have = await probeModel(paths.models, model)
        if (have.ok && !options.force) mark(job, 'model', 'done', have.detail)
        else {
          const endpoint = settings.hfEndpoint || process.env.HF_ENDPOINT || 'https://hf-mirror.com'
          mark(job, 'model', 'running', `下载 ${model}（HF_ENDPOINT=${endpoint}）…`)
          const code = [
            'import os, sys',
            'from huggingface_hub import snapshot_download',
            `repo = ${JSON.stringify(MODEL_REPO(model))}`,
            'snapshot_download(repo_id=repo)',
            'print("ok")',
          ].join('\n')
          const r = await runStreaming(settings.pythonPath, ['-c', code], {
            timeoutSeconds: 7200,
            env: { HF_HOME: paths.models, HF_ENDPOINT: endpoint, HF_HUB_DISABLE_TELEMETRY: '1' },
            onOutput: (text) => {
              const line = String(text).trim().split(/\r?\n/).filter(Boolean).pop()
              if (line) {
                stepOf(job, 'model').detail = line.slice(0, 200)
                schedulePersist()
              }
            },
          })
          if (r.exitCode !== 0) {
            return fail(job, `下载模型失败：${quoteDetail(r.stderr) || `退出码 ${r.exitCode}`}（可用 HF_ENDPOINT 换镜像）`)
          }
          const after = await probeModel(paths.models, model)
          if (!after.ok) return fail(job, `下载跑完但找不到 model.bin：${after.detail}`)
          mark(job, 'model', 'done', after.detail)
        }
      } else mark(job, 'model', 'skipped', '已跳过')

      // 5) 复核
      mark(job, 'verify', 'running', '重新探测…')
      const final = await probeEnv()
      const missing = []
      if (!final.python.ok) missing.push('Python')
      if (!final.whisper.ok) missing.push('faster-whisper')
      if (!final.ffmpeg.ok) missing.push('ffmpeg')
      if (!final.model.ok) missing.push(`模型 ${model}`)
      if (missing.length) return fail(job, `复核未通过：缺 ${missing.join(' / ')}`)
      mark(
        job,
        'verify',
        'done',
        optionalMissing.length
          ? `转写就绪；可选未装：${optionalMissing.join(' / ')}`
          : '全部就绪（ffprobe / yt-dlp 缺失不影响本地文件转写）',
      )
      job.state = 'done'
      job.current = ''
      job.finishedAt = new Date().toISOString()
      schedulePersist()
    } catch (err) {
      fail(job, err?.message || String(err))
    }
  })()

  return { reused: false, job }
}

function mb(bytes) {
  return `${(Number(bytes || 0) / 1024 / 1024).toFixed(1)} MB`
}

/** 当前/最近一次安装任务；进程重启过就读磁盘上的快照。 */
export async function envJob() {
  if (activeJob) return activeJob
  try {
    const parsed = JSON.parse(await readFile(JOB_FILE, 'utf8'))
    if (parsed && Array.isArray(parsed.steps)) {
      if (parsed.state === 'running') {
        // 进程重启后不会再有人推进它，标成中断而不是永远转圈
        parsed.state = 'failed'
        parsed.error = parsed.error || '进程重启，安装任务已中断，请重新点一次'
      }
      return parsed
    }
  } catch {
    // 没有历史任务
  }
  return null
}

/** 供自检测试：把探测结果压成 checkDeps 同形的 checks 数组。 */
export function asChecks(probe) {
  return [
    { name: 'Python', ok: probe.python.ok, detail: probe.python.detail },
    { name: 'faster-whisper', ok: probe.whisper.ok, detail: probe.whisper.detail },
    { name: 'ffmpeg', ok: probe.ffmpeg.ok, detail: probe.ffmpeg.detail },
    { name: 'ffprobe（可选）', ok: true, detail: probe.ffprobe.ok ? probe.ffprobe.detail : '未安装，时长改用 ffmpeg 解析' },
    { name: `模型 ${probe.model.name}`, ok: probe.model.ok, detail: probe.model.detail },
  ]
}

