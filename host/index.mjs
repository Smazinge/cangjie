// 仓颉 · DeepSeek Harness 宿主半身。
//
// 三件事：
// 1) 向 ctx.skills 注册一个 `cangjie` 技能提供者 —— 模型能在会话目录里
//    发现它、用 skill 工具装载它，拿到的正文已把方法论/脚本路径渲染成本机绝对路径。
// 2) 注册面板 JSON-RPC：POST /dsh-cangjie/rpc/<method>，读写插件自有设置、
//    跑环境自检、跑确定性脚本（doctor / compile / replan-output / rollback）。
// 3) 注册同名 agent 工具，让对话里也能做同样的事；与面板共用同一份实现。
//
// 设置存在插件自有的 <DSH_HOME>/cangjie/settings.json，是唯一真源：
// 行配置里不放业务设置，避免「profile 行配置 / 设置文件」两份状态互相覆盖。

import { doctor, runCommand, runScript, skillPreview } from './runner.mjs'
import { listDir, listRoots, probeDir } from './fsbrowse.mjs'
import { distillAndDeliver, readSource } from './distill.mjs'
import { listSkills, listTargets, removeTarget, saveTarget } from './targets.mjs'
import { hasApiKey, hasYuanbaoCookie, resolveApiKey, setApiKey, setYuanbaoCookie } from './secrets.mjs'
import { attachHostLlm, hostLlmInfo, probeHostStream, testConnection } from './llm.mjs'
import { checkDeps, isAudioVideo, jobStatus, recentJobs, startBatch, startJob } from './transcribe.mjs'
import { envJob, installEnv, probeEnv } from './env.mjs'
import { checkUpstream, isStale, readCache } from './upstream.mjs'
import {
  ASSETS_DIR,
  HOME,
  SETTINGS_FILE,
  SKILL_FILE,
  TEMPLATE_FILE,
  loadSettings,
  materializeSkill,
  normalizeSettings,
  saveSettings,
} from './store.mjs'

// 工具定义直接按 ctx.tools.register() 要求的形状构造：
// `@deepseek-ai/dsh-tools` 无法从本 bundle 的目录解析（link 安装没有自己的
// node_modules），defineTool 只是把参数 spec 编译成 JSON Schema 再加一层校验，
// 这里给出同形的 { parameters, output, execute } 即可，不引入不可解析的依赖。

const PREFIX = '/dsh-cangjie'
const CLIENT_HEADER = 'x-dsh-cangjie'
const SKILL_NAME = 'cangjie'
const PROVIDER_NAME = 'cangjie'

/** 技能提供者与面板都要 skills；tools 缺席不该拖垮插件，故只用动态注入。 */
export const inject = ['webServer']

let cachedSkillBody = null

async function ensureSkillBody(force = false) {
  if (cachedSkillBody !== null && !force) return cachedSkillBody
  const settings = await loadSettings()
  cachedSkillBody = await materializeSkill(settings)
  return cachedSkillBody
}

function skillDescription() {
  return [
    '把书、长视频、播客、课程、访谈等高价值长内容蒸馏成可执行的 Agent 技能：',
    '五阶段 RIA-TV++ 流水线（Adler 整书理解 → 5 路并行提取 → 三重验证 → 独立 Skill 晋级门',
    '→ RIA 能力卡 → Zettelkasten 链接 → 压力测试 → 编译交付）。',
    '用户说「拆书」「蒸馏一本书」「把 XX 书/视频/播客做成 skill」「turn this book into skills」时使用。',
    '不做简单摘要、读后感、或扮演作者。',
  ].join('')
}

const RESOURCE_BASE = { kind: 'directory', path: ASSETS_DIR }

/** 构造技能提供者：正文来自插件自有渲染文件，随设置变化。 */
function createProvider() {
  const candidate = {
    name: SKILL_NAME,
    description: skillDescription(),
    invocation: { modelInvocable: true, userInvocable: true },
    provider: PROVIDER_NAME,
    source: 'bundled',
    resourceBase: RESOURCE_BASE,
    path: SKILL_FILE,
    rank: 600,
  }
  return {
    name: PROVIDER_NAME,
    list: async () => [candidate],
    get: async () => ({
      ...candidate,
      content: await ensureSkillBody(),
    }),
  }
}

// ------------------------------------------------------------ 设置编辑

/**
 * 保存设置并立即重新渲染技能正文。
 *
 * 只写插件自有 settings.json 这一份真源：行配置里不放业务设置，避免
 * 「行配置 / 设置文件」两份状态互相覆盖。写失败会抛出，不假装保存成功。
 */
