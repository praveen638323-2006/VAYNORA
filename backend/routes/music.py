"""Global Music Library REST API (authorized metadata & preview references only)."""
from datetime import datetime, timezone
import threading
import time

from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy import or_
from sqlalchemy.orm import selectinload

from extensions import db
from models import MusicSyncHistory, MusicTrackMetadata, User, UserFavoriteTrack
from services.music_service import (
    GLOBAL_CATEGORIES,
    LEGACY_CATEGORY_ALIASES,
    PROVIDER_LICENSING_EVALUATION,
    SUPPORTED_LANGUAGES,
    TAMIL_CATEGORIES,
    TAMIL_DECADE_RANGES,
    _ALL_MAIN_SLUGS,
    deduplicate_tracks,
    detect_search_intent,
    extract_movie_name,
    extract_release_year,
    fetch_verified_tamil_category_pool,
    fetch_verified_tamil_year_pool,
    is_verified_tamil,
    normalize_search_text,
    score_track_relevance,
    search_itunes_tracks,
)
from services.music_sync_service import (
    get_or_create_itunes_provider,
    get_tamil_year_sync_status,
    sync_music_catalog,
    sync_tamil_archive_year,
    upsert_provider_tracks,
)
from services.tmdb_service import is_tmdb_configured, search_person_movies

music_bp = Blueprint("music", __name__, url_prefix="/api/music")

# Short TTL in-memory cache of recently fetched upstream query keys (avoids hitting iTunes repeatedly)
_QUERY_CACHE_LOCK = threading.Lock()
_RECENT_PROVIDER_QUERIES = {}  # key -> timestamp
_PROVIDER_RESULT_IDS = {}  # key -> list[str] ordered provider_track_id returned by upstream
_QUERY_CACHE_TTL_SECONDS = 300.0


def _should_fetch_provider(cache_key, force=False):
    if force:
        return True
    now = time.monotonic()
    with _QUERY_CACHE_LOCK:
        ts = _RECENT_PROVIDER_QUERIES.get(cache_key)
        if ts is not None and (now - ts) < _QUERY_CACHE_TTL_SECONDS:
            return False
        # Bound cache memory
        if len(_RECENT_PROVIDER_QUERIES) > 500:
            cutoff = now - _QUERY_CACHE_TTL_SECONDS
            stale = [k for k, v in _RECENT_PROVIDER_QUERIES.items() if v < cutoff]
            for k in stale:
                _RECENT_PROVIDER_QUERIES.pop(k, None)
                _PROVIDER_RESULT_IDS.pop(k, None)
        _RECENT_PROVIDER_QUERIES[cache_key] = now
        return True


def _store_provider_result_ids(cache_key, track_ids):
    with _QUERY_CACHE_LOCK:
        _PROVIDER_RESULT_IDS[cache_key] = list(track_ids)


def _get_provider_result_ids(cache_key):
    with _QUERY_CACHE_LOCK:
        return list(_PROVIDER_RESULT_IDS.get(cache_key) or [])


def _get_active_user():
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (jsonify({"success": False, "message": "Invalid authentication token."}), 401)
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (jsonify({"success": False, "message": "Account unavailable or inactive."}), 403)
    return user, None


def _favorite_track_ids(user_id):
    return {
        int(row.track_id)
        for row in UserFavoriteTrack.query.filter_by(user_id=int(user_id)).all()
    }


def _serialize_track(track, is_favorite=False, relevance_score=None, match_source=None):
    """Serialize track metadata honestly — never fabricate unavailable credits."""
    data = track.to_dict(is_favorite=is_favorite)
    data["movie_name"] = extract_movie_name(track.title, track.album)
    data["release_year"] = extract_release_year(track.release_date)
    data["is_verified_tamil"] = is_verified_tamil(track.genre, track.title, track.album)
    if relevance_score is not None:
        data["relevance_score"] = relevance_score
    if match_source is not None:
        data["match_source"] = match_source
    # Honest null markers for credits not provided by Apple iTunes Search API
    data["composer"] = None
    data["actor"] = None
    data["actress"] = None
    data["lyricist"] = None
    data["label"] = None
    return data


@music_bp.route("/config", methods=["GET"])
@jwt_required()
def music_config():
    _user, err = _get_active_user()
    if err:
        return err
    return jsonify({
        "success": True,
        "enabled": bool(current_app.config.get("MUSIC_LIBRARY_ENABLED", True)),
        "default_region": current_app.config.get("MUSIC_DEFAULT_REGION", "IN"),
        "embed_license_confirmed": bool(current_app.config.get("MUSIC_EMBED_LICENSE_CONFIRMED", False)),
        "tmdb_configured": is_tmdb_configured(current_app.config),
        "licensing": PROVIDER_LICENSING_EVALUATION,
        "languages": list(SUPPORTED_LANGUAGES),
        "tamil_categories": list(TAMIL_CATEGORIES),
        "global_categories": list(GLOBAL_CATEGORIES),
    })


