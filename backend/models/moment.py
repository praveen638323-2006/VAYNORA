"""Phase 5: VAYNORA Moments (Stories & Status) database models."""
from datetime import datetime, timedelta, timezone
import json

from extensions import db

MOMENT_TYPES = frozenset({"text", "image", "video"})
MOMENT_PRIVACY_MODES = frozenset({"contacts", "except", "only"})
MOMENT_PRIVACY_RULES = frozenset({"include", "exclude"})


def _utc_now():
    return datetime.now(timezone.utc)


def _iso_utc(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


class Moment(db.Model):
    __tablename__ = "moments"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    moment_type = db.Column(db.String(16), nullable=False)  # text | image | video
    text_content = db.Column(db.String(700), nullable=True)
    caption = db.Column(db.String(300), nullable=True)
    bg_style = db.Column(db.String(120), nullable=True)
    text_color = db.Column(db.String(32), nullable=True)
    design_json = db.Column(db.Text, nullable=True)
    music_metadata_json = db.Column(db.Text, nullable=True)

    # Encrypted media metadata (NULL for text-only status)
    storage_name = db.Column(db.String(64), unique=True, nullable=True)
    original_filename = db.Column(db.String(200), nullable=True)
    mime_type = db.Column(db.String(100), nullable=True)
    file_size = db.Column(db.Integer, nullable=True)
    duration_seconds = db.Column(db.Float, nullable=True)
    is_encrypted = db.Column(db.Boolean, default=True, server_default=db.text("true"), nullable=False)

    # Privacy controls
    privacy_mode = db.Column(
        db.String(16),
        default="contacts",
        server_default="contacts",
        nullable=False,
    )

    # Lifecycle timestamps (UTC)
    created_at = db.Column(db.DateTime(timezone=True), default=_utc_now, nullable=False)
    expires_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: _utc_now() + timedelta(hours=24),
        nullable=False,
        index=True,
    )
    is_deleted = db.Column(db.Boolean, default=False, server_default=db.text("false"), nullable=False)
    deleted_at = db.Column(db.DateTime(timezone=True), nullable=True)

    owner = db.relationship("User", foreign_keys=[user_id])
    views = db.relationship(
        "MomentView",
        back_populates="moment",
        cascade="all, delete-orphan",
        lazy="dynamic",
    )
    reactions = db.relationship(
        "MomentReaction",
        back_populates="moment",
        cascade="all, delete-orphan",
        lazy="dynamic",
    )
    privacy_entries = db.relationship(
        "MomentPrivacy",
        back_populates="moment",
        cascade="all, delete-orphan",
        lazy="dynamic",
    )

    __table_args__ = (
        db.Index("ix_moments_user_expires", "user_id", "expires_at"),
    )

    def is_expired(self, now=None):
        ref = now or _utc_now()
        exp = self.expires_at
        if exp is None:
            return True
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        return exp <= ref

    def to_dict(self, include_owner_stats=False, viewer_has_viewed=False, my_reaction=None):
        now = _utc_now()
        exp = self.expires_at
        if exp is not None and exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        remaining_seconds = max(0, int((exp - now).total_seconds())) if exp else 0

        design_data = None
        if self.design_json:
            try:
                design_data = json.loads(self.design_json)
            except (TypeError, ValueError):
                design_data = None
        music_data = None
        if self.music_metadata_json:
            try:
                music_data = json.loads(self.music_metadata_json)
            except (TypeError, ValueError):
                music_data = None

        data = {
            "id": self.id,
            "user_id": self.user_id,
            "moment_type": self.moment_type,
            "text_content": self.text_content,
            "caption": self.caption,
            "bg_style": self.bg_style,
            "text_color": self.text_color,
            "design": design_data,
            "music_metadata": music_data,
            "has_media": bool(self.storage_name),
            "media_url": f"/api/moments/{self.id}/media" if self.storage_name else None,
            "original_filename": self.original_filename,
            "mime_type": self.mime_type,
            "file_size": self.file_size,
            "duration_seconds": self.duration_seconds,
            "is_encrypted": bool(self.is_encrypted),
            "privacy_mode": self.privacy_mode,
            "created_at": _iso_utc(self.created_at),
            "expires_at": _iso_utc(self.expires_at),
            "remaining_seconds": remaining_seconds,
            "viewed_by_me": bool(viewer_has_viewed),
            "my_reaction": my_reaction,
        }
        if self.owner is not None:
            data["owner"] = {
                "id": self.owner.id,
                "full_name": self.owner.full_name,
                "profile_picture": self.owner.profile_picture,
            }
        if include_owner_stats:
            data["view_count"] = self.views.count()
            data["reaction_count"] = self.reactions.count()
        return data


class MomentView(db.Model):
    __tablename__ = "moment_views"

    id = db.Column(db.Integer, primary_key=True)
    moment_id = db.Column(
        db.Integer,
        db.ForeignKey("moments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    viewer_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    viewed_at = db.Column(db.DateTime(timezone=True), default=_utc_now, nullable=False)

    moment = db.relationship("Moment", back_populates="views")
    viewer = db.relationship("User", foreign_keys=[viewer_id])

    __table_args__ = (
        db.UniqueConstraint("moment_id", "viewer_id", name="uq_moment_views_moment_viewer"),
    )


class MomentReaction(db.Model):
    __tablename__ = "moment_reactions"

    id = db.Column(db.Integer, primary_key=True)
    moment_id = db.Column(
        db.Integer,
        db.ForeignKey("moments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    emoji = db.Column(db.String(32), nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=_utc_now, nullable=False)
    updated_at = db.Column(db.DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False)

    moment = db.relationship("Moment", back_populates="reactions")
    user = db.relationship("User", foreign_keys=[user_id])

    __table_args__ = (
        db.UniqueConstraint("moment_id", "user_id", name="uq_moment_reactions_moment_user"),
    )


class MomentPrivacy(db.Model):
    __tablename__ = "moment_privacy"

    id = db.Column(db.Integer, primary_key=True)
    moment_id = db.Column(
        db.Integer,
        db.ForeignKey("moments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    target_user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    rule = db.Column(db.String(16), nullable=False)  # include | exclude

    moment = db.relationship("Moment", back_populates="privacy_entries")
    target_user = db.relationship("User", foreign_keys=[target_user_id])

    __table_args__ = (
        db.UniqueConstraint("moment_id", "target_user_id", "rule", name="uq_moment_privacy_entry"),
    )
