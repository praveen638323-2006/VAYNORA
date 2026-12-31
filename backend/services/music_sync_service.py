"""Scheduled Global & Tamil Music catalog metadata synchronization engine."""
from datetime import datetime, timezone
import logging
import threading

from extensions import db
from models import MusicProvider, MusicSyncHistory, MusicTrackMetadata
from services.music_service import (
    extract_release_year,
    fetch_verified_tamil_year_pool,
    is_verified_tamil,
    search_itunes_tracks,
)

logger = logging.getLogger("vaynora.music.sync")
_sync_lock = threading.Lock()


def get_or_create_itunes_provider():
    provider = MusicProvider.query.filter_by(slug="itunes").first()
    if provider:
        return provider
    provider = MusicProvider(
        slug="itunes",
        name="Apple iTunes Search API",
        is_enabled=True,
        license_status="preview_only",
        attribution_text="Metadata & 30s previews via Apple iTunes Search API",
    )
    db.session.add(provider)
    db.session.commit()
    return provider


def upsert_provider_tracks(provider, track_dicts):
    """Deduplicate by (provider_id, provider_track_id) and insert/update metadata."""
    inserted = 0
    updated = 0
    now = datetime.now(timezone.utc)

    for data in track_dicts:
        tid = str(data.get("provider_track_id") or "").strip()
        if not tid:
            continue
        existing = MusicTrackMetadata.query.filter_by(
            provider_id=provider.id,
            provider_track_id=tid,
        ).first()
        if existing:
            existing.title = data.get("title") or existing.title
            existing.artist = data.get("artist") or existing.artist
            existing.album = data.get("album") or existing.album
            existing.language = data.get("language") or existing.language
            existing.genre = data.get("genre") or existing.genre
            # Preserve an existing category so tracks don't disappear from earlier mood tabs
            if data.get("category") and not existing.category:
                existing.category = data["category"]
            if data.get("mood") and not existing.mood:
                existing.mood = data["mood"]
            existing.artwork_url = data.get("artwork_url") or existing.artwork_url
            existing.preview_url = data.get("preview_url")
            existing.external_url = data.get("external_url") or existing.external_url
            existing.is_available = bool(data.get("is_available", True))
            if data.get("is_trending"):
                existing.is_trending = True
            if data.get("is_new_release"):
                existing.is_new_release = True
            existing.last_synced_at = now
            updated += 1
        else:
            row = MusicTrackMetadata(
                provider_id=provider.id,
                provider_track_id=tid,
                title=data["title"],
                artist=data["artist"],
                album=data.get("album"),
                language=data.get("language") or "other",
                genre=data.get("genre"),
                category=data.get("category"),
                mood=data.get("mood"),
                release_date=data.get("release_date"),
                duration_ms=data.get("duration_ms"),
                artwork_url=data.get("artwork_url"),
                preview_url=data.get("preview_url"),
                external_url=data.get("external_url"),
                region_code=data.get("region_code") or "IN",
                is_available=bool(data.get("is_available", True)),
                is_trending=bool(data.get("is_trending", False)),
                is_new_release=bool(data.get("is_new_release", False)),
                attribution=data.get("attribution"),
                license_note=data.get("license_note"),
                last_synced_at=now,
            )
            db.session.add(row)
            inserted += 1

    provider.last_synced_at = now
    db.session.commit()
    return inserted, updated


SYNC_PRESETS = {
    "tamil_trending": [
        {"query": "tamil trending hits", "language": "tamil", "category": "trending_tamil", "country": "IN", "trending": True, "new": False},
        {"query": "anirudh tamil hits", "language": "tamil", "category": "trending_tamil", "country": "IN", "trending": True, "new": False},
    ],
    "new_releases": [
        {"query": "tamil new songs 2025", "language": "tamil", "category": "latest_tamil", "country": "IN", "trending": False, "new": True},
        {"query": "hindi new songs 2025", "language": "hindi", "category": "new_releases", "country": "IN", "trending": False, "new": True},
    ],
    "global_trending": [
        {"query": "global top hits 2025", "language": "english", "category": "trending_worldwide", "country": "US", "trending": True, "new": False},
        {"query": "kpop hits", "language": "korean", "category": "trending_worldwide", "country": "KR", "trending": True, "new": False},
    ],
}


