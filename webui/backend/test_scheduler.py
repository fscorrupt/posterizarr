"""Unit tests for restarting the scheduler and changing its settings."""

import asyncio
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import scheduler as scheduler_module  # noqa: E402


class SchedulerRestartTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        docker_patch = mock.patch.object(scheduler_module, "IS_DOCKER", False)
        docker_patch.start()
        self.addCleanup(docker_patch.stop)

        base_dir = Path(temp_dir.name)
        config = {
            "enabled": True,
            "timezone": "Europe/Berlin",
            "schedules": [{"time": "03:00", "mode": "normal", "frequency": "daily"}],
        }
        (base_dir / "scheduler.json").write_text(json.dumps(config), encoding="utf-8")
        self.scheduler = scheduler_module.PosterizarrScheduler(base_dir, base_dir / "Posterizarr.ps1")
        self.scheduler.start()
        await asyncio.sleep(0.05)

    async def asyncTearDown(self):
        self.scheduler.stop()
        await asyncio.sleep(0.05)

    async def test_restart_keeps_schedules_active(self):
        self.scheduler.restart()
        await asyncio.sleep(0.05)

        status = self.scheduler.get_status()
        self.assertTrue(status["running"])
        self.assertEqual(len(status["active_jobs"]), 1)
        self.assertIsNotNone(status["next_run"])

    async def test_timezone_change_while_running(self):
        self.scheduler.update_config({"timezone": "America/Chicago"})
        self.scheduler.restart()
        await asyncio.sleep(0.05)

        job = self.scheduler.scheduler.get_jobs()[0]
        self.assertEqual(str(job.next_run_time.tzinfo), "America/Chicago")
        self.assertEqual(job.next_run_time.hour, 3)

    async def test_stop_removes_active_jobs(self):
        self.scheduler.stop()
        await asyncio.sleep(0.05)

        status = self.scheduler.get_status()
        self.assertFalse(status["running"])
        self.assertEqual(status["active_jobs"], [])
        self.assertIsNone(status["next_run"])


if __name__ == "__main__":
    unittest.main()
