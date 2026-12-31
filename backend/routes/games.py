import json
from datetime import datetime, timedelta, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy import case, func

from extensions import db
from models import ConversationMember, User
from models.game_stats import GameAchievement, GameMatch, GameMatchParticipant
from services.game_service import SUPPORTED_GAME_TYPES, get_active_sessions_for_user
from services.presence_service import is_user_online

games_bp = Blueprint("games", __name__, url_prefix="/api/games")


def _active_user_id():
    try:
        uid = int(get_jwt_identity())
    except (TypeError, ValueError):
        return None
    user = db.session.get(User, uid)
    return user.id if user else None


def _compute_leaderboard(game_type=None, period="all", limit=15):
    q = (
        db.session.query(
            GameMatchParticipant.user_id,
            User.full_name,
            User.profile_picture,
            func.count(GameMatchParticipant.id).label("games_played"),
            func.sum(case((GameMatchParticipant.result == "win", 1), else_=0)).label("wins"),
            func.sum(case((GameMatchParticipant.result == "loss", 1), else_=0)).label("losses"),
            func.sum(case((GameMatchParticipant.result == "draw", 1), else_=0)).label("draws"),
            func.coalesce(func.sum(GameMatchParticipant.score), 0).label("total_score"),
        )
        .join(User, User.id == GameMatchParticipant.user_id)
        .join(GameMatch, GameMatch.id == GameMatchParticipant.match_id)
    )

    if game_type and game_type != "all":
        q = q.filter(GameMatch.game_type == game_type)

    now = datetime.now(timezone.utc)
    if period == "daily":
        q = q.filter(GameMatch.finished_at >= now - timedelta(days=1))
    elif period == "weekly":
        q = q.filter(GameMatch.finished_at >= now - timedelta(days=7))

    rows = (
        q.group_by(GameMatchParticipant.user_id, User.full_name, User.profile_picture)
        .order_by(
            func.sum(case((GameMatchParticipant.result == "win", 1), else_=0)).desc(),
            func.coalesce(func.sum(GameMatchParticipant.score), 0).desc(),
            func.count(GameMatchParticipant.id).desc(),
        )
        .limit(limit)
        .all()
    )

    board = []
    for rank, r in enumerate(rows, start=1):
        played = int(r.games_played or 0)
        wins = int(r.wins or 0)
        losses = int(r.losses or 0)
        draws = int(r.draws or 0)
        board.append({
            "rank": rank,
            "user_id": int(r.user_id),
            "full_name": r.full_name,
            "profile_picture": r.profile_picture,
            "games_played": played,
            "wins": wins,
            "losses": losses,
            "draws": draws,
            "total_score": int(r.total_score or 0),
            "win_rate": round((wins / played) * 100, 1) if played > 0 else 0.0,
        })
    return board


@games_bp.route("/leaderboard", methods=["GET"])
@jwt_required()
def get_leaderboard():
    uid = _active_user_id()
    if not uid:
        return jsonify({"success": False, "message": "Authentication required."}), 401
    game_type = str(request.args.get("game_type") or "all").strip().lower()
    period = str(request.args.get("period") or "all").strip().lower()
    if period not in ("all", "weekly", "daily"):
        period = "all"
    return jsonify({
        "success": True,
        "game_type": game_type,
        "period": period,
        "leaderboard": _compute_leaderboard(game_type=game_type, period=period),
    }), 200


@games_bp.route("/history", methods=["GET"])
@jwt_required()
def get_match_history():
    uid = _active_user_id()
    if not uid:
        return jsonify({"success": False, "message": "Authentication required."}), 401
    limit = min(50, max(1, request.args.get("limit", default=20, type=int)))
    rows = (
        db.session.query(GameMatchParticipant, GameMatch)
        .join(GameMatch, GameMatch.id == GameMatchParticipant.match_id)
        .filter(GameMatchParticipant.user_id == uid)
        .order_by(GameMatch.finished_at.desc())
        .limit(limit)
        .all()
    )
    items = []
    for part, match in rows:
        items.append({
            "match_id": match.id,
            "game_id": match.game_id,
            "game_type": match.game_type,
            "mode": match.mode,
            "result": part.result,
            "score": int(part.score or 0),
            "moves_count": int(match.moves_count or 0),
            "duration_seconds": int(match.duration_seconds or 0),
            "finished_at": match.finished_at.isoformat() if match.finished_at else None,
        })
    return jsonify({"success": True, "history": items}), 200