@music_bp.route("/search", methods=["GET"])
@jwt_required()
def search_music():
    user, err = _get_active_user()
    if err:
        return err
    if not current_app.config.get("MUSIC_LIBRARY_ENABLED", True):
        return jsonify({"success": False, "message": "Music library is currently disabled."}), 503

    q = (request.args.get("q") or "").strip()
    search_type = (request.args.get("search_type") or "auto").strip().lower()
    exact = request.args.get("exact", "false").lower() == "true"
    language = (request.args.get("language") or "").strip().lower()
    category = (request.args.get("category") or "").strip().lower()
    genre = (request.args.get("genre") or "").strip().lower()
    mood = (request.args.get("mood") or "").strip().lower()
    region = (request.args.get("region") or current_app.config.get("MUSIC_DEFAULT_REGION", "IN")).strip().upper()[:2]
    live = request.args.get("live", "true").lower() != "false"
    try:
        limit = max(1, min(int(request.args.get("limit", "25")), 200))
        offset = max(0, int(request.args.get("offset", "0")))
    except ValueError:
        limit, offset = 25, 0
    fav_ids = _favorite_track_ids(user.id)

    # Auto-detect 4-digit release year query (1990-2026)
    detected_year = None
    if search_type == "year" or (search_type == "auto" and detect_search_intent(q) == "year"):
        try:
            y_val = int(q)
            if 1990 <= y_val <= 2026:
                detected_year = y_val
        except ValueError:
            detected_year = None

    # Guard against short ambiguous queries
    if q and len(q) < 2 and detected_year is None:
        return jsonify({
            "success": True,
            "provider_error": None,
            "total": 0,
            "has_more": False,
            "tracks": [],
            "message": "Enter at least 2 characters to search.",
        })

    # Live fetch with short TTL cache; store ordered provider_track_ids so multi-field
    # iTunes matches (movie, actor, actress, composer) are NEVER discarded by local SQL ilike.
    refresh = request.args.get("refresh", "false").lower() == "true"
    provider_error = None
    provider_attr = None
    if detected_year is not None:
        provider_query = f"tamil movie songs {detected_year}" if language == "tamil" else f"hits {detected_year}"
    elif search_type in {"actor", "actress"}:
        provider_query = f"{q} tamil" if language == "tamil" else q
    elif search_type == "movie":
        provider_query = f"{q} tamil" if language == "tamil" else f"{q} soundtrack"
    elif search_type == "composer":
        provider_query = f"{q} tamil" if language == "tamil" else q
    elif search_type in {"artist", "singer"}:
        provider_query = f"{q} tamil" if language == "tamil" else q
    elif search_type == "album":
        provider_query = f"{q} tamil" if language == "tamil" else q
        provider_attr = "albumTerm"
    elif search_type == "song":
        provider_query = f"{q} tamil" if language == "tamil" else q
    elif search_type == "genre":
        provider_query = f"{q} tamil" if language == "tamil" else q
        provider_attr = "genreIndex"
    else:
        provider_query = q if (not language or language in {"all", "global", "other"} or language in q.lower()) else f"{q} {language}"

    cache_key = f"search|{region}|{search_type}|{provider_attr or 'all'}|{provider_query.lower()}"
    if live and q and offset == 0:
        if _should_fetch_provider(cache_key, force=refresh):
            try:
                fetched = search_itunes_tracks(
                    query=provider_query,
                    country=region,
                    limit=200,
                    offset=0,
                    language=language if language and language not in {"all", "global"} else "unknown",
                    category=category or None,
                    mood=mood or None,
                    attribute=provider_attr,
                )
                # For composer searches in global/Tamil mode, also query composerTerm when primary query is thin
                if search_type == "composer" and len(fetched) < 20:
                    try:
                        extra = search_itunes_tracks(
                            query=q,
                            country=region,
                            limit=200,
                            offset=0,
                            language=language if language and language not in {"all", "global"} else "unknown",
                            category=category or None,
                            mood=mood or None,
                            attribute="composerTerm",
                        )
                        fetched, _ = deduplicate_tracks(fetched + extra)
                    except RuntimeError:
                        pass
                # For movie searches, also try pure movie soundtrack query if few results
                if search_type == "movie" and len(fetched) < 10 and language == "tamil":
                    try:
                        extra = search_itunes_tracks(
                            query=f"{q} soundtrack",
                            country=region,
                            limit=100,
                            offset=0,
                            language="unknown",
                        )
                        fetched, _ = deduplicate_tracks(fetched + extra)
                    except RuntimeError:
                        pass
                if fetched:
                    provider = get_or_create_itunes_provider()
                    upsert_provider_tracks(provider, fetched)
                    _store_provider_result_ids(cache_key, [t["provider_track_id"] for t in fetched])
                else:
                    _store_provider_result_ids(cache_key, [])
            except RuntimeError as exc:
                provider_error = str(exc)

    provider_ids = _get_provider_result_ids(cache_key) if q else []
    provider_rank_map = {str(tid): idx for idx, tid in enumerate(provider_ids)}

    # Query verified metadata from cache with eager-loaded provider (zero N+1 queries)
    db_query = MusicTrackMetadata.query.options(selectinload(MusicTrackMetadata.provider)).filter(
        MusicTrackMetadata.is_available.is_(True)
    )
    if detected_year is not None:
        db_query = db_query.filter(MusicTrackMetadata.release_date.ilike(f"{detected_year}%"))
    elif q:
        norm_q = normalize_search_text(q)
        # Build token-tolerant LIKE patterns so "A.R. Rahman" matches "A. R. Rahman" and "Ilaiyaraaja" matches "Ilayaraja"
        like_patterns = {f"%{q}%"}
        if norm_q:
            tokens = [tok for tok in norm_q.split() if len(tok) >= 2]
            if len(tokens) > 1:
                like_patterns.add("%" + "%".join(tokens) + "%")
            if "ilaiyaraaja" in norm_q:
                like_patterns.add("%ilayaraja%")
                like_patterns.add("%ilaiyaraja%")
            if "a r rahman" in norm_q:
                like_patterns.add("%rahman%")

        clauses = []
        for pat in like_patterns:
            if search_type == "song":
                clauses.append(MusicTrackMetadata.title.ilike(pat))
            elif search_type in {"artist", "singer", "composer"}:
                clauses.append(MusicTrackMetadata.artist.ilike(pat))
            elif search_type in {"movie", "album"}:
                clauses.append(MusicTrackMetadata.album.ilike(pat))
                clauses.append(MusicTrackMetadata.title.ilike(pat))
            elif search_type == "genre":
                clauses.append(MusicTrackMetadata.genre.ilike(pat))
            else:
                clauses.append(MusicTrackMetadata.title.ilike(pat))
                clauses.append(MusicTrackMetadata.artist.ilike(pat))
                clauses.append(MusicTrackMetadata.album.ilike(pat))
                clauses.append(MusicTrackMetadata.genre.ilike(pat))

        # UNION with live provider-returned tracks (never discard movie/actor/actress/composer hits!)
        if provider_ids and not exact:
            clauses.append(MusicTrackMetadata.provider_track_id.in_(provider_ids))

        db_query = db_query.filter(or_(*clauses))

    if language and language not in {"all", "global"}:
        db_query_lang = db_query.filter(MusicTrackMetadata.language == language)
    else:
        db_query_lang = db_query
    if category:
        db_query_lang = db_query_lang.filter(MusicTrackMetadata.category == category)
    if genre:
        db_query_lang = db_query_lang.filter(MusicTrackMetadata.genre.ilike(f"%{genre}%"))
    if mood:
        db_query_lang = db_query_lang.filter(MusicTrackMetadata.mood.ilike(f"%{mood}%"))

    candidates = db_query_lang.all()

    # Count how many provider-matched or text-matched tracks exist outside Tamil Strict (honest feedback)
    excluded_non_tamil_count = 0
    if language == "tamil":
        verified_candidates = [
            t for t in candidates if is_verified_tamil(t.genre, t.title, t.album)
        ]
        if provider_ids and q:
            total_provider_in_db = (
                MusicTrackMetadata.query.filter(
                    MusicTrackMetadata.is_available.is_(True),
                    MusicTrackMetadata.provider_track_id.in_(provider_ids),
                ).count()
            )
            verified_provider_in_db = sum(
                1 for t in verified_candidates if str(t.provider_track_id) in provider_rank_map
            )
            excluded_non_tamil_count = max(0, total_provider_in_db - verified_provider_in_db)
        candidates = verified_candidates

    candidates, dups_removed = deduplicate_tracks(candidates)

    # Strict relationship filtering when drilling down from Browse (exact=true)
    if exact and q and detected_year is None:
        q_low = q.lower()
        if search_type == "movie":
            candidates = [
                t for t in candidates
                if (extract_movie_name(t.title, t.album) or "").strip().lower() == q_low
            ]
        elif search_type == "album":
            candidates = [
                t for t in candidates
                if (t.album or "").strip().lower() == q_low
            ]
        elif search_type in {"artist", "singer"}:
            def _has_artist(artist_str):
                parts = [p.strip().lower() for p in (artist_str or "").replace(" & ", ",").split(",") if p.strip()]
                return q_low in parts
            candidates = [t for t in candidates if _has_artist(t.artist)]
        elif search_type == "genre":
            candidates = [
                t for t in candidates
                if (t.genre or "").strip().lower() == q_low
            ]

    # Relevance ranking when text query is provided (skip text filter for pure year query)
    score_map = {}
    match_source_map = {}
    if q and detected_year is None:
        if exact:
            ordered = sorted(candidates, key=lambda t: (t.release_date or "", t.is_trending, t.title or ""), reverse=True)
            for t in ordered:
                score_map[t.id] = 100
                match_source_map[t.id] = "exact"
        else:
            scored = []
            for t in candidates:
                is_prov = str(t.provider_track_id) in provider_rank_map
                prov_rank = provider_rank_map.get(str(t.provider_track_id))
                s = score_track_relevance(
                    t.title,
                    t.artist,
                    t.album,
                    q,
                    genre=t.genre or "",
                    is_provider_match=is_prov,
                    provider_rank=prov_rank,
                )
                if s > 0:
                    scored.append((s, t))
                    score_map[t.id] = s
                    if s >= 80:
                        match_source_map[t.id] = "exact"
                    elif s >= 20:
                        match_source_map[t.id] = "metadata"
                    else:
                        match_source_map[t.id] = "provider_related"
            scored.sort(
                key=lambda pair: (
                    pair[0],
                    pair[1].is_trending,
                    -(provider_rank_map.get(str(pair[1].provider_track_id), 9999)),
                    pair[1].last_synced_at,
                ),
                reverse=True,
            )
            ordered = [t for _s, t in scored]
    else:
        ordered = sorted(candidates, key=lambda t: (t.release_date or "", t.is_trending, t.last_synced_at), reverse=True)
        for t in ordered:
            match_source_map[t.id] = "year" if detected_year is not None else "catalog"

    notice_parts = []
    if search_type in {"actor", "actress"}:
        if not is_tmdb_configured(current_app.config):
            notice_parts.append(
                f"Showing Apple iTunes search results related to \"{q}\" (verified {search_type} filmography lookup requires TMDB_API_KEY in backend/.env; no cast credits are fabricated)."
            )
        elif q:
            try:
                tmdb_lang = "ta" if language == "tamil" else "all"
                person_movies = search_person_movies(q, current_app.config.get("TMDB_API_KEY"), language=tmdb_lang, limit=25)
                movie_titles_low = {m["title"].lower() for m in person_movies}
                if movie_titles_low:
                    matched_by_movie = [
                        t for t in MusicTrackMetadata.query.options(selectinload(MusicTrackMetadata.provider)).filter(
                            MusicTrackMetadata.is_available.is_(True),
                            *([MusicTrackMetadata.language == "tamil"] if language == "tamil" else []),
                        ).all()
                        if (extract_movie_name(t.title, t.album) or "").lower() in movie_titles_low
                    ]
                    if language == "tamil":
                        matched_by_movie = [t for t in matched_by_movie if is_verified_tamil(t.genre, t.title, t.album)]
                    matched_by_movie, dups_removed = deduplicate_tracks(matched_by_movie)
                    ordered = sorted(matched_by_movie, key=lambda t: (t.release_date or "", t.title or ""), reverse=True)
                    notice_parts.append(f"Verified {search_type} filmography via TMDB ({len(person_movies)} movies).")
            except RuntimeError as exc:
                notice_parts.append(str(exc))
    elif search_type == "lyricist":
        notice_parts.append(
            "Apple iTunes Search API does not expose separate lyricist credit fields. Showing provider-returned matches only without inventing credits."
        )
    elif search_type == "composer":
        notice_parts.append(
            "Composer matches use Apple iTunes composerTerm & artist metadata (separate lyricist/cast fields are not provided by iTunes)."
        )

    if language == "tamil" and excluded_non_tamil_count > 0:
        notice_parts.append(
            f"{excluded_non_tamil_count} provider match(es) were excluded by Tamil Strict because their iTunes genre is not tagged \"Tamil\" (e.g. \"Soundtrack\"/\"Bollywood\"). Switch to Global (All) to view them."
        )

    metadata_notice = " ".join(notice_parts) if notice_parts else None

    total = len(ordered)
    page = ordered[offset:offset + limit]
    return jsonify({
        "success": True,
        "provider_error": provider_error,
        "metadata_notice": metadata_notice,
        "excluded_non_tamil_count": excluded_non_tamil_count,
        "search_type": "year" if detected_year is not None else search_type,
        "embed_license_confirmed": bool(current_app.config.get("MUSIC_EMBED_LICENSE_CONFIRMED", False)),
        "total": total,
        "offset": offset,
        "limit": limit,
        "has_more": (offset + len(page)) < total,
        "duplicates_removed": dups_removed,
        "tracks": [
            _serialize_track(
                t,
                is_favorite=(t.id in fav_ids),
                relevance_score=score_map.get(t.id),
                match_source=match_source_map.get(t.id),
            )
            for t in page
        ],
    })


