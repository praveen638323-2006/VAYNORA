"""Authorized Music Provider metadata adapter (iTunes Search API — preview metadata only)."""
import json
import logging
import re
from urllib.parse import urlencode
from urllib.request import Request, urlopen

logger = logging.getLogger("vaynora.music.provider")

_TAMIL_SCRIPT_RE = re.compile(r"[\u0B80-\u0BFF]")
_FROM_MOVIE_RE = re.compile(r'\(from\s+"([^"]+)"\)', re.IGNORECASE)
_OST_MOVIE_RE = re.compile(
    r'^(.+?)\s*\((?:original\s+motion\s+picture\s+soundtrack|original\s+soundtrack|motion\s+picture\s+soundtrack)\)',
    re.IGNORECASE,
)
_EP_SINGLE_RE = re.compile(r'^(.+?)\s*-\s*(?:ep|single|tamil\s+film\s+tunes)\s*$', re.IGNORECASE)
_YEAR_RE = re.compile(r"^(\d{4})")
_VERSION_QUALIFIER_RE = re.compile(
    r"\b(remix|live|acoustic|cover|instrumental|karaoke|unplugged|lofi|lo-fi|reprise|slowed|sped up|mashup|version)\b",
    re.IGNORECASE,
)

# Common South Indian transliteration canonicalization (no fabricated data — purely spelling normalization)
_SPELLING_EQUIVALENTS = (
    (re.compile(r"\bilaiyaraaja\b|\bilayaraja\b|\bilaiyaraja\b|\bilayaraaja\b"), "ilaiyaraaja"),
    (re.compile(r"\ba\s*\.?\s*r\s*\.?\s*rahman\b|\bar\s+rahman\b"), "a r rahman"),
    (re.compile(r"\bg\s*\.?\s*v\s*\.?\s*prakash(?:\s+kumar)?\b"), "g v prakash"),
    (re.compile(r"\bd\s*\.?\s*imman\b"), "d imman"),
    (re.compile(r"\bs\s*\.?\s*p\s*\.?\s*balasubrahmanyam\b|\bspb\b"), "s p balasubrahmanyam"),
    (re.compile(r"\bk\s*\.?\s*s\s*\.?\s*chithra\b|\bk\s*\.?\s*s\s*\.?\s*chitra\b"), "k s chithra"),
    (re.compile(r"\byuvan\s+shankar\s+raja\b|\bysr\b"), "yuvan shankar raja"),
)


def recording_dedup_key(title, artist):
    """
    Build a consistent normalized identity key for a recording while preserving
    distinct versions (remix, live, acoustic, cover, instrumental, etc.).
    """
    raw_title = (title or "").lower().strip()
    # Strip trailing '(From "Movie")' or '- Single' noise for duplicate detection
    clean_title = _FROM_MOVIE_RE.sub("", raw_title)
    qualifiers = sorted(set(_VERSION_QUALIFIER_RE.findall(raw_title)))
    norm_title = re.sub(r"[^a-z0-9\u0B80-\u0BFF]+", " ", clean_title).strip()
    raw_artist = (artist or "").lower().strip()
    primary_raw = re.split(r"\s*(?:&|,|\bfeat\.?|\bft\.?)\s*", raw_artist, maxsplit=1)[0]
    norm_artist = re.sub(r"[^a-z0-9\u0B80-\u0BFF]+", " ", primary_raw).strip()
    qual_suffix = "|".join(qualifiers)
    return f"{norm_title}||{norm_artist}||{qual_suffix}"


