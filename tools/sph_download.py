#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""仓颉 · 微信视频号（sph 分享链接）解析下载器，双模式。

模式一（默认，--mode builtin）：元宝 Cookie 换 token → 视频号 feed 接口取直链 → 下载。
  逻辑来自 MIT 项目 ucmao/media-parser 的 wechat_channels_parser；匿名接口实测 401，
  因此必须有元宝 Cookie。

模式二（--mode external）：调用用户自建的本地解析服务（如 media-parser、
  wx_channels_download 的 HTTP 接口）拿视频直链再下载。元宝停用时只需把设置里的
  解析接口指向自己的服务，不用改插件代码。
  接口约定：GET <endpoint>?url=<sph链接>  →  JSON，视频直链取 data.video_url / video_url / url。

用法：
  python sph_download.py "<sph链接>" "<输出目录>" [--mode builtin|external]
      [--cookie "hy_user=...; hy_token=..."] [--endpoint "主地址,备地址"]

外部模式支持主/备两个接口（逗号分隔）：先试主，失败自动切备，全失败才报错。

输出（stdout 最后一行 JSON）：
  {"ok": true, "file": "绝对路径", "title": "...", "author": "...", "bytes": 123}
  {"ok": false, "error": "原始错误"}
Cookie 也可走环境变量 CANGJIE_YUANBAO_COOKIE；接口也可走 CANGJIE_SPH_ENDPOINT。
"""

import json
import os
import random
import re
import sys
import urllib.parse

import requests

FEED_INFO_API = "https://channels.weixin.qq.com/finder-preview/api/feed/get_feed_info"
FEED_PAGE = "https://channels.weixin.qq.com/finder-preview/pages/feed"
SPH_PAGE = "https://channels.weixin.qq.com/finder-preview/pages/sph"
YUANBAO_API = "https://yuanbao.tencent.com/api/weixin/get_parse_result"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
)


class SphError(Exception):
    pass


def emit(obj):
    print(json.dumps(obj, ensure_ascii=False))


def short_uri(url):
    path = urllib.parse.urlparse(url).path
    m = re.search(r"(?:^|/)sph/([A-Za-z0-9]+)", path)
    if m:
        return m.group(1)
    sid = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("id", [""])[0]
    if sid:
        return sid
    raise SphError("链接不是可识别的视频号分享链接（需要 weixin.qq.com/sph/xxx 或带 id= 的链接）")


def feed_info(session, payload, referer, page_url):
    rid = "%08x" % random.randrange(16 ** 8)
    api = "%s?_rid=%s&_pageUrl=%s" % (FEED_INFO_API, rid, urllib.parse.quote(page_url, safe=""))
    r = session.post(
        api,
        json=payload,
        headers={
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "Content-Type": "application/json",
            "Origin": "https://channels.weixin.qq.com",
            "Referer": referer,
            "User-Agent": UA,
        },
        timeout=25,
    )
    result = r.json()
    if result.get("errCode") not in (0, None):
        raise SphError(result.get("errMsg") or "视频号接口返回错误：%s" % result.get("errCode"))
    return result


def yuanbao_token(session, url, cookie):
    r = session.post(
        YUANBAO_API,
        json={"type": "video_channel_url", "url": url, "scene": 1},
        headers={
            "Accept": "application/json, text/plain, */*",
            "Content-Type": "application/json",
            "Origin": "https://yuanbao.tencent.com",
            "Referer": "https://yuanbao.tencent.com/chat",
            "User-Agent": UA,
            "Cookie": cookie,
            "x-source": "web",
        },
        timeout=30,
    )
    data = r.json()
    playable = (data.get("data") or {}).get("playable_url")
    if not playable:
        raise SphError("元宝未返回可播放地址（HTTP %s）：%s" % (r.status_code, data.get("msg") or "Cookie 可能已过期"))
    q = urllib.parse.parse_qs(urllib.parse.urlparse(playable).query)
    token = q.get("token", [""])[0]
    eid = q.get("eid", [""])[0]
    if not token or not eid:
        raise SphError("元宝响应缺少视频号临时凭证（token/eid）")
    return token, eid


def parse_builtin(session, url, cookie):
    """内置模式：元宝 Cookie 换 token → feed 接口拿直链。"""
    short_uri(url)  # 先校验链接
    if not cookie:
        raise SphError("没有配置元宝 Cookie；匿名接口拿不到视频直链。请在面板「视频号 Cookie」里填 hy_user 与 hy_token（建议用闲置小号），或改用外部解析接口模式")
    try:
        token, eid = yuanbao_token(session, url, cookie)
        referer = FEED_PAGE + "?" + urllib.parse.urlencode({
            "entry_card_type": 48, "comment_scene": 39, "appid": 0,
            "token": token, "entry_scene": 0, "eid": eid,
        })
        return feed_info(
            session,
            {"baseReq": {"generalToken": token}, "exportId": eid},
            referer,
            FEED_PAGE,
        )
    except SphError:
        raise
    except Exception as exc:
        raise SphError("元宝解析失败：%s" % str(exc)[:300])


def _parse_external_one(session, url, endpoint):
    """调单个外部解析服务拿直链。响应兼容 media-parser 的 data.video_url。"""
    sep = "&" if "?" in endpoint else "?"
    target = "%s%surl=%s" % (endpoint, sep, urllib.parse.quote(url, safe=""))
    r = session.get(target, headers={"User-Agent": UA, "Accept": "application/json"}, timeout=120)
    if r.status_code != 200:
        raise SphError("HTTP %s：%s" % (r.status_code, r.text[:150]))
    data = r.json()
    node = (data.get("data") if isinstance(data.get("data"), dict) else None) or data
    video_url = node.get("video_url") or node.get("url")
    if not video_url:
        images = node.get("image_list") or []
        raise SphError("没返回视频直链（可能是图文，图片 %d 张）" % len(images))
    title = node.get("title") or ""
    author = (node.get("author") or {}).get("nickname") if isinstance(node.get("author"), dict) else ""
    return {"video_url": video_url, "title": title, "author": author or "", "description": ""}


def parse_external(session, url, endpoints):
    """外部模式：主/备两个接口（逗号分隔），主失败自动切备，都失败才抛。"""
    candidates = [e.strip() for e in re.split(r"[,，]", endpoints or "") if e.strip()]
    if not candidates:
        raise SphError("外部解析模式需要先在设置里填「视频号解析接口」地址（主地址，可再填备地址，逗号分隔）")
    errors = []
    for i, endpoint in enumerate(candidates):
        try:
            info = _parse_external_one(session, url, endpoint)
            info["resolver"] = endpoint
            emit({"event": "resolver", "index": i + 1, "endpoint": endpoint, "ok": True})
            return info
        except Exception as exc:
            msg = str(exc)[:200]
            errors.append("%s → %s" % (endpoint, msg))
            emit({"event": "resolver", "index": i + 1, "endpoint": endpoint, "ok": False, "error": msg})
    raise SphError("主/备解析接口都失败：" + "；".join(errors))


def normalize(result):
    """内置模式结果 → 统一结构；外部模式已经是统一结构，直接返回。"""
    if "video_url" in result and "feedInfo" not in str(result):
        return result  # 外部模式
    data = result.get("data") or {}
    feed = data.get("feedInfo") or {}
    author = data.get("authorInfo") or {}
    video_url = (
        feed.get("videoUrl")
        or (feed.get("h264VideoInfo") or {}).get("videoUrl")
        or (feed.get("h265VideoInfo") or {}).get("videoUrl")
    )
    if not video_url:
        images = [i["url"] for i in (feed.get("picInfo") or []) if isinstance(i, dict) and i.get("url")]
        audio = (feed.get("bgmInfo") or {}).get("bgmUrl")
        raise SphError(
            "这条内容没有视频直链（可能是图文，图片 %d 张%s）。本解析器只处理视频。" % (len(images), "，含原声音频" if audio else "")
        )
    return {
        "video_url": video_url,
        "title": feed.get("title") or "",
        "author": author.get("nickname") or "",
        "description": feed.get("description") or "",
    }


def safe_name(text, maxlen=60):
    name = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", text or "").strip().strip(".")
    return name[:maxlen] or "sph_video"


def arg(name, default=""):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv and sys.argv.index(name) + 1 < len(sys.argv) else default


def main():
    if len(sys.argv) < 3:
        emit({"ok": False, "error": "用法：sph_download.py <sph链接> <输出目录> [--mode builtin|external] [--cookie ...] [--endpoint 主地址,备地址]"})
        return
    url, outdir = sys.argv[1], sys.argv[2]
    mode = arg("--mode", "builtin") or "builtin"
    cookie = os.environ.get("CANGJIE_YUANBAO_COOKIE", "").strip() or arg("--cookie")
    endpoint = os.environ.get("CANGJIE_SPH_ENDPOINT", "").strip() or arg("--endpoint")
    try:
        os.makedirs(outdir, exist_ok=True)
        session = requests.Session()
        if mode == "external":
            info = normalize(parse_external(session, url, endpoint))
        else:
            info = normalize(parse_builtin(session, url, cookie))
        r = session.get(info["video_url"], headers={"Referer": FEED_PAGE, "User-Agent": UA}, timeout=300, stream=True)
        r.raise_for_status()
        fname = safe_name(info["title"] or info["author"]) + ".mp4"
        path = os.path.abspath(os.path.join(outdir, fname))
        n = 0
        with open(path, "wb") as f:
            for chunk in r.iter_content(chunk_size=1024 * 256):
                if chunk:
                    f.write(chunk)
                    n += len(chunk)
        if n == 0:
            raise SphError("下载到 0 字节")
        emit({"ok": True, "file": path, "title": info["title"], "author": info["author"], "bytes": n, "mode": mode})
    except Exception as exc:
        emit({"ok": False, "error": str(exc)[:500]})


if __name__ == "__main__":
    main()
