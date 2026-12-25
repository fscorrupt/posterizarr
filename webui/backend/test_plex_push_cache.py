"""Unit tests for the cache of artwork uploaded to Plex."""

import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from plex_push_service import PlexPushCache  # noqa: E402


class PlexPushCacheTests(unittest.TestCase):
    def setUp(self):
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.item_dir = Path(temp_dir.name).resolve() / "Movies" / "Heat (1995)"
        self.item_dir.mkdir(parents=True)
        self.cache = PlexPushCache(Path(temp_dir.name) / "plex_push_cache.db")

    def _record(self, filename: str, asset_type: str) -> Path:
        path = self.item_dir / filename
        path.write_bytes(filename.encode())
        stat = path.stat()
        self.assertTrue(
            self.cache.record_push(str(path), stat.st_mtime, stat.st_size, rating_key="1", asset_type=asset_type)
        )
        return path

    def test_poster_and_background_are_both_in_sync(self):
        poster = self._record("poster.jpg", "poster")
        background = self._record("background.jpg", "background")

        self.assertTrue(self.cache.is_asset_in_sync(poster))
        self.assertTrue(self.cache.is_asset_in_sync(background))

    def test_new_poster_file_replaces_the_old_entry(self):
        self._record("poster.jpg", "poster")
        new_poster = self._record("poster.png", "poster")

        self.assertEqual(self.cache.get_entry(rating_key="1")["asset_path"], new_poster.as_posix())
        self.assertFalse(self.cache.is_asset_in_sync(self.item_dir / "poster.jpg"))


if __name__ == "__main__":
    unittest.main()
