"""Phase 5 Batch C: Safe 24-hour expiry cleanup engine for Moments."""
from datetime import datetime, timezone
import logging
import threading
import time

from extensions import db
from models import Moment
from services.attachment_storage import get_moment_storage

logger = logging.getLogger("vaynora.moments.cleanup")

_cleanup_lock = threading.Lock()
_scheduler_started = False


def _is_media_referenced_elsewhere(storage_name, current_moment_id):
    """Ensure encrypted media is never deleted while still referenced by another active Moment."""
    if not storage_name:
        return False
    other = (
        Moment.query.filter(
            Moment.id != int(current_moment_id),
            Moment.storage_name == storage_name,
            Moment.is_deleted.is_(False),
        )
        .first()
    )
    return other is not None


def cleanup_expired_moments(app=None, batch_size=100, now=None):
    """
    Safely soft-delete expired Moments and remove unreferenced encrypted media.
    Handles partial failures (keeps DB row un-deleted for safe retry on next run)
    and uses a non-blocking lock to prevent overlapping cleanup runs.
    """
    if not _cleanup_lock.acquire(blocking=False):
        return {
            "skipped": True,
            "reason": "cleanup_already_running",
            "scanned": 0,
            "deleted_moments": 0,
            "deleted_files": 0,
            "skipped_referenced": 0,
            "failed_files": 0,
        }

    ref_now = now or datetime.now(timezone.utc)
    if ref_now.tzinfo is None:
        ref_now = ref_now.replace(tzinfo=timezone.utc)

    stats = {
        "skipped": False,
        "ran_at": ref_now.isoformat(),
        "scanned": 0,
        "deleted_moments": 0,
        "deleted_files": 0,
        "skipped_referenced": 0,
        "failed_files": 0,
    }

    try:
        storage = get_moment_storage(app) if app is not None else None
        expired_rows = (
            Moment.query.filter(
                Moment.is_deleted.is_(False),
                Moment.expires_at <= ref_now,
            )
            .order_by(Moment.expires_at.asc())
            .limit(max(1, int(batch_size)))
            .all()
        )
        stats["scanned"] = len(expired_rows)

        for row in expired_rows:
            storage_name = row.storage_name
            file_failed = False

            if storage_name and storage is not None:
                if _is_media_referenced_elsewhere(storage_name, row.id):
                    stats["skipped_referenced"] += 1
                    logger.info(
                        "Skipping deletion of shared moment media storage_name=%s moment_id=%s",
                        storage_name,
                        row.id,
                    )
                else:
                    try:
                        storage.delete(storage_name)
                        stats["deleted_files"] += 1
                    except Exception as exc:
                        file_failed = True
                        stats["failed_files"] += 1
                        logger.warning(
                            "Moment media cleanup failed moment_id=%s err=%s; will retry",
                            row.id,
                            type(exc).__name__,
                        )

            # Only mark soft-deleted when media cleanup succeeded (or text-only)
            if not file_failed:
                row.is_deleted = True
                row.deleted_at = ref_now
                stats["deleted_moments"] += 1

        if stats["deleted_moments"] > 0:
            db.session.commit()

        if stats["scanned"] > 0:
            logger.info("Moments cleanup summary: %s", stats)
        return stats
    except Exception:
        db.session.rollback()
        logger.exception("Moments expiry cleanup encountered an unexpected error.")
        raise
    finally:
        _cleanup_lock.release()


def start_moment_cleanup_scheduler(app):
    """Start a lightweight background thread for periodic expired Moment cleanup."""
    global _scheduler_started
    if _scheduler_started:
        return False
    if app.config.get("TESTING"):
        return False
    if not app.config.get("MOMENT_CLEANUP_ENABLED", True):
        return False

    interval = max(60, int(app.config.get("MOMENT_CLEANUP_INTERVAL_SECONDS", 300)))
    _scheduler_started = True

    def _loop():
        while True:
            time.sleep(interval)
            try:
                with app.app_context():
                    cleanup_expired_moments(app=app)
            except Exception:
                logger.exception("Scheduled Moments cleanup iteration failed.")

    thread = threading.Thread(target=_loop, name="vaynora-moment-cleanup", daemon=True)
    thread.start()
    return True
