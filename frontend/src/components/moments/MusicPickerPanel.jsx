import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Heart, Info, Music, Pause, Play, RefreshCw, Scissors, Search, Trash2, X } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import SongSegmentEditor from "./SongSegmentEditor";
import { formatSegmentTime } from "../../utils/songSegmentHelpers";

const LANGUAGES = [
  { code: "tamil", label: "Tamil ★ (Strict)" },
  { code: "all", label: "Global (All)" },
  { code: "hindi", label: "Hindi" },
  { code: "telugu", label: "Telugu" },
  { code: "malayalam", label: "Malayalam" },
  { code: "kannada", label: "Kannada" },
  { code: "punjabi", label: "Punjabi" },
  { code: "bengali", label: "Bengali" },
  { code: "marathi", label: "Marathi" },
  { code: "korean", label: "Korean" },
  { code: "spanish", label: "Spanish" },
  { code: "japanese", label: "Japanese" },
  { code: "arabic", label: "Arabic" },
];

const RECENT_KEY = "vaynora_music_recent_searches";
const STOP_OTHERS_EVENT = "vaynora:stop-moment-audio";

const DECADE_RANGES = [
  { id: "1990-1999", label: "1990–1999" },
  { id: "2000-2009", label: "2000–2009" },
  { id: "2010-2019", label: "2010–2019" },
  { id: "2020-2026", label: "2020–2026" },
];

const ALL_YEARS = Array.from({ length: 2026 - 1990 + 1 }, (_, i) => 2026 - i);

const SEARCH_TYPES = [
  { id: "auto", label: "Auto" },
  { id: "song", label: "Song" },
  { id: "movie", label: "Movie" },
  { id: "actor", label: "Actor" },
  { id: "actress", label: "Actress" },
  { id: "artist", label: "Singer / Artist" },
  { id: "composer", label: "Composer" },
  { id: "lyricist", label: "Lyricist" },
  { id: "album", label: "Album" },
  { id: "year", label: "Year" },
  { id: "genre", label: "Genre" },
];

