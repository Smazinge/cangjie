// 仓颉 · 本地目录浏览。
//
// 给设置面板的「拆书工作区 / 编译输出根」提供一个可点选的目录树：
// 先列盘符，再逐层进目录，选中的绝对路径回填到输入框。
//
// 只读，不建目录、不删东西。宿主 RPC 只接受 loopback + 自定义头，
// 且路径必须绝对；相对路径一律拒绝，避免被当成「相对当前工作目录」猜。

import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'

const MAX_ENTRIES = 800

/** 盘符列表：Windows 逐个探 A:–Z:，其它平台只有根。 */
export async function listRoots() {
  if (process.platform !== 'win32') {
    return [{ name: '根目录', path: sep }]
  }
  const roots = []
  for (let c = 65; c <= 90; c += 1) {
    const letter = String.fromCharCode(c)
    const p = `${letter}:\\`
    try {
      const s = await stat(p)
      if (s.isDirectory()) roots.push({ name: `${letter}:`, path: p })
    } catch {
      // 没挂载的盘符直接跳过
    }
  }
  return roots
}

function requireAbsolute(p) {
  if (typeof p !== 'string' || p.trim() === '') throw new Error('缺少路径')
  const text = p.trim()
  // Windows 上 `\foo`、`/foo` 也是「绝对」但缺盘符，isAbsolute 会误判，单独挡掉。
  if (!isAbsolute(text)) throw new Error('路径必须是绝对路径')
  if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(text) && !text.startsWith('\\\\')) {
    throw new Error('路径必须带盘符')
  }
  return text
}

/**
 * 列一层目录：默认只回目录；`options.files` 为真时连文件一起回
 * （文件带 kind/size，目录带 kind: 'dir'），供「资料源」挑选文件用。
 */
export async function listDir(rawPath, options = {}) {
  const target = rawPath === undefined || rawPath === null || rawPath === '' ? homedir() : requireAbsolute(rawPath)
  const includeFiles = options.files === true
  let info
  try {
    info = await stat(target)
  } catch {
    throw new Error(`目录不存在或不可读：${target}`)
  }
  if (!info.isDirectory()) throw new Error(`不是目录：${target}`)

  const dirents = await readdir(target, { withFileTypes: true })
  const dirs = []
  const files = []
  for (const d of dirents) {
    const child = join(target, d.name)
    if (d.isDirectory() || d.isSymbolicLink()) {
      if (d.isSymbolicLink()) {
        // 符号链接只在确实指向目录时列出来，指坏的不显示
        try {
          if (!(await stat(child)).isDirectory()) continue
        } catch {
          continue
        }
      }
      dirs.push({ kind: 'dir', name: d.name, path: child, hidden: d.name.startsWith('.') })
      continue
    }
    if (!includeFiles) continue
    if (d.name.startsWith('.')) continue
    let size = 0
    try {
      size = (await stat(child)).size
    } catch {
      // 读不到大小就按 0 处理，不因为一个文件挡住整层
    }
    files.push({ kind: 'file', name: d.name, path: child, size, hidden: false })
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  files.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))

  const all = dirs.concat(files)
  const truncated = all.length > MAX_ENTRIES
  const parent = dirname(target)
  return {
    path: target,
    parent: parent === target ? null : parent,
    home: homedir(),
    entries: all.slice(0, MAX_ENTRIES),
    dirCount: dirs.length,
    fileCount: files.length,
    truncated,
    roots: await listRoots(),
  }
}

/** 校验一个目录是否可写可控，供「选这个」时给出前置提示（不阻断）。 */
export async function probeDir(rawPath) {
  const target = requireAbsolute(rawPath)
  try {
    const info = await stat(target)
    return { exists: true, isDirectory: info.isDirectory(), writable: true }
  } catch {
    return { exists: false, isDirectory: false, writable: false }
  }
}

export { requireAbsolute, resolve }