// 仓颉 · 蒸馏投递流水线。
//
// 输入一份资料源（文本 / 网页 / 已转好的逐字稿），交给模型抽出
// 「开头」与「按维度分类的问题」，然后把结果写进目标技能的工作区。
//
// 设计原则：
// - 长文本分块抽取再合并，避免一次性塞爆上下文；
// - 每块只要 JSON，合并时本地去重，不重复烧 token；
// - 写盘交给 targets.deliver（先备份、原子写、回读），本模块不直接碰文件；
// - 全流程留运行记录，产物与记录同次落盘。

import { readFile, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, isAbsolute, join } from 'node:path'

import { chatJson } from './llm.mjs'
import { deliver, getTarget } from './targets.mjs'
import { HOME } from './store.mjs'
import { mkdir, writeFile } from 'node:fs/promises'

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.csv', '.json', '.srt', '.vtt'])
const AV_EXT = new Set(['.mp4', '.mov', '.m4a', '.mp3', '.wav', '.aac', '.flac', '.mkv', '.avi', '.webm', '.ogg'])
const CHUNK_CHARS = 12000
const MAX_CHUNKS = 6

function isUrl(text) {
  return /^https?:\/\//i.test(String(text || '').trim())
}

/** 粗暴但够用的 HTML → 文本。 */
function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 取资料源文本。音视频需要先有逐字稿，这里明确报错而不是假装能读。 */
export async function readSource(source, targetId) {
  const raw = String(source || '').trim()
  if (!raw) throw new Error('还没填资料源')

  if (isUrl(raw)) {
    const res = await fetch(raw, { headers: { 'user-agent': 'dsh-cangjie' } })
    if (!res.ok) throw new Error(`抓取失败：HTTP ${res.status}`)
    const body = await res.text()
    const text = stripHtml(body).trim()
    // 视频页/需要登录的页面抓回来是空壳：明确让人走「开始转写」，别拿空文本去蒸馏。
    if (text.length < 80) {
      throw new Error(
        '这个链接抓不到正文（视频页或需要登录的页面）。要是视频，请先在上方点「开始转写」，转出逐字稿后再当资料源。',
      )
    }
    return { kind: 'url', text, bytes: Buffer.byteLength(body, 'utf8') }
  }

  const path = isAbsolute(raw) ? raw : raw
  if (!existsSync(path)) throw new Error(`文件不存在：${path}`)

  // 目录：把所有文本/逐字稿按文件名顺序拼起来，一次蒸馏一个会话的全部素材。
  try {
    if ((await stat(path)).isDirectory()) {
      const names = (await readdir(path))
        .filter((n) => TEXT_EXT.has(extname(n).toLowerCase()))
        .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
      if (names.length === 0) throw new Error(`目录里没有可读的文本文件：${path}`)
      const parts = []
      for (const name of names) {
        const body = await readFile(join(path, name), 'utf8')
        parts.push(`【${name}】\n${body.trim()}`)
      }
      const text = parts.join('\n\n')
      return { kind: 'dir', text, bytes: Buffer.byteLength(text, 'utf8'), files: names.length }
    }
  } catch (err) {
    if (err && err.message && err.message.startsWith('目录里没有')) throw err
    // stat 失败当成文件继续走下面
  }

  const ext = extname(path).toLowerCase()

  if (AV_EXT.has(ext)) {
    const target = targetId ? await getTarget(targetId) : null
    const hint = target
      ? `先在上方点「开始转写」，转完资料源会自动换成逐字稿路径；也可以手动把逐字稿放进 ${join(target.workspace, '量尺')} 再把路径填到这里。`
      : '先在上方点「开始转写」，或手动把音视频转成逐字稿再填路径。'
    throw new Error(`${ext} 需要先转写。${hint}`)
  }

  const text = await readFile(path, 'utf8')
  return { kind: TEXT_EXT.has(ext) ? 'text' : 'file', text, bytes: Buffer.byteLength(text, 'utf8') }
}

/** 按段落切块，尽量在空行断开。 */
export function chunkText(text, size = CHUNK_CHARS, max = MAX_CHUNKS) {
  const clean = text.replace(/\r\n/g, '\n').trim()
  if (clean.length <= size) return [clean]
  const parts = []
  const paras = clean.split(/\n{2,}/)
  let buf = ''
  for (const p of paras) {
    if (buf.length + p.length + 2 > size && buf) {
      parts.push(buf)
      buf = ''
      if (parts.length >= max) break
    }
    buf += (buf ? '\n\n' : '') + p
  }
  if (buf && parts.length < max) parts.push(buf)
  return parts
}