@games_bp.route("/summary", methods=["GET"])
@jwt_required()
def get_games_summary():
    uid = _active_user_id()
    if not uid:
        return jsonify({"success": False, "message": "Authentication required."}), 401

    # User aggregate stats
    parts = GameMatchParticipant.query.filter_by(user_id=uid).all()
    played = len(parts)
    wins = sum(1 for p in parts if p.result == "win")
    losses = sum(1 for p in parts if p.result == "loss")
    draws = sum(1 for p in parts if p.result == "draw")

    # Achievements
    achievements = [
        {
            "key": a.achievement_key,
            "title": a.title,
            "description": a.description,
            "game_type": a.game_type,
            "unlocked_at": a.unlocked_at.isoformat() if a.unlocked_at else None,
        }
        for a in GameAchievement.query.filter_by(user_id=uid)
        .order_by(GameAchievement.unlocked_at.desc())
        .all()
    ]

    # Recent history
    recent_rows = (
        db.session.query(GameMatchParticipant, GameMatch)
        .join(GameMatch, GameMatch.id == GameMatchParticipant.match_id)
        .filter(GameMatchParticipant.user_id == uid)
        .order_by(GameMatch.finished_at.desc())
        .limit(8)
        .all()
    )
    recently_played = [
        {
            "match_id": m.id,
            "game_type": m.game_type,
            "mode": m.mode,
            "result": p.result,
            "score": int(p.score or 0),
            "finished_at": m.finished_at.isoformat() if m.finished_at else None,
        }
        for p, m in recent_rows
    ]

    # Online friends (users sharing a conversation with current user who are online)
    my_conv_ids = [
        row.conversation_id
        for row in ConversationMember.query.filter_by(user_id=uid).all()
    ]
    online_friends = []
    if my_conv_ids:
        peer_ids = {
            row.user_id
            for row in ConversationMember.query.filter(
                ConversationMember.conversation_id.in_(my_conv_ids),
                ConversationMember.user_id != uid,
            ).all()
        }
        if peer_ids:
            peers = User.query.filter(User.id.in_(peer_ids)).limit(40).all()
            for peer in peers:
                if is_user_online(peer.id):
                    online_friends.append({
                        "id": peer.id,
                        "full_name": peer.full_name,
                        "profile_picture": peer.profile_picture,
                    })

    return jsonify({
        "success": True,
        "stats": {
            "games_played": played,
            "wins": wins,
            "losses": losses,
            "draws": draws,
            "win_rate": round((wins / played) * 100, 1) if played > 0 else 0.0,
        },
        "active_rooms": get_active_sessions_for_user(uid),
        "recently_played": recently_played,
        "achievements": achievements,
        "leaderboard": _compute_leaderboard(period="all", limit=10),
        "online_friends": online_friends,
    }), 200


@games_bp.route("/solo-result", methods=["POST"])
@jwt_required()
def record_solo_result():
    """Record a validated single-player completion (e.g. Memory Match)."""
    uid = _active_user_id()
    if not uid:
        return jsonify({"success": False, "message": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    game_type = str(data.get("game_type") or "").strip().lower()
    if game_type not in SUPPORTED_GAME_TYPES:
        return jsonify({"success": False, "message": "Unsupported game type."}), 400

    try:
        moves = max(1, min(500, int(data.get("moves", 0))))
        duration = max(1, min(7200, int(data.get("duration_seconds", 0))))
        score = max(0, min(10000, int(data.get("score", 0))))
    except (TypeError, ValueError):
        return jsonify({"success": False, "message": "Invalid score metrics."}), 400

    difficulty = str(data.get("difficulty") or "medium").lower()[:20]
    if difficulty not in ("easy", "medium", "hard"):
        difficulty = "medium"

    match = GameMatch(
        game_id=f"SOLO-{uid}",
        game_type=game_type,
        mode="single",
        status="finished",
        winner_user_id=uid,
        is_draw=False,
        moves_count=moves,
        duration_seconds=duration,
        metadata_json=json.dumps({"difficulty": difficulty}),
    )
    db.session.add(match)
    db.session.flush()
    db.session.add(
        GameMatchParticipant(
            match_id=match.id,
            user_id=uid,
            result="win",
            score=score,
        )
    )
    db.session.commit()
    return jsonify({"success": True, "match_id": match.id, "score": score}), 201
