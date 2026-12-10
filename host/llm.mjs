// 仓颉 · OpenAI 兼容模型客户端。
//
// 只做两件事：测连接、发一次 chat 补全。地址与模型名来自插件设置，
// 密钥来自 secrets.mjs（环境变量优先）。
//
// 刻意不支持花哨能力：不带工具调用、不流式。蒸馏只需要「给一段文本、
// 拿回一段 JSON」，越简单越不容易在别人的网关上翻车。

import { loadSettings } from './store.mjs'
import { resolveApiKey, keySourceLabel } from './secrets.mjs'

const TIMEOUT_MS = 180000

/**
 * 宿主模型路由：由 index.mjs 在 apply 时注入 ctx.llm 与当前默认选择。
 * 设了就走 DSH 宿主正在用的模型，不配地址与密钥。
 */
let hostLlm = null

/** 由宿主入口注册；传 null 表示当前没有可用的宿主路由。 */
export function attachHostLlm(binding) {
  hostLlm = binding
}

/** 诊断：抓一次原始 chunk 结构，用于排查适配器格式差异。 */
export async function probeHostStream() {
  if (!hostLlm) throw new Error('宿主模型不可用：ctx.llm 未注入')
  const out = []
  const stream = hostLlm.llm.stream({
    provider: hostLlm.provider, model: hostLlm.model,
    messages: [{ role: 'user', content: [{ type: 'text', text: '只回两个字：可用' }] }],
    temperature: 0, maxTokens: 32,
  })
  let n = 0
  for await (const item of stream) {
    if (n++ >= 12) break
    out.push({ kind: item && item.chunk ? 'wrapped' : 'bare', type: item?.type ?? item?.chunk?.type ?? '?', sample: JSON.stringify(item).slice(0, 200) })
  }
  return { provider: hostLlm.provider, model: hostLlm.model, chunks: out }
}

/** 当前是否可用宿主模型（面板显示用）。 */
export function hostLlmInfo() {
  if (!hostLlm) return { available: false, provider: '', model: '' }
  return {
    available: true,
    provider: String(hostLlm.provider || ''),
    model: String(hostLlm.model || ''),
  }
}

/**
 * 走宿主路由发一次补全：把 messages 折成 system + user 交给 ctx.llm.stream。
 * 只取文本增量与 usage，不碰工具调用；JSON 要求由提示词约束（宿主路由
 * 不支持 response_format 透传，靠 prompt 兜）。
 */
async function chatViaHost(messages, opts) {
  if (!hostLlm) throw new Error('宿主模型不可用：插件没拿到 ctx.llm（需重启 DSH 让宿主重新加载）')
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const rest = messages.filter((m) => m.role !== 'system')
  const params = {
    provider: hostLlm.provider,
    model: hostLlm.model,
    // 宿主要求 content 是 ContentBlock 数组，不是字符串 —— 传字符串会让
    // 适配器在 content.some(...) 处崩掉，流以 finish.reason.kind='error' 结束。
    messages: rest.map((m) => ({
      role: m.role,
      content: typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content,
    })),
    temperature: opts.temperature ?? 0.2,
    ...(opts.maxTokens ? { maxTokens: opts.maxTokens } : {}),
  }
  if (system) params.system = system

  let text = ''
  let usage = null
  let reason = ''
  let failureText = ''
  let sawChunk = false
  const stream = hostLlm.llm.stream(params)
  for await (const item of stream) {
    // 运行时可能发裸 chunk，也可能发 { time, chunk } 包装（compact 路径）。
    // 两种都接：取 item.chunk 优先，否则把 item 本身当 chunk。
    const chunk = item && typeof item === 'object' && item.chunk && typeof item.chunk === 'object' ? item.chunk : item
    if (!chunk || typeof chunk !== 'object') continue
    sawChunk = true
    if (chunk.type === 'text-delta') text += chunk.text ?? ''
    else if (chunk.type === 'block-end') {
      // 有些适配器只在 block-end 里给完整文本块
      const block = chunk.block
      if (block?.type === 'text' && typeof block.text === 'string' && !text.trim()) text = block.text
    } else if (chunk.type === 'usage') usage = chunk.usage
    else if (chunk.type === 'finish') {
      const r = chunk.reason
      reason = typeof r === 'string' ? r : (r?.kind ?? 'unknown')
      // 失败原因常在 reason.failure.message；留给面板显示，别只报 kind
      if (r && typeof r === 'object' && r.failure?.message) failureText = String(r.failure.message)
    }
  }
  if (!sawChunk) throw new Error('宿主模型没有返回任何流数据（ctx.llm.stream 为空）')
  if (!text.trim()) {
    throw new Error(
      `宿主模型没有返回文本内容（finish=${reason || '未知'}${failureText ? `：${failureText}` : ''}）`,
    )
  }
  return { content: text, usage, model: hostLlm.model }
}

function endpoint(baseUrl, path) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!base) throw new Error('还没填模型接口地址')
  // 允许用户填到 /v1 或直接填完整地址
  if (/\/chat\/completions$/.test(base)) return base
  return `${base}${path}`
}