async function persistSettings(ctx, patch) {
  const current = await loadSettings()
  const next = normalizeSettings(patch ?? {}, current)
  const saved = await saveSettings(next)
  await materializeSkill(saved)
  cachedSkillBody = null
  return { persisted: 'local', settings: saved }
}

// ------------------------------------------------------------ RPC

const OPS = {
  'settings.read': async () => {
    const settings = await loadSettings()
    return {
      settings,
      paths: { home: HOME, settingsFile: SETTINGS_FILE, skillFile: SKILL_FILE, assets: ASSETS_DIR },
      upstream: await readCache(),
      model: {
        configured: await hasApiKey(),
        keySource: (await resolveApiKey()).source,
      },
      yuanbao: { configured: await hasYuanbaoCookie() },
      hostModel: hostLlmInfo(),
    }
  },
  'settings.write': async (p) => persistSettings(hostCtx, p),
  'env.doctor': async () => doctor(),
  // 转写运行时：探测四件套、一键配置（后台任务）、轮询进度。
  'env.runtime': async () => probeEnv(),
  'env.install': async (p) => installEnv({ model: p?.model, force: p?.force === true, only: p?.only }),
  'env.job': async () => ({ job: await envJob() }),
  'script.run': async (p) => runScript(p?.subcommand, p?.params ?? {}),
  'skill.preview': async (p) => skillPreview(p?.limit),
  'skill.reload': async () => {
    const settings = await loadSettings()
    const body = await materializeSkill(settings)
    cachedSkillBody = body
    return { ok: true, path: SKILL_FILE, bytes: Buffer.byteLength(body, 'utf8') }
  },
  // 模型连接与密钥：密钥只进不出，读接口只回「是否已配置」。
  'model.writeKey': async (p) => {
    const r = await setApiKey(p?.apiKey === '' ? undefined : (p?.apiKey ?? undefined))
    return { configured: r.configured, keySource: (await resolveApiKey()).source }
  },
  'model.clearKey': async () => {
    await setApiKey(null)
    return { configured: await hasApiKey(), keySource: (await resolveApiKey()).source }
  },
  'model.test': async (p) => testConnection({ baseUrl: p?.baseUrl, model: p?.model, apiKey: p?.apiKey, mode: p?.mode }),
  'model.host': async () => hostLlmInfo(),
  'model.hostProbe': async () => probeHostStream(),
  // 视频号 Cookie：只进不出，读接口只回「是否已配置」。
  'yuanbao.writeCookie': async (p) => {
    const r = await setYuanbaoCookie(p?.cookie === '' ? undefined : (p?.cookie ?? undefined))
    return { configured: r.configured }
  },
  'yuanbao.clearCookie': async () => {
    await setYuanbaoCookie(null)
    return { configured: await hasYuanbaoCookie() }
  },
  'targets.list': async () => ({ targets: await listTargets() }),
  // 目标管理：列技能、新建/覆盖清单、删除清单。
  'targets.skills': async () => ({ skills: await listSkills() }),
  'targets.save': async (p) => saveTarget(p ?? {}),
  'targets.remove': async (p) => removeTarget(p?.id),
  'source.peek': async (p) => {
    const src = await readSource(p?.source, p?.targetId)
    return {
      kind: src.kind,
      bytes: src.bytes,
      chars: src.text.length,
      head: src.text.slice(0, 600),
    }
  },
  'distill.run': async (p) => distillAndDeliver(p ?? {}),
  // 音视频转写：后台任务 + 轮询，结果落到目标技能的逐字稿目录。
  'transcribe.capability': async (p) => {
    const dep = await checkDeps(p?.targetId, p?.model)
    return { ...dep, recent: await recentJobs(5) }
  },
  'transcribe.start': async (p) => {
    const r = await startJob({ targetId: p?.targetId, input: p?.source, model: p?.model })
    return {
      reused: r.reused,
      job: r.job,
      sourceForDistill: r.job.state === 'done' ? r.job.output : null,
    }
  },
  'transcribe.status': async (p) => jobStatus(p?.jobId),
  // 批量转写：一个目录里的所有音视频逐个转（备用方案 B）。
  'transcribe.batch': async (p) => startBatch({ targetId: p?.targetId, dir: p?.dir, model: p?.model }),
  // 目录浏览：盘符 + 逐层列目录，供面板选工作区与输出目录。
  'fs.roots': async () => ({ roots: await listRoots() }),
  'fs.list': async (p) => listDir(p?.path, { files: p?.files === true }),
  'fs.probe': async (p) => probeDir(p?.path),
  // 只读比对上游版本；force=true 才无视缓存立刻联网。
  'upstream.check': async (p) => {
    const settings = await loadSettings()
    if (p?.force !== true && settings.checkUpdates !== true) {
      return { ...(await readCache()), skipped: '已关闭自动检查' }
    }
    return checkUpstream({ templateFile: TEMPLATE_FILE, force: p?.force === true })
  },
}

