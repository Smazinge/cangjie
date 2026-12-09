// 仓颉 · 模型密钥保管。
//
// 密钥不进 settings.json —— 那个文件是要给面板读、可能被备份/同步的。
// 单独存 <HOME>/secrets.json，权限 0600，读接口只对外给「是否已配置」，
// 永远不回显明文。面板里输入框留空 = 不修改。

import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { HOME } from './store.mjs'

export const SECRETS_FILE = join(HOME, 'secrets.json')

async function readJson(file) {
  try {
    const raw = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** 读明文密钥，只给宿主内部用，绝不跨 RPC 返回。 */
export async function getApiKey() {
  const stored = await readJson(SECRETS_FILE)
  const key = stored?.apiKey
  return typeof key === 'string' && key.trim() ? key.trim() : ''
}

/** 视频号解析用的元宝 Cookie；与模型密钥同库不同键，同样只进不出。 */
export async function getYuanbaoCookie() {
  const stored = await readJson(SECRETS_FILE)
  const value = stored?.yuanbaoCookie
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

/** 是否已配置元宝 Cookie（给面板显示，不回显明文）。 */
export async function hasYuanbaoCookie() {
  return (await getYuanbaoCookie()) !== ''
}

/**
 * 写/清元宝 Cookie。空字符串表示保持不变；null 表示清除。
 * 环境变量 CANGJIE_YUANBAO_COOKIE 优先，设置了就不再读文件。
 */
export async function setYuanbaoCookie(value) {
  const current = (await readJson(SECRETS_FILE)) ?? {}
  if (value === null) delete current.yuanbaoCookie
  else if (typeof value === 'string' && value.trim()) current.yuanbaoCookie = value.trim()
  else return { changed: false, configured: await hasYuanbaoCookie() }
  await mkdir(HOME, { recursive: true })
  const tmp = `${SECRETS_FILE}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(current, null, 2)}\n`, 'utf8')
  try { await chmod(tmp, 0o600) } catch { /* Windows 无权限位语义 */ }
  await rename(tmp, SECRETS_FILE)
  return { changed: true, configured: await hasYuanbaoCookie() }
}

/** 是否已配置（给面板显示，不泄漏值）。 */
export async function hasApiKey() {
  return (await getApiKey()) !== ''
}

/**
 * 写密钥。传空字符串表示保持不变；传 null 表示清除。
 * 环境变量 CANGJIE_API_KEY 优先级最高，设置了就不再读文件。
 */
export async function setApiKey(value) {
  const current = (await readJson(SECRETS_FILE)) ?? {}
  if (value === null) {
    delete current.apiKey
  } else if (typeof value === 'string' && value.trim()) {
    current.apiKey = value.trim()
  } else {
    return { changed: false, configured: await hasApiKey() }
  }
  await mkdir(HOME, { recursive: true })
  const tmp = `${SECRETS_FILE}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(current, null, 2)}\n`, 'utf8')
  try {
    await chmod(tmp, 0o600)
  } catch {
    // Windows 无权限位语义，忽略
  }
  await rename(tmp, SECRETS_FILE)
  return { changed: true, configured: await hasApiKey() }
}

/** 解析实际可用的密钥：环境变量优先，其次文件。 */
export async function resolveApiKey() {
  const fromEnv = (process.env.CANGJIE_API_KEY ?? '').trim()
  if (fromEnv) return { key: fromEnv, source: 'env' }
  const key = await getApiKey()
  return key ? { key, source: 'file' } : { key: '', source: 'none' }
}

export function keySourceLabel(source) {
  if (source === 'env') return '环境变量 CANGJIE_API_KEY'
  if (source === 'file') return '插件密钥文件'
  return ''
}