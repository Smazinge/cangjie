#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""仓颉 · 微信视频号（sph 分享链接）解析下载器。

只依赖 requests（本机 python 已有）。解析逻辑来自 MIT 项目 ucmao/media-parser
的 wechat_channels_parser：元宝登录态换临时 token → 视频号 feed 接口取无水印
直链 → 下载。匿名接口拿不到视频直链（实测 401），因此必须有元宝 Cookie。

用法：
  python sph_download.py "<sph链接或weixin.qq.com/sph/xxx>" "<输出目录>" [--cookie "hy_user=...; hy_token=..."]

输出（stdout 最后一行 JSON）：
  {"ok": true, "file": "绝对路径", "title": "...", "author": "...", "bytes": 123}
  {"ok": false, "error": "原始错误"}
Cookie 也可走环境变量 CANGJIE_YUANBAO_COOKIE，优先级高于 --cookie。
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


def parse(session, url, cookie):
    sid = short_uri(url)
    if cookie:
        try:
            token, eid = yuanbao_token(session, url, cookie)
            referer = FEED_PAGE + "?" + urllib.parse.urlencode({
                "entry_card_type": 48, "comment_scene": 39, "appid": 0,
                "token": token, "entry_scene": 0, "eid": eid,
            })
            result = feed_info(
                session,
                {"baseReq": {"generalToken": token}, "exportId": eid},
                referer,
                FEED_PAGE,
            )
            return result
        except Exception as exc:
            # Cookie 失效：明确报错，不静默退化到匿名（匿名本来就取不到视频）
            raise SphError("元宝解析失败：%s" % str(exc)[:300])
    # 匿名兜底：只能拿作者信息，取不到视频直链，直接给出可操作提示
    raise SphError("没有配置元宝 Cookie；匿名接口拿不到视频直链。请在面板「视频号 Cookie」里填 hy_user 与 hy_token（建议用闲置小号）")


def normalize(result):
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


def main():
    if len(sys.argv) < 3:
        emit({"ok": False, "error": "用法：sph_download.py <sph链接> <输出目录> [--cookie ...]"})
        return
    url, outdir = sys.argv[1], sys.argv[2]
    cookie = os.environ.get("CANGJIE_YUANBAO_COOKIE", "").strip()
    if "--cookie" in sys.argv:
        i = sys.argv.index("--cookie")
        if i + 1 < len(sys.argv):
            cookie = sys.argv[i + 1].strip()
    try:
        os.makedirs(outdir, exist_ok=True)
        session = requests.Session()
        info = normalize(parse(session, url, cookie))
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
        emit({"ok": True, "file": path, "title": info["title"], "author": info["author"], "bytes": n})
    except Exception as exc:
        emit({"ok": False, "error": str(exc)[:500]})


if __name__ == "__main__":
    main()
