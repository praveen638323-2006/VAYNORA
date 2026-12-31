"""Global Music Library metadata models (metadata & authorized references only; no copyrighted audio storage)."""
from datetime import datetime, timezone

from extensions import db


def _utc_now():
    return datetime.now(timezone.utc)


def _iso_utc(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


class MusicProvider(db.Model):
    __tablename__ = "music_providers"

    id = db.Column(db.Integer, primary_key=True)
    slug = db.Column(db.String(40), unique=True, nullable=False, index=True)
    name = db.Column(db.String(80), nullable=False)
    is_enabled = db.Column(db.Boolean, default=True, server_default=db.text("true"), nullable=False)
    license_status = db.Column(db.String(40), default="preview_only", server_default="preview_only", nullable=False)
    attribution_text = db.Column(db.String(200), nullable=True)
    last_synced_at = db.Column(db.DateTime(timezone=True), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), default=_utc_now, nullable=False)

    def to_dict(self):
        return {
            "id": self.id,
            "slug": self.slug,
            "name": self.name,
            "is_enabled": bool(self.is_enabled),
            "license_status": self.license_status,
            "attribution_text": self.attribution_text,
            "last_synced_at": _iso_utc(self.last_synced_at),
        }


class MusicTrackMetadata(db.Model):
    __tablename__ = "music_track_metadata"

    id = db.Column(db.Integer, primary_key=True)
    provider_id = db.Column(
        db.Integer,
        db.ForeignKey("music_providers.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    provider_track_id = db.Column(db.String(120), nullable=False)
    title = db.Column(db.String(200), nullable=False)
    artist = db.Column(db.String(200), nullable=False)
    album = db.Column(db.String(200), nullable=True)
    language = db.Column(db.String(40), nullable=False, default="other", index=True)
    genre = db.Column(db.String(60), nullable=True, index=True)
    category = db.Column(db.String(60), nullable=True, index=True)
    mood = db.Column(db.String(40), nullable=True)
    release_date = db.Column(db.String(32), nullable=True)
    duration_ms = db.Column(db.Integer, nullable=True)
    artwork_url = db.Column(db.String(500), nullable=True)
    preview_url = db.Column(db.String(500), nullable=True)
    external_url = db.Column(db.String(500), nullable=True)
    region_code = db.Column(db.String(8), nullable=False, default="IN", index=True)
    is_available = db.Column(db.Boolean, default=True, server_default=db.text("true"), nullable=False)
    is_trending = db.Column(db.Boolean, default=False, server_default=db.text("false"), nullable=False)
    is_new_release = db.Column(db.Boolean, default=False, server_default=db.text("false"), nullable=False)
    attribution = db.Column(db.String(200), nullable=True)
    license_note = db.Column(
        db.String(200),
        default="Preview metadata only; social sync license required for commercial redistribution.",
        nullable=True,
    )
    last_synced_at = db.Column(db.DateTime(timezone=True), default=_utc_now, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=_utc_now, nullable=False)

    provider = db.relationship("MusicProvider", foreign_keys=[provider_id])

    __table_args__ = (
        db.UniqueConstraint("provider_id", "provider_track_id", name="uq_music_track_provider_tid"),
        db.Index("ix_music_track_lang_trending", "language", "is_trending"),
    )

    def to_dict(self, is_favorite=False):
        return {
            "id": self.id,
            "provider_id": self.provider_id,
            "provider_slug": self.provider.slug if self.provider else "itunes",
            "provider_track_id": self.provider_track_id,
            "title": self.title,
            "artist": self.artist,
            "album": self.album,
            "language": self.language,
            "genre": self.genre,
            "category": self.category,
            "mood": self.mood,
            "release_date": self.release_date,
            "duration_ms": self.duration_ms,
            "artwork_url": self.artwork_url,
            "preview_url": self.preview_url,
            "external_url": self.external_url,
            "region_code": self.region_code,
            "is_available": bool(self.is_available),
            "is_trending": bool(self.is_trending),
            "is_new_release": bool(self.is_new_release),
            "attribution": self.attribution,
            "license_note": self.license_note,
            "is_favorite": bool(is_favorite),
            "last_synced_at": _iso_utc(self.last_synced_at),
        }


class MusicSyncHistory(db.Model):
    __tablename__ = "music_sync_history"

    id = db.Column(db.Integer, primary_key=True)
    provider_id = db.Column(
        db.Integer,
        db.ForeignKey("music_providers.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    sync_type = db.Column(db.String(40), nullable=False)  # tamil_trending | new_releases | global_trending | refresh
    region_code = db.Column(db.String(8), nullable=False, default="IN")
    status = db.Column(db.String(20), nullable=False, default="success")  # success | partial | failed
    fetched_count = db.Column(db.Integer, default=0, nullable=False)
    inserted_count = db.Column(db.Integer, default=0, nullable=False)
    updated_count = db.Column(db.Integer, default=0, nullable=False)
    error_message = db.Column(db.String(400), nullable=True)
    started_at = db.Column(db.DateTime(timezone=True), default=_utc_now, nullable=False)
    finished_at = db.Column(db.DateTime(timezone=True), nullable=True)

    def to_dict(self):
        return {
            "id": self.id,
            "provider_id": self.provider_id,
            "sync_type": self.sync_type,
            "region_code": self.region_code,
            "status": self.status,
            "fetched_count": self.fetched_count,
            "inserted_count": self.inserted_count,
            "updated_count": self.updated_count,
            "error_message": self.error_message,
            "started_at": _iso_utc(self.started_at),
            "finished_at": _iso_utc(self.finished_at),
        }


class UserFavoriteTrack(db.Model):
    __tablename__ = "user_favorite_tracks"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    track_id = db.Column(
        db.Integer,
        db.ForeignKey("music_track_metadata.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_at = db.Column(db.DateTime(timezone=True), default=_utc_now, nullable=False)

    track = db.relationship("MusicTrackMetadata", foreign_keys=[track_id])

    __table_args__ = (
        db.UniqueConstraint("user_id", "track_id", name="uq_user_favorite_track"),
    )
