#!/usr/bin/env node
// 仓颉 · 上游快照同步脚本。
//
// 仓库更新后跑一次，把上游的方法论 / 提取器 / 模板 / schema / 脚本重新拉进插件，
// 并按同样的规则重新生成技能正文模板（路径占位符、本机环境段、技能改名）。
//
// 用法：
//   node bundle/tools/sync-upstream.mjs             # 同步 main 分支
//   node bundle/tools/sync-upstream.mjs v2.6.0      # 同步指定 tag / 分支
//   node bundle/tools/sync-upstream.mjs --dry-run   # 只看差异，不写文件
//
// 行为：
//   1) 优先 git 浅克隆，没有 git 时退回 codeload tarball；
//   2) 写盘前把现有 assets/cangjie 备份到 assets/.backup-<时间戳>；
//   3) 只复制运行时用到的目录，不带 website / benchmarks / books / registry / tests；
//   4) 生成后自检：0 个残留占位符、frontmatter 名字正确、脚本入口存在。
//
// 同步完记得重启 DSH —— 技能正文在插件激活时渲染并缓存。

import { spawnSync } from 'node:child_process'
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const BUNDLE = resolve(HERE, '..')
const ASSETS = join(BUNDLE, 'assets', 'cangjie')
const TEMPLATE = join(ASSETS, 'cangjie.md.tmpl')
const REPO = 'https://github.com/kangarooking/cangjie-skill'
const COPY_DIRS = ['methodology', 'extractors', 'templates', 'schemas', 'scripts']
const COPY_FILES = ['LICENSE']
const SKILL_NAME = 'cangjie'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const ref = args.find((a) => !a.startsWith('-')) || 'main'

function log(...m) {
  console.log(...m)
}

