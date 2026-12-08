// 仓颉 · 音视频转写。
//
// 插件自己不实现语音识别，而是调用「目标技能声明好的转写脚本」——
// 采访脚本技能本来就带 scripts/transcribe.py（faster-whisper）。
// 这样插件保持通用：哪个技能声明了 transcribe，就能吃哪种媒体的转写。
//
// 转写很慢（本机 CPU 上 15 分钟录音约 20 分钟），所以一律跑后台任务，
// 面板轮询状态，绝不占住一次 HTTP 请求。

import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'

import { HOME } from './store.mjs'
import { getTarget } from './targets.mjs'

const JOBS_DIR = join(HOME, 'jobs')
const AV_EXT = new Set(['.mp4', '.mov', '.m4a', '.mp3', '.wav', '.aac', '.flac', '.mkv', '.avi', '.webm', '.ogg', '.wmv', '.m4v'])

/** 内存里的任务表；进程重启后靠 jobs/*.json 兜底显示已结束的结果。 */
const jobs = new Map()

export function isAudioVideo(path) {
  return AV_EXT.has(extname(String(path || '')).toLowerCase())
}

/** 目标技能声明的转写能力（没有就返回 null）。 */
export async function transcribeSpec(targetId) {
  const target = targetId ? await getTarget(targetId) : null
  const spec = target?.transcribe
  if (!spec || !spec.script) return null
  return {
    target,
    python: String(spec.python || 'python'),
    script: isAbsolute(String(spec.script)) ? String(spec.script) : join(target.skillDir, String(spec.script)),
    outDir: join(target.workspace, String(spec.outDir || '量尺')),
    model: String(spec.model || 'large-v3'),
    lang: String(spec.lang || 'zh'),
    extraArgs: Array.isArray(spec.args) ? spec.args.map(String) : null,
  }
}

