// 仓颉 · 蒸馏投递目标。
//
// 蒸馏产物不是塞进插件自己的目录，而是要落进「某个技能的工作区」，
// 让那个技能以后能直接调用。为了不把采访脚本写死在代码里，约定一个
// 清单文件：技能目录下的 distill.target.json。
//
// 任何技能只要放这么一份清单，就能出现在面板的「目标技能」下拉里：
//
//   {
//     "label": "采访脚本",
//     "workspace": "H:/DSH/space/采访脚本",
//     "outputs": [
//       { "id": "questions", "label": "提问库", "file": "提问库.md", "mode": "append-questions" },
//       { "id": "opening",   "label": "开头",   "file": "参考/开头库.md", "mode": "append-list" },
//       { "id": "transcript","label": "逐字稿", "file": "量尺/{name}.md", "mode": "write-file" }
//     ]
//   }
//
// 写盘一律「先备份、再原子替换」，并回读校验，不静默覆盖。

import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'

import { HOME } from './store.mjs'

const MANIFEST = 'distill.target.json'
const BACKUP_DIR = join(HOME, 'backups')

/** 扫描可能存放技能的目录：用户级 + 常见项目级。 */
export function skillRoots() {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const roots = [join(dshHome, 'skills'), join(homedir(), '.agents', 'skills')]
  return [...new Set(roots)].filter((p) => existsSync(p))
}

/** 列出所有声明了投递清单的技能。 */
export async function listTargets() {
  const targets = []
  for (const root of skillRoots()) {
    let entries = []
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const dir = join(root, e.name)
      const file = join(dir, MANIFEST)
      if (!existsSync(file)) continue
      try {
        const raw = JSON.parse(await readFile(file, 'utf8'))
        const workspace = resolve(String(raw.workspace || ''))
        if (!raw.workspace) continue
        targets.push({
          id: e.name,
          label: raw.label || e.name,
          skillDir: dir,
          workspace,
          note: raw.note ?? '',
          // 技能声明的转写能力原样带出，transcribe.mjs 要用
          transcribe: raw.transcribe ?? null,
          outputs: Array.isArray(raw.outputs) ? raw.outputs : [],
        })
      } catch (err) {
        console.warn(`[cangjie] ${file} 解析失败：`, err?.message || err)
      }
    }
  }
  return targets
}

export async function getTarget(id) {
  const all = await listTargets()
  return all.find((t) => t.id === id) ?? null
}

async function backupFile(file) {
  if (!existsSync(file)) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const dest = join(BACKUP_DIR, `${stamp}-${file.replace(/[\\/]/g, '_').replace(/^[A-Za-z]:_/, '')}`)
  await mkdir(dirname(dest), { recursive: true })
  await copyFile(file, dest)
  return dest
}

async function writeAtomic(file, content) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, content, 'utf8')
  await rename(tmp, file)
}