const SYSTEM = `你是内容蒸馏器。从给定材料里提炼「采访开头」与「采访问题」，供房产中介行业的人物采访脚本使用。
只输出 JSON，不要解释。结构：
{"openings":["一句能当采访开场的话或开场问句"],"questions":[{"dimension":"维度名","text":"问题原句"}],"summary":"一句话概括材料主题"}
要求：
- openings 3-6 条，口语、能直接对着镜头或当面问，不要书面语；
- questions 8-20 条，每条是能问出口的完整问句，不是话题标签；
- dimension 只能从给定的维度清单里挑；确实放不进去的用「其他」；
- 不要编造材料里没有的事实、数字、人名。`

function userPrompt(chunk, dimensions, index, total) {
  const dims = dimensions.length ? dimensions.join(' / ') : '自律日常 / 品牌认同 / 成交逻辑 / 平台支撑 / 客户信任 / 团队管理 / 成长历程 / 招人招募 / 市场判断 / 其他'
  return `维度清单：${dims}

${total > 1 ? `这是第 ${index + 1}/${total} 段材料，只提炼这一段里出现的内容。` : ''}

材料：
"""
${chunk}
"""`
}

function dedupe(list, keyOf) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    const k = keyOf(item)
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(item)
  }
  return out
}

const qkey = (s) => String(s ?? '').replace(/[（(][^）)]*[）)]/g, '').replace(/[？?。．.、，,；;：:！!「」『』"'"'\s]/g, '').toLowerCase()
const okey = (s) => String(s ?? '').replace(/[？?。．.、，,；;：:！!「」『』"'"'\s]/g, '').toLowerCase()

/**
 * 跑一次蒸馏并投递。
 * @param {{source:string, targetId:string, title?:string, dimensions?:string[], maxChunks?:number}} args
 */
export async function distillAndDeliver(args) {
  const { source, targetId } = args
  const startedAt = new Date().toISOString()
  const target = await getTarget(targetId)
  if (target === null) throw new Error(`找不到目标技能：${targetId}`)

  const src = await readSource(source, targetId)
  const chunks = chunkText(src.text, CHUNK_CHARS, Math.max(1, Number(args.maxChunks) || MAX_CHUNKS))

  const dimensions = Array.isArray(args.dimensions) && args.dimensions.length ? args.dimensions : []
  const openings = []
  const questions = []
  const summaries = []
  let usage = null

  for (let i = 0; i < chunks.length; i += 1) {
    const { data, usage: u } = await chatJson(SYSTEM, userPrompt(chunks[i], dimensions, i, chunks.length))
    if (u) usage = { ...(usage ?? {}), ...u }
    if (Array.isArray(data?.openings)) openings.push(...data.openings.map(String))
    if (Array.isArray(data?.questions)) {
      for (const q of data.questions) {
        if (!q) continue
        if (typeof q === 'string') questions.push({ dimension: '其他', text: q })
        else if (q.text) questions.push({ dimension: String(q.dimension || '其他').trim(), text: String(q.text).trim() })
      }
    }
    if (data?.summary) summaries.push(String(data.summary))
  }

  const finalOpenings = dedupe(openings, okey)
  const finalQuestions = dedupe(questions, (q) => qkey(q.text))
  const title = String(args.title || '').trim() || `蒸馏-${startedAt.slice(0, 10)}`

  const delivery = await deliver(targetId, {
    questions: finalQuestions,
    openings: finalOpenings,
    title,
    stamp: startedAt.slice(0, 10),
  })

  const run = {
    id: `run-${startedAt.replace(/[:.]/g, '-')}`,
    startedAt,
    finishedAt: new Date().toISOString(),
    source: isUrl(source) ? source : source,
    sourceKind: src.kind,
    sourceBytes: src.bytes,
    chunks: chunks.length,
    extracted: { openings: finalOpenings.length, questions: finalQuestions.length },
    summary: summaries.join(' / ').slice(0, 500),
    usage,
    delivery,
  }

  // 运行记录与产物同次落盘，方便回查「这次到底写了什么」。
  const runsDir = join(HOME, 'runs')
  await mkdir(runsDir, { recursive: true })
  await writeFile(join(runsDir, `${run.id}.json`), `${JSON.stringify(run, null, 2)}\n`, 'utf8')

  return {
    ok: true,
    title,
    sourceKind: src.kind,
    sourceBytes: src.bytes,
    chunks: chunks.length,
    openings: finalOpenings,
    questions: finalQuestions,
    summary: run.summary,
    usage,
    delivery: delivery.report,
    target: delivery.target,
    runId: run.id,
  }
}