function run(cmd, cargs, opts = {}) {
  const r = spawnSync(cmd, cargs, { encoding: 'utf8', ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${cargs.join(' ')} 失败：${r.stderr || r.stdout}`)
  return r.stdout
}

/** 拉一份上游源码到临时目录，返回根目录。 */
async function fetchUpstream() {
  const work = join(tmpdir(), `cangjie-sync-${process.pid}`)
  await rm(work, { recursive: true, force: true })
  await mkdir(work, { recursive: true })

  const hasGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0
  if (hasGit) {
    log(`● git 浅克隆 ${ref} …`)
    try {
      run('git', ['clone', '--depth', '1', '--branch', ref, '--quiet', REPO, join(work, 'repo')])
      return { root: join(work, 'repo'), work }
    } catch (err) {
      log(`  git 克隆失败，改用 tarball：${err.message.split('\n')[0]}`)
    }
  }

  const url = `https://codeload.github.com/kangarooking/cangjie-skill/tar.gz/refs/heads/${ref}`
  const tgz = join(work, 'repo.tar.gz')
  log(`● 下载 tarball ${ref} …`)
  const hasCurl = spawnSync('curl', ['--version'], { encoding: 'utf8' }).status === 0
  if (!hasCurl) throw new Error('既没有可用的 git，也没有 curl，无法拉取上游')
  run('curl', ['-sSL', '--max-time', '180', '-o', tgz, url])
  run('tar', ['xzf', tgz, '-C', work])
  const dirs = (await readdir(work)).filter((d) => d.startsWith('cangjie-skill-'))
  if (dirs.length === 0) throw new Error('解包后没找到 cangjie-skill-* 目录')
  return { root: join(work, dirs[0]), work }
}

/**
 * 把上游 SKILL.md 转成插件用的正文模板：
 * 相对路径 → 绝对路径占位符，插入「本机环境」段，技能名改成 cangjie。
 * 这套替换规则必须和 host/store.mjs 的占位符列表保持一致。
 */
function buildTemplate(skillMd) {
  let s = skillMd

  // 1) 相对路径 → 占位符。先长后短，避免 scripts/ 被 ./scripts/ 之类先吃掉。
  s = s.replaceAll('python3 scripts/', '{{PYTHON}} {{ASSETS}}/scripts/')
  s = s.replaceAll('`scripts/`', '`{{ASSETS}}/scripts/`')
  s = s.replaceAll('`scripts/cangjie.py', '`{{ASSETS}}/scripts/cangjie.py')
  s = s.replaceAll('`scripts/validate_skill_pack.py`', '`{{ASSETS}}/scripts/validate_skill_pack.py`')
  s = s.replaceAll('`methodology/', '`{{ASSETS}}/methodology/')
  s = s.replaceAll('`extractors/', '`{{ASSETS}}/extractors/')
  s = s.replaceAll('`templates/', '`{{ASSETS}}/templates/')
  s = s.replaceAll('`schemas/', '`{{ASSETS}}/schemas/')
  s = s.replaceAll('`books/<slug>/', '`{{WORKSPACE}}/books/<slug>/')
  s = s.replaceAll('books/<slug>/.cangjie/', '{{WORKSPACE}}/books/<slug>/.cangjie/')
  s = s.replaceAll('--out <目标目录>', '--out {{OUTPUT}}')
  // 上面两条替换可能叠加出重复前缀，兜一次底。
  s = s.replaceAll('{{WORKSPACE}}/{{WORKSPACE}}/books/', '{{WORKSPACE}}/books/')

  // 2) 技能改名 + 占位符渲染时去掉尾部斜杠造成的 \/ 混用。
  s = s.replace(/^name: cangjie-skill$/m, `name: ${SKILL_NAME}`)
  s = s.replace(/^# cangjie-skill —/m, '# cangjie —')
  s = s.replaceAll('cangjie-skill.md.tmpl', 'cangjie.md.tmpl')
  s = s.replaceAll('cangjie-skill', SKILL_NAME)

  // 3) 插入本机环境段（放在「输入要求」前；上游若挪了标题，就放到第一个二级标题前）。
  const envBlock = `## 本机环境（由「仓颉」插件渲染）

本机这份仓颉方法论与脚本随 DSH 插件打包，路径固定：

| 用途 | 绝对路径 |
|---|---|
| 方法论 / 提取器 / 模板 / schema / 脚本 | \`{{ASSETS}}\` |
| 拆书工作区（阶段产物、\`books/<slug>/\`） | \`{{WORKSPACE}}\` |
| 编译产物输出根 | \`{{OUTPUT}}\` |
| Python 可执行文件 | \`{{PYTHON}}\` |

- 调脚本一律用上表的绝对路径，**不要**假设当前工作目录里有 \`scripts/\`。
- \`{{ASSETS}}\` 是技能包内置副本，只读看待：不要在里面写产物；产物写 \`{{WORKSPACE}}\`。
- 需要 PyYAML 时用 \`{{PYTHON}} -m pip install pyyaml\`，不要换解释器。

`

  const anchors = ['## 输入要求', '## 执行流程', '## 输出结构']
  const at = anchors.map((a) => s.indexOf(a)).filter((i) => i >= 0).sort((a, b) => a - b)[0]
  if (at !== undefined) {
    s = `${s.slice(0, at)}${envBlock}${s.slice(at)}`
  } else {
    const firstH2 = s.search(/^## /m)
    s = firstH2 >= 0 ? `${s.slice(0, firstH2)}${envBlock}${s.slice(firstH2)}` : `${s}\n\n${envBlock}`
  }

  return s
}

async function upstreamVersion(root) {
  try {
    const md = await readFile(join(root, 'SKILL.md'), 'utf8')
    return /cangjie\.version:\s*"([^"]+)"/.exec(md)?.[1] ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

/** 打包与比对都要跳过的运行时垃圾。 */
const IGNORE = new Set(['__pycache__', '.pytest_cache', '.DS_Store'])

async function listFiles(dir, base = dir) {
  const out = []
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (IGNORE.has(e.name) || e.name.endsWith('.pyc')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...(await listFiles(p, base)))
    else out.push(p.slice(base.length + 1).replaceAll('\\', '/'))
  }
  return out.sort()
}

/** 清掉同步后可能残留的 __pycache__ / .pyc。 */
async function pruneRuntimeJunk(dir) {
  if (!existsSync(dir)) return
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (IGNORE.has(e.name)) await rm(p, { recursive: true, force: true })
      else await pruneRuntimeJunk(p)
    } else if (e.name.endsWith('.pyc')) {
      await rm(p, { force: true })
    }
  }
}

async function main() {
  log(`仓颉 · 上游同步（ref=${ref}${dryRun ? '，dry-run' : ''}）`)
  const { root, work } = await fetchUpstream()
  try {
    const version = await upstreamVersion(root)
    const before = existsSync(ASSETS) ? await listFiles(join(ASSETS, 'scripts')) : []
    const skillMd = await readFile(join(root, 'SKILL.md'), 'utf8')
    const template = buildTemplate(skillMd)

    const after = await listFiles(join(root, 'scripts'))
    const added = after.filter((f) => !before.includes(f))
    const removed = before.filter((f) => !after.includes(f))

    log(`● 上游版本 ${version}`)
    log(`● 脚本 ${after.length} 个${added.length ? `（新增 ${added.join(', ')}）` : ''}${removed.length ? `（消失 ${removed.join(', ')}）` : ''}`)
    log(`● 模板 ${Buffer.byteLength(template, 'utf8')} 字节，占位符 ${(template.match(/\{\{/g) || []).length} 处`)

    if (dryRun) {
      log('● dry-run：未写任何文件。去掉 --dry-run 才真正同步。')
      return
    }

    // 备份现有快照，出问题能回滚。
    if (existsSync(ASSETS)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const backup = join(BUNDLE, 'assets', `.backup-${stamp}`)
      await cp(ASSETS, backup, { recursive: true })
      log(`● 已备份旧快照 → ${backup.replace(BUNDLE, '.')}`)
    }

    for (const d of COPY_DIRS) {
      const src = join(root, d)
      if (!existsSync(src)) { log(`  ! 上游没有 ${d}/，跳过`); continue }
      await rm(join(ASSETS, d), { recursive: true, force: true })
      await cp(src, join(ASSETS, d), { recursive: true })
    }
    for (const f of COPY_FILES) {
      if (existsSync(join(root, f))) await cp(join(root, f), join(ASSETS, f))
    }
    await writeFile(TEMPLATE, template, 'utf8')
    await pruneRuntimeJunk(ASSETS)
    log('● 已写入 assets/cangjie/')

    // 自检：占位符不漏、名字对、脚本在。
    const written = await readFile(TEMPLATE, 'utf8')
    const bad = (written.match(/\{\{(?!PYTHON\}\}|ASSETS\}\}|WORKSPACE\}\}|OUTPUT\}\}|HOME\}\})/g) || []).length
    const nameOk = /^name: cangjie$/m.test(written)
    const scriptOk = existsSync(join(ASSETS, 'scripts', 'cangjie.py'))
    log(`● 自检：未知占位符 ${bad}（应为 0）· frontmatter name ${nameOk ? 'OK' : '错误'} · cangjie.py ${scriptOk ? 'OK' : '缺失'}`)
    if (bad > 0 || !nameOk || !scriptOk) {
      log('✗ 自检未通过，请检查上面的备份或上游结构变化。')
      process.exitCode = 1
      return
    }
    log('✓ 同步完成。重启 DSH 后生效（技能正文在插件激活时渲染并缓存）。')
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('✗ 同步失败：', err.message)
  process.exitCode = 1
})