function readRecentSearches() {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(term) {
  try {
    const cleaned = term.trim();
    if (cleaned.length < 2) return readRecentSearches();
    const next = [cleaned, ...readRecentSearches().filter((t) => t.toLowerCase() !== cleaned.toLowerCase())].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export default function MusicPickerPanel({
  selectedMusic,
  onSelectMusic,
  onClearMusic,
}) {
  const audioRef = useRef(null);
  const reqSeqRef = useRef(0);
  const instanceIdRef = useRef(null);
  const resultCacheRef = useRef(new Map());
  const favBusyIdsRef = useRef(new Set());
  const browseSnapshotRef = useRef(new Map()); // key -> { items, total, offset, hasMore, metadataNotice, scrollTop }
  const browseListRef = useRef(null);
  const pendingBrowseScrollRef = useRef(null);
  const [section, setSection] = useState("search"); // search | latest | trending | favorites | archive | browse
  const [language, setLanguage] = useState("tamil");
  const [archiveDecade, setArchiveDecade] = useState("1990-1999");
  const [archiveYear, setArchiveYear] = useState("");
  const [searchType, setSearchType] = useState("auto");
  const [searchNonce, setSearchNonce] = useState(0);
  const [browseFilterQuery, setBrowseFilterQuery] = useState("");
  const [browseItems, setBrowseItems] = useState([]);
  const [browseTotal, setBrowseTotal] = useState(0);
  const [browseOffset, setBrowseOffset] = useState(0);
  const [browseHasMore, setBrowseHasMore] = useState(false);
  const [selectedBrowseItem, setSelectedBrowseItem] = useState(null); // { type, id, label, restoreKey }
  const [metadataNotice, setMetadataNotice] = useState("");
  const [authExpired, setAuthExpired] = useState(false);
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [suggestions, setSuggestions] = useState([]);
  const [recentSearches, setRecentSearches] = useState(readRecentSearches);
  const [tracks, setTracks] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [favNotice, setFavNotice] = useState("");
  const [favBusyMap, setFavBusyMap] = useState({});
  const [detailTrack, setDetailTrack] = useState(null);
  const [playingId, setPlayingId] = useState(null);
  const [playProgress, setPlayProgress] = useState(0);
  const [editingTrack, setEditingTrack] = useState(null);
  const [embedLicenseConfirmed, setEmbedLicenseConfirmed] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    API.get("/music/config")
      .then((res) => setEmbedLicenseConfirmed(Boolean(res.data?.embed_license_confirmed)))
      .catch(() => {});
  }, []);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayingId(null);
    setPlayProgress(0);
  }, []);

  useEffect(() => {
    if (!instanceIdRef.current) {
      instanceIdRef.current = Symbol("music-picker-audio");
    }
    const onStopOthers = (e) => {
      if (e.detail !== instanceIdRef.current && audioRef.current) {
        audioRef.current.pause();
        setPlayingId(null);
      }
    };
    window.addEventListener(STOP_OTHERS_EVENT, onStopOthers);
    return () => {
      window.removeEventListener(STOP_OTHERS_EVENT, onStopOthers);
      stopAudio();
    };
  }, [stopAudio]);

  // Fetch autocomplete suggestions
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return undefined;
    }
    const timer = setTimeout(() => {
      API.get("/music/suggestions", {
        params: { q: trimmed, language },
      })
        .then((res) => setSuggestions(res.data?.suggestions || []))
        .catch(() => setSuggestions([]));
    }, 220);
    return () => clearTimeout(timer);
  }, [query, language, section]);

  const loadTracks = useCallback(async (opts = {}) => {
    const seq = ++reqSeqRef.current;
    const targetSec = opts.section ?? section;
    const targetLang = opts.language ?? language;
    const targetCat = opts.tamilCat ?? "all";
    const targetQ = opts.query ?? submittedQuery;
    const targetOffset = opts.offset ?? 0;
    const append = Boolean(opts.append);

    if (targetSec === "browse") {
      const targetBrowseType = opts.browseType ?? searchType;
      const targetBrowseQ = (opts.browseQ ?? browseFilterQuery).trim();
      const browseKey = `${targetBrowseType}|${targetLang}|${targetBrowseQ.toLowerCase()}`;
      if (!append && targetOffset === 0 && !opts.bypassCache) {
        const snap = browseSnapshotRef.current.get(browseKey);
        if (snap && Array.isArray(snap.items)) {
          setBrowseItems(snap.items);
          setBrowseTotal(snap.total);
          setBrowseOffset(snap.offset);
          setBrowseHasMore(snap.hasMore);
          setMetadataNotice(snap.metadataNotice || "");
          setAuthExpired(false);
          setError("");
          setLoading(false);
          if (typeof snap.scrollTop === "number") {
            pendingBrowseScrollRef.current = snap.scrollTop;
          }
          return;
        }
      }
      setLoading(true);
      setError("");
      try {
        const res = await API.get("/music/browse", {
          params: {
            type: targetBrowseType,
            q: targetBrowseQ,
            language: targetLang,
            limit: 40,
            offset: targetOffset,
          },
        });
        if (seq !== reqSeqRef.current) return;
        const incoming = res.data?.items || [];
        let merged = incoming;
        if (append) {
          const prevSnap = browseSnapshotRef.current.get(browseKey);
          const base = prevSnap?.items || [];
          const seen = new Set(base.map((it) => String(it.id).toLowerCase()));
          merged = [...base, ...incoming.filter((it) => !seen.has(String(it.id).toLowerCase()))];
        }
        const nextTotal = res.data?.total ?? merged.length;
        const nextHasMore = Boolean(res.data?.has_more);
        const nextNotice = res.data?.metadata_notice || "";
        browseSnapshotRef.current.set(browseKey, {
          items: merged,
          total: nextTotal,
          offset: targetOffset,
          hasMore: nextHasMore,
          metadataNotice: nextNotice,
          scrollTop: append ? (browseListRef.current?.scrollTop ?? 0) : 0,
        });
        setBrowseItems(merged);
        setBrowseTotal(nextTotal);
        setBrowseOffset(targetOffset);
        setBrowseHasMore(nextHasMore);
        setMetadataNotice(nextNotice);
        setAuthExpired(false);
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (err?.response?.status === 401) {
          setAuthExpired(true);
          setError("Your VAYNORA session has expired. Please sign in again to browse and search Music.");
        } else {
          setAuthExpired(false);
          setError(err?.response?.data?.message || "Unable to reach music provider.");
        }
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
      return;
    }

    // Instant client-side cache hit when switching back to an already-loaded tab/category
    const cacheKey = `${targetSec}|${targetLang}|${targetCat}|${archiveDecade}|${archiveYear}|${searchType}|${selectedBrowseItem?.id || ""}|${targetQ.trim().toLowerCase()}`;
    if (!append && targetOffset === 0 && !opts.bypassCache && targetSec !== "favorites") {
      const cached = resultCacheRef.current.get(cacheKey);
      if (cached && cached.tracks?.length > 0 && (Date.now() - cached.ts) < 120000) {
        setTracks(cached.tracks);
        setTotal(cached.total);
        setOffset(0);
        setHasMore(cached.hasMore);
        setMetadataNotice(cached.metadataNotice || "");
        setAuthExpired(false);
        setError("");
        setLoading(false);
        return;
      }
    }

    setLoading(true);
    setError("");
    try {
      let res;

      if (targetSec === "favorites") {
        res = await API.get("/music/favorites");
      } else if (targetSec === "archive") {
        res = await API.get("/music/archive", {
          params: {
            ...(archiveYear ? { year: archiveYear } : { decade: archiveDecade }),
            live: "true",
            limit: 25,
            offset: targetOffset,
          },
        });
      } else if (targetSec === "latest") {
        res = await API.get("/music/tamil", {
          params: { category: "latest", live: "true", limit: 25, offset: targetOffset },
        });
      } else if (targetSec === "trending") {
        res = await API.get("/music/trending", {
          params: {
            ...(targetLang !== "all" ? { language: targetLang } : {}),
            live: "true",
            limit: 25,
            offset: targetOffset,
          },
        });
      } else if (targetSec === "search") {
        res = await API.get("/music/search", {
          params: {
            ...(targetQ.trim().length >= 2 || searchType === "year" ? { q: targetQ.trim() } : {}),
            search_type: searchType,
            ...(selectedBrowseItem && !opts.freeText ? { exact: "true" } : {}),
            language: targetLang,
            live: targetQ.trim().length >= 2 ? "true" : "false",
            limit: 25,
            offset: targetOffset,
          },
        });
      } else {
        res = await API.get("/music/search", {
          params: {
            language: targetLang,
            live: "false",
            limit: 25,
            offset: targetOffset,
          },
        });
      }
      if (seq !== reqSeqRef.current) return;
      const incoming = res.data?.tracks || [];
      setTracks((prev) => {
        const nextList = !append
          ? incoming
          : (() => {
              const seen = new Set(prev.map((t) => String(t.provider_track_id)));
              return [...prev, ...incoming.filter((t) => !seen.has(String(t.provider_track_id)))];
            })();
        if (targetSec !== "favorites" && targetSec !== "browse") {
          resultCacheRef.current.set(cacheKey, {
            tracks: nextList,
            total: res.data?.total ?? nextList.length,
            hasMore: Boolean(res.data?.has_more),
            metadataNotice: res.data?.metadata_notice || "",
            ts: Date.now(),
          });
        }
        return nextList;
      });
      setTotal(res.data?.total ?? incoming.length);
      setOffset(targetOffset);
      setHasMore(Boolean(res.data?.has_more));
      setMetadataNotice(res.data?.metadata_notice || "");
      setAuthExpired(false);
      if (res.data?.provider_error) setError(res.data.provider_error);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      if (err?.response?.status === 401) {
        setAuthExpired(true);
        setError("Your VAYNORA session has expired. Please sign in again to browse and search Music.");
      } else {
        setAuthExpired(false);
        setError(err?.response?.data?.message || "Unable to reach music provider.");
      }
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, [section, language, archiveDecade, archiveYear, searchType, selectedBrowseItem, submittedQuery, browseFilterQuery]);

  // Restore browse list scroll position when returning via Back
  useEffect(() => {
    if (section === "browse" && pendingBrowseScrollRef.current !== null && browseListRef.current) {
      const targetTop = pendingBrowseScrollRef.current;
      pendingBrowseScrollRef.current = null;
      requestAnimationFrame(() => {
        if (browseListRef.current) {
          browseListRef.current.scrollTop = targetTop;
        }
      });
    }
  }, [section, browseItems]);

  useEffect(() => {
    const timer = setTimeout(() => loadTracks({ offset: 0, append: false }), 0);
    return () => clearTimeout(timer);
  }, [loadTracks, searchNonce]);

  const executeSearch = (term) => {
    const trimmed = (term || "").trim();
    if (trimmed.length < 2) {
      setError("Enter at least 2 characters (song, artist, or movie name).");
      return;
    }
    setQuery(trimmed);
    setSuggestions([]);
    setSelectedBrowseItem(null);
    setRecentSearches(saveRecentSearch(trimmed));
    setSection("search");
    setSubmittedQuery(trimmed);
    setSearchNonce((n) => n + 1);
  };

  const handleTogglePlay = (track) => {
    if (!track.preview_url) {
      setError("No preview URL is available for this track.");
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    if (playingId === track.id) {
      stopAudio();
      return;
    }
    setError("");
    window.dispatchEvent(new CustomEvent(STOP_OTHERS_EVENT, { detail: instanceIdRef.current }));
    audio.src = track.preview_url;
    audio.volume = 0.8;
    audio.currentTime = 0;
    audio.play().catch(() => {
      setPlayingId(null);
      setError("Preview playback could not start for this track.");
    });
    setPlayingId(track.id);
  };

  const handleToggleFav = async (track, event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    if (!track?.id) return;
    const tid = track.id;
    if (favBusyIdsRef.current.has(tid)) return;

    const nextFav = !track.is_favorite;
    favBusyIdsRef.current.add(tid);
    setFavBusyMap((prev) => ({ ...prev, [tid]: true }));
    setError("");
    setFavNotice("");

    // Optimistic UI update + sync every cached tab so switching tabs never reverts the heart
    const applyFavState = (val) => {
      setTracks((prev) => {
        if (section === "favorites" && !val) {
          return prev.filter((t) => t.id !== tid);
        }
        return prev.map((t) => (t.id === tid ? { ...t, is_favorite: val } : t));
      });
      resultCacheRef.current.forEach((entry) => {
        if (Array.isArray(entry?.tracks)) {
          entry.tracks = entry.tracks.map((t) => (t.id === tid ? { ...t, is_favorite: val } : t));
        }
      });
    };

    applyFavState(nextFav);
    try {
      if (nextFav) {
        await API.post(`/music/favorites/${tid}`);
        setFavNotice(`Added "${track.title}" to Favorites.`);
      } else {
        await API.delete(`/music/favorites/${tid}`);
        setFavNotice(`Removed "${track.title}" from Favorites.`);
      }
      setTimeout(() => setFavNotice(""), 2400);
    } catch (err) {
      // Revert on failure
      applyFavState(!nextFav);
      setError(err?.response?.data?.message || "Failed to update favorite. Please try again.");
    } finally {
      favBusyIdsRef.current.delete(tid);
      setFavBusyMap((prev) => {
        const next = { ...prev };
        delete next[tid];
        return next;
      });
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      await API.post("/music/sync", {
        sync_type: section === "trending" ? "global_trending" : "tamil_trending",
        region: "IN",
      });
      await loadTracks({ offset: 0, append: false });
    } catch (err) {
      setError(err?.response?.data?.message || "Catalog sync failed.");
    } finally {
      setSyncing(false);
    }
  };

  const visibleSuggestions = query.trim().length >= 2 ? suggestions : [];

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          if (el.duration > 0) setPlayProgress((el.currentTime / el.duration) * 100);
        }}
        onEnded={stopAudio}
      />

      <div style={{ fontSize: 11, color: "var(--text-muted)", padding: "6px 10px", borderRadius: 8, border: "1px solid var(--border-subtle)", background: "rgba(139, 92, 246, 0.08)" }}>
        Authorized preview metadata via Apple iTunes Search API (30s previews). Tamil Priority enforces verified Tamil-language tracks only. Commercial social-sync licensing is gated behind <code>MUSIC_EMBED_LICENSE_CONFIRMED</code>.
      </div>

      {selectedMusic && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: 8, borderRadius: 10, border: "1px solid var(--brand)", background: "rgba(139, 92, 246, 0.14)" }}>
          {selectedMusic.artwork_url ? (
            <img src={selectedMusic.artwork_url} alt={selectedMusic.title} style={{ width: 38, height: 38, borderRadius: 8, objectFit: "cover" }} />
          ) : (
            <Music size={16} color="var(--brand-soft)" />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong style={{ display: "block", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {selectedMusic.title}
            </strong>
            <small style={{ color: "var(--text-muted)", fontSize: 11, display: "block" }}>
              {selectedMusic.artist} · {formatSegmentTime(selectedMusic.segment_start || 0)} – {formatSegmentTime(selectedMusic.segment_end || selectedMusic.segment_duration || 15)}
              {selectedMusic.segment_duration ? ` (${selectedMusic.segment_duration}s)` : ""}
            </small>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              stopAudio();
              setEditingTrack({
                ...selectedMusic,
                preview_url: selectedMusic.preview_reference || selectedMusic.preview_url,
              });
            }}
          >
            <Scissors size={13} /> Edit
          </Button>
          <button type="button" className="vn-icon-btn" onClick={() => { stopAudio(); setEditingTrack(null); onClearMusic?.(); }} aria-label="Remove music">
            <Trash2 size={14} />
          </button>
        </div>
      )}

      {/* Dedicated Song Segment Editor */}
      {editingTrack && (
        <SongSegmentEditor
          key={`${editingTrack.provider_track_id}-${editingTrack.segment_start ?? 0}`}
          track={editingTrack}
          initialStart={editingTrack.segment_start ?? 0}
          initialEnd={editingTrack.segment_end ?? null}
          initialVolume={editingTrack.volume ?? 0.8}
          embedLicenseConfirmed={embedLicenseConfirmed}
          onCancel={() => setEditingTrack(null)}
          onConfirm={(metadata) => {
            onSelectMusic?.(metadata);
            setEditingTrack(null);
          }}
        />
      )}

      {/* Search bar + search type + clear (uses role="search", never a nested <form>) */}
      <div
        role="search"
        aria-label="Music library search"
        style={{ display: "flex", gap: 6, flexWrap: "wrap", position: "relative" }}
      >
        <select
          value={searchType}
          onChange={(e) => {
            const nextType = e.target.value;
            setSearchType(nextType);
            setSelectedBrowseItem(null);
            if (section !== "browse" && submittedQuery.trim().length >= 2) {
              setSearchNonce((n) => n + 1);
            }
          }}
          className="vn-auth-input"
          aria-label="Search type"
          style={{ width: 122, fontSize: 12 }}
        >
          {SEARCH_TYPES.map((st) => (
            <option key={st.id} value={st.id}>{st.label}</option>
          ))}
        </select>
        <div style={{ position: "relative", flex: 1, minWidth: 160 }}>
          <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                executeSearch(query);
              }
            }}
            placeholder="Search song, movie, actor, actress, singer, composer, album, or year..."
            className="vn-auth-input"
            style={{ paddingLeft: 32, paddingRight: query ? 30 : 10, fontSize: 12.5 }}
          />
          {query && (
            <button
              type="button"
              className="vn-icon-btn"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
                setSubmittedQuery("");
                setSuggestions([]);
                setSelectedBrowseItem(null);
                setSection("search");
                setSearchNonce((n) => n + 1);
              }}
              aria-label="Clear search"
              style={{ position: "absolute", right: 4, top: "50%", transform: "translateY(-50%)" }}
            >
              <X size={13} />
            </button>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            executeSearch(query);
          }}
        >
          Search
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleSync();
          }}
          disabled={syncing}
          title="Sync catalog"
        >
          <RefreshCw size={14} />
        </Button>
      </div>

      {/* Autocomplete suggestions */}
      {visibleSuggestions.length > 0 && (
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          {visibleSuggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="vn-ws-perm-chip"
              style={{ cursor: "pointer" }}
              onClick={() => executeSearch(s)}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Recent searches */}
      {recentSearches.length > 0 && !query && (
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center", fontSize: 11, color: "var(--text-muted)" }}>
          <span>Recent:</span>
          {recentSearches.map((r) => (
            <button key={r} type="button" className="vn-ws-perm-chip" style={{ cursor: "pointer" }} onClick={() => executeSearch(r)}>
              {r}
            </button>
          ))}
        </div>
      )}

      {/* Section tabs — Simplified: All Songs / Search, Latest, Trending, Favorites (+ Archive & Browse) */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {[
          { id: "search", label: "All Songs / Search" },
          { id: "latest", label: "Latest" },
          { id: "trending", label: "Trending" },
          { id: "favorites", label: "Favorites" },
          { id: "archive", label: "Archive (1990–2026)" },
          { id: "browse", label: "Browse" },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`vn-btn vn-btn-sm ${section === tab.id ? "vn-btn-primary" : "vn-btn-secondary"}`}
            onClick={() => {
              setSection(tab.id);
              setSelectedBrowseItem(null);
              setMetadataNotice("");
              if (tab.id === "browse" && ["auto", "song"].includes(searchType)) {
                setSearchType("movie");
              }
              if (tab.id === "latest" || tab.id === "archive") setLanguage("tamil");
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Breadcrumb + Back button when drilled into a browsed item */}
      {selectedBrowseItem && section !== "browse" && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-secondary)" }}>
          <button
            type="button"
            className="vn-btn vn-btn-sm vn-btn-secondary"
            onClick={() => {
              const backType = selectedBrowseItem.type;
              const restoreKey = selectedBrowseItem.restoreKey;
              const snap = restoreKey ? browseSnapshotRef.current.get(restoreKey) : null;
              if (snap) {
                setBrowseItems(snap.items);
                setBrowseTotal(snap.total);
                setBrowseOffset(snap.offset);
                setBrowseHasMore(snap.hasMore);
                setMetadataNotice(snap.metadataNotice || "");
                pendingBrowseScrollRef.current = snap.scrollTop ?? 0;
              }
              setSearchType(backType);
              setSelectedBrowseItem(null);
              setSubmittedQuery("");
              setSection("browse");
            }}
          >
            <ArrowLeft size={13} /> Back
          </button>
          <span style={{ textTransform: "capitalize" }}>{selectedBrowseItem.type}</span>
          <span>/</span>
          <strong style={{ color: "var(--text-primary)" }}>{selectedBrowseItem.label}</strong>
        </div>
      )}

      {section === "archive" ? (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {DECADE_RANGES.map((d) => (
            <button
              key={d.id}
              type="button"
              className="vn-ws-perm-chip"
              style={{
                cursor: "pointer",
                borderColor: !archiveYear && archiveDecade === d.id ? "var(--brand)" : undefined,
                background: !archiveYear && archiveDecade === d.id ? "rgba(139,92,246,0.22)" : undefined,
              }}
              onClick={() => {
                setArchiveYear("");
                setArchiveDecade(d.id);
              }}
            >
              {d.label}
            </button>
          ))}
          <select
            value={archiveYear}
            onChange={(e) => setArchiveYear(e.target.value)}
            className="vn-auth-input"
            aria-label="Filter by release year"
            style={{ width: 132, fontSize: 12, padding: "4px 8px" }}
          >
            <option value="">All in range</option>
            {ALL_YEARS.map((y) => (
              <option key={y} value={String(y)}>{y}</option>
            ))}
          </select>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              className="vn-ws-perm-chip"
              style={{
                cursor: "pointer",
                borderColor: language === l.code ? "var(--brand)" : undefined,
                background: language === l.code ? "rgba(139,92,246,0.22)" : undefined,
              }}
              onClick={() => setLanguage(l.code)}
            >
              {l.label}
            </button>
          ))}
        </div>
      )}

      {/* Song Details Panel */}
      {detailTrack && (
        <div style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border-subtle)", background: "var(--bg-surface)", display: "grid", gap: 6, fontSize: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>Song Details</strong>
            <button type="button" className="vn-icon-btn" onClick={() => setDetailTrack(null)} aria-label="Close song details"><X size={14} /></button>
          </div>
          <div><strong>Title:</strong> {detailTrack.title}</div>
          <div><strong>Artist / Singer:</strong> {detailTrack.artist}</div>
          <div><strong>Movie:</strong> {detailTrack.movie_name || "Not available"}</div>
          <div><strong>Album:</strong> {detailTrack.album || "Not available"}</div>
          <div><strong>Release Year:</strong> {detailTrack.release_year || "Not available"}</div>
          <div><strong>Language:</strong> {detailTrack.language} · <strong>Genre:</strong> {detailTrack.genre || "Not available"}</div>
          <div style={{ color: "var(--text-muted)" }}>
            <strong>Composer / Actor / Lyricist / Label:</strong> Not available from iTunes preview metadata.
          </div>
          <div style={{ color: "var(--text-muted)", fontSize: 11 }}>{detailTrack.attribution}</div>
        </div>
      )}

      {error && (
        <div role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: 0, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span>{error}</span>
          {!authExpired && (
            <button
              type="button"
              className="vn-text-action"
              onClick={() => loadTracks({ offset: 0, append: false, bypassCache: true })}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {favNotice && (
        <div role="status" className="vn-auth-alert vn-auth-alert--success" style={{ margin: 0, fontSize: 12, padding: "6px 10px" }}>
          {favNotice}
        </div>
      )}

      {/* Unique Song Count Header */}
      {tracks.length > 0 && (
        <div style={{ fontSize: 11.5, color: "var(--text-muted)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span>
            Showing <strong>{tracks.length}</strong> of <strong>{Math.max(total, tracks.length)}</strong> unique {language === "tamil" && section !== "favorites" ? "verified Tamil " : ""}songs
          </span>
          {!hasMore && section !== "favorites" && (
            <span>End of results</span>
          )}
        </div>
      )}

      {metadataNotice && (
        <div
          role="status"
          style={{
            fontSize: 11,
            color: "var(--accent-cyan, #22d3ee)",
            padding: "5px 10px",
            borderRadius: 8,
            background: "rgba(34, 211, 238, 0.08)",
            border: "1px solid rgba(34, 211, 238, 0.2)",
          }}
        >
          {metadataNotice}
        </div>
      )}

      {section === "browse" ? (
        <div style={{ display: "grid", gap: 8 }}>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
            {["movie", "artist", "composer", "album", "year", "genre", "actor", "actress"].map((bt) => (
              <button
                key={bt}
                type="button"
                className="vn-ws-perm-chip"
                style={{
                  cursor: "pointer",
                  textTransform: "capitalize",
                  borderColor: searchType === bt ? "var(--brand)" : undefined,
                  background: searchType === bt ? "rgba(139,92,246,0.22)" : undefined,
                }}
                onClick={() => setSearchType(bt)}
              >
                {bt}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="text"
              value={browseFilterQuery}
              onChange={(e) => {
                setBrowseFilterQuery(e.target.value);
                setBrowseOffset(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  loadTracks({ section: "browse", browseType: searchType, browseQ: browseFilterQuery, offset: 0, append: false, bypassCache: true });
                }
              }}
              placeholder={`Filter ${searchType} list...`}
              className="vn-auth-input"
              aria-label={`Filter ${searchType} list`}
              style={{ fontSize: 12, padding: "5px 10px" }}
            />
            {browseFilterQuery && (
              <button
                type="button"
                className="vn-icon-btn"
                aria-label="Clear category filter"
                onClick={() => {
                  setBrowseFilterQuery("");
                  setBrowseOffset(0);
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <div
            ref={browseListRef}
            style={{ maxHeight: "min(48vh, 460px)", overflowY: "auto", overflowX: "hidden", display: "grid", gridTemplateColumns: searchType === "year" ? "repeat(auto-fill, minmax(92px, 1fr))" : "1fr", gap: 6 }}
          >
            {loading && browseItems.length === 0 ? (
              <p className="vn-modal-status-note">Loading {searchType} list…</p>
            ) : browseItems.length === 0 ? (
              <p className="vn-modal-status-note">No verified {searchType} items found.</p>
            ) : (
              browseItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    const restoreKey = `${searchType}|${language}|${browseFilterQuery.trim().toLowerCase()}`;
                    browseSnapshotRef.current.set(restoreKey, {
                      items: browseItems,
                      total: browseTotal,
                      offset: browseOffset,
                      hasMore: browseHasMore,
                      metadataNotice,
                      scrollTop: browseListRef.current?.scrollTop ?? 0,
                    });
                    setSelectedBrowseItem({ type: searchType, id: item.id, label: item.label, restoreKey });
                    if (searchType === "year") {
                      setArchiveYear(String(item.id));
                      setSection("archive");
                    } else {
                      setSubmittedQuery(item.label);
                      setSection("search");
                    }
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: 8,
                    borderRadius: 10,
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-surface-alt)",
                    color: "var(--text-primary)",
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  {searchType !== "year" && (
                    item.artwork_url ? (
                      <img src={item.artwork_url} alt={item.label} style={{ width: 34, height: 34, borderRadius: 6, objectFit: "cover" }} />
                    ) : (
                      <div style={{ width: 34, height: 34, borderRadius: 6, background: "rgba(139,92,246,0.2)", display: "grid", placeItems: "center" }}>
                        <Music size={14} />
                      </div>
                    )
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong style={{ display: "block", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {item.label}
                    </strong>
                    <small style={{ color: "var(--text-muted)", fontSize: 10.5 }}>
                      {item.track_count} {item.track_count === 1 ? "song" : "songs"}
                      {item.sync_status ? ` · ${item.sync_status}` : item.release_year ? ` · ${item.release_year}` : ""}
                    </small>
                  </div>
                </button>
              ))
            )}
          </div>
          {browseHasMore && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={loading}
              onClick={() => loadTracks({ section: "browse", offset: browseOffset + 40, append: true })}
            >
              {loading ? "Loading..." : `Load More (${browseItems.length} / ${browseTotal})`}
            </Button>
          )}
        </div>
      ) : (
      <>
      {/* Track List */}
      <div style={{ maxHeight: "min(50vh, 480px)", overflowY: "auto", overflowX: "hidden", display: "grid", gap: 6, paddingRight: 10 }}>
        {loading && tracks.length === 0 ? (
          <p className="vn-modal-status-note">Loading verified tracks…</p>
        ) : tracks.length === 0 ? (
          <p className="vn-modal-status-note">
            {section === "search" && submittedQuery.trim().length < 2
              ? "Type a song, movie, actor, actress, singer, composer, album, or year and click Search or press Enter."
              : language === "tamil"
                ? "No verified Tamil tracks found for this search. Try switching to Global (All) if the provider tags this movie as Soundtrack/Bollywood."
                : "No matching tracks found from the music provider for this query."}
          </p>
        ) : (
          tracks.map((track) => {
            const isPlaying = playingId === track.id;
            const isSelected = selectedMusic?.provider_track_id === track.provider_track_id;
            return (
              <div
                key={track.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: 8,
                  borderRadius: 10,
                  border: isSelected ? "1px solid var(--brand)" : "1px solid var(--border-subtle)",
                  background: "var(--bg-surface-alt)",
                }}
              >
                {/* Universal Center Play/Pause Overlay on EVERY song artwork */}
                <div className="vn-track-art-wrap">
                  {track.artwork_url ? (
                    <img src={track.artwork_url} alt={track.title} className="vn-track-art-img" loading="lazy" decoding="async" width={46} height={46} />
                  ) : (
                    <Music size={18} color="var(--brand-soft)" />
                  )}
                  <button
                    type="button"
                    className="vn-track-play-overlay"
                    disabled={!track.preview_url}
                    onClick={() => handleTogglePlay(track)}
                    aria-label={
                      !track.preview_url
                        ? "Preview unavailable"
                        : isPlaying
                          ? `Pause ${track.title}`
                          : `Play ${track.title}`
                    }
                    title={!track.preview_url ? "Preview unavailable" : isPlaying ? "Pause" : "Play preview"}
                  >
                    {isPlaying ? <Pause size={13} /> : <Play size={13} style={{ marginLeft: 1 }} />}
                  </button>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ display: "block", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{track.title}</strong>
                  <small style={{ color: "var(--text-muted)", fontSize: 11, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {track.artist}
                    {track.movie_name ? ` · ${track.movie_name}` : track.album ? ` · ${track.album}` : ""}
                    {track.release_year ? ` · ${track.release_year}` : ""}
                    {section === "search" && track.match_source === "exact" ? " · Exact match" : ""}
                    {section === "search" && track.match_source === "provider_related" ? " · Related" : ""}
                  </small>
                  {isPlaying && (
                    <div className="vn-moment-progress" style={{ marginTop: 4 }}>
                      <div className="vn-moment-progress-bar" style={{ width: `${playProgress}%` }} />
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0, position: "relative", zIndex: 2 }}>
                  <button
                    type="button"
                    className="vn-icon-btn"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDetailTrack(track);
                    }}
                    aria-label={`Song details for ${track.title}`}
                    title="Song details"
                    style={{ width: 32, height: 32, flexShrink: 0, pointerEvents: "auto" }}
                  >
                    <Info size={14} />
                  </button>
                  <button
                    type="button"
                    className="vn-icon-btn"
                    disabled={Boolean(favBusyMap[track.id])}
                    onClick={(e) => handleToggleFav(track, e)}
                    aria-label={track.is_favorite ? `Remove ${track.title} from favorites` : `Add ${track.title} to favorites`}
                    aria-pressed={Boolean(track.is_favorite)}
                    title={track.is_favorite ? "Remove from Favorites" : "Add to Favorites"}
                    style={{
                      width: 32,
                      height: 32,
                      flexShrink: 0,
                      pointerEvents: "auto",
                      cursor: favBusyMap[track.id] ? "wait" : "pointer",
                    }}
                  >
                    <Heart size={15} fill={track.is_favorite ? "#ec4899" : "none"} color={track.is_favorite ? "#ec4899" : "currentColor"} />
                  </button>
                  <Button
                    type="button"
                    size="sm"
                    variant={isSelected ? "primary" : "secondary"}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      stopAudio();
                      setEditingTrack(track);
                    }}
                  >
                    {isSelected ? "Edit" : "Select"}
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {section !== "favorites" && section !== "browse" && hasMore && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={loading}
          onClick={() => loadTracks({ offset: offset + 25, append: true })}
        >
          {loading ? "Loading more…" : `Load More (${tracks.length} / ${total})`}
        </Button>
      )}
      </>
      )}
    </div>
  );
}