def sync_music_catalog(sync_type="tamil_trending", region_code="IN", fetcher=None):
    """Run one deduplicated catalog sync pass with non-blocking lock and audit history."""
    if not _sync_lock.acquire(blocking=False):
        return {"skipped": True, "reason": "sync_already_running"}

    provider = get_or_create_itunes_provider()
    started = datetime.now(timezone.utc)
    history = MusicSyncHistory(
        provider_id=provider.id,
        sync_type=sync_type,
        region_code=(region_code or "IN").upper()[:8],
        status="success",
        started_at=started,
    )
    db.session.add(history)
    db.session.commit()

    fetch_fn = fetcher or search_itunes_tracks
    presets = SYNC_PRESETS.get(sync_type, SYNC_PRESETS["tamil_trending"])
    total_fetched = 0
    total_inserted = 0
    total_updated = 0
    errors = []

    try:
        for spec in presets:
            try:
                tracks = fetch_fn(
                    query=spec["query"],
                    country=spec.get("country") or region_code,
                    limit=25,
                    language=spec["language"],
                    category=spec["category"],
                    is_trending=spec["trending"],
                    is_new_release=spec["new"],
                )
                total_fetched += len(tracks)
                ins, upd = upsert_provider_tracks(provider, tracks)
                total_inserted += ins
                total_updated += upd
            except Exception as exc:
                errors.append(str(exc)[:180])
                logger.warning("Music sync preset failed (%s): %s", spec["query"], type(exc).__name__)

        history.fetched_count = total_fetched
        history.inserted_count = total_inserted
        history.updated_count = total_updated
        if errors and total_fetched == 0:
            history.status = "failed"
            history.error_message = "; ".join(errors)[:400]
        elif errors:
            history.status = "partial"
            history.error_message = "; ".join(errors)[:400]
        history.finished_at = datetime.now(timezone.utc)
        db.session.commit()
        return {"skipped": False, "history": history.to_dict()}
    finally:
        _sync_lock.release()


def sync_tamil_archive_year(year, region_code="IN", fetcher=None):
    """
    Synchronize verified Tamil cinema metadata for a single individual year (1990-2026).
    Tracks per-year status inside MusicSyncHistory with sync_type='tamil_year_<year>'.
    """
    y = int(year)
    if not (1990 <= y <= 2026):
        raise ValueError("Year must be between 1990 and 2026.")

    provider = get_or_create_itunes_provider()
    started = datetime.now(timezone.utc)
    history = MusicSyncHistory(
        provider_id=provider.id,
        sync_type=f"tamil_year_{y}",
        region_code=(region_code or "IN").upper()[:8],
        status="success",
        started_at=started,
    )
    db.session.add(history)
    db.session.commit()

    pool, errors = fetch_verified_tamil_year_pool(
        year_start=y,
        year_end=y,
        region=region_code,
        fetcher=fetcher,
    )
    inserted, updated = upsert_provider_tracks(provider, pool) if pool else (0, 0)

    history.fetched_count = len(pool)
    history.inserted_count = inserted
    history.updated_count = updated
    if errors and not pool:
        history.status = "failed"
        history.error_message = "; ".join(errors)[:400]
    elif errors:
        history.status = "partial"
        history.error_message = "; ".join(errors)[:400]
    elif not pool:
        history.status = "empty"
    history.finished_at = datetime.now(timezone.utc)
    db.session.commit()
    return history.to_dict()


def get_tamil_year_sync_status():
    """Return exact per-year verified Tamil track counts & sync status for all 37 years (1990-2026)."""
    rows = (
        MusicTrackMetadata.query.filter(
            MusicTrackMetadata.is_available.is_(True),
            MusicTrackMetadata.language == "tamil",
            MusicTrackMetadata.release_date.isnot(None),
        )
        .all()
    )
    counts = {y: 0 for y in range(1990, 2027)}
    for t in rows:
        if not is_verified_tamil(t.genre, t.title, t.album):
            continue
        ry = extract_release_year(t.release_date)
        if ry is not None and 1990 <= ry <= 2026:
            counts[ry] += 1

    latest_hist = {}
    hist_rows = (
        MusicSyncHistory.query.filter(MusicSyncHistory.sync_type.like("tamil_year_%"))
        .order_by(MusicSyncHistory.started_at.desc())
        .all()
    )
    for h in hist_rows:
        if h.sync_type not in latest_hist:
            latest_hist[h.sync_type] = h

    result = []
    for y in range(2026, 1989, -1):
        h = latest_hist.get(f"tamil_year_{y}")
        result.append({
            "year": y,
            "count": counts[y],
            "sync_status": h.status if h else ("cached" if counts[y] > 0 else "pending"),
            "last_synced_at": h.finished_at.isoformat() if (h and h.finished_at) else None,
        })
    return result