function runQuick(command, args, timeoutMs = 20000) {
  return new Promise((resolvePromise) => {
    let out = ''
    let err = ''
    let child
    try {
      child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      resolvePromise({ ok: false, out: '', err: String(e?.message || e) })
      return
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.stdout?.on('data', (c) => (out += String(c)))
    child.stderr?.on('data', (c) => (err += String(c)))
    child.on('error', (e) => {
      clearTimeout(timer)
      resolvePromise({ ok: false, out, err: String(e?.message || e) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolvePromise({ ok: code === 0, out: out.trim(), err: err.trim(), code })
    })
  })
}

/** 逐项自检：python / faster-whisper / 模型目录 / ffmpeg。 */
export async function checkDeps(targetId, modelOverride) {
  const spec = await transcribeSpec(targetId)
  if (spec === null) {
    return { available: false, reason: '目标技能没有声明 transcribe，插件不知道该用哪个转写脚本', checks: [] }
  }
  const checks = []
  const add = (name, ok, detail) => checks.push({ name, ok, detail })

  add('转写脚本', existsSync(spec.script), spec.script)
  const py = await runQuick(spec.python, ['-c', 'import sys;print(sys.version.split()[0])'])
  add('Python', py.ok, py.ok ? `${spec.python} ${py.out}` : py.err || '无法执行')

  if (py.ok) {
    const fw = await runQuick(spec.python, ['-c', 'import faster_whisper;print(faster_whisper.__version__)'])
    add('faster-whisper', fw.ok, fw.ok ? `v${fw.out}` : `未安装：${spec.python} -m pip install faster-whisper`)
  } else {
    add('faster-whisper', false, 'Python 不可用，未探测')
  }

  const model = modelOverride || spec.model
  const modelRoot = process.env.CANGJIE_WHISPER_MODELS || 'H:\\DSH\\runtime\\whisper-models'
  let modelOk = false
  let modelDetail = `未找到 ${model} 模型目录：${modelRoot}`
  try {
    const dirs = await readdir(modelRoot)
    const hit = dirs.find((d) => d.includes(model))
    if (hit) {
      const snap = join(modelRoot, hit, 'snapshots')
      const snaps = existsSync(snap) ? await readdir(snap) : []
      modelOk = snaps.length > 0
      modelDetail = modelOk ? `${hit}` : `${hit} 下载不完整（缺 snapshots）`
    }
  } catch {
    // 目录不存在，保持默认提示
  }
  add(`模型 ${model}`, modelOk, modelDetail)

  const ff = [
    [process.env.CANGJIE_FFMPEG || 'H:\\DSH\\runtime\\bin\\ffmpeg.exe', []],
    ['ffmpeg', []],
    ['ffmpeg.exe', []],
  ]
  let ffOk = false
  let ffDetail = '未找到 ffmpeg（视频抽音轨需要）'
  for (const [cmd] of ff) {
    const r = await runQuick(cmd, ['-version'], 10000)
    if (r.ok) {
      ffOk = true
      ffDetail = cmd
      break
    }
  }
  add('ffmpeg', ffOk, ffDetail)

  // ffprobe 只用于读时长；缺了会退回 ffmpeg 解析 stderr，所以不算阻断项。
  const ffprobeExe = 'H:\\DSH\\runtime\\bin\\ffprobe.exe'
  const fp = await runQuick(ffprobeExe, ['-version'], 8000)
  checks.push({
    name: 'ffprobe（可选）',
    ok: true,
    detail: fp.ok ? ffprobeExe : '未安装，时长改用 ffmpeg 解析（不影响转写）',
  })

  const missing = checks.filter((c) => !c.ok).map((c) => c.name)
  return {
    available: missing.length === 0,
    reason: missing.length ? `缺：${missing.join(' / ')}` : '',
    checks,
    spec: { python: spec.python, script: spec.script, outDir: spec.outDir, model },
  }
}

async function writeJob(job) {
  await mkdir(JOBS_DIR, { recursive: true })
  await writeFile(join(JOBS_DIR, `${job.id}.json`), `${JSON.stringify(job, null, 2)}\n`, 'utf8')
}

/** 找一个媒体文件对应的输出（.md 优先，其次 .txt）。 */
async function findOutput(outDir, stem) {
  for (const ext of ['.md', '.txt']) {
    const p = join(outDir, `${stem}${ext}`)
    if (existsSync(p)) {
      const s = await stat(p)
      return { path: p, bytes: s.size }
    }
  }
  return null
}

/**
 * 起一个后台转写任务。
 * @param {{targetId:string, input:string, model?:string}} args
 */
export async function startJob({ targetId, input, model }) {
  const spec = await transcribeSpec(targetId)
  if (spec === null) throw new Error('目标技能没有声明转写脚本')

  const media = isAbsolute(String(input || '')) ? resolve(String(input)) : String(input || '')
  if (!media || !existsSync(media)) throw new Error(`媒体文件不存在：${input}`)
  if (!isAudioVideo(media)) throw new Error(`不是音视频文件：${basename(media)}`)

  const stem = basename(media, extname(media))
  const existing = await findOutput(spec.outDir, stem)
  if (existing) {
    return { reused: true, job: { id: `reuse-${stem}`, state: 'done', output: existing.path, bytes: existing.bytes, media } }
  }

  const id = `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  await mkdir(spec.outDir, { recursive: true })
  await mkdir(JOBS_DIR, { recursive: true })
  const logFile = join(JOBS_DIR, `${id}.log`)

  const args = spec.extraArgs
    ? spec.extraArgs.map((a) => a.replace('{input}', media).replace('{outDir}', spec.outDir).replace('{model}', model || spec.model))
    : [spec.script, media, '-o', spec.outDir, '--model', model || spec.model, '--lang', spec.lang]

  const job = {
    id,
    state: 'running',
    media,
    stem,
    outDir: spec.outDir,
    model: model || spec.model,
    startedAt: new Date().toISOString(),
    logFile,
    output: null,
  }
  await writeJob(job)

  let child
  try {
    child = spawn(spec.python, args, {
      windowsHide: true,
      // 同样强制 UTF-8，否则中文逐字稿在日志里是乱码
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    job.state = 'failed'
    job.error = String(err?.message || err)
    await writeJob(job)
    throw new Error(`无法启动转写进程：${job.error}`)
  }

  const chunks = []
  const append = (c) => {
    const t = String(c)
    chunks.push(t)
    if (chunks.length > 4000) chunks.splice(0, 2000)
  }
  child.stdout?.on('data', append)
  child.stderr?.on('data', append)
  jobs.set(id, job)

  const finish = async (state, extra = {}) => {
    const tail = chunks.join('').split(/\r?\n/).slice(-120).join('\n')
    await writeFile(logFile, tail, 'utf8').catch(() => {})
    const output = state === 'done' ? await findOutput(spec.outDir, stem) : null
    Object.assign(job, {
      state,
      finishedAt: new Date().toISOString(),
      output: output?.path ?? null,
      bytes: output?.bytes ?? 0,
      logTail: tail.slice(-2000),
      ...extra,
    })
    await writeJob(job)
  }

  child.on('error', (err) => void finish('failed', { error: String(err?.message || err) }))
  child.on('close', (code) => {
    if (code === 0) void finish('done')
    else void finish('failed', { error: `转写进程退出码 ${code}` })
  })

  return { reused: false, job }
}

/** 查任务状态；内存里没有就读磁盘（进程重启过）。 */
export async function jobStatus(id) {
  if (jobs.has(id)) return jobs.get(id)
  try {
    return JSON.parse(await readFile(join(JOBS_DIR, `${id}.json`), 'utf8'))
  } catch {
    return null
  }
}

/** 最近若干条转写记录，面板用来显示历史。 */
export async function recentJobs(limit = 10) {
  if (!existsSync(JOBS_DIR)) return []
  const files = (await readdir(JOBS_DIR)).filter((f) => f.endsWith('.json')).sort().reverse().slice(0, limit)
  const out = []
  for (const f of files) {
    try {
      out.push(JSON.parse(await readFile(join(JOBS_DIR, f), 'utf8')))
    } catch {
      // 跳过坏记录
    }
  }
  return out
}