def deduplicate_tracks(tracks):
    """
    Deduplicate a list of track dicts or ORM objects using:
    1. provider_track_id
    2. isrc (when available)
    3. normalized title + artist (preserving distinct version qualifiers)
    Returns (unique_list, duplicates_removed_count).
    """
    seen_tids = set()
    seen_isrc = set()
    seen_rec = set()
    unique = []
    dups = 0

    for item in tracks:
        is_dict = isinstance(item, dict)
        tid = str((item.get("provider_track_id") if is_dict else getattr(item, "provider_track_id", "")) or "").strip()
        isrc = str((item.get("isrc") if is_dict else getattr(item, "isrc", "")) or "").strip().upper()
        title = item.get("title") if is_dict else getattr(item, "title", "")
        artist = item.get("artist") if is_dict else getattr(item, "artist", "")
        rec_key = recording_dedup_key(title, artist)

        if (tid and tid in seen_tids) or (isrc and isrc in seen_isrc) or (rec_key != "||||" and rec_key in seen_rec):
            dups += 1
            continue
        if tid:
            seen_tids.add(tid)
        if isrc:
            seen_isrc.add(isrc)
        if rec_key != "||||":
            seen_rec.add(rec_key)
        unique.append(item)

    return unique, dups


def extract_movie_name(title, album):
    """Extract movie name ONLY when explicitly formatted by the provider."""
    for text in (title or "", album or ""):
        m = _FROM_MOVIE_RE.search(text)
        if m:
            return m.group(1).strip()[:120]
    alb = (album or "").strip()
    if alb:
        m_ost = _OST_MOVIE_RE.match(alb)
        if m_ost:
            return m_ost.group(1).strip()[:120]
        m_ep = _EP_SINGLE_RE.match(alb)
        if m_ep:
            candidate = m_ep.group(1).strip()
            # Avoid returning generic single names that equal the track title
            if candidate and candidate.lower() != (title or "").strip().lower():
                return candidate[:120]
    return None


def extract_release_year(release_date):
    """Parse 4-digit release year from provider ISO release date."""
    if not release_date:
        return None
    m = _YEAR_RE.match(str(release_date).strip())
    return int(m.group(1)) if m else None


def detect_verified_language(genre, title="", album=""):
    """
    Strictly detect track language ONLY from verified provider genre metadata
    or explicit Tamil Unicode script. Never infer language from artist or query.
    """
    g = (genre or "").strip().lower()
    if "tamil" in g or _TAMIL_SCRIPT_RE.search(title or "") or _TAMIL_SCRIPT_RE.search(album or ""):
        return "tamil"
    if "hindi" in g or "bollywood" in g:
        return "hindi"
    if "telugu" in g:
        return "telugu"
    if "malayalam" in g:
        return "malayalam"
    if "kannada" in g:
        return "kannada"
    if "punjabi" in g:
        return "punjabi"
    if "bengali" in g:
        return "bengali"
    if "marathi" in g:
        return "marathi"
    if "k-pop" in g or "korean" in g:
        return "korean"
    if "j-pop" in g or "japanese" in g:
        return "japanese"
    if "arabic" in g:
        return "arabic"
    return "unknown"


def is_verified_tamil(genre, title="", album=""):
    """Return True strictly when track metadata is verified Tamil."""
    return detect_verified_language(genre, title, album) == "tamil"


def normalize_search_text(text):
    norm = re.sub(r"[^a-z0-9\u0B80-\u0BFF]+", " ", (text or "").lower()).strip()
    for pattern, replacement in _SPELLING_EQUIVALENTS:
        norm = pattern.sub(replacement, norm)
    return re.sub(r"\s+", " ", norm).strip()


def detect_search_intent(query):
    """Lightweight deterministic query intent hint for Auto search mode."""
    q = (query or "").strip()
    if len(q) == 4 and q.isdigit():
        y = int(q)
        if 1990 <= y <= 2026:
            return "year"
    return "multi"