@music_bp.route("/suggestions", methods=["GET"])
@jwt_required()
def music_suggestions():
    _user, err = _get_active_user()
    if err:
        return err
    q = (request.args.get("q") or "").strip()
    language = (request.args.get("language") or "all").strip().lower()
    if len(q) < 2:
        return jsonify({"success": True, "suggestions": []})

    like = f"%{q}%"
    db_q = MusicTrackMetadata.query.filter(
        MusicTrackMetadata.is_available.is_(True),
        or_(
            MusicTrackMetadata.title.ilike(like),
            MusicTrackMetadata.artist.ilike(like),
            MusicTrackMetadata.album.ilike(like),
        ),
    )
    if language and language not in {"all", "global"}:
        db_q = db_q.filter(MusicTrackMetadata.language == language)
    rows = db_q.limit(40).all()
    if language == "tamil":
        rows = [t for t in rows if is_verified_tamil(t.genre, t.title, t.album)]

    seen = set()
    suggestions = []
    q_low = q.lower()
    for t in rows:
        movie = extract_movie_name(t.title, t.album)
        for val in (t.title, t.artist, movie):
            if val and q_low in val.lower() and val.lower() not in seen:
                seen.add(val.lower())
                suggestions.append(val)
                if len(suggestions) >= 8:
                    return jsonify({"success": True, "suggestions": suggestions})
    return jsonify({"success": True, "suggestions": suggestions})


