"""Social-platform ingestion orchestration."""

from __future__ import annotations

import logging
from typing import Any

from app.core.config import Settings
from app.db.social_repository import SocialFetchRepository
from app.models.social import (
    SocialFetchRequest,
    SocialFetchResponse,
    SocialPlatform,
    SocialPlatformInfo,
    SocialPlatformListResponse,
)
from app.platforms.base import (
    LOGIN_COMMANDS,
    PLATFORM_LABELS,
    PlatformAuthRequired,
    PlatformDetectError,
    ProgressCallback,
    detect_platform,
    extract_first_url,
)
from app.platforms.bilibili import BilibiliAdapter
from app.platforms.douyin import DouyinAdapter
from app.platforms.xiaohongshu import XiaohongshuAdapter
from app.services.social_auth import SocialAuthManager

logger = logging.getLogger(__name__)


class SocialService:
    def __init__(
        self,
        settings: Settings,
        repository: SocialFetchRepository,
        auth_manager: SocialAuthManager,
    ) -> None:
        self._settings = settings
        self._repository = repository
        self._auth_manager = auth_manager
        self._adapters: dict[SocialPlatform, Any] = {
            SocialPlatform.BILIBILI: BilibiliAdapter(settings),
            SocialPlatform.DOUYIN: DouyinAdapter(settings),
            SocialPlatform.XIAOHONGSHU: XiaohongshuAdapter(settings),
        }

    def adapter_for(self, platform: SocialPlatform) -> Any:
        return self._adapters[platform]

    def platform_list(self) -> SocialPlatformListResponse:
        notes = {
            SocialPlatform.BILIBILI: "公开 API；支持完整主评论/楼中楼，深翻页与楼中楼需登录 Cookie。",
            SocialPlatform.DOUYIN: "纯 HTTP 采集；一级评论可匿名，详情与楼中楼需要已登录的 secsdk 登录态。",
            SocialPlatform.XIAOHONGSHU: "需要真实登录态与 xsec_token；匿名访问会进入安全验证页。",
        }
        return SocialPlatformListResponse(
            platforms=[
                SocialPlatformInfo(
                    platform=platform,
                    label=PLATFORM_LABELS[platform],
                    supported=True,
                    needs_login_for_comments=platform
                    in {SocialPlatform.XIAOHONGSHU, SocialPlatform.DOUYIN},
                    login_command=LOGIN_COMMANDS[platform],
                    note=notes[platform],
                )
                for platform in SocialPlatform
            ]
        )

    async def fetch(
        self,
        request: SocialFetchRequest,
        progress_callback: ProgressCallback | None = None,
    ) -> SocialFetchResponse:
        url = extract_first_url(request.url)
        platform = detect_platform(url)
        adapter = self._adapters.get(platform)
        if adapter is None or not adapter.can_handle(url):
            raise PlatformDetectError("没有找到该链接对应的平台适配器", platform=platform)

        normalized_request = request.model_copy(update={"url": url})
        try:
            result = await adapter.fetch(
                normalized_request,
                progress_callback=progress_callback,
            )
        except PlatformAuthRequired:
            self._auth_manager.mark_expired(platform)
            raise
        await self._repository.save(result)
        return result
