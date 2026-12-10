/**
 * 仓颉 · Web 客户端半身。
 *
 * 在「设置」里注册一个「仓颉」分区：
 * - 路径与环境：Python 可执行、工作区、编译输出根、脚本超时；
 * - 环境自检：一键跑 doctor，逐项显示 路径 / Python / PyYAML 结果；
 * - 确定性脚本：doctor、replan-output、compile，输出带退出码原文 ——
 *   exit 0 只代表脚本跑完，不代表产物合格，面板照实显示非零退出。
 *
 * 数据一律经宿主路由 `/dsh-cangjie/rpc/<method>` 读写；客户端不碰文件系统。
 * 加载方式与其它 DSH 插件一致：`window.__ModuleLoader__.load({ id, factory })`。
 */
window.__ModuleLoader__.load({
  id: 'dsh-cangjie',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const RPC_BASE = '/dsh-cangjie/rpc/'
    const CLIENT_HEADER = 'x-dsh-cangjie'

    /**
     * 调宿主 RPC。带超时：外部接口卡住时不能让界面永远停在「测试中」。
     * 默认 60 秒；测试连接这类要等远端的地方可以传更长的值。
     */
    async function rpc(method, params, timeoutMs = 60000) {
      const ctrl = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        ctrl.abort()
      }, timeoutMs)
      let res
      try {
        res = await fetch(RPC_BASE + method, {
          method: 'POST',
          headers: { 'content-type': 'application/json', [CLIENT_HEADER]: '1' },
          body: JSON.stringify(params || {}),
          signal: ctrl.signal,
        })
      } catch (err) {
        if (timedOut) throw new Error(`请求超时：${Math.round(timeoutMs / 1000)} 秒没有响应`)
        throw new Error(`请求失败：${err?.message || err}`)
      } finally {
        clearTimeout(timer)
      }
      const body = await res.json().catch(() => undefined)
      if (!body) throw new Error(`宿主返回 ${res.status}`)
      if (body.ok !== true) throw new Error(body.error || '未知错误')
      return body.value
    }

    function currentCopy() {
      const lang = (typeof document !== 'undefined' && document.documentElement.lang) || 'zh'
      return String(lang).toLowerCase().startsWith('en') ? EN : ZH
    }

    const ZH = {
      'section.label': '仓颉',
      'section.title': '仓颉',
      'section.desc':
        '把书、长视频、播客、课程蒸馏成可执行技能（RIA-TV++ 五阶段流水线）。插件已把方法论、提取器、模板与脚本内置；保存设置后，模型在会话里装载 cangjie 技能时读到的就是这里配置的绝对路径。',
      'opt.auto': '自动选（推荐）',
      'opt.single': '合成一个技能',
      'opt.pack': '拆成多个技能',
      'opt.learning': '自己学习用',
      'opt.reference': '当查资料用',
      'opt.workflow': '接进工作流',
      'opt.distribution': '对外分发',
      'browse.title': '选择目录',
      'browse.pick': '浏览…',
      'browse.up': '上一级',
      'browse.choose': '选这个目录',
      'browse.cancel': '取消',
      'browse.home': '主目录',
      'browse.empty': '这个目录下没有子目录',
      'browse.emptySrc': '这个目录下没有子目录或可读文件',
      'browse.truncated': '项目过多，只显示前 800 个',
      'browse.loading': '读取中…',
      'browse.for': '正在选择',
      'browse.pickFile': '选这个文件',
      'browse.pickFolder': '选这个文件夹',
      'browse.pickSource': '浏览…',
      'browse.sourceTitle': '选择资料源',
      'browse.sourceNote': '点文件直接选中；进到目录里可以「选这个文件夹」，它会把这个目录下的文本文件按文件名顺序拼起来送进蒸馏。',
      'mgr.open': '新建/管理蒸馏目标',
      'mgr.hint': '给别的技能也开一个投递口',
      'mgr.title': '蒸馏目标管理',
      'mgr.desc': '选一个技能，填它的工作区，勾选要写入哪些文件。保存后这个技能就会出现在上面的「目标技能」下拉里。',
      'mgr.pick': '选技能',
      'mgr.pickHint': '带 ✓ 的表示已经有投递清单',
      'mgr.pickPlaceholder': '（请选择）',
      'mgr.pickFirst': '先在上面选一个技能。',
      'mgr.label': '显示名',
      'mgr.workspace': '工作区',
      'mgr.workspaceHint': '产物写到哪里，必须是绝对路径',
      'mgr.outQuestions': '提问库',
      'mgr.outOpening': '开头',
      'mgr.outTranscript': '逐字稿',
      'mgr.outputsTitle': '要写入的内容',
      'mgr.modeQuestions': '并入提问库（按维度）',
      'mgr.modeList': '追加列表（按日期分节）',
      'mgr.modeFile': '整文件写入',
      'mgr.modeHint': '文件名可用 {name} 占位，会被本次主题替换。',
      'mgr.save': '保存目标',
      'mgr.remove': '删除此目标的清单',
      'mgr.close': '收起',
      'mgr.saved': '已保存',
      'mgr.removed': '已删除清单',
      'mgr.transcribeKeep': '这个技能的转写配置会原样保留，不会因为保存而被清掉。',
      'tr.title': '音视频转写',
      'tr.desc': '转写用目标技能自带的脚本（faster-whisper），跑在本机，耗时大约是时长的 1.4 倍。跑完自动把逐字稿填进上面的资料源。',
      'tr.check': '检查依赖',
      'tr.start': '开始转写',
      'tr.starting': '启动中…',
      'tr.ready': '依赖齐全，可以转写',
      'tr.unavailable': '还缺依赖',
      'tr.running': '转写中，可以先去忙别的，页面会自动刷新',
      'tr.done': '转写完成',
      'tr.reused': '这个媒体已经转过了，直接复用了已有逐字稿',
      'tr.linkHint': '贴视频链接时先下载到本地再转写，进度会显示。视频号链接（weixin.qq.com/sph/…）走专用解析：需先在下面配好元宝 Cookie；其他平台用 yt-dlp。',
      'tr.downloading': '下载视频中，可以先去忙别的，页面会自动刷新',
      'dist.title': '蒸馏投递',
      'dist.desc': '选一份资料，蒸馏出「开头」和「问题」，直接写进目标技能的工作区，以后那个技能就能调用。写盘前自动备份，重复问题自动跳过。',
      'dist.llmMode': '模型来源',
      'dist.modeHost': '复用 DSH 宿主模型（推荐，不用配密钥）',
      'dist.modeDirect': '直连接口（自己填地址和密钥）',
      'dist.hostOk': '宿主模型可用',
      'dist.hostUnavailable': '宿主模型不可用（需重启 DSH 让插件接入 ctx.llm）',
      'dist.hostSwitchHint': '切换模型来源后点「保存设置」生效。',
      'dist.modelTitle': '模型连接',
      'dist.baseUrl': '接口地址',
      'dist.baseUrlHint': 'OpenAI 兼容，填到 /v1 即可',
      'dist.model': '模型名',
      'dist.apiKey': '密钥',
      'dist.apiKeyHint': '留空表示不修改；只存本地文件，不回显',
      'dist.keySet': '已配置，留空不改',
      'dist.keyUnset': '还没配置',
      'dist.keySave': '保存配置',
      'dist.keyClear': '清除',
      'dist.headers': '额外请求头（可选）',
      'dist.headersHint': '一行一个「头名: 值」。中转站要渠道 ID 之类就填这里；密钥请用上面的密钥框，不要写在这。保存设置后生效。',
      'dist.saving': '保存中…',
      'dist.testOk': '连接正常',
      'dist.testFail': '连接失败',
      'dist.keySaved': '密钥已保存',
      'dist.allSaved': '地址、模型、请求头和密钥都已保存',
      'dist.configSaved': '地址、模型和请求头已保存',
      'dist.keyCleared': '密钥已清除',
      'dist.keyEmpty': '输入框是空的，没有要保存的内容',
      'dist.keyOk': '密钥已配置',
      'dist.keyEnv': '来自环境变量',
      'dist.keyNone': '密钥未配置，先填一个再测试',
      'dist.test': '测试连接',
      'dist.testing': '测试中…',
      'dist.sourceTitle': '资料与投递',
      'dist.source': '资料源',
      'dist.sourceHint': '文本/逐字稿文件，或音视频（先转写），或网页地址；也可以选整个文件夹',
      'dist.peek': '量尺寸',
      'dist.peekResult': '已读取',
      'dist.chars': '字',
      'dist.target': '目标技能',
      'dist.targetHint': '带投递清单的技能才会出现在这里',
      'dist.noTarget': '（未发现可投递的技能）',
      'dist.noTargetHint': '给目标技能目录放一份 distill.target.json 就会出现在这里。',
      'dist.workspace': '工作区',
      'dist.outputs': '写入项',
      'dist.runTitle': '本次主题',
      'dist.runTitleHint': '用于命名，例如「11月战神」',
      'dist.run': '开始蒸馏并投递',
      'dist.running': '蒸馏中，请稍候…',
      'dist.done': '完成',
      'dist.gotOpenings': '开头',
      'dist.gotQuestions': '问题',
      'dist.written': '写入',
      'dist.skipped': '跳过重复',
      'dist.files': '写入文件',
      'upstream.title': '上游更新',
      'upstream.desc': '只比对版本号并提示，不会自动改动任何文件。检查会访问 GitHub。',
      'upstream.local': '本地内置版本',
      'upstream.remote': '上游最新版本',
      'upstream.checked': '上次检查',
      'upstream.never': '还没检查过',
      'upstream.available': '上游有新版本，可运行 node bundle/tools/sync-upstream.mjs 同步后重启 DSH。',
      'upstream.current': '已是最新版本。',
      'upstream.check': '检查更新',
      'upstream.checking': '检查中…',
      'upstream.auto': '激活时自动检查',
      'upstream.autoHint': '每 6 小时最多联网一次，只提示不覆盖。',
      'upstream.howto': 'node bundle/tools/sync-upstream.mjs            # 同步 main\nnode bundle/tools/sync-upstream.mjs --dry-run  # 只看差异',
      'paths.title': '路径与环境',
      'paths.desc': '改动会写进本插件自己的配置行；保存后立即重新渲染技能正文。',
      'paths.python': 'Python 可执行文件',
      'paths.pythonHint': '命令名或绝对路径，例如 python 或 C:\\Python312\\python.exe',
      'paths.workspace': '工作区',
      'paths.workspaceHint': '阶段产物、books/<slug>/ 都落在这里；不填则用插件默认目录。',
      'paths.output': '编译输出根',
      'paths.outputHint': 'cangjie.py compile 的默认 --out 目标。',
      'paths.timeout': '脚本超时（秒）',
      'paths.save': '保存设置',
      'paths.saved': '已保存',
      'paths.localOnly': '已保存到本地文件',
      'doctor.title': '环境自检',
      'doctor.desc': '检查内置资源、Python 与 PyYAML。PyYAML 缺失时：python -m pip install pyyaml。',
      'doctor.run': '运行自检',
      'doctor.running': '自检中…',
      'doctor.ok': '全部通过',
      'doctor.fail': '存在未通过项',
      'env.title': '转写环境',
      'env.desc': '音视频转写要 Python 里的 faster-whisper、ffmpeg/ffprobe 和 whisper 模型。点「一键配置」会按顺序补齐缺的部分，装到下面的运行时目录；已经装好的会跳过。',
      'env.probe': '重新检测',
      'env.probing': '检测中…',
      'env.install': '一键配置',
      'env.reinstall': '重新配置（覆盖已装的）',
      'env.installing': '配置中…',
      'env.running': '配置中，可以先去忙别的，进度会自动刷新',
      'env.done': '转写环境已就绪',
      'env.failed': '配置失败',
      'env.runtimeDir': '运行时目录',
      'env.runtimeDirHint': 'ffmpeg、ffprobe 与模型都放这里，CANGJIE_RUNTIME 可整体覆盖',
      'env.model': '下载哪个模型',
      'env.modelHint': '越大越准也越慢；medium 适合日常录音，large-v3 更准但要 3GB 左右',
      'env.endpoint': '模型下载源',
      'env.endpointHint': '留空走 hf-mirror.com；海外网络可填 https://huggingface.co',
      'env.source': 'ffmpeg 下载源',
      'env.sourceHint': '留空自动用官方构建；网络慢可以填自己的镜像 zip 地址',
      'env.stepPending': '未开始',
      'env.stepRunning': '进行中',
      'env.stepDone': '完成',
      'env.stepSkipped': '跳过',
      'env.stepFailed': '失败',
      'env.saveBeforeInstall': '配置前先保存了设置',
      'env.tip': '机器上已经有一套的，把运行时目录和 Python 指到现有的那份就行，已就绪的项会自动跳过，不会重下。',
      'sph.title': '视频号链接转写（Cookie）',
      'sph.desc': '贴 weixin.qq.com/sph/… 链接要用元宝 Cookie 换视频直链。登录 https://yuanbao.tencent.com → F12 → Application → Cookies，取 hy_user 与 hy_token 两项，拼成 hy_user=值; hy_token=值 填进去（建议用闲置小号）。Cookie 只存本机密钥文件，界面不回显。',
      'sph.configured': '已配置 Cookie（可直接使用视频号链接）',
      'sph.notConfigured': '未配置：视频号链接会解析失败，其他平台不受影响',
      'sph.user': 'hy_user',
      'sph.token': 'hy_token',
      'sph.needOne': '至少填写 hy_user 或 hy_token 中的一项',
      'sph.save': '保存 Cookie',
      'sph.clear': '清除',
      'sph.saved': 'Cookie 已保存（不回显）',
      'sph.cleared': 'Cookie 已清除',
      'sph.mode': '解析方式',
      'sph.modeBuiltin': '内置元宝（默认，需 Cookie）',
      'sph.modeExternal': '外部解析服务（备用，元宝停用时用）',
      'sph.endpoint': '主解析接口',
      'sph.endpointBackup': '备用解析接口',
      'sph.endpointHint': '自建 media-parser 等服务：http://127.0.0.1:8051/api/v1/parse。主接口失败会自动切备用接口，两个都填更保险。',
      'sph.batch': '本地素材批量转写（备用）',
      'sph.batchDesc': '不依赖任何外部服务：把视频号录屏/录音放进一个目录，一键把里面所有音视频都转成逐字稿。',
      'sph.batchDir': '素材目录',
      'sph.batchRun': '开始批量转写',
      'sph.batchStarting': '启动中…',
      'sph.batchResult': '已启动 N 个任务 · 失败 M 个',
      'scripts.title': '把整理好的资料编译成技能',
      'scripts.desc':
        '这一步不提炼内容，只做加工：把你已经整理好的资料（能力清单 + 能力卡）编译成一个能安装调用的技能。书、视频、播客、课程、访谈都可以，不必是书。还没整理资料的，用上面的「蒸馏投递」。',
      'scripts.doctor': '检查运行环境',
      'scripts.replan': '先看看会生成什么',
      'scripts.compile': '开始编译技能',
      'scripts.running': '执行中…',
      'scripts.pack': '资料目录',
      'scripts.packHint': '选到 capabilities 这一层：里面的 verified.yaml 和能力卡就是编译依据（不必是书，任何长内容都行）',
      'scripts.output': '生成几个技能',
      'scripts.purpose': '这份资料主要拿来做什么',
      'scripts.purposeAny': '不指定',
      'scripts.confirmYes': '按推荐直接生成（不勾选只出方案、不生成文件）',
      'scripts.outputPath': '技能存到哪里',
      'scripts.result': '执行结果',
      'scripts.exit': '退出码',
      'scripts.stdout': '运行输出',
      'scripts.stderr': '错误信息',
      'scripts.empty': '暂无输出',
      'skill.title': '技能正文',
      'skill.desc': '模型装载 cangjie 时读到的正文。确认占位符已替换为本机路径。',
      'skill.path': '渲染文件',
      'skill.size': '大小',
      'skill.reload': '重新渲染',
      'skill.reloaded': '已重新渲染',
      'skill.head': '开头预览',
      'common.error': '错误',
      'common.loading': '读取中…',
    }

    const EN = {
      'section.label': 'Cangjie',
      'section.title': 'Cangjie',
      'section.desc':
        'Distill books, long videos, podcasts, and courses into executable skills (the RIA-TV++ five-stage pipeline). The plugin bundles the methodology, extractors, templates, and scripts; after you save settings, the cangjie body agents load points at the paths configured here.',
      'opt.auto': 'Auto (recommended)',
      'opt.single': 'Single entry',
      'opt.pack': 'Multi-skill pack',
      'opt.learning': 'Learning the book',
      'opt.reference': 'Reference lookup',
      'opt.workflow': 'Workflow integration',
      'opt.distribution': 'Distribution',
      'browse.title': 'Choose a folder',
      'browse.pick': 'Browse…',
      'browse.up': 'Up',
      'browse.choose': 'Use this folder',
      'browse.cancel': 'Cancel',
      'browse.home': 'Home',
      'browse.empty': 'No subfolders here',
      'browse.emptySrc': 'No subfolders or readable files here',
      'browse.truncated': 'Too many entries; showing the first 800',
      'browse.loading': 'Loading…',
      'browse.for': 'Choosing',
      'browse.pickFile': 'Use this file',
      'browse.pickFolder': 'Use this folder',
      'browse.pickSource': 'Browse…',
      'browse.sourceTitle': 'Pick a source',
      'browse.sourceNote': 'Click a file to select it. Enter a folder and use "Use this folder" to concatenate its text files in name order.',
      'mgr.open': 'New / manage targets',
      'mgr.hint': 'open a delivery slot for another skill',
      'mgr.title': 'Distillation targets',
      'mgr.desc': 'Pick a skill, set its workspace, and choose which files to write. Once saved it appears in the target dropdown above.',
      'mgr.pick': 'Skill',
      'mgr.pickHint': 'A ✓ means it already has a delivery manifest',
      'mgr.pickPlaceholder': '(choose one)',
      'mgr.pickFirst': 'Choose a skill above first.',
      'mgr.label': 'Display name',
      'mgr.workspace': 'Workspace',
      'mgr.workspaceHint': 'Where artifacts go; must be an absolute path',
      'mgr.outQuestions': 'Question library',
      'mgr.outOpening': 'Openings',
      'mgr.outTranscript': 'Transcript',
      'mgr.outputsTitle': 'What to write',
      'mgr.modeQuestions': 'Merge into the question library (by dimension)',
      'mgr.modeList': 'Append a list (dated section)',
      'mgr.modeFile': 'Write the whole file',
      'mgr.modeHint': 'The filename may use {name}, replaced by this run’s title.',
      'mgr.save': 'Save target',
      'mgr.remove': 'Remove this manifest',
      'mgr.close': 'Collapse',
      'mgr.saved': 'Saved',
      'mgr.removed': 'Manifest removed',
      'mgr.transcribeKeep': 'This skill’s transcription config is preserved as-is when saving.',
      'tr.title': 'Audio/video transcription',
      'tr.desc': 'Transcription uses the target skill’s own script (faster-whisper) and runs locally; expect roughly 1.4× the media duration. When it finishes the transcript path is filled into the source field.',
      'tr.check': 'Check dependencies',
      'tr.start': 'Start transcription',
      'tr.starting': 'Starting…',
      'tr.ready': 'All dependencies present',
      'tr.unavailable': 'Missing dependencies',
      'tr.running': 'Transcribing — you can leave this page, it refreshes itself',
      'tr.done': 'Transcription finished',
      'tr.reused': 'This media was already transcribed; reused the existing transcript',
      'tr.linkHint': 'Video links are downloaded locally first, then transcribed (progress shown). WeChat Channels links (weixin.qq.com/sph/…) use a dedicated resolver that needs the Yuanbao cookie configured below; other sites use yt-dlp.',
      'tr.downloading': 'Downloading the video — you can leave this page, it refreshes itself',
      'dist.title': 'Distill and deliver',
      'dist.desc': 'Pick a source, distill its openings and questions, and write them into the target skill’s workspace so that skill can use them later. Files are backed up first; duplicates are skipped.',
      'dist.llmMode': 'Model source',
      'dist.modeHost': 'Reuse DSH host model (recommended, no key needed)',
      'dist.modeDirect': 'Direct endpoint (enter URL and key yourself)',
      'dist.hostOk': 'Host model available',
      'dist.hostUnavailable': 'Host model unavailable (restart DSH so the plugin can attach to ctx.llm)',
      'dist.hostSwitchHint': 'Switch the source, then click Save settings to apply.',
      'dist.modelTitle': 'Model connection',
      'dist.baseUrl': 'Endpoint',
      'dist.baseUrlHint': 'OpenAI-compatible; up to /v1 is enough',
      'dist.model': 'Model',
      'dist.apiKey': 'API key',
      'dist.apiKeyHint': 'Leave blank to keep the saved key; stored locally and never echoed',
      'dist.keySet': 'Configured; leave blank to keep',
      'dist.keyUnset': 'Not configured',
      'dist.keySave': 'Save settings',
      'dist.keyClear': 'Clear',
      'dist.headers': 'Extra request headers (optional)',
      'dist.headersHint': 'One “Name: value” per line. Use this for relay-required headers such as a channel id; put the API key in the key field above, not here. Takes effect after saving settings.',
      'dist.saving': 'Saving…',
      'dist.testOk': 'Connection OK',
      'dist.testFail': 'Connection failed',
      'dist.keySaved': 'Key saved',
      'dist.allSaved': 'Endpoint, model, headers and key saved',
      'dist.configSaved': 'Endpoint, model and headers saved',
      'dist.keyCleared': 'Key cleared',
      'dist.keyEmpty': 'The field is empty; nothing to save',
      'dist.keyOk': 'Key configured',
      'dist.keyEnv': 'from environment',
      'dist.keyNone': 'No key yet — save one before testing',
      'dist.test': 'Test connection',
      'dist.testing': 'Testing…',
      'dist.sourceTitle': 'Source and delivery',
      'dist.source': 'Source',
      'dist.sourceHint': 'Text/transcript file, or media (transcribe first), or a web URL; a whole folder also works',
      'dist.peek': 'Inspect',
      'dist.peekResult': 'Loaded',
      'dist.chars': 'chars',
      'dist.target': 'Target skill',
      'dist.targetHint': 'Only skills with a delivery manifest appear here',
      'dist.noTarget': '(no deliverable skill found)',
      'dist.noTargetHint': 'Drop a distill.target.json into a skill directory to make it appear here.',
      'dist.workspace': 'Workspace',
      'dist.outputs': 'Writes to',
      'dist.runTitle': 'Title',
      'dist.runTitleHint': 'Used for naming, e.g. the subject of the interview',
      'dist.run': 'Distill and deliver',
      'dist.running': 'Distilling…',
      'dist.done': 'Done',
      'dist.gotOpenings': 'openings',
      'dist.gotQuestions': 'questions',
      'dist.written': 'written',
      'dist.skipped': 'duplicates skipped',
      'dist.files': 'Files',
      'upstream.title': 'Upstream updates',
      'upstream.desc': 'Compares version numbers and only shows a hint; nothing is changed automatically. The check contacts GitHub.',
      'upstream.local': 'Bundled version',
      'upstream.remote': 'Upstream version',
      'upstream.checked': 'Last checked',
      'upstream.never': 'Never checked',
      'upstream.available': 'A newer upstream version exists. Run node bundle/tools/sync-upstream.mjs, then restart DSH.',
      'upstream.current': 'Already up to date.',
      'upstream.check': 'Check for updates',
      'upstream.checking': 'Checking…',
      'upstream.auto': 'Check on activation',
      'upstream.autoHint': 'At most one request every 6 hours; hints only, never overwrites.',
      'upstream.howto': 'node bundle/tools/sync-upstream.mjs            # sync main\nnode bundle/tools/sync-upstream.mjs --dry-run  # diff only',
      'paths.title': 'Paths and environment',
      'paths.desc': 'Changes are written to this plugin’s own config row and re-render the skill body immediately.',
      'paths.python': 'Python executable',
      'paths.pythonHint': 'Command name or absolute path, such as python.',
      'paths.workspace': 'Workspace',
      'paths.workspaceHint': 'Stage artifacts and books/<slug>/ live here; leave blank for the plugin default.',
      'paths.output': 'Compile output root',
      'paths.outputHint': 'Default --out target for cangjie.py compile.',
      'paths.timeout': 'Script timeout (seconds)',
      'paths.save': 'Save settings',
      'paths.saved': 'Saved',
      'paths.localOnly': 'Saved to the local file only',
      'doctor.title': 'Environment check',
      'doctor.desc': 'Checks bundled resources, Python, and PyYAML. Install PyYAML with python -m pip install pyyaml.',
      'doctor.run': 'Run check',
      'doctor.running': 'Checking…',
      'doctor.ok': 'All checks passed',
      'doctor.fail': 'Some checks failed',
      'env.title': 'Transcription runtime',
      'env.desc': 'Audio/video transcription needs faster-whisper inside Python, ffmpeg/ffprobe, and a whisper model. “Set up” fills in what is missing, step by step, into the runtime folder below; anything already installed is skipped.',
      'env.probe': 'Check again',
      'env.probing': 'Checking…',
      'env.install': 'Set up',
      'env.reinstall': 'Set up again (overwrite installed)',
      'env.installing': 'Setting up…',
      'env.running': 'Setting up — you can leave this page, progress refreshes by itself',
      'env.done': 'Transcription runtime is ready',
      'env.failed': 'Setup failed',
      'env.runtimeDir': 'Runtime folder',
      'env.runtimeDirHint': 'ffmpeg, ffprobe and models live here; CANGJIE_RUNTIME overrides it',
      'env.model': 'Model to download',
      'env.modelHint': 'Bigger is more accurate and slower; medium fits everyday recordings, large-v3 needs ~3GB',
      'env.endpoint': 'Model download source',
      'env.endpointHint': 'Blank uses hf-mirror.com; use https://huggingface.co on unrestricted networks',
      'env.source': 'ffmpeg source',
      'env.sourceHint': 'Blank uses the official builds; point this at a faster mirror zip if downloads crawl',
      'env.stepPending': 'Pending',
      'env.stepRunning': 'Running',
      'env.stepDone': 'Done',
      'env.stepSkipped': 'Skipped',
      'env.stepFailed': 'Failed',
      'env.saveBeforeInstall': 'Settings saved before setup',
      'env.tip': 'If this machine already has the runtime, point the folder and Python at it — ready items are skipped, nothing is downloaded again.',
      'sph.title': 'WeChat Channels links (cookie)',
      'sph.desc': 'weixin.qq.com/sph/… links need a Yuanbao cookie to resolve the video. Log into https://yuanbao.tencent.com → F12 → Application → Cookies, take hy_user and hy_token, and enter them as hy_user=VALUE; hy_token=VALUE (use a spare account). The cookie stays in the local secrets file and is never echoed back.',
      'sph.configured': 'Cookie configured (Channels links ready)',
      'sph.notConfigured': 'Not configured: Channels links will fail; other sites are unaffected',
      'sph.user': 'hy_user',
      'sph.token': 'hy_token',
      'sph.needOne': 'Fill in at least hy_user or hy_token',
      'sph.save': 'Save cookie',
      'sph.clear': 'Clear',
      'sph.saved': 'Cookie saved (not echoed)',
      'sph.cleared': 'Cookie cleared',
      'sph.mode': 'Resolver',
      'sph.modeBuiltin': 'Built-in Yuanbao (default, needs Cookie)',
      'sph.modeExternal': 'External resolver (fallback if Yuanbao stops)',
      'sph.endpoint': 'Primary resolver URL',
      'sph.endpointBackup': 'Backup resolver URL',
      'sph.endpointHint': 'Self-hosted media-parser etc: http://127.0.0.1:8051/api/v1/parse. If the primary fails, the backup is tried automatically; fill both for safety.',
      'sph.batch': 'Batch transcribe local files (fallback)',
      'sph.batchDesc': 'No external service: put your screen recordings/audio in a folder and transcribe them all in one click.',
      'sph.batchDir': 'Material folder',
      'sph.batchRun': 'Start batch',
      'sph.batchStarting': 'Starting…',
      'sph.batchResult': 'N jobs started · M failed',
      'scripts.title': 'Compile prepared material into a skill',
      'scripts.desc':
        'This step does not extract anything — it builds a skill you can install from material you already prepared (capability list + cards). Books, videos, podcasts, courses and interviews all work. Use “Distill and deliver” above if you have not prepared anything yet.',
      'scripts.doctor': 'Check runtime',
      'scripts.replan': 'Preview what would be built',
      'scripts.compile': 'Build the skill',
      'scripts.running': 'Running…',
      'scripts.pack': 'Material folder',
      'scripts.packHint': 'Point at the capabilities level — its verified.yaml and cards are the build input (any long-form material, not only books)',
      'scripts.output': 'How many skills',
      'scripts.purpose': 'What this material is mainly for',
      'scripts.purposeAny': 'Unspecified',
      'scripts.confirmYes': 'Build with the recommendation (unchecked only prints the plan)',
      'scripts.outputPath': 'Where to save the skill',
      'scripts.result': 'Result',
      'scripts.exit': 'Exit code',
      'scripts.stdout': 'Output',
      'scripts.stderr': 'Errors',
      'scripts.empty': 'No output yet',
      'skill.title': 'Skill body',
      'skill.desc': 'The body agents read when loading cangjie. Confirm placeholders resolved to local paths.',
      'skill.path': 'Rendered file',
      'skill.size': 'Size',
      'skill.reload': 'Re-render',
      'skill.reloaded': 'Re-rendered',
      'skill.head': 'Head preview',
      'common.error': 'Error',
      'common.loading': 'Loading…',
    }

    const S = {
      wrap: { display: 'flex', flexDirection: 'column', gap: 20, padding: '4px 2px' },
      card: {
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 10,
        padding: '14px 16px',
        background: 'var(--dsw-alias-bg-layer-1)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      },
      cardTitle: { fontSize: 14, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      subTitle: {
        fontSize: 12,
        fontWeight: 600,
        color: 'var(--dsw-alias-label-secondary)',
        marginTop: 4,
        paddingTop: 8,
        borderTop: '1px solid var(--dsw-alias-border-l2)',
      },
      desc: { fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-tertiary)' },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      field: { display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 220px', minWidth: 160 },
      fieldLabel: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      hint: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', lineHeight: 1.5 },
      input: {
        fontSize: 13,
        padding: '6px 8px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        width: '100%',
        boxSizing: 'border-box',
      },
      select: {
        fontSize: 13,
        padding: '6px 8px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
      },
      btn: {
        fontSize: 12,
        padding: '6px 12px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      },
      btnPrimary: {
        fontSize: 12,
        padding: '6px 14px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-state-business-primary)',
        background: 'var(--dsw-alias-state-business-primary)',
        color: '#fff',
        cursor: 'pointer',
      },
      msg: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' },
      err: { fontSize: 12, color: 'var(--dsw-alias-label-error)' },
      ok: { fontSize: 12, color: 'var(--dsw-alias-state-success-primary)' },
      warn: { fontSize: 12, color: 'var(--dsw-alias-label-warning, var(--dsw-alias-label-primary))', fontWeight: 600 },
      browser: {
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 8,
        padding: '10px 12px',
        background: 'var(--dsw-alias-bg-layer-2)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        marginTop: 4,
      },
      btnOn: {
        border: '1px solid var(--dsw-alias-state-business-primary)',
        color: 'var(--dsw-alias-state-business-primary)',
      },
      list: {
        maxHeight: 240,
        overflow: 'auto',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-1)',
        display: 'flex',
        flexDirection: 'column',
      },
      listItem: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '6px 10px',
        border: 0,
        borderBottom: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12,
        textAlign: 'left',
        cursor: 'pointer',
        width: '100%',
      },
      listIcon: { fontSize: 12, opacity: 0.7 },
      listName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      kv: { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 12px', fontSize: 12 },
      key: { color: 'var(--dsw-alias-label-tertiary)' },
      val: { color: 'var(--dsw-alias-label-primary)', wordBreak: 'break-all' },
      checkRow: {
        display: 'grid',
        gridTemplateColumns: '18px 1fr',
        gap: 8,
        alignItems: 'start',
        fontSize: 12,
        padding: '3px 0',
      },
      dotOk: { color: 'var(--dsw-alias-state-success-primary)' },
      dotBad: { color: 'var(--dsw-alias-label-error)' },
      checkName: { color: 'var(--dsw-alias-label-primary)' },
      checkDetail: { color: 'var(--dsw-alias-label-tertiary)', wordBreak: 'break-all', fontSize: 11 },
      out: {
        fontSize: 11,
        lineHeight: 1.5,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 6,
        padding: '8px 10px',
        maxHeight: 220,
        overflow: 'auto',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
        margin: 0,
      },
    }

    function Btn({ variant, children, ...rest }) {
      const style = variant === 'primary' ? S.btnPrimary : S.btn
      return h('button', { type: 'button', style, ...rest }, children)
    }

    function Field({ label, hint, children }) {
      return h(
        'label',
        { style: S.field },
        h('span', { style: S.fieldLabel }, label),
        children,
        hint ? h('span', { style: S.hint }, hint) : null,
      )
    }

    function fmtBytes(n) {
      if (!Number.isFinite(n) || n <= 0) return '0 B'
      const u = ['B', 'KB', 'MB']
      let i = 0
      let v = n
      while (v >= 1024 && i < u.length - 1) {
        v /= 1024
        i += 1
      }
      return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`
    }

    // ------------------------------------------------------------ 面板

    /**
     * 出错也要看得见。
     * 面板任何一处渲染异常都不能变成空白一片 —— 那既不知道坏在哪，也没法排查。
     * 这里包一层，把错误消息和调用栈前几行直接显示出来。
     */
    function Panel(props) {
      try {
        return PanelInner(props)
      } catch (err) {
        const msg = String(err?.message || err)
        const stack = String(err?.stack || '').split('\n').slice(0, 6).join('\n')
        return h(
          'div',
          { style: S.wrap },
          h('div', { style: S.cardTitle }, '仓颉面板渲染失败'),
          h('div', { style: S.err }, msg),
          h('pre', { style: S.out }, stack),
        )
      }
    }

    function PanelInner(props) {
      const t = currentCopy()
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState(null)
      const [paths, setPaths] = React.useState(null)
      const [form, setForm] = React.useState({
        pythonPath: 'python',
        workspaceRoot: '',
        outputRoot: '',
        runtimeDir: '',
        hfEndpoint: '',
        ffmpegSource: '',
        sphMode: 'builtin',
        sphEndpoint: '',
        sphEndpointBackup: '',
        timeoutSeconds: 600,
      })
      const [saved, setSaved] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [busy, setBusy] = React.useState('')
      const [report, setReport] = React.useState(null)
      // 转写运行时（Python 依赖 / ffmpeg / 模型）：探测结果与安装任务分开存
      const [envProbe, setEnvProbe] = React.useState(null)
      const [envJobState, setEnvJobState] = React.useState(null)
      const [envModel, setEnvModel] = React.useState('medium')
      const [sphUser, setSphUser] = React.useState('')
      const [sphToken, setSphToken] = React.useState('')
      const [sphConfigured, setSphConfigured] = React.useState(false)
      const [batchDir, setBatchDir] = React.useState('')
      const [batchResult, setBatchResult] = React.useState(null)
      const [meta, setMeta] = React.useState(null)
      const [pack, setPack] = React.useState('')
      const [outputMode, setOutputMode] = React.useState('auto')
      const [purpose, setPurpose] = React.useState('')
      const [confirmYes, setConfirmYes] = React.useState(false)
      const [outPath, setOutPath] = React.useState('')
      const [run, setRun] = React.useState(null)
      const [upstream, setUpstream] = React.useState(null)
      const [browse, setBrowse] = React.useState(null) // { field, listing, loading, error }
      const [dist, setDist] = React.useState({
        llmMode: 'host', hostModel: null, baseUrl: '', model: '', apiKey: '', keyConfigured: false, keySource: '', headersText: '',
        targets: [], targetId: '', source: '', title: '',
        testing: false, testResult: null, running: false, result: null, peek: null,
        msg: null,
        tr: { available: null, reason: '', checks: [], job: null, starting: false },
        mgr: {
          open: false, skills: [], saving: false, result: null,
          draft: { id: '', label: '', workspace: '', note: '', outputs: [] },
        },
      })

      const refresh = React.useCallback(async () => {
        try {
          const data = await rpc('settings.read')
          setPaths(data.paths)
          setUpstream(data.upstream ?? null)
          setDist((d) => ({
            ...d,
            baseUrl: data.settings.modelBaseUrl || d.baseUrl,
            model: data.settings.modelName || d.model,
            headersText: Object.entries(data.settings.modelHeaders || {})
              .map(([k, v]) => `${k}: ${v}`)
              .join('\n'),
            llmMode: data.settings.llmMode || 'host',
            hostModel: data.hostModel || null,
            keyConfigured: data.model?.configured === true,
            keySource: data.model?.keySource || '',
          }))
          void rpc('targets.list')
            .then((r) => setDist((d) => ({ ...d, targets: r.targets || [], targetId: d.targetId || r.targets?.[0]?.id || '' })))
            .catch(() => {})
          setForm({
            pythonPath: data.settings.pythonPath || 'python',
            workspaceRoot: data.settings.workspaceRoot || '',
            outputRoot: data.settings.outputRoot || '',
            runtimeDir: data.settings.runtimeDir || '',
            hfEndpoint: data.settings.hfEndpoint || '',
            ffmpegSource: data.settings.ffmpegSource || '',
            sphMode: data.settings.sphMode || 'builtin',
            sphEndpoint: data.settings.sphEndpoint || '',
            sphEndpointBackup: data.settings.sphEndpointBackup || '',
            timeoutSeconds: data.settings.timeoutSeconds ?? 600,
            checkUpdates: data.settings.checkUpdates !== false,
          })
          setEnvModel(data.settings.whisperModel || 'medium')
          setSphConfigured(data.yuanbao?.configured === true)
          // 探测要跑 python / ffmpeg，别挡住面板首屏：发出去就返回
          void rpc('env.runtime', {}, 120000)
            .then(setEnvProbe)
            .catch(() => {})
          void rpc('env.job')
            .then((r) => setEnvJobState(r.job ?? null))
            .catch(() => {})
          setOutPath((current) => current || data.settings.outputRoot || '')
          const preview = await rpc('skill.preview', { limit: 14 }).catch(() => null)
          setMeta(preview)
          setLoading(false)
        } catch (err) {
          setLoading(false)
          setError(String(err.message || err))
        }
      }, [])

      React.useEffect(() => {
        void refresh()
      }, [refresh])

      // 转写进行中时轮询；结束时把逐字稿路径自动填进资料源
      React.useEffect(() => {
        const job = dist.tr.job
        const live = (state) => state === 'running' || state === 'downloading'
        if (!job || !live(job.state) || !job.id) return undefined
        let cancelled = false
        const timer = setInterval(async () => {
          try {
            const st = await rpc('transcribe.status', { jobId: job.id })
            if (cancelled || !st) return
            if (!live(st.state)) {
              dset({ tr: { ...dist.tr, job: st } })
              if (st.state === 'done' && st.output) dset({ source: st.output, peek: null })
            } else {
              dset({ tr: { ...dist.tr, job: st } })
            }
          } catch {
            // 轮询失败静默，下次再试
          }
        }, 3000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [dist.tr.job?.id, dist.tr.job?.state])

      // 转写环境安装中：每 2 秒拉一次进度；跑完再探测一次，把结果落到界面上
      React.useEffect(() => {
        const job = envJobState
        if (!job || job.state !== 'running') return undefined
        let cancelled = false
        const timer = setInterval(async () => {
          const r = await rpc('env.job').catch(() => null)
          if (cancelled || !r?.job) return
          setEnvJobState(r.job)
          if (r.job.state !== 'running') {
            const probe = await rpc('env.runtime', {}, 120000).catch(() => null)
            if (!cancelled && probe) setEnvProbe(probe)
          }
        }, 2000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [envJobState?.id, envJobState?.state])


      const guard = async (name, fn) => {
        setBusy(name)
        setNotice(null)
        try {
          await fn()
        } catch (err) {
          setNotice({ kind: 'err', text: String(err.message || err) })
        } finally {
          setBusy('')
        }
      }

      const save = () =>
        guard('save', async () => {
          const result = await rpc('settings.write', {
            pythonPath: form.pythonPath,
            workspaceRoot: form.workspaceRoot,
            outputRoot: form.outputRoot,
            runtimeDir: form.runtimeDir,
            whisperModel: envModel,
            hfEndpoint: form.hfEndpoint,
            ffmpegSource: form.ffmpegSource,
            sphMode: form.sphMode,
            sphEndpoint: form.sphEndpoint,
            sphEndpointBackup: form.sphEndpointBackup,
            timeoutSeconds: Number(form.timeoutSeconds),
            checkUpdates: form.checkUpdates,
            llmMode: dist.llmMode,
            modelBaseUrl: dist.baseUrl,
            modelName: dist.model,
            modelHeaders: dist.headersText,
          })
          setForm({
            pythonPath: result.settings.pythonPath,
            workspaceRoot: result.settings.workspaceRoot,
            outputRoot: result.settings.outputRoot,
            runtimeDir: result.settings.runtimeDir,
            hfEndpoint: result.settings.hfEndpoint || '',
            timeoutSeconds: result.settings.timeoutSeconds,
            checkUpdates: result.settings.checkUpdates !== false,
          })
          setSaved(result.persisted)
          if (result.warning) setNotice({ kind: 'info', text: result.warning })
          else setNotice({ kind: 'ok', text: t['paths.saved'] })
          const preview = await rpc('skill.preview', { limit: 14 }).catch(() => null)
          setMeta(preview)
        })

      const runDoctor = () =>
        guard('doctor', async () => {
          setReport(await rpc('env.doctor'))
        })

      // 转写运行时：先探测（只读），再按需装。
      const loadEnv = () =>
        guard('envprobe', async () => {
          setEnvProbe(await rpc('env.runtime', {}, 120000))
        })

      /**
       * 一键配置：先把运行时目录/模型这些设置落盘，再起后台安装任务。
       * 任务本身不等 HTTP，面板靠 env.job 轮询进度。
       */
      const setupEnv = (force) =>
        guard('env', async () => {
          const saved = await rpc('settings.write', {
            pythonPath: form.pythonPath,
            workspaceRoot: form.workspaceRoot,
            outputRoot: form.outputRoot,
            runtimeDir: form.runtimeDir,
            whisperModel: envModel,
            hfEndpoint: form.hfEndpoint,
            ffmpegSource: form.ffmpegSource,
            sphMode: form.sphMode,
            sphEndpoint: form.sphEndpoint,
            sphEndpointBackup: form.sphEndpointBackup,
            timeoutSeconds: Number(form.timeoutSeconds),
            checkUpdates: form.checkUpdates,
            llmMode: dist.llmMode,
            modelBaseUrl: dist.baseUrl,
            modelName: dist.model,
            modelHeaders: dist.headersText,
          })
          setForm((f) => ({ ...f, runtimeDir: saved.settings.runtimeDir, hfEndpoint: saved.settings.hfEndpoint || '' }))
          setNotice({ kind: 'ok', text: t['env.saveBeforeInstall'] })
          const r = await rpc('env.install', { model: envModel, force: force === true }, 120000)
          setEnvJobState(r.job)
        })

      // 视频号 Cookie：两个输入框分别填 hy_user / hy_token，保存时拼成标准 Cookie。
      // 只写不读，保存后只回「是否已配置」，明文不回显。
      const saveSphCookie = () =>
        guard('sphsave', async () => {
          const user = sphUser.trim()
          const token = sphToken.trim()
          if (!user && !token) throw new Error(t['sph.needOne'])
          const cookie = `hy_user=${user}; hy_token=${token}`
          const r = await rpc('yuanbao.writeCookie', { cookie })
          setSphConfigured(r.configured)
          setSphUser('')
          setSphToken('')
          setNotice({ kind: 'ok', text: t['sph.saved'] })
        })
      const clearSphCookie = () =>
        guard('sphclear', async () => {
          const r = await rpc('yuanbao.clearCookie')
          setSphConfigured(r.configured)
          setNotice({ kind: 'ok', text: t['sph.cleared'] })
        })

      // 备用方案 B：本地素材目录批量转写
      const runBatch = () =>
        guard('batch', async () => {
          const r = await rpc('transcribe.batch', { targetId: dist.targetId, dir: batchDir, model: dist.tr.model }, 120000)
          setBatchResult({
            ok: true,
            text: t['sph.batchResult']
              .replace('N', String(r.started?.length || 0))
              .replace('M', String(r.errors?.length || 0)),
            errors: r.errors || [],
          })
          // 把启动的任务接进轮询：第一个作为展示任务，其余后台照常跑
          if (r.started?.length) {
            const first = r.started[0].job
            if (first && first.id) dset({ tr: { ...dist.tr, job: first } })
          }
        })

      const runScript = (subcommand, params) =>
        guard(`run:${subcommand}`, async () => {
          setRun(await rpc('script.run', { subcommand, params }))
        })

      const reloadSkill = () =>
        guard('reload', async () => {
          const value = await rpc('skill.reload')
          setMeta((current) => ({ ...(current || {}), bytes: value.bytes, path: value.path }))
          setNotice({ kind: 'ok', text: t['skill.reloaded'] })
        })

      // 打开目录浏览器：从当前值或主目录起步。资料源要连文件一起列。
      const openBrowse = (field) =>
        guard('browse', async () => {
          const withFiles = field === 'source'
          const start = (field === 'mgr' ? dist.mgr.draft.workspace : field === 'pack' ? pack : field === 'source' ? dist.source : field === 'batchDir' ? batchDir : form[field] || '').trim()
          setBrowse({ field, loading: true, listing: null, error: null })
          try {
            const listing = await rpc('fs.list', start ? { path: start, files: withFiles } : { files: withFiles })
            setBrowse({ field, loading: false, listing, error: null })
          } catch (err) {
            // 路径不可读就从主目录重新开始，而不是卡死在错误上
            const listing = await rpc('fs.list', { files: withFiles }).catch(() => null)
            setBrowse({ field, loading: false, listing, error: String(err.message || err) })
          }
          setBusy('')
        })

      const browseTo = (path) =>
        guard('browse', async () => {
          const withFiles = browse?.field === 'source'
          try {
            const listing = await rpc('fs.list', path ? { path, files: withFiles } : { files: withFiles })
            setBrowse((b) => ({ ...(b || {}), loading: false, listing, error: null }))
          } catch (err) {
            setBrowse((b) => ({ ...(b || {}), loading: false, error: String(err.message || err) }))
          }
          setBusy('')
        })

      const chooseBrowse = () => {
        const path = browse?.listing?.path
        if (path) {
          if (browse.field === 'mgr') dsetDraft({ workspace: path })
          else if (browse.field === 'pack') setPack(path)
          else if (browse.field === 'source') {
            dset({ source: path, peek: null })
            setBrowse(null)
            peekSourceOf(path)
            return
          } else if (browse.field === 'batchDir') setBatchDir(path)
          else setForm((f) => ({ ...f, [browse.field]: path }))
        }
        setBrowse(null)
      }

      // 资料源选了文件：直接填进去，并顺手量一下尺寸（原来那个「看尺寸」按钮做的事）。
      const chooseFile = (path) => {
        dset({ source: path, peek: null })
        setBrowse(null)
        peekSourceOf(path)
      }

      const peekSourceOf = (source) =>
        guard('peek', async () => {
          try {
            const r = await rpc('source.peek', { source, targetId: dist.targetId })
            dset({ peek: r })
          } catch (err) {
            dset({ peek: null, msg: { ok: false, text: `${t['common.error']}：${err.message || err}` } })
          }
          setBusy('')
        })

      const checkUpdate = () =>
        guard('upstream', async () => {
          setUpstream(await rpc('upstream.check', { force: true }))
        })

      if (loading) return h('div', { style: S.wrap }, h('div', { style: S.msg }, t['common.loading']))
      if (error) return h('div', { style: S.wrap }, h('div', { style: S.err }, `${t['common.error']}：${error}`))

      const noticeColor =
        notice?.kind === 'err' ? S.err : notice?.kind === 'ok' ? S.ok : S.msg

      // ---------------- 蒸馏投递
      const dset = (patch) => setDist((d) => ({ ...d, ...patch }))

      /**
       * 一次点击把「地址 / 模型名 / 请求头 / 密钥」全部落盘。
       * 之前只存密钥，地址和模型名得另去下面的卡片点保存，
       * 用户填完直接测试时用的还是旧地址 —— 必须一次性保存。
       */
      const saveKey = () =>
        guard('key', async () => {
          dset({ msg: { ok: true, text: t['dist.saving'] } })
          try {
            await rpc('settings.write', {
              llmMode: dist.llmMode,
              modelBaseUrl: dist.baseUrl,
              modelName: dist.model,
              modelHeaders: dist.headersText,
            })
            const key = dist.apiKey.trim()
            let keyState = null
            if (key) {
              keyState = await rpc('model.writeKey', { apiKey: key })
            }
            dset({
              keyConfigured: keyState ? keyState.configured : dist.keyConfigured,
              keySource: keyState ? keyState.keySource : dist.keySource,
              apiKey: '',
              msg: {
                ok: true,
                text: key
                  ? `${t['dist.allSaved']}（${t['dist.keyOk']}）`
                  : t['dist.configSaved'],
              },
            })
          } catch (err) {
            dset({ msg: { ok: false, text: `${t['common.error']}：${err.message || err}` } })
          }
        })

      const clearKey = () =>
        guard('key', async () => {
          try {
            const r = await rpc('model.clearKey')
            dset({ keyConfigured: r.configured, keySource: r.keySource, msg: { ok: true, text: t['dist.keyCleared'] } })
          } catch (err) {
            dset({ msg: { ok: false, text: `${t['common.error']}：${err.message || err}` } })
          }
        })

      const testModel = () =>
        guard('test', async () => {
          dset({ testing: true, testResult: null, msg: { ok: true, text: t['dist.testing'] } })
          try {
            const r = await rpc(
              'model.test',
              { mode: dist.llmMode, baseUrl: dist.baseUrl, model: dist.model, apiKey: dist.apiKey.trim() || undefined },
              90000,
            )
            const line = `${r.model} · ${r.elapsedMs}ms · ${r.reply}`
            dset({ testing: false, testResult: { ok: true, text: line }, msg: { ok: true, text: `${t['dist.testOk']}：${line}` } })
          } catch (err) {
            const line = String(err.message || err)
            dset({ testing: false, testResult: { ok: false, text: line }, msg: { ok: false, text: `${t['dist.testFail']}：${line}` } })
          }
          setBusy('')
        })

      const peekSource = () => peekSourceOf(dist.source)

      const AV = /\.(mp4|mov|m4a|mp3|wav|aac|flac|mkv|avi|webm|ogg|wmv|m4v)$/i
      const srcText = String(dist.source || '').trim()
      const sourceIsUrl = /^https?:\/\//i.test(srcText)
      const sourceIsAV = AV.test(srcText) || sourceIsUrl

      const checkTranscribe = () =>
        guard('trcheck', async () => {
          const r = await rpc('transcribe.capability', { targetId: dist.targetId })
          dset({ tr: { ...dist.tr, available: r.available, reason: r.reason, checks: r.checks || [] } })
        })

      const startTranscribe = () =>
        guard('trstart', async () => {
          dset({ tr: { ...dist.tr, starting: true, job: null } })
          try {
            const r = await rpc('transcribe.start', { targetId: dist.targetId, source: dist.source })
            dset({ tr: { ...dist.tr, starting: false, job: r.job } })
            if (r.reused && r.sourceForDistill) {
              dset({ source: r.sourceForDistill, peek: null })
              setNotice({ kind: 'ok', text: t['tr.reused'] })
            }
          } catch (err) {
            dset({ tr: { ...dist.tr, starting: false, job: { state: 'failed', error: String(err.message || err) } } })
          }
          setBusy('')
        })

      // ---------------- 目标技能管理
      const mset = (patch) => setDist((d) => ({ ...d, mgr: { ...d.mgr, ...patch } }))
      const dsetDraft = (patch) => setDist((d) => ({ ...d, mgr: { ...d.mgr, draft: { ...d.mgr.draft, ...patch } } }))

      const openManager = () =>
        guard('mgr', async () => {
          const r = await rpc('targets.skills')
          mset({ open: true, skills: r.skills || [], result: null })
        })

      const loadDraft = (id) =>
        guard('mgr', async () => {
          const r = await rpc('targets.skills')
          const sk = (r.skills || []).find((x) => x.id === id)
          const targets = await rpc('targets.list').catch(() => ({ targets: [] }))
          const existing = (targets.targets || []).find((t) => t.id === id)
          mset({
            open: true,
            skills: r.skills || [],
            result: null,
            draft: {
              id,
              label: existing?.label || sk?.label || id,
              workspace: existing?.workspace || '',
              note: existing?.note || '',
              outputs: existing?.outputs?.length
                ? existing.outputs.map((o) => ({ ...o, enabled: true }))
                : [
                    { id: 'questions', label: t['mgr.outQuestions'], file: '提问库.md', mode: 'append-questions', enabled: true },
                    { id: 'opening', label: t['mgr.outOpening'], file: '参考/开头库.md', mode: 'append-list', enabled: true },
                    { id: 'transcript', label: t['mgr.outTranscript'], file: '量尺/{name}.md', mode: 'write-file', enabled: false },
                  ],
            },
          })
        })

      const saveDraft = () =>
        guard('mgr', async () => {
          mset({ saving: true, result: null })
          try {
            const r = await rpc('targets.save', dist.mgr.draft)
            const t2 = await rpc('targets.list')
            setDist((d) => ({
              ...d,
              targets: t2.targets || [],
              targetId: d.targetId || r.id,
              mgr: { ...d.mgr, saving: false, result: { ok: true, text: `${t['mgr.saved']}：${r.file}` } },
            }))
          } catch (err) {
            mset({ saving: false, result: { ok: false, text: String(err.message || err) } })
          }
          setBusy('')
        })

      const removeDraft = () =>
        guard('mgr', async () => {
          const r = await rpc('targets.remove', { id: dist.mgr.draft.id })
          const t2 = await rpc('targets.list')
          setDist((d) => ({
            ...d,
            targets: t2.targets || [],
            targetId: t2.targets?.some((x) => x.id === d.targetId) ? d.targetId : (t2.targets?.[0]?.id || ''),
            mgr: { ...d.mgr, result: { ok: true, text: `${t['mgr.removed']}：${r.file}` } },
          }))
          setBusy('')
        })

      const setOutput = (index, patch) =>
        setDist((d) => {
          const outputs = d.mgr.draft.outputs.map((o, i) => (i === index ? { ...o, ...patch } : o))
          return { ...d, mgr: { ...d.mgr, draft: { ...d.mgr.draft, outputs } } }
        })

      const runDistill = () =>
        guard('distill', async () => {
          dset({ running: true, result: null })
          try {
            const r = await rpc('distill.run', {
              source: dist.source,
              targetId: dist.targetId,
              title: dist.title || undefined,
            })
            dset({ running: false, result: r })
          } catch (err) {
            dset({ running: false, result: { ok: false, error: String(err.message || err) } })
          }
          setBusy('')
        })

      // ---------------- 蒸馏投递
      const target = (dist.targets || []).find((x) => x.id === dist.targetId) || null
      const openBrowseDirFor = (field) => openBrowse(field)

      // ---------------- 目标技能管理面板
      const d = dist.mgr.draft
      const managerPanel = h(
        'div',
        { style: S.browser },
        h('div', { style: S.cardTitle }, t['mgr.title']),
        h('div', { style: S.hint }, t['mgr.desc']),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['mgr.pick'], hint: t['mgr.pickHint'] },
            h(
              'select',
              {
                style: S.select,
                value: d.id,
                onChange: (e) => loadDraft(e.target.value),
              },
              h('option', { value: '' }, t['mgr.pickPlaceholder']),
              ...dist.mgr.skills.map((sk) =>
                h(
                  'option',
                  { key: sk.id, value: sk.id },
                  `${sk.label}（${sk.id}）${sk.hasTarget ? ' ✓' : ''}`,
                ),
              ),
            ),
          ),
        ),
        d.id
          ? h(
              'div',
              null,
              h(
                'div',
                { style: S.row },
                h(
                  Field,
                  { label: t['mgr.label'] },
                  h('input', {
                    style: S.input,
                    value: d.label,
                    onChange: (e) => dsetDraft({ label: e.target.value }),
                  }),
                ),
              ),
              h(
                'div',
                { style: S.row },
                h(
                  Field,
                  { label: t['mgr.workspace'], hint: t['mgr.workspaceHint'] },
                  h('input', {
                    style: S.input,
                    value: d.workspace,
                    placeholder: '例如 D:\\工作区\\某个技能',
                    onChange: (e) => dsetDraft({ workspace: e.target.value }),
                  }),
                ),
                h(
                  'div',
                  { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
                  h(Btn, { onClick: () => openBrowseDirFor('mgr'), disabled: busy !== '' }, t['browse.pick']),
                ),
              ),
              h('div', { style: S.fieldLabel }, t['mgr.outputsTitle']),
              ...d.outputs.map((o, i) =>
                h(
                  'div',
                  { key: `${o.id}-${i}`, style: S.row },
                  h(
                    'label',
                    { style: { ...S.row, fontSize: 12, cursor: 'pointer', minWidth: 150 } },
                    h('input', {
                      type: 'checkbox',
                      checked: o.enabled !== false,
                      onChange: (e) => setOutput(i, { enabled: e.target.checked }),
                    }),
                    o.label || o.id,
                  ),
                  h('input', {
                    style: { ...S.input, flex: '1 1 220px' },
                    value: o.file,
                    onChange: (e) => setOutput(i, { file: e.target.value }),
                  }),
                  h(
                    'select',
                    {
                      style: S.select,
                      value: o.mode,
                      onChange: (e) => setOutput(i, { mode: e.target.value }),
                    },
                    h('option', { value: 'append-questions' }, t['mgr.modeQuestions']),
                    h('option', { value: 'append-list' }, t['mgr.modeList']),
                    h('option', { value: 'write-file' }, t['mgr.modeFile']),
                  ),
                ),
              ),
              h('div', { style: S.hint }, t['mgr.modeHint']),
              d.id === 'caifang-jiaoben' && dist.mgr.skills.find((x) => x.id === d.id)?.hasTarget
                ? h('div', { style: S.hint }, t['mgr.transcribeKeep'])
                : null,
              h(
                'div',
                { style: S.row },
                h(Btn, { variant: 'primary', onClick: saveDraft, disabled: busy !== '' || !d.workspace }, t['mgr.save']),
                dist.mgr.skills.find((x) => x.id === d.id)?.hasTarget
                  ? h(Btn, { onClick: removeDraft, disabled: busy !== '' }, t['mgr.remove'])
                  : null,
                h(Btn, { onClick: () => mset({ open: false, result: null }) }, t['mgr.close']),
              ),
              dist.mgr.result
                ? h('div', { style: dist.mgr.result.ok ? S.ok : S.err }, dist.mgr.result.text)
                : null,
            )
          : h('div', { style: S.msg }, t['mgr.pickFirst']),
      )

      const distillCard = h(
        'section',
        { style: S.card },
        h('div', { style: S.cardTitle }, t['dist.title']),
        h('div', { style: S.desc }, t['dist.desc']),

        h('div', { style: S.subTitle }, t['dist.modelTitle']),
        // 模型来源：默认复用宿主，切到直连才显示地址/密钥
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['dist.llmMode'], hint: t['dist.hostSwitchHint'] },
            h(
              'select',
              {
                style: S.select,
                value: dist.llmMode,
                onChange: (e) => dset({ llmMode: e.target.value, msg: null, testResult: null }),
              },
              h('option', { value: 'host' }, t['dist.modeHost']),
              h('option', { value: 'direct' }, t['dist.modeDirect']),
            ),
          ),
          h(
            'div',
            { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
            h(Btn, { onClick: testModel, disabled: busy !== '' }, dist.testing ? t['dist.testing'] : t['dist.test']),
          ),
        ),
        dist.llmMode === 'host'
          ? h(
              'div',
              { style: dist.hostModel?.available ? S.ok : S.err },
              dist.hostModel?.available
                ? `✔ ${t['dist.hostOk']}：${dist.hostModel.provider} / ${dist.hostModel.model}`
                : t['dist.hostUnavailable'],
            )
          : null,
        dist.llmMode === 'direct'
          ? h(
              'div',
              null,
              h(
                'div',
                { style: S.row },
                h(
                  Field,
                  { label: t['dist.baseUrl'], hint: t['dist.baseUrlHint'] },
                  h('input', {
                    style: S.input,
                    value: dist.baseUrl,
                    placeholder: 'https://api.deepseek.com/v1',
                    onChange: (e) => dset({ baseUrl: e.target.value }),
                  }),
                ),
                h(
                  Field,
                  { label: t['dist.model'] },
                  h('input', {
                    style: S.input,
                    value: dist.model,
                    placeholder: 'deepseek-chat',
                    onChange: (e) => dset({ model: e.target.value }),
                  }),
                ),
              ),
              h(
                'div',
                { style: S.row },
                h(
                  Field,
                  { label: t['dist.apiKey'], hint: t['dist.apiKeyHint'] },
                  h('input', {
                    style: S.input,
                    type: 'password',
                    value: dist.apiKey,
                    placeholder: dist.keyConfigured ? t['dist.keySet'] : t['dist.keyUnset'],
                    onChange: (e) => dset({ apiKey: e.target.value }),
                  }),
                ),
                h(
                  'div',
                  { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
                  h(Btn, { onClick: saveKey, disabled: busy !== '' }, t['dist.keySave']),
                  dist.keyConfigured
                    ? h(Btn, { onClick: clearKey, disabled: busy !== '' }, t['dist.keyClear'])
                    : null,
                ),
              ),
              h(
                Field,
                { label: t['dist.headers'], hint: t['dist.headersHint'] },
                h('textarea', {
                  style: { ...S.input, minHeight: 54, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12 },
                  value: dist.headersText,
                  placeholder: 'X-Channel-Id: your-channel\nX-Custom-Header: value',
                  onChange: (e) => dset({ headersText: e.target.value, msg: null }),
                }),
              ),
            )
          : null,
        dist.msg
          ? h('div', { style: dist.msg.ok ? S.ok : S.err }, dist.msg.text)
          : null,
        h(
          'div',
          { style: S.msg },
          dist.keyConfigured
            ? `${t['dist.keyOk']}${dist.keySource === 'env' ? `（${t['dist.keyEnv']}）` : ''}`
            : t['dist.keyNone'],
        ),
        dist.testResult
          ? h('div', { style: dist.testResult.ok ? S.ok : S.err }, dist.testResult.text)
          : null,

        h('div', { style: S.subTitle }, t['dist.sourceTitle']),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['dist.source'], hint: t['dist.sourceHint'] },
            h('input', {
              style: S.input,
              value: dist.source,
              placeholder: '逐字稿 xxx.txt 路径，或 音频/视频文件路径（m4a / mp3 / mp4…）',
              onChange: (e) => dset({ source: e.target.value, peek: null }),
            }),
          ),
          h(
            'div',
            { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
            h(Btn, { onClick: () => openBrowse('source'), disabled: busy !== '' }, t['browse.pickSource']),
          ),
        ),
        dist.peek
          ? h(
              'div',
              { style: S.hint },
              `${t['dist.peekResult']}：${dist.peek.kind} · ${dist.peek.chars} ${t['dist.chars']} · ${(dist.peek.bytes / 1024).toFixed(0)} KB`,
            )
          : null,
        sourceIsAV
          ? h(
              'div',
              { style: S.browser },
              h(
                'div',
                { style: S.row },
                h('span', { style: S.cardTitle }, t['tr.title']),
                h(Btn, { onClick: checkTranscribe, disabled: busy !== '' }, t['tr.check']),
                h(
                  Btn,
                  { variant: 'primary', onClick: startTranscribe, disabled: busy !== '' || dist.tr.starting },
                  dist.tr.starting ? t['tr.starting'] : t['tr.start'],
                ),
              ),
              h('div', { style: S.hint }, t['tr.desc']),
              sourceIsUrl ? h('div', { style: S.hint }, t['tr.linkHint']) : null,
              dist.tr.available === false
                ? h('div', { style: S.err }, `${t['tr.unavailable']}：${dist.tr.reason}`)
                : dist.tr.available === true
                  ? h('div', { style: S.ok }, t['tr.ready'])
                  : null,
              dist.tr.checks.length
                ? h(
                    'div',
                    null,
                    ...dist.tr.checks.map((c) =>
                      h(
                        'div',
                        { key: c.name, style: S.checkRow },
                        h('span', { style: c.ok ? S.dotOk : S.dotBad }, c.ok ? '✔' : '✘'),
                        h(
                          'span',
                          null,
                          h('div', { style: S.checkName }, c.name),
                          h('div', { style: S.checkDetail }, String(c.detail)),
                        ),
                      ),
                    ),
                  )
                : null,
              dist.tr.job
                ? h(
                    'div',
                    { style: S.msg },
                    dist.tr.job.state === 'running'
                      ? t['tr.running']
                      : dist.tr.job.state === 'done'
                        ? `${t['tr.done']}：${dist.tr.job.output || ''}`
                        : `${t['common.error']}：${dist.tr.job.error || ''}`,
                  )
                : null,
            )
          : null,
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['dist.target'], hint: t['dist.targetHint'] },
            h(
              'select',
              {
                style: S.select,
                value: dist.targetId,
                onChange: (e) => dset({ targetId: e.target.value, peek: null }),
              },
              ...(dist.targets.length
                ? dist.targets.map((x) => h('option', { key: x.id, value: x.id }, `${x.label}（${x.id}）`))
                : [h('option', { key: 'none', value: '' }, t['dist.noTarget'])]),
            ),
          ),
          h(
            Field,
            { label: t['dist.runTitle'] },
            h('input', {
              style: S.input,
              value: dist.title,
              placeholder: t['dist.runTitleHint'],
              onChange: (e) => dset({ title: e.target.value }),
            }),
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(Btn, { onClick: openManager, disabled: busy !== '' }, t['mgr.open']),
          h('span', { style: S.hint }, t['mgr.hint']),
        ),
        dist.mgr.open ? managerPanel : null,
        target
          ? h(
              'div',
              { style: S.kv },
              h('span', { style: S.key }, t['dist.workspace']),
              h('span', { style: S.val }, target.workspace),
              h('span', { style: S.key }, t['dist.outputs']),
              h('span', { style: S.val }, target.outputs.map((o) => o.label || o.id).join(' / ')),
            )
          : h('div', { style: S.hint }, t['dist.noTargetHint']),
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            {
              variant: 'primary',
              onClick: runDistill,
              disabled: busy !== '' || !dist.source || !dist.targetId,
            },
            dist.running ? t['dist.running'] : t['dist.run'],
          ),
        ),
        dist.result
          ? dist.result.ok === false
            ? h('div', { style: S.err }, `${t['common.error']}：${dist.result.error}`)
            : h(
                'div',
                null,
                h(
                  'div',
                  { style: S.ok },
                  `${t['dist.done']}：${t['dist.gotOpenings']} ${dist.result.openings.length} · ${t['dist.gotQuestions']} ${dist.result.questions.length}`,
                ),
                h(
                  'div',
                  { style: S.kv },
                  ...dist.result.delivery.flatMap((r) => [
                    h('span', { key: `${r.id}-k`, style: S.key }, r.label),
                    h(
                      'span',
                      { key: `${r.id}-v`, style: S.val },
                      r.note
                        ? r.note
                        : `${t['dist.written']} ${r.written}${r.skipped ? ` · ${t['dist.skipped']} ${r.skipped}` : ''}`,
                    ),
                  ]),
                ),
                h('div', { style: S.hint }, `${t['dist.files']}：${dist.result.delivery.map((r) => r.file).join(' ； ')}`),
              )
          : null,
      )

      // ---------------- 上游更新
      const up = upstream || {}
      const updateCard = h(
        'section',
        { style: S.card },
        h('div', { style: S.cardTitle }, t['upstream.title']),
        h('div', { style: S.desc }, t['upstream.desc']),
        h(
          'div',
          { style: S.kv },
          h('span', { style: S.key }, t['upstream.local']),
          h('span', { style: S.val }, up.local || '—'),
          h('span', { style: S.key }, t['upstream.remote']),
          h('span', { style: S.val }, up.remote || '—'),
          h('span', { style: S.key }, t['upstream.checked']),
          h('span', { style: S.val }, up.checkedAt ? new Date(up.checkedAt).toLocaleString() : t['upstream.never']),
        ),
        up.error ? h('div', { style: S.err }, up.error) : null,
        up.updateAvailable === true
          ? h('div', { style: S.warn }, t['upstream.available'])
          : up.remote
            ? h('div', { style: S.ok }, t['upstream.current'])
            : null,
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { onClick: checkUpdate, disabled: busy !== '' },
            busy === 'upstream' ? t['upstream.checking'] : t['upstream.check'],
          ),
          h(
            'label',
            { style: { ...S.row, fontSize: 12, color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' } },
            h('input', {
              type: 'checkbox',
              checked: form.checkUpdates !== false,
              onChange: (e) => setForm({ ...form, checkUpdates: e.target.checked }),
            }),
            t['upstream.auto'],
          ),
          h('span', { style: S.hint }, t['upstream.autoHint']),
        ),
        h('pre', { style: S.out }, t['upstream.howto']),
      )

      // ---------------- 路径与环境
      // ---------------- 目录浏览器（内嵌在选择框下方，不用弹窗也能操作）
      const listing = browse?.listing
      const browsePanel = h(
        'div',
        { style: S.browser },
        h(
          'div',
          { style: S.row },
          h('span', { style: S.cardTitle }, browse?.field === 'source' ? t['browse.sourceTitle'] : t['browse.title']),
          browse?.field
            ? h(
                'span',
                { style: S.hint },
                `${t['browse.for']}：${browse.field === 'mgr' ? t['mgr.workspace'] : browse.field === 'pack' ? t['scripts.pack'] : browse.field === 'workspaceRoot' ? t['paths.workspace'] : browse.field === 'runtimeDir' ? t['env.runtimeDir'] : browse.field === 'batchDir' ? t['sph.batchDir'] : t['paths.output']}`,
              )
            : null,
        ),
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { onClick: () => browseTo(listing?.parent), disabled: busy !== '' || !listing?.parent },
            t['browse.up'],
          ),
          h(Btn, { onClick: () => browseTo(listing?.home), disabled: busy !== '' || !listing?.home }, t['browse.home']),
          h('span', { style: { ...S.val, fontSize: 12 } }, listing?.path || ''),
        ),
        listing?.roots?.length
          ? h(
              'div',
              { style: S.row },
              ...listing.roots.map((r) =>
                h(
                  Btn,
                  {
                    key: r.path,
                    onClick: () => browseTo(r.path),
                    disabled: busy !== '',
                    style: listing?.path === r.path ? { ...S.btn, ...S.btnOn } : S.btn,
                  },
                  r.name,
                ),
              ),
            )
          : null,
        browse?.error ? h('div', { style: S.err }, browse.error) : null,
        browse?.loading
          ? h('div', { style: S.msg }, t['browse.loading'])
          : listing
            ? listing.entries.length === 0
              ? h('div', { style: S.msg }, browse?.field === 'source' ? t['browse.emptySrc'] : t['browse.empty'])
              : h(
                  'div',
                  { style: S.list },
                  ...listing.entries.map((e) => {
                    const isFile = e.kind === 'file'
                    return h(
                      'button',
                      {
                        key: e.path,
                        type: 'button',
                        style: S.listItem,
                        title: isFile ? `${e.path}（${(Number(e.size || 0) / 1024).toFixed(0)} KB）` : e.path,
                        onClick: () => (isFile ? chooseFile(e.path) : browseTo(e.path)),
                      },
                      h('span', { style: S.listIcon }, isFile ? '📄' : '📁'),
                      h('span', { style: S.listName }, e.name),
                      isFile ? h('span', { style: S.hint }, `${(Number(e.size || 0) / 1024).toFixed(0)} KB`) : null,
                    )
                  }),
                )
            : null,
        listing?.truncated ? h('div', { style: S.hint }, t['browse.truncated']) : null,
        browse?.field === 'source' ? h('div', { style: S.hint }, t['browse.sourceNote']) : null,
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { variant: 'primary', onClick: chooseBrowse, disabled: busy !== '' || !listing },
            browse?.field === 'source' ? t['browse.pickFolder'] : t['browse.choose'],
          ),
          h(Btn, { onClick: () => setBrowse(null) }, t['browse.cancel']),
        ),
      )

      const pathsCard = h(
        'section',
        { style: S.card },
        h('div', { style: S.cardTitle }, t['paths.title']),
        h('div', { style: S.desc }, t['paths.desc']),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['paths.python'], hint: t['paths.pythonHint'] },
            h('input', {
              style: S.input,
              value: form.pythonPath,
              onChange: (e) => setForm({ ...form, pythonPath: e.target.value }),
            }),
          ),
          h(
            Field,
            { label: t['paths.timeout'] },
            h('input', {
              style: S.input,
              type: 'number',
              min: 30,
              max: 3600,
              value: form.timeoutSeconds,
              onChange: (e) => setForm({ ...form, timeoutSeconds: e.target.value }),
            }),
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['paths.workspace'], hint: t['paths.workspaceHint'] },
            h('input', {
              style: S.input,
              value: form.workspaceRoot,
              onChange: (e) => setForm({ ...form, workspaceRoot: e.target.value }),
            }),
          ),
          h(
            'div',
            { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
            h(Btn, { onClick: () => openBrowse('workspaceRoot'), disabled: busy !== '' }, t['browse.pick']),
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['paths.output'], hint: t['paths.outputHint'] },
            h('input', {
              style: S.input,
              value: form.outputRoot,
              onChange: (e) => setForm({ ...form, outputRoot: e.target.value }),
            }),
          ),
          h(
            'div',
            { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
            h(Btn, { onClick: () => openBrowse('outputRoot'), disabled: busy !== '' }, t['browse.pick']),
          ),
        ),
        browse ? browsePanel : null,
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { variant: 'primary', onClick: save, disabled: busy !== '' },
            busy === 'save' ? t['common.loading'] : t['paths.save'],
          ),
          saved === 'local' ? h('span', { style: S.msg }, t['paths.localOnly']) : null,
        ),
        notice ? h('div', { style: noticeColor }, notice.text) : null,
        paths
          ? h(
              'div',
              { style: S.kv },
              h('span', { style: S.key }, 'HOME'),
              h('span', { style: S.val }, paths.home),
              h('span', { style: S.key }, '内置资源'),
              h('span', { style: S.val }, paths.assets),
              h('span', { style: S.key }, t['skill.path']),
              h('span', { style: S.val }, paths.skillFile),
            )
          : null,
      )

      // ---------------- 自检
      const doctorCard = h(
        'section',
        { style: S.card },
        h('div', { style: S.cardTitle }, t['doctor.title']),
        h('div', { style: S.desc }, t['doctor.desc']),
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { onClick: runDoctor, disabled: busy !== '' },
            busy === 'doctor' ? t['doctor.running'] : t['doctor.run'],
          ),
          report
            ? h('span', { style: report.ok ? S.ok : S.err }, report.ok ? t['doctor.ok'] : t['doctor.fail'])
            : null,
        ),
        report
          ? h(
              'div',
              null,
              ...report.checks.map((c) =>
                h(
                  'div',
                  { key: c.name, style: S.checkRow },
                  h('span', { style: c.ok ? S.dotOk : S.dotBad }, c.ok ? '✔' : '✘'),
                  h(
                    'span',
                    null,
                    h('div', { style: S.checkName }, c.name),
                    h('div', { style: S.checkDetail }, c.detail),
                  ),
                ),
              ),
            )
          : null,
      )

      // ---------------- 转写环境（一键配置 ffmpeg / faster-whisper / 模型）
      const envReady = envProbe
        ? envProbe.python.ok && envProbe.whisper.ok && envProbe.ffmpeg.ok && envProbe.model.ok
        : null
      const envRow = (name, probe, optional) =>
        h(
          'div',
          { key: name, style: S.checkRow },
          h('span', { style: probe.ok || optional ? S.dotOk : S.dotBad }, probe.ok ? '✔' : optional ? '·' : '✘'),
          h(
            'div',
            null,
            h('div', { style: S.checkName }, name),
            h('div', { style: S.checkDetail }, probe.detail),
          ),
        )
      const jobStep = (step) =>
        h(
          'div',
          { key: step.id, style: S.checkRow },
          h(
            'span',
            { style: step.state === 'done' ? S.dotOk : step.state === 'failed' ? S.dotBad : S.msg },
            step.state === 'done' ? '✔' : step.state === 'failed' ? '✘' : step.state === 'running' ? '…' : '·',
          ),
          h(
            'div',
            null,
            h(
              'div',
              { style: S.checkName },
              `${step.label}${
                step.progress && step.progress.total
                  ? ` · ${Math.min(100, Math.round((step.progress.received / step.progress.total) * 100))}%`
                  : ''
              }`,
            ),
            h('div', { style: S.checkDetail }, step.detail || t['env.stepPending']),
          ),
        )
      const envCard = h(
        'section',
        { style: S.card },
        h('div', { style: S.cardTitle }, t['env.title']),
        h('div', { style: S.desc }, t['env.desc']),
        h('div', { style: S.hint }, t['env.tip']),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['env.runtimeDir'], hint: t['env.runtimeDirHint'] },
            h('input', {
              style: S.input,
              value: form.runtimeDir,
              placeholder: paths?.home ? `${paths.home}\\runtime` : '',
              onChange: (e) => setForm({ ...form, runtimeDir: e.target.value }),
            }),
          ),
          h(
            'div',
            { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
            h(Btn, { onClick: () => openBrowse('runtimeDir'), disabled: busy !== '' }, t['browse.pick']),
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['env.model'], hint: t['env.modelHint'] },
            h(
              'select',
              { style: S.select, value: envModel, onChange: (e) => setEnvModel(e.target.value) },
              ...['tiny', 'base', 'small', 'medium', 'large-v2', 'large-v3'].map((m) =>
                h('option', { key: m, value: m }, m),
              ),
            ),
          ),
          h(
            Field,
            { label: t['env.endpoint'], hint: t['env.endpointHint'] },
            h('input', {
              style: S.input,
              value: form.hfEndpoint,
              placeholder: 'https://hf-mirror.com',
              onChange: (e) => setForm({ ...form, hfEndpoint: e.target.value }),
            }),
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['env.source'], hint: t['env.sourceHint'] },
            h('input', {
              style: S.input,
              value: form.ffmpegSource,
              placeholder: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
              onChange: (e) => setForm({ ...form, ffmpegSource: e.target.value }),
            }),
          ),
        ),
        // 视频号 Cookie：只写不回显，状态只有「已配置 / 未配置」
        h('div', { style: S.subTitle }, t['sph.title']),
        h('div', { style: S.desc }, t['sph.desc']),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['sph.user'], hint: t['sph.desc'] },
            h('input', {
              style: S.input,
              type: 'password',
              value: sphUser,
              placeholder: 'hy_user 的值',
              onChange: (e) => setSphUser(e.target.value),
            }),
          ),
          h(
            Field,
            { label: t['sph.token'] },
            h('input', {
              style: S.input,
              type: 'password',
              value: sphToken,
              placeholder: 'hy_token 的值',
              onChange: (e) => setSphToken(e.target.value),
            }),
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { variant: 'primary', onClick: saveSphCookie, disabled: busy !== '' || (!sphUser.trim() && !sphToken.trim()) },
            t['sph.save'],
          ),
          h(Btn, { onClick: clearSphCookie, disabled: busy !== '' || !sphConfigured }, t['sph.clear']),
          sphConfigured
            ? h('span', { style: S.ok }, `✔ ${t['sph.configured']}`)
            : h('span', { style: S.err }, t['sph.notConfigured']),
        ),
        // 备用方案 A：可切换的解析方式（元宝停用 → 换外部接口，不用改代码）
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['sph.mode'] },
            h(
              'select',
              { style: S.select, value: form.sphMode, onChange: (e) => setForm({ ...form, sphMode: e.target.value }) },
              h('option', { value: 'builtin' }, t['sph.modeBuiltin']),
              h('option', { value: 'external' }, t['sph.modeExternal']),
            ),
          ),
        ),
        form.sphMode === 'external'
          ? h(
              'div',
              { style: S.row },
              h(
                Field,
                { label: t['sph.endpoint'], hint: t['sph.endpointHint'] },
                h('input', {
                  style: S.input,
                  value: form.sphEndpoint,
                  placeholder: 'http://127.0.0.1:8051/api/v1/parse',
                  onChange: (e) => setForm({ ...form, sphEndpoint: e.target.value }),
                }),
              ),
            )
          : null,
        form.sphMode === 'external'
          ? h(
              'div',
              { style: S.row },
              h(
                Field,
                { label: t['sph.endpointBackup'] },
                h('input', {
                  style: S.input,
                  value: form.sphEndpointBackup,
                  placeholder: 'http://127.0.0.1:8052/api/v1/parse',
                  onChange: (e) => setForm({ ...form, sphEndpointBackup: e.target.value }),
                }),
              ),
            )
          : null,
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { onClick: save, disabled: busy !== '' },
            t['paths.save'],
          ),
          h('span', { style: S.hint }, t['env.saveBeforeInstall']),
        ),
        // 备用方案 B：本地素材批量转写（零外部依赖）
        h('div', { style: S.subTitle }, t['sph.batch']),
        h('div', { style: S.desc }, t['sph.batchDesc']),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['sph.batchDir'] },
            h('input', {
              style: S.input,
              value: batchDir,
              placeholder: 'H:\\DSH\\space\\视频号素材',
              onChange: (e) => setBatchDir(e.target.value),
            }),
          ),
          h(
            'div',
            { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
            h(Btn, { onClick: () => openBrowse('batchDir'), disabled: busy !== '' }, t['browse.pick']),
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { variant: 'primary', onClick: runBatch, disabled: busy !== '' || !batchDir.trim() },
            busy === 'batch' ? t['sph.batchStarting'] : t['sph.batchRun'],
          ),
          batchResult
            ? h('span', { style: batchResult.errors?.length ? S.err : S.ok }, batchResult.text)
            : null,
        ),
        batchResult?.errors?.length
          ? h('div', { style: S.err }, batchResult.errors.map((e) => `${e.file}：${e.error}`).join('；'))
          : null,
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { variant: 'primary', onClick: () => setupEnv(false), disabled: busy !== '' || envJobState?.state === 'running' },
            busy === 'env' || envJobState?.state === 'running' ? t['env.installing'] : t['env.install'],
          ),
          h(
            Btn,
            { onClick: () => setupEnv(true), disabled: busy !== '' || envJobState?.state === 'running' },
            t['env.reinstall'],
          ),
          h(Btn, { onClick: loadEnv, disabled: busy !== '' }, busy === 'envprobe' ? t['env.probing'] : t['env.probe']),
          envReady === true
            ? h('span', { style: S.ok }, `✔ ${t['env.done']}`)
            : envReady === false
              ? h('span', { style: S.err }, t['tr.unavailable'])
              : null,
        ),
        envProbe
          ? h(
              'div',
              null,
              envRow(`Python（${envProbe.python.command}）`, envProbe.python),
              envRow('faster-whisper', envProbe.whisper),
              envRow('yt-dlp（在线视频用）', envProbe.ytdlp || { ok: false, detail: '未探测' }, true),
              envRow('ffmpeg', envProbe.ffmpeg),
              envRow('ffprobe', envProbe.ffprobe, true),
              envRow(`模型 ${envProbe.model.name}`, envProbe.model),
              h('div', { style: S.hint }, `${t['env.runtimeDir']}：${envProbe.runtime.dir}`),
            )
          : null,
        envJobState
          ? h(
              'div',
              null,
              h(
                'div',
                { style: S.row },
                h(
                  'span',
                  { style: S.cardTitle },
                  envJobState.state === 'running'
                    ? t['env.running']
                    : envJobState.state === 'done'
                      ? t['env.done']
                      : t['env.failed'],
                ),
                envJobState.state === 'done'
                  ? h('span', { style: S.ok }, envJobState.finishedAt || '')
                  : envJobState.state === 'failed'
                    ? h('span', { style: S.err }, t['env.failed'])
                    : null,
              ),
              ...envJobState.steps.map(jobStep),
              envJobState.error ? h('div', { style: S.err }, envJobState.error) : null,
            )
          : null,
      )

      // ---------------- 脚本
      const scriptsCard = h(
        'section',
        { style: S.card },
        h('div', { style: S.cardTitle }, t['scripts.title']),
        h('div', { style: S.desc }, t['scripts.desc']),
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            { onClick: () => runScript('doctor', {}), disabled: busy !== '' },
            busy === 'run:doctor' ? t['scripts.running'] : t['scripts.doctor'],
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['scripts.pack'], hint: t['scripts.packHint'] },
            h('input', {
              style: S.input,
              value: pack,
              placeholder: `${form.workspaceRoot}\\books\\<名称>\\.cangjie\\capabilities`,
              onChange: (e) => setPack(e.target.value),
            }),
          ),
          h(
            'div',
            { style: { ...S.row, alignSelf: 'flex-end', paddingBottom: 2 } },
            h(Btn, { onClick: () => openBrowseDirFor('pack'), disabled: busy !== '' }, t['browse.pick']),
          ),
        ),
        h(
          'div',
          { style: S.row },
          h(
            Field,
            { label: t['scripts.output'] },
            h(
              'select',
              {
                style: S.select,
                value: outputMode,
                onChange: (e) => setOutputMode(e.target.value),
              },
              h('option', { value: 'auto' }, t['opt.auto']),
              h('option', { value: 'single' }, t['opt.single']),
              h('option', { value: 'pack' }, t['opt.pack']),
            ),
          ),
          h(
            Field,
            { label: t['scripts.purpose'] },
            h(
              'select',
              {
                style: S.select,
                value: purpose,
                onChange: (e) => setPurpose(e.target.value),
              },
              h('option', { value: '' }, t['scripts.purposeAny']),
              h('option', { value: 'learning' }, t['opt.learning']),
              h('option', { value: 'reference' }, t['opt.reference']),
              h('option', { value: 'workflow' }, t['opt.workflow']),
              h('option', { value: 'distribution' }, t['opt.distribution']),
            ),
          ),
          h(
            Field,
            { label: t['scripts.outputPath'] },
            h('input', {
              style: S.input,
              value: outPath,
              onChange: (e) => setOutPath(e.target.value),
            }),
          ),
        ),
        h(
          'label',
          { style: { ...S.row, fontSize: 12, color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' } },
          h('input', {
            type: 'checkbox',
            checked: confirmYes,
            onChange: (e) => setConfirmYes(e.target.checked),
          }),
          t['scripts.confirmYes'],
        ),
        h(
          'div',
          { style: S.row },
          h(
            Btn,
            {
              onClick: () => runScript('replan-output', { pack, purpose: purpose || undefined }),
              disabled: busy !== '' || pack === '',
            },
            busy === 'run:replan-output' ? t['scripts.running'] : t['scripts.replan'],
          ),
          h(
            Btn,
            {
              onClick: () =>
                runScript('compile', {
                  bundle: pack,
                  out: outPath,
                  output: outputMode,
                  purpose: purpose || undefined,
                  yes: confirmYes,
                }),
              disabled: busy !== '' || pack === '',
            },
            busy === 'run:compile' ? t['scripts.running'] : t['scripts.compile'],
          ),
        ),
        run
          ? h(
              'div',
              null,
              h(
                'div',
                { style: S.row },
                h('span', { style: S.key }, t['scripts.exit']),
                h('span', { style: run.ok ? S.ok : S.err }, String(run.exitCode)),
                run.timedOut ? h('span', { style: S.err }, 'timeout') : null,
              ),
              h('div', { style: S.key }, t['scripts.stdout']),
              h('pre', { style: S.out }, run.stdout || t['scripts.empty']),
              run.stderr ? h('div', { style: S.key }, t['scripts.stderr']) : null,
              run.stderr ? h('pre', { style: S.out }, run.stderr) : null,
            )
          : null,
      )

      // ---------------- 技能正文
      const skillCard = h(
        'section',
        { style: S.card },
        h('div', { style: S.cardTitle }, t['skill.title']),
        h('div', { style: S.desc }, t['skill.desc']),
        meta
          ? h(
              'div',
              { style: S.kv },
              h('span', { style: S.key }, t['skill.path']),
              h('span', { style: S.val }, meta.path),
              h('span', { style: S.key }, t['skill.size']),
              h('span', { style: S.val }, `${fmtBytes(meta.bytes)} · ${meta.totalLines} 行`),
            )
          : null,
        h(
          'div',
          { style: S.row },
          h(Btn, { onClick: reloadSkill, disabled: busy !== '' }, busy === 'reload' ? t['common.loading'] : t['skill.reload']),
        ),
        meta ? h('div', { style: S.key }, t['skill.head']) : null,
        meta ? h('pre', { style: S.out }, meta.head) : null,
      )

      return h(
        'div',
        { style: S.wrap },
        h('div', { style: S.cardTitle }, t['section.title']),
        h('div', { style: S.desc }, t['section.desc']),
        distillCard,
        scriptsCard,
        updateCard,
        pathsCard,
        doctorCard,
        envCard,
        skillCard,
      )
    }

    // ------------------------------------------------------------ 注册

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'dsh-cangjie',
              order: 250,
              label: () => currentCopy()['section.label'],
            },
            Panel,
          ),
        )
      },
    }
  },
})