@music_bp.route("/tamil", methods=["GET"])
@jwt_required()
def tamil_music():
    user, err = _get_active_user()
    if err:
        return err
    category = (request.args.get("category") or "trending").strip().lower()
    live = request.args.get("live", "true").lower() != "false"
    refresh = request.args.get("refresh", "false").lower() == "true"
    region = (request.args.get("region") or current_app.config.get("MUSIC_DEFAULT_REGION", "IN")).strip().upper()[:2]
    try:
        limit = max(1, min(int(request.args.get("limit", "25")), 100))
        offset = max(0, int(request.args.get("offset", "0")))
    except ValueError:
        limit, offset = 25, 0
    fav_ids = _favorite_track_ids(user.id)

    base_q = MusicTrackMetadata.query.options(selectinload(MusicTrackMetadata.provider)).filter(
        MusicTrackMetadata.is_available.is_(True),
        MusicTrackMetadata.language == "tamil",
    )
    if category == "mixed":
        # All remaining verified Tamil songs not forced into the 8 main categories
        cat_rows = base_q.filter(
            or_(
                MusicTrackMetadata.category.is_(None),
                ~MusicTrackMetadata.category.in_(list(_ALL_MAIN_SLUGS)),
            )
        ).order_by(MusicTrackMetadata.last_synced_at.desc()).all()
    elif category and category != "all":
        match_slugs = list(LEGACY_CATEGORY_ALIASES.get(category, (category,)))
        if category in {"trending", "trending_tamil"}:
            cat_rows = base_q.filter(
                or_(
                    MusicTrackMetadata.category.in_(match_slugs),
                    MusicTrackMetadata.is_trending.is_(True),
                )
            ).order_by(MusicTrackMetadata.last_synced_at.desc()).all()
        elif category in {"latest", "latest_tamil"}:
            cat_rows = base_q.filter(
                or_(
                    MusicTrackMetadata.category.in_(match_slugs),
                    MusicTrackMetadata.is_new_release.is_(True),
                )
            ).order_by(MusicTrackMetadata.release_date.desc(), MusicTrackMetadata.last_synced_at.desc()).all()
        else:
            cat_rows = base_q.filter(MusicTrackMetadata.category.in_(match_slugs)).order_by(MusicTrackMetadata.last_synced_at.desc()).all()
    else:
        cat_rows = base_q.order_by(MusicTrackMetadata.is_trending.desc(), MusicTrackMetadata.last_synced_at.desc()).all()

    verified_rows = [t for t in cat_rows if is_verified_tamil(t.genre, t.title, t.album)]
    unique_rows, dups_removed = deduplicate_tracks(verified_rows)

    # Multi-query live fetch for the 8 main categories when cache is thin or refresh=true
    provider_error = None
    if live and category not in {"all", "mixed"} and (refresh or (offset == 0 and len(unique_rows) < 25)):
        try:
            fetched_pool, pool_errors = fetch_verified_tamil_category_pool(
                category_id=category,
                region=region,
                target_count=None,
                fetcher=search_itunes_tracks,
            )
            if fetched_pool:
                provider = get_or_create_itunes_provider()
                upsert_provider_tracks(provider, fetched_pool)
                refreshed = (
                    MusicTrackMetadata.query.filter(
                        MusicTrackMetadata.is_available.is_(True),
                        MusicTrackMetadata.language == "tamil",
                        MusicTrackMetadata.category == category,
                    )
                    .order_by(MusicTrackMetadata.last_synced_at.desc())
                    .all()
                )
                # Combine refreshed category rows + newly fetched pool IDs that belonged to an earlier category
                fetched_tids = [t["provider_track_id"] for t in fetched_pool]
                by_tid = (
                    MusicTrackMetadata.query.filter(
                        MusicTrackMetadata.provider_id == provider.id,
                        MusicTrackMetadata.provider_track_id.in_(fetched_tids),
                    )
                    .all()
                )
                combined = [t for t in (refreshed + by_tid) if is_verified_tamil(t.genre, t.title, t.album)]
                unique_rows, dups_removed = deduplicate_tracks(combined)
            if pool_errors and not fetched_pool:
                provider_error = pool_errors[0]
        except Exception as exc:
            provider_error = str(exc)

    total = len(unique_rows)
    page = unique_rows[offset:offset + limit]
    return jsonify({
        "success": True,
        "category": category,
        "categories": list(TAMIL_CATEGORIES),
        "provider_error": provider_error,
        "total": total,
        "offset": offset,
        "limit": limit,
        "has_more": (offset + len(page)) < total,
        "duplicates_removed": dups_removed,
        "tracks": [_serialize_track(t, is_favorite=(t.id in fav_ids)) for t in page],
    })


