# 仓颉（dsh-cangjie）

把书、长视频、播客、课程、访谈等高价值长内容蒸馏成**可执行的 Agent 技能**。本插件把
[cangjie](https://github.com/kangarooking/cangjie) 的方法论、提取器、模板、schema
与确定性脚本内置进 DSH，并向 agent 注册 `cangjie` 技能。

## 装上之后

1. **技能可用**：会话技能目录里出现 `cangjie`。说「拆《XX》」「把这本/这个视频蒸馏成 skill」
   即触发；模型用 `skill` 工具装载后，拿到的正文里方法论、脚本、工作区路径都已渲染成本机绝对路径。
2. **设置面板**：设置 →「仓颉」，含四块
   - **路径与环境**：Python 可执行文件、工作区、编译输出根、脚本超时；保存即写入
     `<DSH_HOME>/cangjie/settings.json` 并重新渲染技能正文。
   - **环境自检**：一键跑内置 `doctor`，逐项显示内置资源、Python、PyYAML 是否就绪。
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

`DSH_CANGJIE_HOME` 可整体覆盖插件数据根目录（测试与多实例用）。

## 转写的运行时位置

音视频转写不依赖任何外部产品目录，全部在 `H:\DSH\runtime\` 下：

| 内容 | 路径 |
|---|---|
| Python 3.13（含 faster-whisper） | `H:\DSH\runtime\python-3.13.12\python.exe` |
| whisper 模型 | `H:\DSH\runtime\whisper-models\` |
| ffmpeg | `H:\DSH\runtime\bin\ffmpeg.exe` |

可用环境变量覆盖：`CANGJIE_WHISPER_MODELS`（模型目录）、`CANGJIE_FFMPEG`（ffmpeg 路径）。
目标技能在它的 `distill.target.json` 里用 `transcribe.python` 指定解释器；本机这份已指向上面的公共路径。

ffprobe 是可选项：缺了会退回用 ffmpeg 解析时长，不影响转写。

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