async function postJson(url, body, apiKey, timeoutMs = TIMEOUT_MS, extraHeaders = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        // 用户自定义头放最后：中转站要的渠道 ID 之类走这里
        ...(extraHeaders || {}),
      },
      body: JSON.stringify(body),
    })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // 网关返回非 JSON（常见于 Cloudflare 拦截页），下面统一报错
    }
    if (!res.ok) {
      const detail = json?.error?.message || json?.message || text.slice(0, 300) || '无详细信息'
      const hint =
        res.status === 401 || res.status === 403
          ? '（密钥无效或没有权限）'
          : res.status === 404
            ? '（地址不对：确认是否漏了 /v1）'
            : res.status === 429
              ? '（被限流或额度用尽）'
              : res.status === 503 || res.status === 502
                ? '（服务端暂时不可用：服务商侧故障，或这个地址不是对话接口）'
                : res.status >= 500
                  ? '（服务端错误：服务商侧问题，稍后重试）'
                  : ''
      const apiErr = new Error(`接口返回 ${res.status}${hint}：${detail}`)
      apiErr.isApiError = true
      throw apiErr
    }
    if (json === null) {
      const shapeErr = new Error(`接口返回的不是 JSON，可能被网关拦截了：${text.slice(0, 200)}`)
      shapeErr.isApiError = true
      throw shapeErr
    }
    return json
  } catch (err) {
    // 自己抛的（HTTP 状态码、非 JSON）原样放行，别再包一层「连不上」
    if (err?.isApiError) throw err
    // fetch 自身抛错：连不上、DNS 失败、被中止
    if (err?.name === 'AbortError') {
      throw new Error(`接口 ${Math.round(timeoutMs / 1000)} 秒无响应（地址不可达或服务无响应）`)
    }
    const cause = err?.cause?.code || err?.code || ''
    const hint =
      cause === 'ENOTFOUND' || cause === 'EAI_AGAIN'
        ? '（域名解析失败：地址拼写或网络问题）'
        : cause === 'ECONNREFUSED'
          ? '（连接被拒绝：端口或服务未启动）'
          : cause === 'ETIMEDOUT' || cause === 'UND_ERR_CONNECT_TIMEOUT'
            ? '（连接超时）'
            : cause
              ? `（${cause}）`
              : ''
    throw new Error(`连不上接口${hint}：${err?.message || err}`)
  } finally {
    clearTimeout(timer)
  }
}

/** 测连接：发一条最小请求，确认地址/密钥/模型三者都对得上。 */
export async function testConnection(overrides = {}) {
  const settings = await loadSettings()
  const mode = overrides.mode ?? settings.llmMode ?? 'host'

  // 宿主模式：发一条最小请求，验证 ctx.llm 路由真的能出字
  if (mode === 'host') {
    const startedAt = Date.now()
    const info = hostLlmInfo()
    if (!info.available) throw new Error('宿主模型不可用：插件没拿到 ctx.llm（需重启 DSH）')
    const r = await chatViaHost([{ role: 'user', content: '只回两个字：可用' }], { temperature: 0, maxTokens: 32 })
    return {
      ok: true,
      url: `host:${info.provider}/${info.model}`,
      model: r.model,
      keySource: 'DSH 宿主模型',
      reply: String(r.content).trim().slice(0, 60),
      elapsedMs: Date.now() - startedAt,
    }
  }

  const baseUrl = overrides.baseUrl ?? settings.modelBaseUrl
  const model = overrides.model ?? settings.modelName
  const resolved = overrides.apiKey
    ? { key: String(overrides.apiKey).trim(), source: 'input' }
    : await resolveApiKey()

  if (!resolved.key) throw new Error('还没配置密钥')
  if (!model) throw new Error('还没填模型名')

  const url = endpoint(baseUrl, '/chat/completions')
  const startedAt = Date.now()
  const json = await postJson(
    url,
    {
      model,
      messages: [{ role: 'user', content: '只回两个字：可用' }],
      max_tokens: 16,
      temperature: 0,
    },
    resolved.key,
    30000,
    settings.modelHeaders || {},
  )
  const reply = json?.choices?.[0]?.message?.content ?? ''
  return {
    ok: true,
    url,
    model,
    keySource: keySourceLabel(resolved.source),
    reply: String(reply).trim().slice(0, 60),
    elapsedMs: Date.now() - startedAt,
  }
}

/** 发一次 chat 补全，返回纯文本。 */
export async function chat(messages, opts = {}) {
  const settings = await loadSettings()
  const mode = opts.mode ?? settings.llmMode ?? 'host'

  // 复用宿主模型：不读密钥、不碰地址
  if (mode === 'host') return chatViaHost(messages, opts)

  const baseUrl = opts.baseUrl ?? settings.modelBaseUrl
  const model = opts.model ?? settings.modelName
  const resolved = await resolveApiKey()
  if (!resolved.key) throw new Error('还没配置密钥，先在面板里填')
  if (!model) throw new Error('还没填模型名')

  const json = await postJson(
    endpoint(baseUrl, '/chat/completions'),
    {
      model,
      messages,
      temperature: opts.temperature ?? 0.2,
      ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
    },
    resolved.key,
    opts.timeoutMs ?? TIMEOUT_MS,
    settings.modelHeaders || {},
  )
  const content = json?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || content.trim() === '') {
    throw new Error('模型返回了空内容')
  }
  return { content, usage: json?.usage ?? null, model }
}

/**
 * 要一段 JSON。模型偶尔会裹 ```json 围栏或加解释，这里剥一次再解析；
 * 仍然解析不了就当成错误抛出（带原文片段），不猜。
 */
export async function chatJson(system, user, opts = {}) {
  const { content, usage, model } = await chat(
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    { ...opts, json: true },
  )
  let text = content.trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  if (fence) text = fence[1].trim()
  if (!text.startsWith('{') && !text.startsWith('[')) {
    const at = text.search(/[{[]/)
    if (at > 0) text = text.slice(at)
  }
  try {
    return { data: JSON.parse(text), usage, model }
  } catch {
    throw new Error(`模型返回的不是合法 JSON：${content.slice(0, 200)}`)
  }
}