@music_bp.route("/trending", methods=["GET"])
@jwt_required()
def trending_music():
    user, err = _get_active_user()
    if err:
        return err
    language = (request.args.get("language") or "").strip().lower()
    live = request.args.get("live", "true").lower() != "false"
    region = (request.args.get("region") or current_app.config.get("MUSIC_DEFAULT_REGION", "IN")).strip().upper()[:2]
    try:
        limit = max(1, min(int(request.args.get("limit", "25")), 100))
        offset = max(0, int(request.args.get("offset", "0")))
    except ValueError:
        limit, offset = 25, 0
    fav_ids = _favorite_track_ids(user.id)

    q = MusicTrackMetadata.query.options(selectinload(MusicTrackMetadata.provider)).filter(
        MusicTrackMetadata.is_available.is_(True),
        MusicTrackMetadata.is_trending.is_(True),
    )
    if language and language not in {"all", "global"}:
        q = q.filter(MusicTrackMetadata.language == language)
    rows = q.order_by(MusicTrackMetadata.last_synced_at.desc()).all()
    if language == "tamil":
        rows = [t for t in rows if is_verified_tamil(t.genre, t.title, t.album)]
    unique_rows, dups_removed = deduplicate_tracks(rows)

    provider_error = None
    if len(unique_rows) < 25 and live:
        lang_term = (
            f"trending {language} hits"
            if language and language not in {"all", "global", "other"}
            else "trending india top hits"
        )
        try:
            fetched = search_itunes_tracks(
                query=lang_term,
                country=region,
                limit=200,
                language=language if language and language not in {"all", "global"} else "unknown",
                category="trending_worldwide",
                is_trending=True,
            )
            if fetched:
                provider = get_or_create_itunes_provider()
                upsert_provider_tracks(provider, fetched)
                tids = [t["provider_track_id"] for t in fetched]
                fresh = (
                    MusicTrackMetadata.query.filter(
                        MusicTrackMetadata.provider_id == provider.id,
                        MusicTrackMetadata.provider_track_id.in_(tids),
                    )
                    .all()
                )
                if language == "tamil":
                    fresh = [t for t in fresh if is_verified_tamil(t.genre, t.title, t.album)]
                unique_rows, dups_removed = deduplicate_tracks(unique_rows + fresh)
        except RuntimeError as exc:
            provider_error = str(exc)

    total = len(unique_rows)
    page = unique_rows[offset:offset + limit]
    return jsonify({
        "success": True,
        "provider_error": provider_error,
        "total": total,
        "offset": offset,
        "limit": limit,
        "has_more": (offset + len(page)) < total,
        "duplicates_removed": dups_removed,
        "tracks": [_serialize_track(t, is_favorite=(t.id in fav_ids)) for t in page],
    })


