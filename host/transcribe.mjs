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
import { fileURLToPath } from 'node:url'

import { HOME, loadSettings } from './store.mjs'
import { getTarget } from './targets.mjs'
import { probeModel, resolveRuntime } from './env.mjs'
import { getYuanbaoCookie } from './secrets.mjs'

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

/** 是不是「在线视频/音频页」的链接。 */
export function isVideoUrl(text) {
  return /^https?:\/\//i.test(String(text || '').trim())
}

/** 是不是微信视频号分享链接（走专用解析，不用 yt-dlp）。 */
export function isSphUrl(text) {
  return /^https?:\/\/(?:weixin\.qq\.com\/sph\/|channels\.weixin\.qq\.com\/)/i.test(String(text || '').trim())
}

/** 视频号专用下载：元宝 Cookie 换 token → feed 接口取直链 → 下载。 */
async function downloadSph(url, pythonPath, onProgress) {
  const script = fileURLToPath(new URL('../tools/sph_download.py', import.meta.url))
  const cookie = (process.env.CANGJIE_YUANBAO_COOKIE || '').trim() || (await getYuanbaoCookie())
  await mkdir(DOWNLOAD_DIR, { recursive: true })
  const settings = await loadSettings()
  const mode = settings.sphMode === 'external' ? 'external' : 'builtin'
  const primary = settings.sphEndpoint || process.env.CANGJIE_SPH_ENDPOINT || ''
  const backup = settings.sphEndpointBackup || process.env.CANGJIE_SPH_ENDPOINT_BACKUP || ''
  const endpoint = [primary, backup].filter(Boolean).join(',')
  const args = [script, url, DOWNLOAD_DIR, '--mode', mode]
  if (mode === 'builtin' && cookie) args.push('--cookie', cookie)
  if (mode === 'external' && endpoint) args.push('--endpoint', endpoint)
  const r = await runStreaming(pythonPath, args, {
    timeoutSeconds: 1800,
    onOutput: (out, err) => {
      // 脚本会逐行 emit resolver 事件：主接口成功/失败、切备接口
      for (const line of String(out).split(/\r?\n/)) {
        if (!line.trim().startsWith('{')) continue
        try {
          const ev = JSON.parse(line.trim())
          if (ev.event === 'resolver') {
            onProgress?.(`解析接口 ${ev.index}${ev.ok ? ' 成功' : ` 失败：${ev.error || ''}，尝试下一个`}`, null)
          }
        } catch { /* 非 JSON 行 */ }
      }
      onProgress?.(`${tailLine(err) || tailLine(out)}`, null)
    },
  })
  const lines = r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).filter((l) => l.startsWith('{'))
  let parsed = null
  for (const line of lines.reverse()) {
    try {
      const obj = JSON.parse(line)
      if ('ok' in obj) { parsed = obj; break }
    } catch { /* 非 JSON 行 */ }
  }
  if (parsed && parsed.ok && parsed.file && existsSync(parsed.file)) {
    onProgress?.(`已下载视频号：${parsed.title || basename(parsed.file)}`, parsed.file)
    return parsed.file
  }
  const reason = parsed?.error || tailLine(r.err) || `退出码 ${r.code}`
  throw new Error(`视频号解析失败：${reason}`)
}

/** 下载目录：链接进来的媒体先落这里，再交给转写脚本。 */
const DOWNLOAD_DIR = join(HOME, 'downloads')