let hostCtx = null

function isLoopback(req) {
  const host = req.headers?.host
  if (typeof host !== 'string' || host === '') return false
  const bare = host.replace(/^\[|\]$/g, '').split(':')[0] ?? ''
  return /^(127(?:\.\d+){3}|localhost|::1)$/iu.test(bare.split('%')[0] ?? '')
}

/**
 * 构造 connection.admit 读取的请求事实：headers、socket 与绝对 url。
 * 与 DSH 宿主内部 webserver/authorize 传入的形状一致。
 */
function admissionFacts(req) {
  const host = req.headers?.host ?? 'localhost'
  const scheme = req.socket?.encrypted === true ? 'https' : 'http'
  let url
  try {
    url = new URL(req.url ?? '/', `${scheme}://${host}`).href
  } catch {
    url = `${scheme}://localhost/`
  }
  return { method: req.method ?? 'GET', headers: req.headers ?? {}, socket: req.socket, url }
}

function writeJson(res, code, body) {
  const text = JSON.stringify(body)
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 256 * 1024) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return parsed && typeof parsed === 'object' ? parsed : {}
}

async function rpcHandler(req, res) {
  try {
    // 接入 DSH 宿主路由准入：Host/Origin 检查 + 浏览器登录态校验。
    // 有 connection 服务时以它为准；旧宿主没有该服务时退回到本机检查。
    // 注意 connection 服务是异步初始化的，必须每次请求时现取，不能挂载时缓存。
    const connection = hostCtx?.get?.('connection')
    if (connection && typeof connection.admit === 'function') {
      const admission = connection.admit(admissionFacts(req))
      if ('rejection' in admission) {
        return writeJson(res, admission.rejection, {
          ok: false,
          error: admission.rejection === 401 ? 'unauthorized' : 'forbidden host',
        })
      }
    } else if (!isLoopback(req)) {
      return writeJson(res, 403, { ok: false, error: 'forbidden host' })
    }
    if (req.headers?.[CLIENT_HEADER] !== '1') return writeJson(res, 403, { ok: false, error: 'missing client header' })
    if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'POST only' })

    const url = new URL(req.url || '/', 'http://dsh')
    const marker = '/rpc/'
    const at = url.pathname.indexOf(marker)
    const method = at < 0 ? '' : url.pathname.slice(at + marker.length)
    if (!Object.hasOwn(OPS, method)) return writeJson(res, 404, { ok: false, error: `unknown method: ${method}` })

    const params = await readBody(req)
    const value = await OPS[method](params)
    return writeJson(res, 200, { ok: true, value })
  } catch (err) {
    return writeJson(res, 200, { ok: false, error: err?.message || String(err) })
  }
}

// ------------------------------------------------------------ agent 工具