@music_bp.route("/favorites", methods=["GET"])
@jwt_required()
def list_favorites():
    user, err = _get_active_user()
    if err:
        return err
    rows = (
        UserFavoriteTrack.query.filter_by(user_id=user.id)
        .order_by(UserFavoriteTrack.created_at.desc())
        .all()
    )
    tracks = [r.track.to_dict(is_favorite=True) for r in rows if r.track and r.track.is_available]
    return jsonify({"success": True, "tracks": tracks})


@music_bp.route("/favorites/<int:track_id>", methods=["POST"])
@jwt_required()
def add_favorite(track_id):
    user, err = _get_active_user()
    if err:
        return err
    track = db.session.get(MusicTrackMetadata, track_id)
    if not track:
        return jsonify({"success": False, "message": "Track not found."}), 404
    existing = UserFavoriteTrack.query.filter_by(user_id=user.id, track_id=track.id).first()
    if not existing:
        db.session.add(UserFavoriteTrack(user_id=user.id, track_id=track.id))
        db.session.commit()
    return jsonify({"success": True, "is_favorite": True, "track_id": track.id})


@music_bp.route("/favorites/<int:track_id>", methods=["DELETE"])
@jwt_required()
def remove_favorite(track_id):
    user, err = _get_active_user()
    if err:
        return err
    existing = UserFavoriteTrack.query.filter_by(user_id=user.id, track_id=track_id).first()
    if existing:
        db.session.delete(existing)
        db.session.commit()
    return jsonify({"success": True, "is_favorite": False, "track_id": track_id})


