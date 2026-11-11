"""Run one real social comment job through the production job service.

Usage (from backend/):
  .venv\\Scripts\\python.exe -m scripts.social_job_bench --platform bilibili --url ... --max 0
  .venv\\Scripts\\python.exe -m scripts.social_job_bench --platform douyin --url ... --max 10000
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time

from app.core.config import Settings
from app.db.session import Database
from app.db.social_job_repository import SocialJobRepository
from app.db.social_repository import SocialFetchRepository
from app.models.social import SocialJobCreateRequest, SocialJobState
from app.services.social_auth import SocialAuthManager
from app.services.social_jobs import SocialJobService
from app.services.social_service import SocialService


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run a real social comment job")
    parser.add_argument("--url", required=True)
    parser.add_argument("--max", type=int, default=0, help="0 means full cap")
    parser.add_argument("--include-replies", action="store_true", default=True)
    parser.add_argument("--no-replies", action="store_true")
    parser.add_argument("--poll-seconds", type=float, default=5.0)
    return parser


async def main() -> None:
    args = build_parser().parse_args()
    settings = Settings()
    database = Database(settings)
    await database.connect()
    if not database.available:
        raise SystemExit(f"database unavailable: {database.last_error}")

    record_repo = SocialFetchRepository(database.session_factory, database.available)
    job_repo = SocialJobRepository(database.session_factory, database.available)
    auth = SocialAuthManager(settings)
    service = SocialService(settings, record_repo, auth)
    jobs = SocialJobService(
        social_service=service,
        job_repo=job_repo,
        record_repo=record_repo,
        max_full_comments=settings.social_full_max_comments,
    )
    job = await jobs.create(
        SocialJobCreateRequest(
            url=args.url,
            include_replies=not args.no_replies and args.include_replies,
            max_comments=args.max,
        )
    )
    print("JOB_CREATED", json.dumps({"id": job.id, "url": job.url, "max": job.max_comments}, ensure_ascii=False), flush=True)
    started = time.perf_counter()
    last_state = None
    while True:
        status = await jobs.status(job.id)
        if status is None:
            print("JOB_MISSING", job.id, flush=True)
            break
        if status.state != last_state:
            print("STATE", json.dumps({"state": status.state.value, "progress": status.progress, "fetched": status.total_fetched, "error": status.error}, ensure_ascii=False), flush=True)
            last_state = status.state
        if status.state in {SocialJobState.COMPLETED, SocialJobState.FAILED, SocialJobState.CANCELLED}:
            elapsed = time.perf_counter() - started
            print("JOB_DONE", json.dumps({"state": status.state.value, "fetched": status.total_fetched, "elapsed_s": round(elapsed, 1), "error": status.error}, ensure_ascii=False), flush=True)
            result = await jobs.result(job.id)
            if result is not None:
                print("RESULT", json.dumps({"top": len(result.comments), "total": result.total_comments_fetched, "has_more": result.has_more, "warnings": result.warnings[:3]}, ensure_ascii=False), flush=True)
            break
        await asyncio.sleep(args.poll_seconds)
    await jobs.close()
    await auth.close()
    await database.close()


if __name__ == "__main__":
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    asyncio.run(main())