def score_track_relevance(
    title,
    artist,
    album,
    query,
    genre="",
    is_provider_match=False,
    provider_rank=None,
):
    """
    Deterministic multi-field relevance ranking:
    1. Exact title (100)
    2. Exact artist/composer (90)
    3. Exact movie name (85)
    4. Exact album (80)
    5. Word-boundary match on title/movie/artist (68-78)
    6. Prefix match on title/artist/movie (60)
    7. Substring match on title/artist/movie/album/genre (40)
    8. Multi-token overlap (20 * ratio)
    9. Live provider-returned match fallback (15 down to 1)
    """
    q = normalize_search_text(query)
    if len(q) < 2:
        return 0
    t = normalize_search_text(title)
    a = normalize_search_text(artist)
    al = normalize_search_text(album)
    g = normalize_search_text(genre)
    mv = normalize_search_text(extract_movie_name(title, album) or "")

    if t == q:
        return 100
    if a == q:
        return 90
    if mv and mv == q:
        return 85
    if al and al == q:
        return 80

    # Word-boundary matches prevent short movie names like "Vel" losing to "Travel"/"Lovely"
    wb_re = re.compile(r"\b" + re.escape(q) + r"\b")
    if mv and wb_re.search(mv):
        return 78
    if wb_re.search(t):
        return 74
    if wb_re.search(a):
        return 70
    if wb_re.search(al):
        return 66

    if t.startswith(q) or a.startswith(q) or (mv and mv.startswith(q)):
        return 60
    if q in t or q in a or (mv and q in mv) or q in al or (g and q in g):
        return 40

    q_tokens = set(q.split())
    hay = set(f"{t} {a} {mv} {al} {g}".split())
    overlap = len(q_tokens & hay)
    if overlap > 0:
        return round(20 * (overlap / len(q_tokens)), 2)

    if is_provider_match:
        rank_bonus = max(0, 14 - (int(provider_rank or 0) // 10))
        return 1 + rank_bonus
    return 0

SUPPORTED_LANGUAGES = (
    {"code": "tamil", "label": "Tamil", "priority": True, "region": "IN"},
    {"code": "english", "label": "English", "priority": False, "region": "US"},
    {"code": "hindi", "label": "Hindi", "priority": False, "region": "IN"},
    {"code": "telugu", "label": "Telugu", "priority": False, "region": "IN"},
    {"code": "malayalam", "label": "Malayalam", "priority": False, "region": "IN"},
    {"code": "kannada", "label": "Kannada", "priority": False, "region": "IN"},
    {"code": "punjabi", "label": "Punjabi", "priority": False, "region": "IN"},
    {"code": "bengali", "label": "Bengali", "priority": False, "region": "IN"},
    {"code": "marathi", "label": "Marathi", "priority": False, "region": "IN"},
    {"code": "spanish", "label": "Spanish", "priority": False, "region": "ES"},
    {"code": "korean", "label": "Korean", "priority": False, "region": "KR"},
    {"code": "japanese", "label": "Japanese", "priority": False, "region": "JP"},
    {"code": "arabic", "label": "Arabic", "priority": False, "region": "AE"},
)

TAMIL_CATEGORIES = (
    {
        "id": "latest",
        "label": "Latest",
        "query": "tamil new songs 2026",
        "queries": [
            "tamil new songs 2026",
            "tamil new songs 2025",
            "tamil latest hits 2024",
            "sai abhyankkar tamil",
            "anirudh tamil 2025 2026",
        ],
    },
    {
        "id": "trending",
        "label": "Trending",
        "query": "trending tamil hit songs",
        "queries": [
            "trending tamil hit songs",
            "superhit tamil songs",
            "anirudh tamil hits",
            "dhanush tamil songs",
            "vijay tamil hit songs",
        ],
    },
)

LEGACY_CATEGORY_ALIASES = {
    "trending": ("trending", "trending_tamil"),
    "latest": ("latest", "latest_tamil"),
    "trending_tamil": ("trending", "trending_tamil"),
    "latest_tamil": ("latest", "latest_tamil"),
}

_ALL_MAIN_SLUGS = frozenset({"trending", "trending_tamil", "latest", "latest_tamil"})

GLOBAL_CATEGORIES = (
    {"id": "trending_worldwide", "label": "Trending Worldwide"},
    {"id": "new_releases", "label": "New Releases"},
    {"id": "top_charts", "label": "Top Charts"},
    {"id": "movie_soundtracks", "label": "Movie Soundtracks"},
    {"id": "independent", "label": "Independent Artists"},
    {"id": "romantic", "label": "Romantic"},
    {"id": "melody", "label": "Melody"},
    {"id": "party", "label": "Party"},
    {"id": "dance", "label": "Dance"},
    {"id": "sad", "label": "Sad"},
    {"id": "motivation", "label": "Motivation"},
    {"id": "devotional", "label": "Devotional"},
    {"id": "instrumental", "label": "Instrumental"},
    {"id": "relaxing", "label": "Relaxing"},
    {"id": "festival", "label": "Festival Music"},
)

PROVIDER_LICENSING_EVALUATION = {
    "provider": "iTunes Search API (Apple Preview Metadata)",
    "slug": "itunes",
    "catalog_coverage": "Broad global & Tamil catalog (metadata + 30s preview URLs)",
    "preview_playback": "30-second AAC previews returned via HTTPS previewUrl",
    "social_status_sync_rights": "NOT automatically granted by ordinary Search API; requires commercial licensing before production redistribution.",
    "audio_storage_allowed": False,
    "attribution_required": "Track metadata and 30s previews provided by Apple iTunes Search API.",
    "feature_flag": "MUSIC_EMBED_LICENSE_CONFIRMED",
}


def _normalize_itunes_item(item, language="other", category=None, mood=None, region_code="IN", is_trending=False, is_new_release=False):
    track_id = item.get("trackId")
    title = (item.get("trackName") or "").strip()
    artist = (item.get("artistName") or "").strip()
    album = (item.get("collectionName") or "")[:200] or None
    genre = (item.get("primaryGenreName") or "")[:60] or None
    if not track_id or not title or not artist:
        return None

    verified_lang = detect_verified_language(genre, title, album)
    artwork = item.get("artworkUrl100") or item.get("artworkUrl60") or None
    if isinstance(artwork, str) and artwork.startswith("http://"):
        artwork = "https://" + artwork[len("http://"):]
    preview = item.get("previewUrl") or None
    if isinstance(preview, str) and not preview.startswith("https://"):
        preview = None

    return {
        "provider_track_id": str(track_id),
        "title": title[:200],
        "artist": artist[:200],
        "album": album,
        "language": verified_lang,
        "genre": genre,
        "category": (category or "")[:60] or None,
        "mood": (mood or "")[:40] or None,
        "release_date": (item.get("releaseDate") or "")[:32] or None,
        "duration_ms": int(item["trackTimeMillis"]) if item.get("trackTimeMillis") else None,
        "artwork_url": artwork[:500] if artwork else None,
        "preview_url": preview[:500] if preview else None,
        "external_url": (item.get("trackViewUrl") or "")[:500] or None,
        "region_code": (region_code or "IN").upper()[:8],
        "is_available": bool(preview or item.get("trackViewUrl")),
        "is_trending": bool(is_trending),
        "is_new_release": bool(is_new_release),
        "attribution": "Metadata & 30s preview via Apple iTunes Search API",
        "license_note": "Preview metadata only; social sync license required for commercial redistribution.",
    }


def search_itunes_tracks(
    query,
    country="IN",
    limit=50,
    offset=0,
    language="other",
    category=None,
    mood=None,
    is_trending=False,
    is_new_release=False,
    attribute=None,
    timeout=8,
):
    """Fetch authorized track metadata from the official iTunes Search API with offset & attribute support."""
    cleaned_query = (query or "").strip()
    if not cleaned_query:
        return []
    safe_limit = max(1, min(int(limit or 50), 200))
    safe_offset = max(0, int(offset or 0))
    safe_country = (country or "IN").strip().upper()[:2]

    params_dict = {
        "term": cleaned_query,
        "media": "music",
        "entity": "song",
        "country": safe_country,
        "limit": safe_limit,
        "offset": safe_offset,
    }
    if attribute in {"songTerm", "artistTerm", "albumTerm", "composerTerm", "genreIndex"}:
        params_dict["attribute"] = attribute
    params = urlencode(params_dict)
    url = f"https://itunes.apple.com/search?{params}"
    req = Request(url, headers={"User-Agent": "VAYNORA-Music-Metadata/1.0"})

    try:
        with urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        logger.warning("iTunes Search API request failed (%s)", type(exc).__name__)
        raise RuntimeError(f"Music provider unavailable: {type(exc).__name__}") from exc

    results = payload.get("results") or []
    raw_tracks = []
    for item in results:
        normalized = _normalize_itunes_item(
            item,
            language=language,
            category=category,
            mood=mood,
            region_code=safe_country,
            is_trending=is_trending,
            is_new_release=is_new_release,
        )
        if normalized:
            raw_tracks.append(normalized)
    unique, _dups = deduplicate_tracks(raw_tracks)
    return unique


def fetch_verified_tamil_category_pool(category_id, region="IN", target_count=None, fetcher=None, page_offset=0):
    """
    Fetch multi-query verified Tamil tracks for a category, strictly filtering
    non-Tamil genres and deduplicating globally across queries.
    No artificial 100-song cap when target_count is None.
    """
    cat_meta = next((c for c in TAMIL_CATEGORIES if c["id"] == category_id), None)
    queries = cat_meta.get("queries") if cat_meta else ["trending tamil hit songs"]
    fetch_fn = fetcher or search_itunes_tracks

    pool = []
    errors = []
    is_trending = category_id == "trending_tamil"
    is_new = category_id in {"latest_tamil", "new_movie_tamil"}

    for q in queries:
        try:
            batch = fetch_fn(
                query=q,
                country=region,
                limit=200,
                offset=max(0, int(page_offset or 0)),
                language="tamil",
                category=category_id,
                is_trending=is_trending,
                is_new_release=is_new,
            )
            verified_only = [
                t for t in batch if is_verified_tamil(t.get("genre"), t.get("title"), t.get("album"))
            ]
            pool.extend(verified_only)
            pool, _dups = deduplicate_tracks(pool)
            if target_count is not None and len(pool) >= target_count:
                break
        except Exception as exc:
            errors.append(str(exc)[:120])

    return pool, errors


TAMIL_DECADE_RANGES = (
    {"id": "1990-1999", "label": "1990–1999", "start": 1990, "end": 1999, "queries": ["1990s tamil hits", "ilayaraja 90s tamil", "ar rahman 90s tamil"]},
    {"id": "2000-2009", "label": "2000–2009", "start": 2000, "end": 2009, "queries": ["2000s tamil hits", "harris jayaraj 2000s tamil", "yuvan 2000s tamil"]},
    {"id": "2010-2019", "label": "2010–2019", "start": 2010, "end": 2019, "queries": ["2010s tamil hits", "anirudh 2010s tamil", "santhosh narayanan tamil"]},
    {"id": "2020-2026", "label": "2020–2026", "start": 2020, "end": 2026, "queries": ["tamil hits 2020 2021 2022", "tamil hits 2023 2024", "tamil songs 2025 2026"]},
)


def fetch_verified_tamil_year_pool(year_start, year_end, region="IN", fetcher=None):
    """
    Fetch verified Tamil cinema tracks for a specific year or decade range,
    strictly retaining ONLY tracks whose verified provider release_date year
    falls inside [year_start, year_end]. Never assumes year from query.
    """
    ys = max(1990, int(year_start))
    ye = min(2026, max(ys, int(year_end)))
    fetch_fn = fetcher or search_itunes_tracks

    if ys == ye:
        queries = [
            f"tamil movie songs {ys}",
            f"tamil hits {ys}",
            f"kollywood {ys}",
        ]
    else:
        decade_meta = next((d for d in TAMIL_DECADE_RANGES if d["start"] == ys and d["end"] == ye), None)
        queries = decade_meta["queries"] if decade_meta else [f"tamil hits {ys}", f"tamil hits {ye}"]

    pool = []
    errors = []
    for q in queries:
        try:
            batch = fetch_fn(
                query=q,
                country=region,
                limit=200,
                offset=0,
                language="tamil",
                category="tamil_archive",
                is_trending=False,
                is_new_release=(ye >= 2024),
            )
            for t in batch:
                if not is_verified_tamil(t.get("genre"), t.get("title"), t.get("album")):
                    continue
                ry = extract_release_year(t.get("release_date"))
                if ry is not None and ys <= ry <= ye:
                    pool.append(t)
            pool, _dups = deduplicate_tracks(pool)
        except Exception as exc:
            errors.append(str(exc)[:120])

    return pool, errors
