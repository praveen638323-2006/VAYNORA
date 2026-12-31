from datetime import datetime, timezone

from extensions import db


class GameMatch(db.Model):
    __tablename__ = "game_matches"

    id = db.Column(db.Integer, primary_key=True)
    game_id = db.Column(db.String(32), nullable=False, index=True)
    game_type = db.Column(db.String(40), nullable=False, index=True)
    mode = db.Column(db.String(20), nullable=False, default="multiplayer")
    status = db.Column(db.String(20), nullable=False, default="finished")
    winner_user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    is_draw = db.Column(db.Boolean, nullable=False, default=False)
    moves_count = db.Column(db.Integer, nullable=False, default=0)
    duration_seconds = db.Column(db.Integer, nullable=False, default=0)
    metadata_json = db.Column(db.Text, nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
        index=True,
    )
    finished_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    participants = db.relationship(
        "GameMatchParticipant",
        back_populates="match",
        cascade="all, delete-orphan",
    )


class GameMatchParticipant(db.Model):
    __tablename__ = "game_match_participants"

    __table_args__ = (
        db.UniqueConstraint("match_id", "user_id", name="uq_game_match_participant"),
        db.Index("ix_game_match_participants_user", "user_id", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    match_id = db.Column(
        db.Integer,
        db.ForeignKey("game_matches.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    result = db.Column(db.String(16), nullable=False)  # win | loss | draw
    score = db.Column(db.Integer, nullable=False, default=0)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    match = db.relationship("GameMatch", back_populates="participants")
    user = db.relationship("User")


class GameAchievement(db.Model):
    __tablename__ = "game_achievements"

    __table_args__ = (
        db.UniqueConstraint("user_id", "achievement_key", name="uq_user_game_achievement"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    achievement_key = db.Column(db.String(64), nullable=False)
    title = db.Column(db.String(80), nullable=False)
    description = db.Column(db.String(200), nullable=False)
    game_type = db.Column(db.String(40), nullable=True)
    unlocked_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