const asText = (value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

/** 参数 spec（字段 → 该字段的 JSON Schema）→ 顶层 object schema。 */
function objectSchema(fields) {
  return { type: 'object', properties: fields }
}

function registerTools(ctx) {
  ctx.inject(['tools'], (scope) => {
    const tools = scope.get('tools')
    if (tools === undefined || typeof tools.register !== 'function') return

    try {
      tools.register({
        name: 'cangjie_settings',
        description:
          '查看或修改「仓颉」插件设置（Python 路径、拆书工作区、编译输出根、脚本超时），也可用它跑环境自检。',
        parameters: objectSchema({
          action: { type: 'string', enum: ['read', 'write', 'doctor'], description: '省略为 read。' },
          pythonPath: { type: 'string', description: 'Python 可执行文件，默认 python。' },
          workspaceRoot: { type: 'string', description: '拆书工作区绝对路径，阶段产物与 books/<slug>/ 落在这里。' },
          outputRoot: { type: 'string', description: '编译产物输出根绝对路径。' },
          timeoutSeconds: { type: 'integer', description: '单次脚本超时秒数，30~3600。' },
        }),
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute(args = {}) {
          const action = args.action ?? 'read'
          if (action === 'doctor') return doctor()
          if (action === 'read') return OPS['settings.read']()
          return persistSettings(ctx, {
            pythonPath: args.pythonPath,
            workspaceRoot: args.workspaceRoot,
            outputRoot: args.outputRoot,
            timeoutSeconds: args.timeoutSeconds,
          })
        },
      })

      tools.register({
        name: 'cangjie_script',
        description:
          '以插件内置的仓颉脚本跑确定性操作。doctor 自检环境；compile 从已验证的 Capability Bundle 编译 single/pack 产物；replan-output 只预览输出策略；rollback 恢复快照。蒸馏本身仍按 cangjie 技能流程做，这个工具只管脚本。',
        parameters: objectSchema({
          subcommand: {
            type: 'string',
            enum: ['doctor', 'compile', 'replan-output', 'rollback'],
            description: '要跑的仓颉子命令。',
          },
          bundle: { type: 'string', description: 'compile 用：Capability Bundle 绝对路径，形如 <工作区>/books/<slug>/.cangjie/capabilities。' },
          out: { type: 'string', description: 'compile 用：产物输出绝对路径；省略时用设置里的输出根。' },
          output: { type: 'string', enum: ['auto', 'single', 'pack'], description: 'compile 用：输出模式，默认 auto。auto 需要同时传 yes 才真正编译。' },
          purpose: { type: 'string', enum: ['learning', 'reference', 'workflow', 'distribution'], description: '书的使用目的，影响 auto 的输出策略推荐。' },
          yes: { type: 'boolean', description: 'compile 用：确认按推荐执行 auto。不传时脚本只打印决策报告并以 exit 2 结束，不产出。' },
          pack: { type: 'string', description: 'replan-output / rollback 用：书目录绝对路径。' },
          to: { type: 'string', description: 'rollback 用：快照名。' },
          list: { type: 'boolean', description: 'rollback 用：只列出快照。' },
        }),
        output: {
          schema: { type: 'object' },
          render: (_a, v) =>
            v?.ok === false
              ? [{ type: 'text', text: `exit ${v.exitCode}\n${v.stdout}\n${v.stderr}`.trim() }]
              : [{ type: 'text', text: v?.stdout || JSON.stringify(v, null, 2) }],
        },
        async execute(args = {}) {
          const { subcommand, ...params } = args
          if (subcommand === 'compile' && (params.out === undefined || params.out === '')) {
            const settings = await loadSettings()
            return runScript(subcommand, { ...params, out: settings.outputRoot })
          }
          return runScript(subcommand, params)
        },
      })
    } catch (err) {
      console.warn('[cangjie] agent 工具注册失败（面板不受影响）:', err?.message || err)
    }
  })
}

// ------------------------------------------------------------ 入口

export async function apply(ctx) {
  hostCtx = ctx

  // 首次激活就把技能正文渲染好，避免第一次装载时才暴露路径问题。
  await ensureSkillBody(true).catch((err) => {
    console.warn('[cangjie] 技能正文渲染失败:', err?.message || err)
  })

  ctx.inject(['skills'], (scope) => {
    scope.effect(() => scope.skills.registerProvider(() => createProvider()), 'cangjie: skill provider')
  })

  // 复用 DSH 宿主模型：拿到 ctx.llm 与当前默认 provider/model，蒸馏就不必另配地址和密钥。
  // 拿不到也不报错——面板会显示「宿主模型不可用」，仍可用直连模式。
  ctx.inject(['llm', 'agentDefaultModel'], (scope) => {
    scope.effect(() => {
      try {
        const selection = scope.agentDefaultModel.currentSelection()
        attachHostLlm({ llm: scope.llm, provider: selection.provider, model: selection.model })
      } catch (err) {
        console.warn('[cangjie] 宿主模型接入失败（可用直连模式）:', err?.message || err)
        attachHostLlm(null)
      }
      return () => attachHostLlm(null)
    }, 'cangjie: host model bridge')
  })

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler: rpcHandler }), 'cangjie: rpc routes')

  // 后台比对一次上游版本：不 await，失败静默，绝不影响激活。
  void (async () => {
    try {
      const settings = await loadSettings()
      if (settings.checkUpdates !== true) return
      const cache = await readCache()
      if (!isStale(cache)) return
      await checkUpstream({ templateFile: TEMPLATE_FILE, allowNetwork: true })
    } catch (err) {
      console.warn('[cangjie] 上游版本检查失败（不影响使用）:', err?.message || err)
    }
  })()

  try {
    registerTools(ctx)
  } catch (err) {
    console.warn('[cangjie] agent 工具注册失败（面板不受影响）:', err?.message || err)
  }
}

// 供测试直接调用，不经过 RPC。
export { doctor, runCommand, runScript }