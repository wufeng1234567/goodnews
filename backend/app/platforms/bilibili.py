"""Bilibili adapter using public web APIs (no browser required).

The current comment stack is:

* ``/x/v2/reply/main?mode=2`` — cursor pagination for the complete top-level
  comment list (the web UI's hot ``mode=3`` is capped at roughly 3k roots on
  large videos).
* ``/x/v2/reply/reply`` — per-root nested replies (20 per page).
* ``/x/v2/reply/wbi/main`` — optional WBI-signed fallback for deployments
  where the unsigned route is unavailable.

WBI is implemented locally; no browser process is involved.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import time
import urllib.parse
from typing import Any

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
    PlatformContentNotFound,
    PlatformFetchError,
    ProgressCallback,
    count_comment_tree,
    parse_count,
    resolve_short_url,
    timestamp_to_datetime,
)
from app.platforms.browser import cookie_header

logger = logging.getLogger(__name__)

_BV_RE = re.compile(r"(BV[0-9A-Za-z]{10})")
_AV_RE = re.compile(r"(?:/video/av|^av)(\d+)", re.IGNORECASE)

_WBI_MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5,
    49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55,
    40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62,
    11, 36, 20, 34, 44, 52,
]
_WBI_CACHE_SECONDS = 6 * 60 * 60


class BilibiliAdapter:
    platform = SocialPlatform.BILIBILI

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._wbi_mixin_key: str | None = None
        self._wbi_key_deadline = 0.0

    def can_handle(self, url: str) -> bool:
        return any(host in url for host in ("bilibili.com", "b23.tv"))

    @staticmethod
    def extract_video_id(url: str) -> str:
        bv_match = _BV_RE.search(url)
        if bv_match:
            return bv_match.group(1)
        av_match = _AV_RE.search(url)
        if av_match:
            return f"av{av_match.group(1)}"
        raise PlatformContentNotFound(
            "无法从链接中识别 Bilibili BV/av 视频 ID",
            platform=SocialPlatform.BILIBILI,
        )

    def _headers(self) -> dict[str, str]:
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 Chrome/131 Safari/537.36"
            ),
            "Referer": "https://www.bilibili.com/",
            "Accept": "application/json, text/plain, */*",
        }
        cookie = cookie_header(self._settings, SocialPlatform.BILIBILI)
        if cookie:
            headers["Cookie"] = cookie
        return headers

    async def _request_json(
        self,
        client: httpx.AsyncClient,
        path: str,
        params: dict[str, Any],
    ) -> dict[str, Any]:
        try:
            response = await client.get(path, params=params)
            response.raise_for_status()
            payload = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise PlatformFetchError(
                f"Bilibili 请求失败：{exc}",
                platform=self.platform,
            ) from exc
        if not isinstance(payload, dict):
            raise PlatformFetchError("Bilibili 返回了非 JSON 对象", platform=self.platform)
        return payload

    async def _get_json(
        self, client: httpx.AsyncClient, path: str, params: dict[str, Any]
    ) -> dict[str, Any]:
        payload = await self._request_json(client, path, params)
        if payload.get("code") != 0:
            raise PlatformFetchError(
                f"Bilibili API 错误 {payload.get('code')}: "
                f"{payload.get('message') or '未知错误'}",
                platform=self.platform,
            )
        data = payload.get("data")
        return data if isinstance(data, dict) else {}

    async def fetch(
        self,
        request: SocialFetchRequest,
        progress_callback: ProgressCallback | None = None,
    ) -> SocialFetchResponse:
        final_url = await resolve_short_url(request.url)
        video_id = self.extract_video_id(final_url)

        async with httpx.AsyncClient(
            headers=self._headers(),
            timeout=30,
            follow_redirects=True,
        ) as client:
            view_params = (
                {"bvid": video_id}
                if video_id.startswith("BV")
                else {"aid": video_id[2:]}
            )
            try:
                video = await self._get_json(
                    client, "https://api.bilibili.com/x/web-interface/view", view_params
                )
            except (httpx.HTTPError, PlatformFetchError) as exc:
                raise PlatformFetchError(
                    f"无法获取 Bilibili 视频信息: {exc}",
                    platform=self.platform,
                    hint="确认视频公开可访问，且链接未失效",
                ) from exc

            content = parse_bilibili_video(video)
            comments: list[SocialComment] = []
            warnings: list[str] = []
            has_more = False
            try:
                comments, has_more, comment_warnings = await self._fetch_comments(
                    client,
                    int(video["aid"]),
                    request.max_comments,
                    request.include_replies,
                    progress_callback=progress_callback,
                )
                warnings.extend(comment_warnings)
            except (httpx.HTTPError, PlatformFetchError, KeyError, ValueError) as exc:
                logger.warning("Bilibili comments failed: %s", exc)
                warnings.append(f"评论获取失败：{exc}")

            declared_comments = content.metrics.comment_count or 0
            if declared_comments and not comments:
                warnings.append(
                    f"Bilibili 未返回评论；平台显示评论总数 {declared_comments}，"
                    "请检查登录态或稍后重试。"
                )

        return SocialFetchResponse(
            platform=self.platform,
            content=content,
            comments=comments,
            total_comments_fetched=count_comment_tree(comments),
            has_more=has_more,
            collection_method="public_api",
            auth_mode=(
                "cookie"
                if cookie_header(self._settings, SocialPlatform.BILIBILI)
                else "none"
            ),
            warnings=warnings,
        )

    async def _fetch_comments(
        self,
        client: httpx.AsyncClient,
        aid: int,
        max_comments: int,
        include_replies: bool,
        progress_callback: ProgressCallback | None = None,
    ) -> tuple[list[SocialComment], bool, list[str]]:
        """Fetch top-level comments and, when requested, every nested reply.

        ``mode=2`` (time order) is used for full collection; ``mode=3`` (hot)
        is only used for small previews because Bilibili caps hot pagination at
        roughly 3,000 roots on large videos.
        """
        target = max_comments or 100_000
        preview = bool(max_comments and max_comments <= 200)
        mode = 3 if preview else 2
        nested_cap = 5 if preview else None

        comments: list[SocialComment] = []
        seen_top_ids: set[str] = set()
        warnings: list[str] = []
        next_offset = ""
        total_count = 0
        fetched_total = 0
        reached_end = False
        page_number = 0

        while fetched_total < target:
            page_number += 1
            payload = await self._fetch_main_page(client, aid, mode, next_offset)
            data = payload.get("data") or {}
            cursor = data.get("cursor") or {}
            total_count = parse_count(
                cursor.get("all_count") or data.get("all_count") or total_count
            )
            replies = _main_page_items(data)
            if not replies:
                if not cursor.get("is_end"):
                    raise PlatformFetchError(
                        "Bilibili 评论页为空但 cursor 未结束，可能触发风控或参数失效",
                        platform=self.platform,
                    )
                reached_end = True
                break

            new_replies = [
                raw
                for raw in replies
                if str(raw.get("rpid_str") or raw.get("rpid") or "") not in seen_top_ids
            ]
            if not new_replies:
                warnings.append("Bilibili 返回了重复的主评论页，已停止以避免死循环。")
                break

            for raw in new_replies:
                if fetched_total >= target:
                    break
                raw_id = str(raw.get("rpid_str") or raw.get("rpid") or "")
                if raw_id:
                    seen_top_ids.add(raw_id)
                comment = parse_bilibili_comment(raw, content_id=str(aid))
                reply_count = parse_count(raw.get("rcount") or raw.get("count"))
                sub_comments: list[SocialComment] = []
                if include_replies and reply_count:
                    remaining = target - fetched_total - 1
                    if nested_cap is not None:
                        remaining = min(remaining, nested_cap)
                    if remaining > 0:
                        sub_comments = await self._fetch_sub_replies(
                            client, aid, comment.id, remaining
                        )
                        comment = comment.model_copy(update={"replies": sub_comments})
                comments.append(comment)
                fetched_total += 1 + len(sub_comments)

            if progress_callback and (
                page_number == 1 or page_number % 20 == 0 or reached_end
            ):
                progress_total = min(total_count, target) if total_count else target
                await progress_callback(fetched_total, progress_total)

            next_offset = (cursor.get("pagination_reply") or {}).get("next_offset") or ""
            if cursor.get("is_end") or not next_offset:
                reached_end = True
                break
            await asyncio.sleep(0.08 if preview else 0.12)

        if progress_callback:
            progress_total = min(total_count, target) if total_count else target
            await progress_callback(fetched_total, progress_total)
        has_more = not reached_end and (
            fetched_total < target or total_count > fetched_total
        )
        if not reached_end and total_count and total_count > fetched_total:
            warnings.append(
                f"平台声明总评论 {total_count} 条，本次已获取 {fetched_total} 条；"
                "未到 is_end，继续任务可补全。"
            )
        return comments, has_more, warnings

    async def _fetch_main_page(
        self,
        client: httpx.AsyncClient,
        aid: int,
        mode: int,
        next_offset: str,
    ) -> dict[str, Any]:
        """Call the unsigned main endpoint, then fall back to WBI-signed main."""
        params: dict[str, Any] = {
            "oid": aid,
            "type": 1,
            "mode": mode,
            "pagination_str": (
                f'{{"offset":"{next_offset}"}}'
                if next_offset
                else '{"offset":""}'
            ),
            "plat": 1,
            "web_location": "333.934",
        }
        first_payload = await self._request_json(
            client, "https://api.bilibili.com/x/v2/reply/main", params
        )
        if first_payload.get("code") == 0:
            return first_payload

        logger.info(
            "Bilibili unsigned reply/main returned %s; trying WBI fallback",
            first_payload.get("code"),
        )
        try:
            mixin_key = await self._get_wbi_mixin_key(client)
            signed = _sign_wbi_params(params, mixin_key)
            wbi_payload = await self._request_json(
                client, "https://api.bilibili.com/x/v2/reply/wbi/main", signed
            )
            if wbi_payload.get("code") == 0:
                return wbi_payload
            error_code = wbi_payload.get("code")
            error_msg = wbi_payload.get("message") or "未知错误"
        except PlatformFetchError as exc:
            error_code = "WBI"
            error_msg = str(exc)
        raise PlatformFetchError(
            f"Bilibili 评论接口失败：code={error_code}, message={error_msg}",
            platform=self.platform,
            hint="如果连续请求后出现 -412，请降低频率并稍后重试；WBI 失败时检查 nav 密钥。",
        )

    async def _get_wbi_mixin_key(self, client: httpx.AsyncClient) -> str:
        now = time.monotonic()
        if self._wbi_mixin_key and now < self._wbi_key_deadline:
            return self._wbi_mixin_key

        payload = await self._request_json(
            client, "https://api.bilibili.com/x/web-interface/nav", {}
        )
        data = payload.get("data") or {}
        wbi = data.get("wbi_img") or {}
        img_url = str(wbi.get("img_url") or "")
        sub_url = str(wbi.get("sub_url") or "")
        if not img_url or not sub_url:
            raise PlatformFetchError(
                "Bilibili nav 没有返回 wbi_img，无法生成 WBI 签名",
                platform=self.platform,
            )
        img_key = img_url.rsplit("/", 1)[-1].split(".")[0]
        sub_key = sub_url.rsplit("/", 1)[-1].split(".")[0]
        raw = img_key + sub_key
        mixin_key = "".join(raw[index] for index in _WBI_MIXIN_KEY_ENC_TAB)[:32]
        self._wbi_mixin_key = mixin_key
        self._wbi_key_deadline = now + _WBI_CACHE_SECONDS
        return mixin_key

    async def fetch_root_replies(
        self,
        *,
        content_id: str,
        root_id: str,
        max_comments: int = 100_000,
    ) -> list[SocialComment]:
        """Fetch the complete reply tree for one Bilibili root comment."""
        video_id = self.extract_video_id(content_id)
        async with httpx.AsyncClient(
            headers=self._headers(),
            timeout=30,
            follow_redirects=True,
        ) as client:
            view_params = (
                {"bvid": video_id}
                if video_id.startswith("BV")
                else {"aid": video_id[2:]}
            )
            video = await self._get_json(
                client, "https://api.bilibili.com/x/web-interface/view", view_params
            )
            return await self._fetch_sub_replies(
                client,
                int(video["aid"]),
                root_id,
                max_comments,
            )

    async def _fetch_sub_replies(
        self,
        client: httpx.AsyncClient,
        aid: int,
        root_id: str,
        limit: int,
    ) -> list[SocialComment]:
        """Fetch all pages of replies for one root comment."""
        out: list[SocialComment] = []
        seen_reply_ids: set[str] = set()
        page_number = 1
        page_size = 20
        while len(out) < limit:
            data = await self._get_json(
                client,
                "https://api.bilibili.com/x/v2/reply/reply",
                {
                    "type": 1,
                    "oid": aid,
                    "root": root_id,
                    "pn": page_number,
                    "ps": page_size,
                    "sort": 2,
                },
            )
            page = data.get("page") or {}
            total = parse_count(page.get("count"))
            replies = data.get("replies") or []
            if not replies:
                break
            new_replies = [
                raw
                for raw in replies
                if str(raw.get("rpid_str") or raw.get("rpid") or "")
                not in seen_reply_ids
            ]
            if not new_replies:
                break
            for raw in new_replies:
                if len(out) >= limit:
                    break
                raw_id = str(raw.get("rpid_str") or raw.get("rpid") or "")
                if raw_id:
                    seen_reply_ids.add(raw_id)
                out.append(
                    parse_bilibili_comment(
                        raw,
                        content_id=str(aid),
                        parent_id=root_id,
                    )
                )
            if len(out) >= total:
                break
            page_number += 1
            await asyncio.sleep(0.08)
        return out


def _main_page_items(data: dict[str, Any]) -> list[dict[str, Any]]:
    """Merge pinned/top replies with ordinary replies without duplicates."""
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    for key in ("top_replies", "replies"):
        for raw in data.get(key) or []:
            if not isinstance(raw, dict):
                continue
            raw_id = str(raw.get("rpid_str") or raw.get("rpid") or "")
            if raw_id and raw_id not in seen:
                seen.add(raw_id)
                items.append(raw)
    return items


def _sign_wbi_params(params: dict[str, Any], mixin_key: str, wts: int | None = None) -> dict[str, str]:
    signed = {str(key): str(value) for key, value in params.items() if value is not None}
    signed["wts"] = str(wts if wts is not None else int(time.time()))
    cleaned = {
        key: value.translate(str.maketrans("", "", "!'()*"))
        for key, value in sorted(signed.items())
        if value != ""
    }
    query = urllib.parse.urlencode(cleaned)
    signed["w_rid"] = hashlib.md5((query + mixin_key).encode()).hexdigest()
    return signed


def _parse_duration(value: Any) -> int | None:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return int(value)
    text = str(value).strip()
    if ":" in text:
        total = 0
        for part in text.split(":"):
            total = total * 60 + parse_count(part)
        return total
    return parse_count(text) or None


def parse_bilibili_video(data: dict[str, Any]) -> SocialContent:
    stat = data.get("stat") or {}
    owner = data.get("owner") or {}
    bvid = str(data.get("bvid") or "")
    aid = str(data.get("aid") or "")
    pubdate = timestamp_to_datetime(data.get("pubdate"))
    return SocialContent(
        platform=SocialPlatform.BILIBILI,
        content_id=bvid or aid,
        content_type=SocialContentType.VIDEO,
        url=f"https://www.bilibili.com/video/{bvid or ('av' + aid)}",
        title=str(data.get("title") or "未命名视频"),
        description=str(data.get("desc") or ""),
        author=SocialAuthor(
            id=str(owner.get("mid") or ""),
            name=str(owner.get("name") or "未知UP主"),
            profile_url=f"https://space.bilibili.com/{owner.get('mid')}"
            if owner.get("mid")
            else None,
            avatar_url=owner.get("face"),
        ),
        published_at=pubdate,
        cover_url=data.get("pic"),
        duration_seconds=_parse_duration(data.get("duration")),
        tags=[str(data["tname"])] if data.get("tname") else [],
        metrics=SocialMetrics(
            view_count=parse_count(stat.get("view")),
            play_count=parse_count(stat.get("vv")) or None,
            like_count=parse_count(stat.get("like")),
            comment_count=parse_count(stat.get("reply")),
            share_count=parse_count(stat.get("share")),
            collect_count=parse_count(stat.get("favorite")),
            coin_count=parse_count(stat.get("coin")),
            danmaku_count=parse_count(stat.get("danmaku")),
        ),
    )


def parse_bilibili_comment(
    data: dict[str, Any],
    *,
    content_id: str,
    parent_id: str | None = None,
) -> SocialComment:
    member = data.get("member") or {}
    content = data.get("content") or {}
    likes = parse_count(data.get("like"))
    return SocialComment(
        id=str(data.get("rpid_str") or data.get("rpid") or ""),
        content_id=content_id,
        parent_id=parent_id,
        text=str(content.get("message") or ""),
        author_name=str(member.get("uname") or "匿名用户"),
        author_id=str(member.get("mid") or ""),
        author_avatar_url=member.get("avatar"),
        like_count=likes,
        reply_count=parse_count(data.get("rcount") or data.get("count")),
        created_at=timestamp_to_datetime(data.get("ctime")),
        replies=[],
    )
