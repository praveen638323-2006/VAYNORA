import os
import tempfile
import unittest

from app import create_app
from extensions import db
from models import MusicTrackMetadata, User
from services.music_sync_service import sync_music_catalog
from tests.test_helpers import ephemeral_encryption_config


def _fake_provider_fetch(query, country="IN", limit=25, language="tamil", category=None, is_trending=False, is_new_release=False, **_kwargs):
    return [
        {
            "provider_track_id": "1001",
            "title": "Sample Tamil Track",
            "artist": "Test Composer",
            "album": "Test Album",
            "language": language,
            "genre": "Tamil" if language == "tamil" else "Hindi",
            "category": category or "trending_tamil",
            "artwork_url": "https://example.com/art1.jpg",
            "preview_url": "https://example.com/prev1.m4a",
            "external_url": "https://example.com/track1",
            "region_code": country,
            "is_available": True,
            "is_trending": is_trending,
            "is_new_release": is_new_release,
            "attribution": "Test provider",
            "license_note": "Preview only",
        }
    ]


class MusicAndStudioTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        os.environ["REDIS_URL"] = "disabled"
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-music-studio-secret-key-32-chars!!",
            "SECRET_KEY": "test-music-studio-flask-secret",
            "REDIS_URL": "",
            "MOMENT_UPLOAD_DIR": self.tmpdir.name,
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.alice = User(full_name="Alice", email="alice@music.test", is_active=True)
        self.alice.set_password("StrongPass123!")
        db.session.add(self.alice)
        db.session.commit()
        r = self.client.post("/api/auth/login", json={"email": "alice@music.test", "password": "StrongPass123!"})
        self.headers = {"Authorization": f"Bearer {r.get_json()['access_token']}"}

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()
        self.tmpdir.cleanup()

    def test_music_requires_auth(self):
        self.assertEqual(self.client.get("/api/music/config").status_code, 401)
        self.assertEqual(self.client.get("/api/music/tamil").status_code, 401)

    def test_music_config_prioritizes_tamil_and_reports_licensing(self):
        res = self.client.get("/api/music/config", headers=self.headers)
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertTrue(data["enabled"])
        self.assertFalse(data["embed_license_confirmed"])
        self.assertEqual(data["languages"][0]["code"], "tamil")
        self.assertTrue(data["languages"][0]["priority"])
        self.assertEqual(
            [c["id"] for c in data["tamil_categories"]],
            ["latest", "trending"],
        )

    def test_sync_deduplicates_tracks_and_records_history(self):
        first = sync_music_catalog(sync_type="tamil_trending", region_code="IN", fetcher=_fake_provider_fetch)
        self.assertFalse(first["skipped"])
        self.assertEqual(first["history"]["inserted_count"], 1)
        self.assertEqual(first["history"]["updated_count"], 1)  # 2nd preset updates same track ID
        self.assertEqual(MusicTrackMetadata.query.count(), 1)

        # Re-sync updates rather than duplicating
        second = sync_music_catalog(sync_type="tamil_trending", region_code="IN", fetcher=_fake_provider_fetch)
        self.assertEqual(second["history"]["inserted_count"], 0)
        self.assertEqual(MusicTrackMetadata.query.count(), 1)

        hist = self.client.get("/api/music/sync/history", headers=self.headers).get_json()["history"]
        self.assertEqual(len(hist), 2)

    def test_favorites_lifecycle_and_moment_studio_payload(self):
        sync_music_catalog(sync_type="tamil_trending", region_code="IN", fetcher=_fake_provider_fetch)
        track = MusicTrackMetadata.query.first()

        add_r = self.client.post(f"/api/music/favorites/{track.id}", headers=self.headers)
        self.assertEqual(add_r.status_code, 200)
        favs = self.client.get("/api/music/favorites", headers=self.headers).get_json()["tracks"]
        self.assertEqual(len(favs), 1)
        self.assertTrue(favs[0]["is_favorite"])

        rem_r = self.client.delete(f"/api/music/favorites/{track.id}", headers=self.headers)
        self.assertEqual(rem_r.status_code, 200)
        self.assertEqual(len(self.client.get("/api/music/favorites", headers=self.headers).get_json()["tracks"]), 0)

        # Create styled Moment with design JSON + music metadata
        m_resp = self.client.post(
            "/api/moments",
            json={
                "text_content": "Studio test!",
                "design": {"fontId": "neon", "effect": "neon", "stickers": [{"id": "s1", "glyph": "🔥", "x": 50, "y": 25, "size": 32, "rotation": 0}]},
                "music_metadata": {"provider_track_id": "1001", "title": "Sample Tamil Track", "artist": "Test Composer", "volume": 0.7, "segment_start": 5},
            },
            headers=self.headers,
        )
        self.assertEqual(m_resp.status_code, 201, m_resp.get_data(as_text=True))
        moment = m_resp.get_json()["moment"]
        self.assertEqual(moment["design"]["effect"], "neon")
        self.assertEqual(moment["music_metadata"]["title"], "Sample Tamil Track")

    def test_tamil_and_trending_auto_fetch_on_cold_empty_db(self):
        from unittest.mock import patch
        self.assertEqual(MusicTrackMetadata.query.count(), 0)
        with patch("routes.music.search_itunes_tracks", side_effect=_fake_provider_fetch):
            tamil_res = self.client.get("/api/music/tamil?category=trending_tamil", headers=self.headers)
            self.assertEqual(tamil_res.status_code, 200)
            tamil_tracks = tamil_res.get_json()["tracks"]
            self.assertEqual(len(tamil_tracks), 1)
            self.assertEqual(tamil_tracks[0]["title"], "Sample Tamil Track")
            self.assertEqual(MusicTrackMetadata.query.count(), 1)

            trending_res = self.client.get("/api/music/trending?language=hindi", headers=self.headers)
            self.assertEqual(trending_res.status_code, 200)
            self.assertEqual(len(trending_res.get_json()["tracks"]), 1)

    def test_strict_tamil_filter_movie_extraction_ranking_and_suggestions(self):
        from services.music_service import (
            detect_verified_language,
            extract_movie_name,
            score_track_relevance,
        )
        from services.music_sync_service import get_or_create_itunes_provider, upsert_provider_tracks

        self.assertEqual(extract_movie_name('Badass (From "Leo")', 'Badass (From "Leo") - Single'), "Leo")
        self.assertEqual(extract_movie_name("Powerhouse", "Coolie (Original Motion Picture Soundtrack)"), "Coolie")
        self.assertEqual(detect_verified_language("Bollywood", "Some Tamil Query"), "hindi")
        self.assertEqual(detect_verified_language("Pop", "Random Hit"), "unknown")
        self.assertEqual(detect_verified_language("Tamil", "Arabic Kuthu"), "tamil")

        self.assertGreater(
            score_track_relevance("Leo", "Other", "Album", "Leo"),
            score_track_relevance("Badass", "Anirudh", 'Badass (From "Leo")', "Leo"),
        )

        provider = get_or_create_itunes_provider()
        upsert_provider_tracks(provider, [
            {
                "provider_track_id": "t-1",
                "title": 'Badass (From "Leo")',
                "artist": "Anirudh Ravichander",
                "album": 'Badass (From "Leo") - Single',
                "genre": "Tamil",
                "language": "tamil",
                "category": "trending_tamil",
                "is_available": True,
                "is_trending": True,
            },
            {
                "provider_track_id": "h-1",
                "title": "Chaleya (Tamil Mix Tag)",
                "artist": "Anirudh",
                "album": "Jawan",
                "genre": "Bollywood",
                "language": "tamil",  # deliberately mislabeled to verify strict post-filter
                "category": "trending_tamil",
                "is_available": True,
                "is_trending": True,
            },
        ])

        # Strict Tamil Priority excludes Bollywood track even if mislabeled
        tamil_res = self.client.get("/api/music/tamil?category=trending_tamil&live=false", headers=self.headers).get_json()
        self.assertEqual([t["provider_track_id"] for t in tamil_res["tracks"]], ["t-1"])
        self.assertEqual(tamil_res["tracks"][0]["movie_name"], "Leo")
        self.assertIsNone(tamil_res["tracks"][0]["actor"])

        # Short query rejected cleanly
        short_res = self.client.get("/api/music/search?q=a&live=false", headers=self.headers).get_json()
        self.assertEqual(short_res["tracks"], [])

        # Suggestions return verified Tamil titles/movies
        sug_res = self.client.get("/api/music/suggestions?q=leo&language=tamil", headers=self.headers).get_json()
        self.assertIn("Leo", sug_res["suggestions"])

    def test_moment_music_segment_validation_and_rights_enforcement(self):
        # Rejects invalid segment timestamps
        bad_range = self.client.post(
            "/api/moments",
            json={
                "text_content": "Bad seg",
                "music_metadata": {"provider_track_id": "1001", "segment_start": 20, "segment_end": 10},
            },
            headers=self.headers,
        )
        self.assertEqual(bad_range.status_code, 400)

        # Rejects out-of-range volume
        bad_vol = self.client.post(
            "/api/moments",
            json={
                "text_content": "Bad vol",
                "music_metadata": {"provider_track_id": "1001", "segment_start": 0, "segment_end": 15, "volume": 2.5},
            },
            headers=self.headers,
        )
        self.assertEqual(bad_vol.status_code, 400)

        # Overrides spoofed licensed rights_status when server flag is false
        spoof_ok = self.client.post(
            "/api/moments",
            json={
                "text_content": "Valid seg",
                "music_metadata": {
                    "provider_track_id": "1001",
                    "title": "Badass",
                    "segment_start": 5,
                    "segment_end": 20,
                    "volume": 0.7,
                    "rights_status": "licensed",
                },
            },
            headers=self.headers,
        )
        self.assertEqual(spoof_ok.status_code, 201)
        mm = spoof_ok.get_json()["moment"]["music_metadata"]
        self.assertEqual(mm["segment_duration"], 15.0)
        self.assertEqual(mm["rights_status"], "preview_only")

    def test_recording_dedup_preserves_remixes_and_pagination(self):
        from services.music_service import deduplicate_tracks
        tracks = [
            {"provider_track_id": "1", "title": 'Arabic Kuthu (From "Beast")', "artist": "Anirudh Ravichander & Jonita Gandhi", "genre": "Tamil"},
            {"provider_track_id": "2", "title": "Arabic Kuthu", "artist": "Anirudh Ravichander", "genre": "Tamil"},  # dup recording
            {"provider_track_id": "3", "title": "Arabic Kuthu (Remix)", "artist": "Anirudh Ravichander", "genre": "Tamil"},  # distinct remix
            {"provider_track_id": "4", "title": "Arabic Kuthu (Live)", "artist": "Anirudh Ravichander", "genre": "Tamil"},  # distinct live
        ]
        unique, removed = deduplicate_tracks(tracks)
        self.assertEqual(removed, 1)
        self.assertEqual([t["provider_track_id"] for t in unique], ["1", "3", "4"])

        # Verify Tamil category pagination returns offset/limit/has_more cleanly
        from services.music_sync_service import get_or_create_itunes_provider, upsert_provider_tracks
        provider = get_or_create_itunes_provider()
        upsert_provider_tracks(provider, [
            {
                "provider_track_id": f"pg-{i}",
                "title": f"Unique Tamil Song {i}",
                "artist": f"Artist {i}",
                "genre": "Tamil",
                "language": "tamil",
                "category": "tamil_melody",
                "is_available": True,
            }
            for i in range(6)
        ])
        p1 = self.client.get("/api/music/tamil?category=tamil_melody&live=false&limit=2&offset=0", headers=self.headers).get_json()
        p2 = self.client.get("/api/music/tamil?category=tamil_melody&live=false&limit=2&offset=2", headers=self.headers).get_json()
        self.assertEqual(p1["total"], 6)
        self.assertTrue(p1["has_more"])
        self.assertEqual(len(p1["tracks"]), 2)
        self.assertEqual(len(p2["tracks"]), 2)
        ids_p1 = {t["provider_track_id"] for t in p1["tracks"]}
        ids_p2 = {t["provider_track_id"] for t in p2["tracks"]}
        self.assertEqual(ids_p1 & ids_p2, set())

    def test_archive_year_range_and_search_types(self):
        from services.music_sync_service import get_or_create_itunes_provider, upsert_provider_tracks
        provider = get_or_create_itunes_provider()
        upsert_provider_tracks(provider, [
            {
                "provider_track_id": "ar-1995",
                "title": "Uyire",
                "artist": "A.R. Rahman",
                "album": "Bombay (Original Motion Picture Soundtrack)",
                "genre": "Tamil",
                "language": "tamil",
                "release_date": "1995-03-10T08:00:00Z",
                "is_available": True,
            },
            {
                "provider_track_id": "ar-2024",
                "title": "Manasilaayo",
                "artist": "Anirudh",
                "album": "Vettaiyan",
                "genre": "Tamil",
                "language": "tamil",
                "release_date": "2024-09-09T08:00:00Z",
                "is_available": True,
            },
        ])

        bad_yr = self.client.get("/api/music/archive?year=1800", headers=self.headers)
        self.assertEqual(bad_yr.status_code, 400)

        yr_95 = self.client.get("/api/music/archive?year=1995&live=false", headers=self.headers).get_json()
        self.assertEqual([t["provider_track_id"] for t in yr_95["tracks"]], ["ar-1995"])

        dec_90s = self.client.get("/api/music/archive?decade=1990-1999&live=false", headers=self.headers).get_json()
        self.assertEqual([t["provider_track_id"] for t in dec_90s["tracks"]], ["ar-1995"])

        actor_res = self.client.get("/api/music/search?q=Vijay&search_type=actor&language=tamil&live=false", headers=self.headers).get_json()
        self.assertIsNotNone(actor_res["metadata_notice"])

        yr_auto = self.client.get("/api/music/search?q=1995&language=tamil&live=false", headers=self.headers).get_json()
        self.assertEqual(yr_auto["search_type"], "year")
        self.assertEqual([t["provider_track_id"] for t in yr_auto["tracks"]], ["ar-1995"])

    def test_dynamic_browse_and_37_year_sync_status(self):
        from services.music_sync_service import (
            get_or_create_itunes_provider,
            sync_tamil_archive_year,
            upsert_provider_tracks,
        )
        provider = get_or_create_itunes_provider()
        upsert_provider_tracks(provider, [
            {
                "provider_track_id": "br-1",
                "title": 'Roja Janeman (From "Roja")',
                "artist": "A.R. Rahman & S.P. Balasubrahmanyam",
                "album": "Roja (Original Motion Picture Soundtrack)",
                "genre": "Tamil",
                "language": "tamil",
                "release_date": "1992-08-15T08:00:00Z",
                "is_available": True,
            },
        ])

        movies = self.client.get("/api/music/browse?type=movie&language=tamil", headers=self.headers).get_json()
        self.assertEqual([m["label"] for m in movies["items"]], ["Roja"])

        artists = self.client.get("/api/music/browse?type=artist&language=tamil", headers=self.headers).get_json()
        self.assertIn("A.R. Rahman", [a["label"] for a in artists["items"]])

        actors = self.client.get("/api/music/browse?type=actor&language=tamil", headers=self.headers).get_json()
        self.assertEqual(actors["items"], [])
        self.assertIsNotNone(actors["metadata_notice"])

        # Composer is honestly separated from Artist/Singer
        composers = self.client.get("/api/music/browse?type=composer&language=tamil", headers=self.headers).get_json()
        self.assertEqual(composers["items"], [])
        self.assertIsNotNone(composers["metadata_notice"])

        # Exact relationship filtering on movie drill-down
        exact_movie = self.client.get("/api/music/search?q=Roja&search_type=movie&exact=true&language=tamil&live=false", headers=self.headers).get_json()
        self.assertEqual([t["provider_track_id"] for t in exact_movie["tracks"]], ["br-1"])

        # All 37 years (1990..2026) returned by /browse?type=year and /archive/status
        years = self.client.get("/api/music/browse?type=year", headers=self.headers).get_json()
        self.assertEqual(years["total"], 37)

        # Year sync records history cleanly
        hist = sync_tamil_archive_year(
            1992,
            region_code="IN",
            fetcher=lambda **_k: [{
                "provider_track_id": "br-1",
                "title": 'Roja Janeman (From "Roja")',
                "artist": "A.R. Rahman",
                "album": "Roja (Original Motion Picture Soundtrack)",
                "genre": "Tamil",
                "language": "tamil",
                "release_date": "1992-08-15T08:00:00Z",
                "is_available": True,
            }],
        )
        self.assertEqual(hist["sync_type"], "tamil_year_1992")
        self.assertEqual(hist["status"], "success")


if __name__ == "__main__":
    unittest.main()