/** 跑一个进程并把输出尾部喂给回调（yt-dlp 的进度在 stderr 里滚动）。 */
function runStreaming(command, args, { onOutput, timeoutSeconds = 3600 } = {}) {
  return new Promise((resolvePromise) => {
    let child
    try {
      child = spawn(command, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (e) {
      resolvePromise({ ok: false, code: -1, out: '', err: String(e?.message || e) })
      return
    }
    let out = ''
    let err = ''
    let timedOut = false
    child.stdout?.on('data', (c) => {
      out = (out + String(c)).slice(-16384)
      onOutput?.(out, err)
    })
    child.stderr?.on('data', (c) => {
      err = (err + String(c)).slice(-16384)
      onOutput?.(out, err)
    })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, Math.max(30, timeoutSeconds) * 1000)
    if (typeof timer.unref === 'function') timer.unref()
    child.on('error', (e) => {
      clearTimeout(timer)
      resolvePromise({ ok: false, code: -1, out, err: `${err}${e?.message || e}`, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolvePromise({ ok: code === 0 && !timedOut, code: typeof code === 'number' ? code : -1, out, err, timedOut })
    })
  })
}

function tailLine(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines[lines.length - 1] || ''
}

/**
 * 用 yt-dlp 把链接下到本地，返回本地文件路径。
 * 视频号一类不开放的平台 yt-dlp 也不支持，此时报出平台原始错误，不假装能下。
 */
async function downloadMedia(url, pythonPath, onProgress) {
  const probe = await runQuick(pythonPath, ['-m', 'yt_dlp', '--version'], 30000)
  if (!probe.ok) {
    throw new Error(`没装 yt-dlp，无法下载链接：去面板「转写环境」点一键配置，或 ${pythonPath} -m pip install -U yt-dlp`)
  }

  await mkdir(DOWNLOAD_DIR, { recursive: true })
  const args = [
    '-m', 'yt_dlp',
    '--no-playlist',
    '--no-simulate',
    '--print', 'after_move:filepath',
    '-o', join(DOWNLOAD_DIR, '%(title).80s.%(ext)s'),
    url,
  ]
  const r = await runStreaming(pythonPath, args, {
    timeoutSeconds: 3600,
    onOutput: (out, err) => onProgress?.(`${tailLine(err) || tailLine(out)}`, null),
  })
  if (!r.ok) {
    const line = tailLine(r.err) || tailLine(r.out)
    const hint = /Unsupported URL|not supported/i.test(r.err)
      ? '（该平台 yt-dlp 不支持，像微信视频号这类不开放接口的只能先存成本地文件）'
      : ''
    throw new Error(`${r.timedOut ? '下载超时' : '下载失败'}：${line || `退出码 ${r.code}`}${hint}`)
  }
  const local = r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).reverse().find((l) => existsSync(l))
  if (!local) throw new Error(`下载完成但没找到媒体文件，去 ${DOWNLOAD_DIR} 看看`)
  onProgress?.(`已下载：${basename(local)}`, local)
  return local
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
  const settings = await loadSettings()
  const paths = resolveRuntime(settings)
  const modelProbe = await probeModel(paths.models, model)
  add(`模型 ${model}`, modelProbe.ok, modelProbe.ok ? modelProbe.detail : modelProbe.detail)

  const ff = [paths.ffmpeg, 'ffmpeg', 'ffmpeg.exe']
  let ffOk = false
  let ffDetail = `未找到 ffmpeg（视频抽音轨需要）；点「一键配置」或设置 CANGJIE_FFMPEG`
  for (const cmd of ff) {
    const r = await runQuick(cmd, ['-version'], 10000)
    if (r.ok) {
      ffOk = true
      ffDetail = cmd
      break
    }
  }
  add('ffmpeg', ffOk, ffDetail)

  // ffprobe 只用于读时长；缺了会退回 ffmpeg 解析 stderr，所以不算阻断项。
  const ffprobeExe = existsSync(paths.ffprobe) ? paths.ffprobe : 'ffprobe'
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

  const raw = String(input || '').trim()
  const fromUrl = isVideoUrl(raw)
  let media = fromUrl ? '' : isAbsolute(raw) ? resolve(raw) : raw
  if (!fromUrl) {
    if (!media || !existsSync(media)) throw new Error(`媒体文件不存在：${input}`)
    if (!isAudioVideo(media)) throw new Error(`不是音视频文件：${basename(media)}`)
  }

  // 链接：先下到本地再转。下载也写进同一条任务记录，面板照样轮询得到进度。
  let job = null
  if (fromUrl) {
    const id = `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    await mkdir(JOBS_DIR, { recursive: true })
    job = {
      id,
      state: 'downloading',
      media: raw,
      source: raw,
      stem: '',
      outDir: spec.outDir,
      model: model || spec.model,
      startedAt: new Date().toISOString(),
      logFile: join(JOBS_DIR, `${id}.log`),
      output: null,
      note: '先下载视频，再转写',
    }
    await writeJob(job)
    try {
      media = isSphUrl(raw)
        ? await downloadSph(raw, spec.python, (tail, file) => {
            job.logTail = tail.slice(-2000)
            if (file) job.media = file
            job.note = '视频号已下载，开始转写'
            void writeJob(job)
          })
        : await downloadMedia(raw, spec.python, (tail, file) => {
            job.logTail = tail.slice(-2000)
            if (file) job.media = file
            void writeJob(job)
          })
    } catch (err) {
      job.state = 'failed'
      job.error = String(err?.message || err)
      job.finishedAt = new Date().toISOString()
      await writeJob(job)
      throw new Error(job.error)
    }
    job.media = media
    job.state = 'running'
    job.note = '已下载，开始转写'
    await writeJob(job)
  }

  const stem = basename(media, extname(media))
  const existing = await findOutput(spec.outDir, stem)
  if (existing) {
    return { reused: true, job: { id: `reuse-${stem}`, state: 'done', output: existing.path, bytes: existing.bytes, media } }
  }

  await mkdir(spec.outDir, { recursive: true })
  await mkdir(JOBS_DIR, { recursive: true })

  const args = spec.extraArgs
    ? spec.extraArgs.map((a) => a.replace('{input}', media).replace('{outDir}', spec.outDir).replace('{model}', model || spec.model))
    : [spec.script, media, '-o', spec.outDir, '--model', model || spec.model, '--lang', spec.lang]

  if (job === null) {
    const id = `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    job = {
      id,
      state: 'running',
      media,
      stem,
      outDir: spec.outDir,
      model: model || spec.model,
      startedAt: new Date().toISOString(),
      logFile: join(JOBS_DIR, `${id}.log`),
      output: null,
    }
    await writeJob(job)
  } else {
    job.stem = stem
    job.media = media
    await writeJob(job)
  }
  const id = job.id
  const logFile = job.logFile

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

/**
 * 备用方案 B：把一个目录里的所有音视频批量转成逐字稿（零外部依赖）。
 * 每个文件起一条独立任务，共用同一目标技能的转写脚本与输出目录。
 */
export async function startBatch({ targetId, dir, model }) {
  const folder = isAbsolute(String(dir || '')) ? resolve(String(dir)) : ''
  if (!folder || !existsSync(folder)) throw new Error(`素材目录不存在：${dir}`)
  const statInfo = await stat(folder)
  if (!statInfo.isDirectory()) throw new Error(`不是目录：${folder}`)
  const names = (await readdir(folder)).filter((n) => isAudioVideo(n)).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  if (names.length === 0) throw new Error(`目录里没有音视频文件（支持 ${[...AV_EXT].join(' / ')}）：${folder}`)

  const started = []
  const errors = []
  for (const name of names) {
    try {
      const r = await startJob({ targetId, input: join(folder, name), model })
      started.push({ file: name, job: r.job })
    } catch (err) {
      errors.push({ file: name, error: String(err?.message || err) })
    }
  }
  return { dir: folder, total: names.length, started, errors }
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