@music_bp.route("/archive", methods=["GET"])
@jwt_required()
def tamil_cinema_archive():
    """
    Year-wise Tamil Cinema Archive (1990-2026).
    Strictly filters verified Tamil tracks whose verified provider release_date
    year falls within the requested year or decade range.
    """
    user, err = _get_active_user()
    if err:
        return err

    raw_year = request.args.get("year")
    decade = (request.args.get("decade") or "1990-1999").strip()
    live = request.args.get("live", "true").lower() != "false"
    refresh = request.args.get("refresh", "false").lower() == "true"
    region = (request.args.get("region") or current_app.config.get("MUSIC_DEFAULT_REGION", "IN")).strip().upper()[:2]
    try:
        limit = max(1, min(int(request.args.get("limit", "25")), 200))
        offset = max(0, int(request.args.get("offset", "0")))
    except ValueError:
        limit, offset = 25, 0

    if raw_year not in (None, ""):
        try:
            y = int(raw_year)
        except ValueError:
            return jsonify({"success": False, "message": "Invalid year parameter."}), 400
        if not (1990 <= y <= 2026):
            return jsonify({"success": False, "message": "Year must be between 1990 and 2026."}), 400
        year_start, year_end = y, y
    else:
        decade_meta = next((d for d in TAMIL_DECADE_RANGES if d["id"] == decade), None)
        if not decade_meta:
            return jsonify({"success": False, "message": "Invalid decade range."}), 400
        year_start, year_end = decade_meta["start"], decade_meta["end"]

    fav_ids = _favorite_track_ids(user.id)

    def _query_verified_year_rows():
        rows = (
            MusicTrackMetadata.query.options(selectinload(MusicTrackMetadata.provider))
            .filter(
                MusicTrackMetadata.is_available.is_(True),
                MusicTrackMetadata.language == "tamil",
                MusicTrackMetadata.release_date.isnot(None),
            )
            .all()
        )
        matched = []
        for t in rows:
            if not is_verified_tamil(t.genre, t.title, t.album):
                continue
            ry = extract_release_year(t.release_date)
            if ry is not None and year_start <= ry <= year_end:
                matched.append(t)
        matched.sort(key=lambda t: (t.release_date or "", t.title or ""), reverse=True)
        return deduplicate_tracks(matched)

    unique_rows, dups_removed = _query_verified_year_rows()

    provider_error = None
    if live and (refresh or (offset == 0 and len(unique_rows) < 10)):
        try:
            pool, pool_errors = fetch_verified_tamil_year_pool(
                year_start=year_start,
                year_end=year_end,
                region=region,
                fetcher=search_itunes_tracks,
            )
            if pool:
                provider = get_or_create_itunes_provider()
                upsert_provider_tracks(provider, pool)
                unique_rows, dups_removed = _query_verified_year_rows()
            if pool_errors and not pool:
                provider_error = pool_errors[0]
        except Exception as exc:
            provider_error = str(exc)

    total = len(unique_rows)
    page = unique_rows[offset:offset + limit]
    return jsonify({
        "success": True,
        "year_start": year_start,
        "year_end": year_end,
        "decades": [{"id": d["id"], "label": d["label"], "start": d["start"], "end": d["end"]} for d in TAMIL_DECADE_RANGES],
        "provider_error": provider_error,
        "total": total,
        "offset": offset,
        "limit": limit,
        "has_more": (offset + len(page)) < total,
        "duplicates_removed": dups_removed,
        "tracks": [_serialize_track(t, is_favorite=(t.id in fav_ids)) for t in page],
    })