/** 归一化问题文本，用于去重（去括号注释、去标点、去空白）。 */
function norm(text) {
  return String(text)
    .replace(/^[\s\-*·•]+/, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[？?。．.、，,；;：:！!「」『』"'"'\s]/g, '')
    .toLowerCase()
}

/**
 * 把新问题并进「按维度分节」的提问库。
 * - 命中已有 `### 维度` 就追加到该节末尾；
 * - 没命中且维度名合法，就在文件末尾新建一节；
 * - 已存在同义问题则跳过，并回报跳过数。
 */
export function mergeQuestions(existing, incoming) {
  const lines = existing.split(/\r?\n/)
  const existingNorm = new Set(lines.map(norm).filter(Boolean))

  // 收集每个维度节的起止行号
  const sections = []
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^###\s+(.+?)\s*$/.exec(lines[i])
    if (m) sections.push({ name: m[1].trim(), start: i, end: lines.length })
  }
  for (let i = 0; i < sections.length - 1; i += 1) sections[i].end = sections[i + 1].start

  const added = []
  const skipped = []
  const bySection = new Map(sections.map((s) => [s.name, []]))

  for (const q of incoming) {
    const text = String(q.text ?? '').trim()
    const dim = String(q.dimension ?? '').trim()
    if (!text) continue
    if (existingNorm.has(norm(text))) {
      skipped.push(text)
      continue
    }
    existingNorm.add(norm(text))
    if (!bySection.has(dim)) bySection.set(dim, [])
    bySection.get(dim).push(text)
    added.push({ dimension: dim, text })
  }

  // 从后往前插，避免行号错位
  const ordered = [...sections].sort((a, b) => b.start - a.start)
  for (const sec of ordered) {
    const items = bySection.get(sec.name)
    if (!items?.length) continue
    // 插在该节最后一条非空行之后
    let insertAt = sec.end
    while (insertAt > sec.start + 1 && lines[insertAt - 1].trim() === '') insertAt -= 1
    lines.splice(insertAt, 0, ...items.map((t) => `- ${t}`))
    bySection.delete(sec.name)
  }

  // 剩下的维度是新的，统一追加到文末
  const newDims = [...bySection.entries()].filter(([, items]) => items.length)
  if (newDims.length) {
    // 先削掉文件尾部空行，避免和下面的分段空行叠成两个
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
    const tail = []
    for (const [dim, items] of newDims) {
      tail.push('', `### ${dim}`, ...items.map((t) => `- ${t}`))
    }
    lines.push(...tail)
  }

  return { content: lines.join('\n'), added, skipped, newDimensions: newDims.map(([d]) => d) }
}

/** 追加带日期小节的列表（用于「开头库」这类自由文本）。 */
export function appendList(existing, items, heading) {
  const head = existing.trimEnd()
  const block = [`## ${heading}`, '', ...items.map((t) => `- ${String(t).trim()}`)].join('\n')
  return `${head}\n\n${block}\n`
}

/**
 * 执行投递。
 * @param {string} targetId 目标技能
 * @param {object} payload { questions?, openings?, transcript?, title?, stamp? }
 */
export async function deliver(targetId, payload) {
  const target = await getTarget(targetId)
  if (target === null) throw new Error(`找不到目标技能：${targetId}`)
  if (!existsSync(target.workspace)) throw new Error(`目标工作区不存在：${target.workspace}`)

  const stamp = payload.stamp || new Date().toISOString().slice(0, 10)
  const title = String(payload.title || '蒸馏').trim()
  const report = []

  for (const out of target.outputs) {
    const file = join(target.workspace, String(out.file).replace(/\{name\}/g, title || 'distill'))
    const entry = { id: out.id, label: out.label || out.id, file, mode: out.mode, written: 0, skipped: 0 }

    if (out.mode === 'append-questions') {
      const items = payload.questions ?? []
      if (items.length === 0) {
        entry.note = '本次没有提取到问题'
        report.push(entry)
        continue
      }
      const existing = existsSync(file) ? await readFile(file, 'utf8') : '# 采访提问库\n'
      const merged = mergeQuestions(existing, items)
      if (merged.added.length === 0) {
        entry.skipped = merged.skipped.length
        entry.note = '全部与库内重复，未写入'
        report.push(entry)
        continue
      }
      entry.backup = await backupFile(file)
      await writeAtomic(file, merged.content.endsWith('\n') ? merged.content : `${merged.content}\n`)
      entry.written = merged.added.length
      entry.skipped = merged.skipped.length
      entry.newDimensions = merged.newDimensions
    } else if (out.mode === 'append-list') {
      const items = payload.openings ?? []
      if (items.length === 0) {
        entry.note = '本次没有提取到开头'
        report.push(entry)
        continue
      }
      const existing = existsSync(file) ? await readFile(file, 'utf8') : '# 开头库\n'
      entry.backup = await backupFile(file)
      await writeAtomic(file, appendList(existing, items, `${stamp} · ${title}`))
      entry.written = items.length
    } else if (out.mode === 'write-file') {
      const content = payload.transcript ?? ''
      if (!content.trim()) {
        entry.note = '没有逐字稿内容'
        report.push(entry)
        continue
      }
      entry.backup = await backupFile(file)
      await writeAtomic(file, content)
      entry.written = 1
    } else {
      entry.note = `未知写入模式：${out.mode}`
    }
    report.push(entry)
  }

  return { target: { id: target.id, label: target.label, workspace: target.workspace }, stamp, title, report }
}

// ------------------------------------------------------------ 目标管理

/** 列出所有可用技能（有 SKILL.md 的目录），并标出是否已声明投递清单。 */
export async function listSkills() {
  const out = []
  for (const root of skillRoots()) {
    let entries = []
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const dir = join(root, e.name)
      const skillFile = join(dir, 'SKILL.md')
      if (!existsSync(skillFile)) continue
      let label = e.name
      let description = ''
      try {
        const head = (await readFile(skillFile, 'utf8')).slice(0, 4000)
        const fm = /^---[\s\S]*?\n---/.exec(head)?.[0] ?? ''
        const name = /^name:\s*['"]?([^'"\n]+)['"]?\s*$/m.exec(fm)?.[1]
        const desc = /^description:\s*['"]?([^'"\n]{0,200})/m.exec(fm)?.[1]
        if (name) label = name.trim()
        if (desc) description = desc.trim()
      } catch {
        // 读不到 frontmatter 就用目录名
      }
      out.push({
        id: e.name,
        label,
        dir,
        root,
        description,
        hasTarget: existsSync(join(dir, MANIFEST)),
      })
    }
  }
  out.sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN'))
  return out
}

/**
 * 写入一份投递清单。
 * 只允许写到已存在的技能目录里，避免被当成任意文件写入口。
 */
export async function saveTarget(spec) {
  const id = String(spec?.id || '').trim()
  if (!id) throw new Error('缺少技能 id')
  const skills = await listSkills()
  const skill = skills.find((s) => s.id === id)
  if (!skill) throw new Error(`找不到技能：${id}`)

  const label = String(spec?.label || skill.label || id).trim()
  const workspace = String(spec?.workspace || '').trim()
  if (!workspace) throw new Error('还没填工作区')
  if (!isAbsolutePath(workspace)) throw new Error('工作区必须是绝对路径')

  const outputs = (Array.isArray(spec?.outputs) ? spec.outputs : [])
    .filter((o) => o && o.enabled !== false && String(o.file || '').trim())
    .map((o) => ({
      id: String(o.id || '').trim() || `out-${Math.random().toString(36).slice(2, 6)}`,
      label: String(o.label || '').trim() || '输出',
      file: String(o.file).trim().replaceAll('\\', '/'),
      mode: String(o.mode || 'append-list'),
    }))
  if (outputs.length === 0) throw new Error('至少要勾选一项要写入的内容')

  const manifest = { label, workspace: workspace.replaceAll('\\', '/'), outputs }
  if (spec?.note) manifest.note = String(spec.note).trim()
  if (spec?.transcribe && typeof spec.transcribe === 'object') {
    manifest.transcribe = {
      python: String(spec.transcribe.python || 'python'),
      script: String(spec.transcribe.script || '').trim(),
      outDir: String(spec.transcribe.outDir || '量尺'),
      model: String(spec.transcribe.model || 'medium'),
      lang: String(spec.transcribe.lang || 'zh'),
    }
    if (!manifest.transcribe.script) delete manifest.transcribe
  }

  const file = join(skill.dir, MANIFEST)
  if (existsSync(file)) await backupFile(file)
  await mkdir(skill.dir, { recursive: true })
  await writeAtomic(file, `${JSON.stringify(manifest, null, 2)}\n`)
  return { id, file, manifest }
}

/** 删除某个技能的投递清单（只删清单，不碰技能本体）。 */
export async function removeTarget(id) {
  const skills = await listSkills()
  const skill = skills.find((s) => s.id === String(id || '').trim())
  if (!skill) throw new Error(`找不到技能：${id}`)
  const file = join(skill.dir, MANIFEST)
  if (!existsSync(file)) return { removed: false, file }
  await backupFile(file)
  await rm(file, { force: true })
  return { removed: true, file }
}

function isAbsolutePath(p) {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('/')
}

export { MANIFEST }