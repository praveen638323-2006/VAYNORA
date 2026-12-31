"""Optional authorized TMDB (The Movie Database) v3 adapter for Actor/Actress -> Movie credits."""
import json
import logging
from urllib.parse import urlencode
from urllib.request import Request, urlopen

logger = logging.getLogger("vaynora.music.tmdb")

TMDB_API_BASE = "https://api.themoviedb.org/3"
TMDB_IMG_BASE = "https://image.tmdb.org/t/p/w342"


def is_tmdb_configured(app_config):
    return bool((app_config.get("TMDB_API_KEY") or "").strip())


def search_person_movies(person_name, api_key, language="ta", limit=20, timeout=6):
    """
    Resolve verified movie credits for an Actor/Actress via official TMDB v3 API.
    Returns list of { id, title, release_year, poster_url, original_language }.
    """
    key = (api_key or "").strip()
    name = (person_name or "").strip()
    if not key or len(name) < 2:
        return []

    search_url = f"{TMDB_API_BASE}/search/person?{urlencode({'api_key': key, 'query': name, 'include_adult': 'false'})}"
    try:
        with urlopen(Request(search_url, headers={"User-Agent": "VAYNORA-Metadata/1.0"}), timeout=timeout) as resp:
            search_data = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        logger.warning("TMDB person search failed (%s)", type(exc).__name__)
        raise RuntimeError(f"TMDB metadata service unavailable: {type(exc).__name__}") from exc

    results = search_data.get("results") or []
    if not results:
        return []

    person_id = results[0].get("id")
    if not person_id:
        return []

    credits_url = f"{TMDB_API_BASE}/person/{int(person_id)}/movie_credits?{urlencode({'api_key': key})}"
    try:
        with urlopen(Request(credits_url, headers={"User-Agent": "VAYNORA-Metadata/1.0"}), timeout=timeout) as resp:
            credits_data = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        logger.warning("TMDB credits lookup failed (%s)", type(exc).__name__)
        raise RuntimeError(f"TMDB credits unavailable: {type(exc).__name__}") from exc

    cast_rows = credits_data.get("cast") or []
    movies = []
    seen = set()
    for m in cast_rows:
        orig_lang = (m.get("original_language") or "").lower()
        if language and language not in {"all", "global"} and orig_lang != language:
            continue
        title = (m.get("title") or m.get("original_title") or "").strip()
        mid = m.get("id")
        if not title or not mid or mid in seen:
            continue
        seen.add(mid)
        rel = (m.get("release_date") or "")[:4]
        year = int(rel) if rel.isdigit() else None
        poster = f"{TMDB_IMG_BASE}{m['poster_path']}" if m.get("poster_path") else None
        movies.append({
            "id": mid,
            "title": title,
            "release_year": year,
            "poster_url": poster,
            "original_language": orig_lang,
        })

    movies.sort(key=lambda x: (x["release_year"] or 0), reverse=True)
    return movies[:max(1, min(int(limit or 20), 50))]
