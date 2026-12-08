// 仓颉 · 上游版本检查。
//
// 只做一件事：比对本地内置快照的 cangjie.version 与远端仓库 SKILL.md 里的版本，
// 有差异就在设置面板上提示「可以更新了」。
//
// 三条硬规矩：
// 1) 绝不自动覆盖任何文件 —— 更新仍要人跑 tools/sync-upstream.mjs；
// 2) 绝不阻塞插件激活 —— 激活时只读缓存，过期才在后台刷新；
// 3) 网络失败只记错误，不抛、不重试轰炸。

import { readFile, rename, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { HOME } from './store.mjs'

export const CACHE_FILE = join(HOME, 'upstream-check.json')
export const CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6 小时
const FETCH_TIMEOUT_MS = 12000
const RAW_SKILL = 'https://raw.githubusercontent.com/kangarooking/cangjie-skill/main/SKILL.md'
const API_SKILL = 'https://api.github.com/repos/kangarooking/cangjie-skill/contents/SKILL.md?ref=main'

/** 从一段 markdown 的 frontmatter 里抠 cangjie.version。 */
export function parseVersion(markdown) {
  const m = /cangjie\.version:\s*"?([0-9][0-9A-Za-z.\-+]*)"?/.exec(markdown ?? '')
  return m ? m[1] : null
}

/** 本地快照版本：读内置模板的 frontmatter。 */
export async function localVersion(templateFile) {
  try {
    return parseVersion(await readFile(templateFile, 'utf8'))
  } catch {
    return null
  }
}

async function fetchWithTimeout(url, asJson = false) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { accept: asJson ? 'application/vnd.github+json' : 'text/plain', 'user-agent': 'dsh-cangjie' },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return asJson ? await res.json() : await res.text()
  } finally {
    clearTimeout(timer)
  }
}

/** 远端版本：优先 raw，失败退回 GitHub API（base64 正文）。 */
export async function remoteVersion() {
  try {
    return { version: parseVersion(await fetchWithTimeout(RAW_SKILL)), via: 'raw' }
  } catch (rawErr) {
    const json = await fetchWithTimeout(API_SKILL, true)
    const text = Buffer.from(json.content ?? '', 'base64').toString('utf8')
    return { version: parseVersion(text), via: 'api' }
  }
}

/** 只读缓存，不发起网络。给 settings.read 与面板首屏用。 */
export async function readCache() {
  try {
    const raw = (await readFile(CACHE_FILE, 'utf8')).replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

async function writeCache(value) {
  await mkdir(HOME, { recursive: true })
  const tmp = `${CACHE_FILE}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(tmp, CACHE_FILE)
}

function stale(cache) {
  if (!cache?.checkedAt) return true
  const t = Date.parse(cache.checkedAt)
  return !Number.isFinite(t) || Date.now() - t > CACHE_TTL_MS
}

/**
 * 检查上游版本。
 * @param {{templateFile: string, force?: boolean, allowNetwork?: boolean}} opts
 *   allowNetwork=false 时只回缓存（激活路径用，避免阻塞）。
 */
export async function checkUpstream({ templateFile, force = false, allowNetwork = true }) {
  const local = await localVersion(templateFile)
  const cache = await readCache()

  if (!force && cache && !stale(cache)) {
    return { ...cache, cached: true, local: local ?? cache.local }
  }
  if (!allowNetwork) {
    return cache
      ? { ...cache, cached: true, local: local ?? cache.local, stale: true }
      : { checkedAt: null, local, remote: null, updateAvailable: false, cached: true, stale: true, error: null, note: '还没检查过' }
  }

  const checkedAt = new Date().toISOString()
  try {
    const { version: remote, via } = await remoteVersion()
    const entry = {
      checkedAt,
      local,
      remote,
      via,
      updateAvailable: Boolean(local && remote && local !== remote),
      error: remote ? null : '没从远端解析出版本号（上游 SKILL.md 结构可能变了）',
    }
    await writeCache(entry)
    return { ...entry, cached: false }
  } catch (err) {
    // 网络失败也要留痕，让面板能如实说「检查失败」而不是假装最新。
    const entry = {
      checkedAt,
      local,
      remote: cache?.remote ?? null,
      updateAvailable: cache?.updateAvailable ?? false,
      error: `检查失败：${err?.message || err}`,
      cached: false,
    }
    await writeCache({ ...entry, lastSuccessAt: cache?.checkedAt ?? null })
    return entry
  }
}

export function isStale(cache) {
  return stale(cache)
}