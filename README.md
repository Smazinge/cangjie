# 仓颉（dsh-cangjie）

把书、长视频、播客、课程、访谈等高价值长内容蒸馏成**可执行的 Agent 技能**。本插件把
[cangjie](https://github.com/kangarooking/cangjie) 的方法论、提取器、模板、schema
与确定性脚本内置进 DSH，并向 agent 注册 `cangjie` 技能。

## 装上之后

1. **技能可用**：会话技能目录里出现 `cangjie`。说「拆《XX》」「把这本/这个视频蒸馏成 skill」
   即触发；模型用 `skill` 工具装载后，拿到的正文里方法论、脚本、工作区路径都已渲染成本机绝对路径。
2. **设置面板**：设置 →「仓颉」，含五块
   - **路径与环境**：Python 可执行文件、工作区、编译输出根、脚本超时；保存即写入
     `<DSH_HOME>/cangjie/settings.json` 并重新渲染技能正文。
   - **环境自检**：一键跑内置 `doctor`，逐项显示内置资源、Python、PyYAML 是否就绪。
   - **转写环境**：逐项探测 faster-whisper / ffmpeg / ffprobe / whisper 模型，「一键配置」
     只补缺的那几样，进度与失败原因就地显示。
   - **确定性脚本**：`doctor` / `replan-output` / `compile`，输出含退出码、stdout、stderr 原文。
   - **技能正文**：显示渲染文件路径、大小、行数与开头预览，可手动重新渲染。
3. **同名工具**：`cangjie_settings`、`cangjie_script`，让对话里也能读改设置、跑脚本。

## 分工边界

- 插件只负责**内置方法论 + 确定性脚本 + 配置面板**。
- 蒸馏本身（读文本、5 路提取、三重验证、晋级门、能力卡、压力测试）仍由模型按技能流程完成。
- `scripts/` 需要 Python 3.10+ 与 PyYAML；缺 PyYAML 时面板的自检会明确报出，并在 RPC
  返回里给出 `pip install pyyaml` 提示。

## 数据位置

| 内容 | 路径 |
|---|---|
| 插件设置 | `<DSH_HOME>/cangjie/settings.json` |
| 渲染后的技能正文 | `<DSH_HOME>/cangjie/skill/cangjie.md` |
| 内置方法论 / 脚本 | 插件包 `assets/cangjie/`（只读看待） |
| 产物 | 设置里的「工作区」，默认 `<DSH_HOME>/cangjie/workspace` |
| 转写运行时 | 设置里的「运行时目录」，默认 `<DSH_HOME>/cangjie/runtime` |

`DSH_CANGJIE_HOME` 可整体覆盖插件数据根目录（测试与多实例用）。

## 转写环境（一个按钮装好）

音视频转写要三样东西：Python 里的 `faster-whisper`、`ffmpeg`/`ffprobe`、whisper 模型。
设置面板的「转写环境」卡片先逐项探测，点「一键配置」按顺序补齐缺的部分，装进设置里的
**运行时目录**（默认 `<DSH_HOME>/cangjie/runtime`）：

| 步骤 | 做什么 | 什么时候跳过 |
|---|---|---|
| Python | 用设置里的解释器跑一次版本探测 | 不可用就中止，并保留报错原文 |
| faster-whisper | `python -m pip install -U faster-whisper` | 已经能 import |
| ffmpeg / ffprobe | 下载官方 Windows 构建（gyan.dev，失败退回 BtbN），解包取出两个 exe | ffmpeg 已存在 |
| whisper 模型 | 用 `huggingface_hub` 拉 `Systran/faster-whisper-<model>` | 模型目录里已有 `model.bin` |
| yt-dlp（可选） | `python -m pip install -U yt-dlp`，给「贴链接转写」用 | 已能 `python -m yt_dlp --version` |

- 模型在「下载哪个模型」里选；下载源默认 `hf-mirror.com`，「模型下载源」可改成
  `https://huggingface.co` 或自建镜像。
- ffmpeg 下载慢时，「ffmpeg 下载源」可以填自己的 zip 地址。
- 机器上已经有一套运行时的，把「运行时目录」和 Python 指过去就行，已就绪的项全部跳过，不会重下。
- ffprobe 可选：缺了退回用 ffmpeg 解析时长，不影响转写；yt-dlp 装不上也不影响本地文件转写。
- 环境变量优先于设置：`CANGJIE_RUNTIME`、`CANGJIE_FFMPEG`、`CANGJIE_WHISPER_MODELS`。
- 安装任务在宿主进程里跑，进度同时落在 `<DSH_HOME>/cangjie/env-job.json`；进程重启后
  未完成的任务会被标成「中断」而不是一直转圈。

## 贴链接转写

「蒸馏投递」的资料源可以直接填视频链接：点「开始转写」后会先用 yt-dlp 把视频下到
`<DSH_HOME>/cangjie/downloads`，再走同一条转写链路，逐字稿落回资料源。
下载进度写在同一条任务记录里，面板照常轮询；失败保留 yt-dlp 原始报错。

- 支持 yt-dlp 覆盖的平台（B 站、YouTube 等，抖音视版本而定）。
- 微信视频号（`weixin.qq.com/sph/…`）走专用解析：在面板「视频号链接转写（Cookie）」
  里填一次腾讯元宝 Cookie（`hy_user=…; hy_token=…`，建议用闲置小号），之后贴 sph 链接就能
  直接转写。原理是元宝登录态换临时 token → 视频号 feed 接口取无水印直链 → 下载 → 转写。
  Cookie 只存本机 `secrets.json`，界面永不回显；失效会把元宝原始错误显示出来。
- 匿名接口拿不到视频直链（官方 feed 接口实测 401），所以 Cookie 是必需项，不是可选项。
- 直接把视频链接当资料源去蒸馏时，抓回空壳会明确提示改用「开始转写」。

## 两套备用方案（元宝停用也不慌）

主方案是内置元宝解析；另外备了两条，不用改代码即可切换：

1. **备用 A · 外部解析接口（主/备双地址）**：设置里把「视频号 Cookie」区的
   「解析方式」切到 `外部解析服务`，填「主解析接口」和「备用解析接口」两个地址
   （如 `http://127.0.0.1:8051/api/v1/parse`，media-parser 那种）。主接口失败会
   自动切备接口，两个都失败才报错；面板会显示切换过程。元宝停用时只改这两个地址，
   下载/转写/投递一行不用动。接口约定：`GET <地址>?url=<sph链接>`，返回 JSON 里带
   `data.video_url`（也兼容顶层 `video_url` / `url`）。环境变量
   `CANGJIE_SPH_ENDPOINT` / `CANGJIE_SPH_ENDPOINT_BACKUP` 可覆盖设置。
2. **备用 B · 本地素材批量转写**：零外部依赖。把视频号录屏/录音放进一个目录，
   在「视频号 Cookie」区填目录点「开始批量转写」，目录里所有音视频逐个转成逐字稿，
   每个文件一条任务照常轮询。意味只要能拿到声音（录屏/录音），就不依赖任何解析服务。

## 视频号 Cookie 的取得方式

1. 浏览器登录 `https://yuanbao.tencent.com/`（建议闲置小号）。
2. `F12` → Application → Cookies → 找到 `hy_user` 与 `hy_token`。
3. 拼成 `hy_user=值; hy_token=值`，填进面板「视频号链接转写（Cookie）」保存。
4. 之后在资料源贴 `https://weixin.qq.com/sph/xxx` → 开始转写，逐字稿照常回填。

解析脚本 `tools/sph_download.py` 只依赖 requests，逻辑参考 MIT 项目 ucmao/media-parser。

## 蒸馏用哪个模型

默认**复用 DSH 宿主模型**——插件通过 `ctx.inject(['llm','agentDefaultModel'])` 拿到宿主
当前的 provider/model，直接调 `ctx.llm.stream()`。不用填地址、不用填密钥、不走你自己的
API 额度。面板「模型连接 → 模型来源」显示 `✔ 宿主模型可用：<provider> / <model>` 即已接上。

需要独立端点时切到「直连接口」，填 OpenAI 兼容地址（到 `/v1` 层）、模型名与密钥。

**改这块前必读的三条坑**（都实际踩过）：

1. **消息 `content` 必须是 ContentBlock 数组**：`[{type:'text',text:'…'}]`。传字符串会让
   适配器在 `content.some(...)` 处崩掉，整条流以 `reason.kind='error'` 结束、一个
   text-delta 都收不到。直连 HTTP 那条路仍用字符串，两者格式不同，别一起改。
2. **流 chunk 有两种形态**：裸 chunk 与 `{time, chunk}` 包装。取法：
   `item?.chunk ?? item`。只按裸 chunk 解会全部读不到。
3. **`finish.reason` 是对象**：真实失败原因在 `reason.failure.message`，只取 `kind`
   就只能看到 `finish=error`，无法定位。

诊断探针 `model.hostProbe`（RPC）会打印真实 chunk 结构。**注意探针自己也构造 messages**，
改主流程时忘了改探针，会出现「探针报错但主流程正常」的假象——曾因此误判功能没修好。

验证必须走真实链路：`model.test`（应返回 `reply:"可用"`）→ 端到端 `distill.run` → 回读
`提问库.md` / `开头库.md` 是否真的写入。**只在模拟 ctx 上跑通不算通**；宿主模块改动
必须重启 DSH 才生效。

## 更新上游

技能是**打包快照**，不是软链，所以仓库更新后要重新同步一次：

```bash
node bundle/tools/sync-upstream.mjs            # 同步 main
node bundle/tools/sync-upstream.mjs v2.6.0     # 同步指定 tag / 分支
node bundle/tools/sync-upstream.mjs --dry-run  # 只看差异，不写文件
```

脚本会：浅克隆上游（没 git 就退回 tarball）→ 备份现有 `assets/cangjie` 到 `assets/.backup-<时间戳>` → 只复制 `methodology/ extractors/ templates/ schemas/ scripts/ LICENSE` → 按同样规则重生成技能正文模板（路径占位符、本机环境段、技能名 `cangjie`）→ 清掉 `__pycache__` → 自检占位符与 frontmatter。

**同步后必须重启 DSH**：技能正文在插件激活时渲染并缓存。

## 局限

- 只有允许的四个子命令可以跑；其它参数与任意命令执行都被拒绝。
- 关闭插件后技能与面板一起消失；已生成的 `<DSH_HOME>/cangjie/` 数据保留。
- 上游仓库更新不会自动同步，本插件内置的是打包时的快照（v2.5.0）。
- 内置资产版权归上游仓库（MIT），许可证随包附在 `assets/cangjie/LICENSE`。

## 许可与第三方

本插件以 MIT 许可发布。

`assets/cangjie/` 是上游项目 [kangarooking/cangjie](https://github.com/kangarooking/cangjie)
的打包快照，同样以 MIT 许可分发，其原始版权声明保留在
`assets/cangjie/LICENSE`。