@music_bp.route("/browse", methods=["GET"])
@jwt_required()
def browse_music_dimension():
    """
    Dynamic Search Type Browser returning real deduplicated items for:
    artist, composer, movie, album, year (all 37 years 1990-2026), genre.
    Honestly reports actor/actress credits unavailable from Apple iTunes.
    """
    _user, err = _get_active_user()
    if err:
        return err

    browse_type = (request.args.get("type") or "movie").strip().lower()
    q = (request.args.get("q") or "").strip().lower()
    language = (request.args.get("language") or "tamil").strip().lower()
    try:
        limit = max(1, min(int(request.args.get("limit", "40")), 200))
        offset = max(0, int(request.args.get("offset", "0")))
    except ValueError:
        limit, offset = 40, 0

    if browse_type in {"actor", "actress"}:
        if not is_tmdb_configured(current_app.config):
            return jsonify({
                "success": True,
                "type": browse_type,
                "items": [],
                "total": 0,
                "has_more": False,
                "metadata_notice": (
                    f"Verified {browse_type} → Movie → Soundtrack lookup requires TMDB_API_KEY in backend/.env."
                ),
            })
        if q:
            try:
                tmdb_lang = "ta" if language == "tamil" else "all"
                person_movies = search_person_movies(q, current_app.config.get("TMDB_API_KEY"), language=tmdb_lang, limit=30)
                items = [
                    {
                        "id": m["title"],
                        "label": m["title"],
                        "track_count": 0,
                        "release_year": m["release_year"],
                        "artwork_url": m["poster_url"],
                    }
                    for m in person_movies
                ]
                return jsonify({
                    "success": True,
                    "type": browse_type,
                    "total": len(items),
                    "offset": 0,
                    "limit": len(items),
                    "has_more": False,
                    "metadata_notice": "Verified movie credits via TMDB. Select a movie to view its soundtrack songs.",
                    "items": items,
                })
            except RuntimeError as exc:
                return jsonify({"success": True, "type": browse_type, "items": [], "total": 0, "has_more": False, "metadata_notice": str(exc)})
        return jsonify({
            "success": True,
            "type": browse_type,
            "items": [],
            "total": 0,
            "has_more": False,
            "metadata_notice": f"Enter an {browse_type} name above to fetch verified movie credits via TMDB.",
        })

    if browse_type in {"lyricist", "composer"}:
        return jsonify({
            "success": True,
            "type": browse_type,
            "items": [],
            "total": 0,
            "has_more": False,
            "metadata_notice": (
                f"Apple iTunes Search API does not provide verified separate {browse_type} credit lists. "
                "Please use Artist, Movie, Album, or Year browsing."
            ),
        })

    if browse_type == "year":
        years = get_tamil_year_sync_status()
        if q:
            years = [y for y in years if q in str(y["year"])]
        items = [
            {
                "id": str(y["year"]),
                "label": str(y["year"]),
                "track_count": y["count"],
                "sync_status": y["sync_status"],
                "release_year": y["year"],
                "artwork_url": None,
            }
            for y in years
        ]
        page = items[offset:offset + limit]
        return jsonify({
            "success": True,
            "type": "year",
            "total": len(items),
            "offset": offset,
            "limit": limit,
            "has_more": (offset + len(page)) < len(items),
            "metadata_notice": None,
            "items": page,
        })

    db_q = MusicTrackMetadata.query.filter(MusicTrackMetadata.is_available.is_(True))
    if language and language not in {"all", "global"}:
        db_q = db_q.filter(MusicTrackMetadata.language == language)
    rows = db_q.all()
    if language == "tamil":
        rows = [t for t in rows if is_verified_tamil(t.genre, t.title, t.album)]

    buckets = {}
    for t in rows:
        if browse_type in {"artist", "singer", "composer"}:
            # Split primary collaborator names cleanly
            raw_parts = [p.strip() for p in (t.artist or "").replace(" & ", ",").split(",") if p.strip()]
            keys = raw_parts or ([t.artist.strip()] if t.artist else [])
        elif browse_type == "movie":
            mv = extract_movie_name(t.title, t.album)
            keys = [mv] if mv else []
        elif browse_type == "album":
            keys = [t.album.strip()] if t.album else []
        elif browse_type == "genre":
            keys = [t.genre.strip()] if t.genre else []
        else:
            keys = []

        ry = extract_release_year(t.release_date)
        for label in keys:
            k = label.lower()
            if q and q not in k:
                continue
            entry = buckets.get(k)
            if not entry:
                entry = {
                    "id": label,
                    "label": label,
                    "track_count": 0,
                    "release_year": ry,
                    "artwork_url": t.artwork_url,
                }
                buckets[k] = entry
            entry["track_count"] += 1
            if not entry["artwork_url"] and t.artwork_url:
                entry["artwork_url"] = t.artwork_url
            if ry and (not entry["release_year"] or ry < entry["release_year"]):
                entry["release_year"] = ry

    ordered = sorted(buckets.values(), key=lambda x: (-x["track_count"], x["label"].lower()))
    page = ordered[offset:offset + limit]
    return jsonify({
        "success": True,
        "type": browse_type,
        "total": len(ordered),
        "offset": offset,
        "limit": limit,
        "has_more": (offset + len(page)) < len(ordered),
        "metadata_notice": None,
        "items": page,
    })


@music_bp.route("/archive/status", methods=["GET"])
@jwt_required()
def tamil_archive_status():
    _user, err = _get_active_user()
    if err:
        return err
    return jsonify({
        "success": True,
        "years": get_tamil_year_sync_status(),
    })


@music_bp.route("/archive/sync-years", methods=["POST"])
@jwt_required()
def tamil_archive_sync_years():
    _user, err = _get_active_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    region = (data.get("region") or current_app.config.get("MUSIC_DEFAULT_REGION", "IN")).strip().upper()[:2]
    raw_years = data.get("years")
    if isinstance(raw_years, list) and raw_years:
        target_years = []
        for y in raw_years:
            try:
                yi = int(y)
                if 1990 <= yi <= 2026:
                    target_years.append(yi)
            except (TypeError, ValueError):
                continue
    else:
        target_years = [y["year"] for y in get_tamil_year_sync_status() if y["sync_status"] in {"pending", "failed"}][:5]

    results = []
    for y in target_years:
        results.append(sync_tamil_archive_year(y, region_code=region))
    return jsonify({"success": True, "synced": results})


@music_bp.route("/sync", methods=["POST"])
@jwt_required()
def run_music_sync():
    _user, err = _get_active_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    sync_type = (data.get("sync_type") or "tamil_trending").strip().lower()
    if sync_type not in {"tamil_trending", "new_releases", "global_trending"}:
        return jsonify({"success": False, "message": "Invalid sync_type."}), 400
    region = (data.get("region") or current_app.config.get("MUSIC_DEFAULT_REGION", "IN")).strip().upper()[:2]
    result = sync_music_catalog(sync_type=sync_type, region_code=region)
    return jsonify({"success": True, **result})


@music_bp.route("/sync/history", methods=["GET"])
@jwt_required()
def sync_history():
    _user, err = _get_active_user()
    if err:
        return err
    rows = MusicSyncHistory.query.order_by(MusicSyncHistory.started_at.desc()).limit(20).all()
    return jsonify({"success": True, "history": [r.to_dict() for r in rows]})
