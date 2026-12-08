// 仓颉 · 确定性脚本调用层。
//
// 只做三件事：把设置渲染成真实路径、以设置里的 Python 跑仓颉脚本、把
// stdout/stderr/退出码原样带回去。任何「跑通了」的判断留给调用方看退出码，
// 这里不把 exit 0 说成成功。

import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

import { ASSETS_DIR, HOME, SKILL_FILE, TEMPLATE_FILE, loadSettings, materializeSkill } from './store.mjs'

const SCRIPTS_DIR = join(ASSETS_DIR, 'scripts')

/**
 * 允许从面板/工具触发的脚本子命令白名单 —— 只放只读与确定性操作。
 * 故意不暴露 `force-overwrite`：它会丢弃已发布目录里的本地手工修改。
 */
const ALLOWED = new Map([
  ['doctor', []],
  ['compile', ['bundle', 'out', 'output', 'purpose', 'yes', 'allowOverBudget']],
  ['replan-output', ['pack', 'purpose']],
  ['rollback', ['pack', 'target', 'to', 'list']],
])

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** 环境自检：路径、Python、PyYAML、脚本本体。只报告事实，不修环境。 */
export async function doctor() {
  const settings = await loadSettings()
  const checks = []
  const add = (name, ok, detail) => checks.push({ name, ok, detail })

  // 自检前先渲染一次：工作区/输出目录由渲染过程创建，否则首次自检必然报缺目录。
  let renderError = null
  await materializeSkill(settings).catch((err) => {
    renderError = err?.message || String(err)
  })

  add('技能正文已渲染', renderError === null && (await exists(SKILL_FILE)), renderError ?? SKILL_FILE)
  add('技能模板存在', await exists(TEMPLATE_FILE), TEMPLATE_FILE)
  add('方法论目录', await exists(join(ASSETS_DIR, 'methodology')), join(ASSETS_DIR, 'methodology'))
  add('脚本入口', await exists(join(SCRIPTS_DIR, 'cangjie.py')), join(SCRIPTS_DIR, 'cangjie.py'))
  add('Schema 目录', await exists(join(ASSETS_DIR, 'schemas')), join(ASSETS_DIR, 'schemas'))
  add('工作区目录', await exists(settings.workspaceRoot), settings.workspaceRoot)
  add('输出目录', await exists(settings.outputRoot), settings.outputRoot)

  const py = await probePython(settings.pythonPath)
  add('Python 可执行', py.ok, py.detail)
  if (py.ok) {
    const yaml = await probeYaml(settings.pythonPath, settings.timeoutSeconds)
    add('PyYAML', yaml.ok, yaml.detail)
  } else {
    add('PyYAML', false, 'Python 不可用，未探测')
  }

  return {
    ok: checks.every((c) => c.ok),
    home: HOME,
    settings,
    checks,
  }
}

function probePython(pythonPath) {
  return runCommand(pythonPath, ['-c', 'import sys;print(sys.version.split()[0])'], { timeoutSeconds: 30 })
    .then((r) => ({
      ok: r.exitCode === 0,
      detail: r.exitCode === 0 ? `python ${r.stdout.trim()}` : firstLine(r.stderr) || '无法执行',
    }))
    .catch((err) => ({ ok: false, detail: err?.message || String(err) }))
}

function probeYaml(pythonPath, timeoutSeconds) {
  return runCommand(pythonPath, ['-c', 'import yaml;print(yaml.__version__)'], { timeoutSeconds: Math.min(timeoutSeconds, 30) })
    .then((r) => ({
      ok: r.exitCode === 0,
      detail: r.exitCode === 0 ? `PyYAML ${r.stdout.trim()}` : '缺失：运行 pip install pyyaml',
    }))
    .catch((err) => ({ ok: false, detail: err?.message || String(err) }))
}

function firstLine(text) {
  return String(text ?? '').trim().split(/\r?\n/)[0] ?? ''
}

/** 跑任意命令并收集输出；超时会杀掉子进程，不会留下孤儿。 */
export function runCommand(command, args, options = {}) {
  const timeoutMs = Math.max(5, Number(options.timeoutSeconds) || 60) * 1000
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        windowsHide: true,
        // Python 在 Windows 控制台管道下默认按本地代码页（GBK）写 stdout，
        // 用 UTF-8 解码就会得到乱码。强制子进程说 UTF-8。
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (err) {
      resolve({ exitCode: -1, stdout: '', stderr: err?.message || String(err), timedOut: false })
      return
    }

    let stdout = ''
    let stderr = ''
    let timedOut = false
    const cap = 512 * 1024
    const append = (bucket, chunk) => (bucket.length > cap ? bucket : bucket + chunk)

    child.stdout?.on('data', (c) => (stdout = append(stdout, String(c))))
    child.stderr?.on('data', (c) => (stderr = append(stderr, String(c))))

    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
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

/**
 * 调仓颉脚本：`<python> <assets>/scripts/cangjie.py <subcommand> [flags]`。
 * 参数键必须在 ALLOWED 内；不认识的一律拒绝，避免面板变成任意命令执行口。
 */
export async function runScript(subcommand, params = {}) {
  const allowed = ALLOWED.get(subcommand)
  if (!allowed) throw new Error(`不支持的子命令：${subcommand}`)

  const settings = await loadSettings()
  const argv = [join(SCRIPTS_DIR, 'cangjie.py'), subcommand]
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    if (!allowed.includes(key)) throw new Error(`参数 ${key} 不在 ${subcommand} 的白名单内`)
    const flag = `--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`
    if (typeof value === 'boolean') {
      if (value) argv.push(flag)
      continue
    }
    const text = String(value)
    if (key === 'bundle' || key === 'out' || key === 'pack' || key === 'target') {
      if (!isAbsolute(text)) throw new Error(`${key} 必须是绝对路径`)
    }
    argv.push(flag, text)
  }

  const result = await runCommand(settings.pythonPath, argv, {
    timeoutSeconds: settings.timeoutSeconds,
    cwd: HOME,
  })

  return {
    ok: result.exitCode === 0 && !result.timedOut,
    subcommand,
    argv: argv.slice(1),
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
    python: settings.pythonPath,
  }
}

/** 给面板显示用的当前渲染正文前若干行，确认占位符已被替换。 */
export async function skillPreview(limit = 40) {
  const settings = await loadSettings()
  const body = await materializeSkill(settings)
  const lines = body.split(/\r?\n/)
  return {
    path: SKILL_FILE,
    bytes: Buffer.byteLength(body, 'utf8'),
    totalLines: lines.length,
    head: lines.slice(0, limit).join('\n'),
  }
}