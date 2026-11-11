"""Douyin adapter using web APIs only (no browser process).

Current web behavior (verified 2026-11):

* ``/aweme/v1/web/comment/list/`` accepts a fresh anonymous ``ttwid`` and a
  presence-only ``a_bogus`` parameter. It does not require login or a valid
  a_bogus value for top-level comments.
* ``/aweme/v1/web/comment/list/reply/`` additionally requires a logged-in
  ``sessionid`` cookie.
* ``/aweme/v1/web/aweme/detail/`` requires the secsdk ``x-secsdk-web-signature``
  header. We reproduce that signature locally with a vendored Node secsdk
  runtime and the security-sdk keys saved in the Playwright storage state.

The adapter keeps a local ``ttwid`` if the storage state does not contain one;
for detail/replies a saved login state is required.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import re
import shutil
import string
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit

import httpx

from app.core.config import Settings
from app.models.social import (
    SocialAuthor,
    SocialComment,
    SocialContent,
    SocialContentType,
    SocialFetchRequest,
    SocialFetchResponse,
    SocialMetrics,
    SocialPlatform,
)
from app.platforms.base import (
    PlatformAuthRequired,
    PlatformContentNotFound,
    PlatformFetchError,
    ProgressCallback,
    count_comment_tree,
    parse_count,
    resolve_short_url,
    timestamp_to_datetime,
)
from app.platforms.browser import (
    auth_mode,
    cookie_header,
    login_required_message,
    storage_state_path,
)

logger = logging.getLogger(__name__)

_ID_PATTERNS = [
    re.compile(r"/video/(\d+)"),
    re.compile(r"/note/(\d+)"),
    re.compile(r"modal_id=(\d+)"),
    re.compile(r"item_ids=(\d+)"),
]
_COMMENT_ENDPOINT = "/aweme/v1/web/comment/list/"
_REPLY_ENDPOINT = "/aweme/v1/web/comment/list/reply/"
_DETAIL_ENDPOINT = "/aweme/v1/web/aweme/detail/"
_TTWID_REGISTER_URL = "https://www.douyin.com/ttwid/union/register/"
_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
_DETAIL_SIGNER = Path(__file__).resolve().parent / "douyin_js" / "sign_websign.js"
_ABOGUS_SIGNER = Path(__file__).resolve().parent / "douyin_js" / "sign_abogus.js"


class DouyinAdapter:
    platform = SocialPlatform.DOUYIN

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._ttwid: str | None = None
        self._reply_last_request = 0.0

    def can_handle(self, url: str) -> bool:
        return any(host in url for host in ("douyin.com", "iesdouyin.com"))

    @staticmethod
    def extract_content_id(url: str) -> str | None:
        for pattern in _ID_PATTERNS:
            match = pattern.search(url)
            if match:
                return match.group(1)
        return None

    async def fetch(
        self,
        request: SocialFetchRequest,
        progress_callback: ProgressCallback | None = None,
    ) -> SocialFetchResponse:
        final_url = await resolve_short_url(request.url)
        content_id = self.extract_content_id(final_url) or self.extract_content_id(
            request.url
        )
        navigate_url = final_url
        if content_id and "modal_id=" in navigate_url and "/video/" not in navigate_url:
            navigate_url = f"https://www.douyin.com/video/{content_id}"

        async with httpx.AsyncClient(timeout=30, follow_redirects=True) as client:
            await self._ensure_ttwid(client)
            detail = await self._fetch_detail(client, content_id, navigate_url)
            aweme = detail.get("aweme_detail") or {}
            content_id = content_id or str(aweme.get("aweme_id") or "")
            if not aweme or not content_id:
                raise PlatformContentNotFound(
                    "抖音详情响应为空，可能被风控拦截",
                    platform=self.platform,
                    hint="请先运行 scripts\\social-login.bat douyin 刷新登录态",
                )

            content = parse_douyin_content(aweme)
            comments, has_more, warnings = await self._fetch_comments(
                client,
                content_id,
                request.max_comments,
                request.include_replies,
                progress_callback=progress_callback,
            )

        return SocialFetchResponse(
            platform=self.platform,
            content=content,
            comments=comments,
            total_comments_fetched=count_comment_tree(comments),
            has_more=has_more,
            collection_method="public_api",
            auth_mode=auth_mode(self._settings, self.platform),
            warnings=warnings,
        )

    async def _ensure_ttwid(self, client: httpx.AsyncClient) -> str:
        if self._ttwid:
            return self._ttwid
        cookie_map = _cookie_map(cookie_header(self._settings, self.platform))
        ttwid = cookie_map.get("ttwid")
        if not ttwid:
            try:
                response = await client.post(
                    _TTWID_REGISTER_URL,
                    json={
                        "region": "cn",
                        "aid": 6383,
                        "needFid": False,
                        "service": "www.douyin.com",
                        "union": True,
                    },
                    headers={
                        "User-Agent": _UA,
                        "Content-Type": "application/json",
                    },
                )
                response.raise_for_status()
                ttwid = response.cookies.get("ttwid") or ""
            except httpx.HTTPError as exc:
                raise PlatformFetchError(
                    f"抖音 ttwid 注册失败：{exc}",
                    platform=self.platform,
                ) from exc
        if not ttwid:
            raise PlatformFetchError(
                "抖音没有可用 ttwid，无法请求评论接口",
                platform=self.platform,
            )
        self._ttwid = str(ttwid)
        return self._ttwid

    def _cookie_header(self) -> str:
        raw = cookie_header(self._settings, self.platform)
        if self._ttwid and "ttwid=" not in raw:
            return f"{raw}; ttwid={self._ttwid}" if raw else f"ttwid={self._ttwid}"
        return raw

    def _has_login_session(self) -> bool:
        return bool(_cookie_map(self._cookie_header()).get("sessionid"))

    def _headers(self, referer: str) -> dict[str, str]:
        headers = {
            "User-Agent": _UA,
            "sec-fetch-site": "same-origin",
            "sec-fetch-mode": "cors",
            "sec-fetch-dest": "empty",
            "sec-ch-ua-platform": '"Windows"',
            "sec-ch-ua-mobile": "?0",
            "sec-ch-ua": '"Not/A)Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
            "referer": referer,
            "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
            "accept": "application/json, text/plain, */*",
        }
        cookie = self._cookie_header()
        if cookie:
            headers["Cookie"] = cookie
        return headers

    def _base_params(self) -> dict[str, str]:
        cookie_map = _cookie_map(self._cookie_header())
        ms_token = "".join(
            random.choice(string.ascii_letters + string.digits + "=")
            for _ in range(120)
        )
        return {
            "device_platform": "webapp",
            "aid": "6383",
            "channel": "channel_pc_web",
            "pc_client_type": "1",
            "version_code": "190500",
            "version_name": "19.5.0",
            "cookie_enabled": "true",
            "screen_width": cookie_map.get("dy_swidth", "2560"),
            "screen_height": cookie_map.get("dy_sheight", "1440"),
            "browser_language": "zh-CN",
            "browser_platform": "Win32",
            "browser_name": "Chrome",
            "browser_version": "120.0.0.0",
            "browser_online": "true",
            "engine_name": "Blink",
            "engine_version": "120.0.0.0",
            "os_name": "Windows",
            "os_version": "10",
            "cpu_core_num": cookie_map.get("device_web_cpu_core", "16"),
            "device_memory": cookie_map.get("device_web_memory_size", "8"),
            "platform": "PC",
            "downlink": "10",
            "effective_type": "4g",
            "round_trip_time": "50",
            "webid": "",
            "verifyFp": cookie_map.get("s_v_web_id", ""),
            "fp": cookie_map.get("s_v_web_id", ""),
            "msToken": ms_token,
            "uifid": cookie_map.get("UIFID", ""),
        }

    async def _get_payload(
        self,
        client: httpx.AsyncClient,
        path: str,
        params: dict[str, str],
        referer: str,
        *,
        signed: bool = False,
        retry_abogus: bool = False,
    ) -> dict[str, Any]:
        query = urlencode(params, quote_via=quote)
        url = f"https://www.douyin.com{path}?{query}"
        if signed:
            url = await asyncio.to_thread(self._sign_websign_url, url)
        try:
            response = await client.get(url, headers=self._headers(referer))
            text = response.text
            if not text:
                if retry_abogus:
                    return await self._retry_with_abogus(client, url, referer)
                return {}
            payload = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            if retry_abogus:
                return await self._retry_with_abogus(client, url, referer)
            raise PlatformFetchError(
                f"抖音请求失败：{exc}",
                platform=self.platform,
            ) from exc
        if not isinstance(payload, dict):
            raise PlatformFetchError("抖音返回了非 JSON 对象", platform=self.platform)
        if not payload and retry_abogus:
            return await self._retry_with_abogus(client, url, referer)
        return payload

    async def _retry_with_abogus(
        self,
        client: httpx.AsyncClient,
        url: str,
        referer: str,
    ) -> dict[str, Any]:
        """Retry once with a locally generated valid a_bogus."""
        signed_url = await asyncio.to_thread(self._sign_abogus_url, url)
        try:
            response = await client.get(signed_url, headers=self._headers(referer))
            if not response.text:
                return {}
            payload = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise PlatformFetchError(
                f"抖音 a_bogus 回退请求失败：{exc}",
                platform=self.platform,
            ) from exc
        if not isinstance(payload, dict):
            raise PlatformFetchError("抖音返回了非 JSON 对象", platform=self.platform)
        return payload

    async def _fetch_detail(
        self,
        client: httpx.AsyncClient,
        content_id: str | None,
        referer_url: str,
    ) -> dict[str, Any]:
        if not content_id:
            raise PlatformContentNotFound(
                "无法从抖音链接中识别视频/笔记 ID",
                platform=self.platform,
            )
        if not self._has_login_session():
            raise PlatformAuthRequired(
                login_required_message(self.platform),
                platform=self.platform,
                hint="抖音详情接口需要登录态的 secsdk 密钥；请先扫码登录。",
            )
        params = self._base_params()
        params.update(
            {
                "aweme_id": content_id,
                "request_source": "600",
                "origin_type": "video_page",
                "update_version_code": "170400",
                "pc_libra_divert": "Windows",
                "support_h265": "1",
                "support_dash": "0",
                "a_bogus": "1",
            }
        )
        payload = await self._get_payload(
            client,
            _DETAIL_ENDPOINT,
            params,
            referer=referer_url,
            signed=True,
        )
        if payload.get("status_code") not in (0, None):
            raise PlatformFetchError(
                f"抖音详情接口返回 {payload.get('status_code')}: "
                f"{payload.get('status_msg') or '未知错误'}",
                platform=self.platform,
            )
        return payload

    async def _fetch_comments(
        self,
        client: httpx.AsyncClient,
        content_id: str,
        max_comments: int,
        include_replies: bool,
        progress_callback: ProgressCallback | None = None,
    ) -> tuple[list[SocialComment], bool, list[str]]:
        target = max_comments or 100_000
        preview = bool(max_comments and max_comments <= 200)
        comments: list[SocialComment] = []
        seen: set[str] = set()
        warnings: list[str] = []
        warned_preview_replies = False
        warned_empty_replies = False
        cursor = "0"
        has_more = False
        fetched_total = 0
        pages = 0

        while fetched_total < target:
            pages += 1
            params = self._base_params()
            params.update(
                {
                    "aweme_id": content_id,
                    "cursor": cursor,
                    "count": "50",
                    "item_type": "0",
                    "a_bogus": "1",
                }
            )
            payload = await self._get_payload(
                client,
                _COMMENT_ENDPOINT,
                params,
                referer=f"https://www.douyin.com/video/{content_id}",
                retry_abogus=True,
            )
            if not payload:
                raise PlatformFetchError(
                    "抖音评论接口返回空响应体；ttwid 可能失效或被风控",
                    platform=self.platform,
                    hint="重新登录抖音或稍后重试；不要重复高频请求。",
                )
            if payload.get("status_code") not in (0, None):
                raise PlatformFetchError(
                    f"抖音评论接口返回 {payload.get('status_code')}: "
                    f"{payload.get('status_msg') or '未知错误'}",
                    platform=self.platform,
                )
            raw_comments = payload.get("comments") or []
            if not raw_comments and payload.get("total"):
                raise PlatformFetchError(
                    "抖音返回 0 条评论但平台声明有评论，可能已触发风控",
                    platform=self.platform,
                )
            for raw in raw_comments:
                if fetched_total >= target:
                    break
                comment = _parse_douyin_comment(raw, content_id=content_id)
                if not comment.id or comment.id in seen:
                    continue
                seen.add(comment.id)
                reply_total = parse_count(raw.get("reply_comment_total"))
                if include_replies and reply_total and self._has_login_session():
                    remaining = target - fetched_total - 1
                    if remaining > 0:
                        sub_comments = await self._fetch_replies(
                            client,
                            content_id,
                            comment.id,
                            remaining,
                        )
                        for sub_comment in sub_comments:
                            if sub_comment.id:
                                seen.add(sub_comment.id)
                        comment = comment.model_copy(
                            update={"replies": sub_comments}
                        )
                        if not sub_comments and not warned_empty_replies:
                            warnings.append(
                                "部分抖音楼中楼未返回内容，可能已删除或被限流。"
                            )
                            warned_empty_replies = True
                elif include_replies and reply_total and preview:
                    if not warned_preview_replies:
                        warnings.append("抖音楼中楼需要登录态，预览仅显示一级评论。")
                        warned_preview_replies = True
                elif include_replies and reply_total:
                    raise PlatformAuthRequired(
                        "抖音楼中楼需要登录账号（sessionid）",
                        platform=self.platform,
                        hint="请先运行 scripts\\social-login.bat douyin",
                    )
                elif include_replies:
                    for sub in raw.get("reply_comment") or []:
                        if fetched_total + 1 + len(comment.replies) >= target:
                            break
                        reply = _parse_douyin_comment(
                            sub,
                            content_id=content_id,
                            parent_id=comment.id,
                        )
                        if reply.id and reply.id not in seen:
                            seen.add(reply.id)
                            comment.replies.append(reply)
                comments.append(comment)
                fetched_total += 1 + len(comment.replies)

            if progress_callback and (pages == 1 or pages % 5 == 0):
                platform_total = parse_count(payload.get("total")) or target
                await progress_callback(
                    fetched_total,
                    min(platform_total, target),
                )

            has_more = bool(payload.get("has_more"))
            next_cursor = str(payload.get("cursor") or "")
            if not has_more or not next_cursor or next_cursor == cursor:
                break
            cursor = next_cursor
            await asyncio.sleep(0.15)
            if pages > 10_000:
                break
        if progress_callback:
            await progress_callback(fetched_total, target)
        has_more = has_more or fetched_total >= target
        return comments, has_more, warnings

    async def _fetch_replies(
        self,
        client: httpx.AsyncClient,
        item_id: str,
        root_id: str,
        limit: int,
    ) -> list[SocialComment]:
        out: list[SocialComment] = []
        seen: set[str] = set()
        cursor = "0"
        empty_retries = 0
        while len(out) < limit:
            wait = 0.2 - (time.monotonic() - self._reply_last_request)
            if wait > 0:
                await asyncio.sleep(wait)
            self._reply_last_request = time.monotonic()
            params = self._base_params()
            params.update(
                {
                    "item_id": item_id,
                    "comment_id": root_id,
                    "cursor": cursor,
                    "count": "50",
                    "item_type": "0",
                    "a_bogus": "1",
                }
            )
            payload = await self._get_payload(
                client,
                _REPLY_ENDPOINT,
                params,
                referer=f"https://www.douyin.com/video/{item_id}",
                retry_abogus=True,
            )
            raw_comments = payload.get("comments") or []
            if not raw_comments:
                empty_retries += 1
                if empty_retries <= 2:
                    await asyncio.sleep(float(empty_retries))
                    continue
                logger.warning(
                    "Douyin reply endpoint returned empty for root %s after retries",
                    root_id,
                )
                break
            empty_retries = 0
            for raw in raw_comments:
                if len(out) >= limit:
                    break
                reply = _parse_douyin_comment(
                    raw,
                    content_id=item_id,
                    parent_id=root_id,
                )
                if reply.id and reply.id not in seen:
                    seen.add(reply.id)
                    out.append(reply)
            if not raw_comments or not payload.get("has_more"):
                break
            next_cursor = str(payload.get("cursor") or "")
            if not next_cursor or next_cursor == cursor:
                break
            cursor = next_cursor
            await asyncio.sleep(0.08)
        return out

    def _sign_websign_url(self, url: str) -> str:
        """Sign a Douyin URL with the secsdk runtime using saved browser keys.

        The browser stores the ECDSA/security-sdk material in localStorage; the
        Node runtime only uses data files, not a browser process. Each call is
        isolated in a subprocess because the runtime keeps global browser state.
        """
        state_path = storage_state_path(self._settings, self.platform)
        if not state_path.exists():
            raise PlatformAuthRequired(
                login_required_message(self.platform),
                platform=self.platform,
                hint="抖音详情接口需要已保存的登录态（含 secsdk localStorage）。",
            )
        try:
            state = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise PlatformAuthRequired(
                "抖音登录态文件不可读，请重新登录",
                platform=self.platform,
            ) from exc

        local_storage: dict[str, str] = {}
        for origin in state.get("origins") or []:
            if "douyin.com" not in str(origin.get("origin") or ""):
                continue
            for item in origin.get("localStorage") or []:
                name = str(item.get("name") or "")
                if name:
                    local_storage[name] = str(item.get("value") or "")
        if not any("security-sdk/" in key for key in local_storage):
            raise PlatformAuthRequired(
                "抖音登录态缺少 secsdk 密钥，请重新扫码登录",
                platform=self.platform,
            )

        node = shutil.which("node")
        if not node:
            raise PlatformFetchError(
                "本机未安装 Node.js，无法生成抖音 secsdk 签名",
                platform=self.platform,
            )
        env_payload = {
            "localStorage": local_storage,
            "cookie": self._cookie_header(),
            "href": url,
            "ua": _UA,
        }
        env_file = None
        try:
            with tempfile.NamedTemporaryFile(
                "w",
                encoding="utf-8",
                suffix=".json",
                delete=False,
            ) as handle:
                env_file = handle.name
                json.dump(env_payload, handle, ensure_ascii=False)
            env = dict(os.environ)
            env["DOUYIN_WEBSIGN_ENV"] = env_file
            proc = subprocess.run(
                [node, str(_DETAIL_SIGNER)],
                input=json.dumps({"url": url}),
                capture_output=True,
                text=True,
                timeout=60,
                cwd=str(_DETAIL_SIGNER.parent),
                env=env,
                check=False,
            )
            for line in proc.stdout.splitlines():
                marker = "__WEBSIGN_RESULT__"
                if marker not in line:
                    continue
                result = json.loads(line.split(marker, 1)[1])
                if result.get("ok") and result.get("signed_url"):
                    return str(result["signed_url"])
                raise PlatformFetchError(
                    f"抖音 secsdk 签名失败：{result.get('error') or '空签名'}",
                    platform=self.platform,
                )
            raise PlatformFetchError(
                "抖音 secsdk 签名器没有返回结果",
                platform=self.platform,
                hint=f"node exit={proc.returncode}",
            )
        except subprocess.TimeoutExpired as exc:
            raise PlatformFetchError(
                "抖音 secsdk 签名超时",
                platform=self.platform,
            ) from exc
        finally:
            if env_file:
                try:
                    Path(env_file).unlink(missing_ok=True)
                except OSError:
                    pass

    def _sign_abogus_url(self, url: str) -> str:
        """Append a locally generated valid a_bogus to an existing URL."""
        parsed = urlsplit(url)
        pairs = [
            (key, value)
            for key, value in parse_qsl(parsed.query, keep_blank_values=True)
            if key != "a_bogus"
        ]
        base_url = urlunsplit(
            (
                parsed.scheme,
                parsed.netloc,
                parsed.path,
                urlencode(pairs, quote_via=quote),
                "",
            )
        )
        a_bogus = self._run_node_abogus(base_url)
        pairs.append(("a_bogus", a_bogus))
        return urlunsplit(
            (
                parsed.scheme,
                parsed.netloc,
                parsed.path,
                urlencode(pairs, quote_via=quote),
                "",
            )
        )

    def _run_node_abogus(self, url: str) -> str:
        node = shutil.which("node")
        if not node:
            raise PlatformFetchError(
                "本机未安装 Node.js，无法生成抖音 a_bogus",
                platform=self.platform,
            )
        cookie_map = _cookie_map(self._cookie_header())
        payload = json.dumps(
            {
                "url": url,
                "uifid": cookie_map.get("UIFID", ""),
                "method": "GET",
                "body": "",
            }
        )
        try:
            proc = subprocess.run(
                [node, str(_ABOGUS_SIGNER)],
                input=payload,
                capture_output=True,
                text=True,
                timeout=60,
                cwd=str(_ABOGUS_SIGNER.parent),
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise PlatformFetchError(
                "抖音 bdms a_bogus 签名超时",
                platform=self.platform,
            ) from exc
        for line in proc.stdout.splitlines():
            marker = "__SIGN_RESULT__"
            if marker not in line:
                continue
            result = json.loads(line.split(marker, 1)[1])
            a_bogus = str(result.get("a_bogus") or "")
            if a_bogus:
                return a_bogus
            raise PlatformFetchError(
                f"抖音 bdms a_bogus 签名失败：{result.get('error') or '空签名'}",
                platform=self.platform,
            )
        raise PlatformFetchError(
            "抖音 bdms a_bogus 签名器没有返回结果",
            platform=self.platform,
            hint=f"node exit={proc.returncode}",
        )


def _cookie_map(cookie: str) -> dict[str, str]:
    result: dict[str, str] = {}
    for part in cookie.split(";"):
        if "=" not in part:
            continue
        key, value = part.split("=", 1)
        key = key.strip()
        if key:
            result[key] = value.strip()
    return result


def parse_douyin_content(aweme: dict[str, Any]) -> SocialContent:
    author = aweme.get("author") or {}
    statistics = aweme.get("statistics") or {}
    video = aweme.get("video") or {}
    cover = _first_url(video.get("cover") or video.get("origin_cover"))
    images = aweme.get("images") or []
    content_type = SocialContentType.NOTE if images else SocialContentType.VIDEO
    desc = str(aweme.get("desc") or "").strip()
    title = desc.splitlines()[0].strip() if desc else "未命名抖音内容"
    tags = [
        str(item.get("hashtag_name"))
        for item in (aweme.get("text_extra") or [])
        if item.get("hashtag_name")
    ]
    duration_ms = aweme.get("duration") or video.get("duration")
    play_count = parse_count(statistics.get("play_count"))
    extra = {
        key: parse_count(statistics.get(key))
        for key in ("recommend_count", "admire_count")
        if parse_count(statistics.get(key))
    }
    return SocialContent(
        platform=SocialPlatform.DOUYIN,
        content_id=str(aweme.get("aweme_id") or ""),
        content_type=content_type,
        url=f"https://www.douyin.com/video/{aweme.get('aweme_id')}",
        title=title[:300],
        description=desc,
        author=SocialAuthor(
            id=str(author.get("uid") or ""),
            name=str(author.get("nickname") or "未知作者"),
            handle=str(author.get("unique_id") or ""),
            avatar_url=_first_url(author.get("avatar_thumb")),
            profile_url=f"https://www.douyin.com/user/{author.get('sec_uid')}"
            if author.get("sec_uid")
            else None,
            follower_count=parse_count(author.get("follower_count")) or None,
        ),
        published_at=timestamp_to_datetime(aweme.get("create_time")),
        cover_url=cover,
        duration_seconds=int(duration_ms / 1000) if duration_ms else None,
        tags=tags,
        metrics=SocialMetrics(
            view_count=play_count or None,
            play_count=play_count or None,
            like_count=parse_count(statistics.get("digg_count")),
            comment_count=parse_count(statistics.get("comment_count")),
            share_count=parse_count(statistics.get("share_count")),
            collect_count=parse_count(statistics.get("collect_count")),
            extra=extra,
        ),
    )


def parse_douyin_comments(
    pages: list[dict[str, Any]],
    *,
    content_id: str,
    max_comments: int,
) -> tuple[list[SocialComment], bool]:
    """Parse captured comment/list pages (kept for offline tests and probes)."""
    comments: list[SocialComment] = []
    seen: set[str] = set()
    has_more = False
    for page in pages:
        has_more = has_more or bool(page.get("has_more"))
        for raw in page.get("comments") or []:
            if len(comments) >= max_comments:
                break
            comment = _parse_douyin_comment(raw, content_id=content_id)
            if comment.id and comment.id not in seen:
                seen.add(comment.id)
                comments.append(comment)
            for sub in raw.get("reply_comment") or []:
                if len(comments) >= max_comments:
                    break
                reply = _parse_douyin_comment(
                    sub, content_id=content_id, parent_id=comment.id
                )
                if reply.id and reply.id not in seen:
                    seen.add(reply.id)
                    comment.replies.append(reply)
        if len(comments) >= max_comments:
            break
    return comments, has_more or len(comments) >= max_comments


def _parse_douyin_comment(
    raw: dict[str, Any],
    *,
    content_id: str,
    parent_id: str | None = None,
) -> SocialComment:
    user = raw.get("user") or {}
    return SocialComment(
        id=str(raw.get("cid") or ""),
        content_id=content_id,
        parent_id=parent_id,
        text=str(raw.get("text") or ""),
        author_name=str(user.get("nickname") or "匿名用户"),
        author_id=str(user.get("uid") or ""),
        author_avatar_url=_first_url(user.get("avatar_thumb")),
        like_count=parse_count(raw.get("digg_count")),
        reply_count=parse_count(raw.get("reply_comment_total")),
        created_at=timestamp_to_datetime(raw.get("create_time")),
        replies=[],
    )


def _first_url(value: Any) -> str | None:
    if not isinstance(value, dict):
        return None
    urls = value.get("url_list") or []
    return str(urls[0]) if urls else None
