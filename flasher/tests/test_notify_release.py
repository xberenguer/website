"""Verify release notifications without minting a token or dispatching a workflow."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('notify_release', ROOT / 'scripts/notify-release.py')
NOTIFY = importlib.util.module_from_spec(spec)
spec.loader.exec_module(NOTIFY)
CONFIG = NOTIFY.SYNC.strict_json((ROOT / 'releases.config.json').read_bytes())
BLACKJACK = 'xberenguer/blackjack-trainer'
COMMIT = 'a' * 40
TAG = 'v0.12.9'


class Provider:
    def __init__(self, states=('success',), *, tag=TAG, required_checks=('native',), prerelease=False):
        self.calls = []
        self.states = iter(states)
        self.tag = tag
        self.required_checks = required_checks
        self.prerelease = prerelease

    def metadata(self, repository, endpoint):
        self.calls.append(endpoint)
        if endpoint in ('releases/latest', 'releases?per_page=20'):
            release = {'tag_name': self.tag, 'id': 21, 'draft': False, 'prerelease': self.prerelease,
                       'published_at': '2026-12-02T19:16:53Z',
                       'html_url': f'https://github.com/{repository}/releases/tag/{self.tag}'}
            return [release] if endpoint == 'releases?per_page=20' else release
        if endpoint == f'git/ref/tags/{self.tag}':
            return {'ref': f'refs/tags/{self.tag}', 'object': {'type': 'commit', 'sha': COMMIT}}
        if endpoint == f'commits/{COMMIT}/check-runs?per_page=100':
            state = next(self.states)
            rows = [] if state is None else [
                {'name': name, 'id': 10 + index, 'app': {'slug': 'github-actions'}, 'head_sha': COMMIT,
                 'status': 'in_progress' if state == 'pending' else 'completed',
                 'conclusion': None if state == 'pending' else state}
                for index, name in enumerate(self.required_checks)
            ]
            return {'total_count': len(rows), 'check_runs': rows}
        raise AssertionError(f'Unexpected endpoint {endpoint}')


class NotifyReleaseTests(unittest.TestCase):
    def test_release_waits_until_native_succeeds(self):
        provider = Provider((None, 'pending', 'success'))
        with patch.object(NOTIFY.time, 'sleep') as sleep:
            self.assertTrue(NOTIFY.ready_release(CONFIG, provider, BLACKJACK, 'release', TAG))
        self.assertEqual(sleep.call_count, 2)

    def test_failed_native_check_times_out(self):
        provider = Provider(('failure', 'failure'))
        with patch.object(NOTIFY.time, 'sleep') as sleep:
            with self.assertRaisesRegex(NOTIFY.SYNC.Invalid, 'native'):
                NOTIFY.ready_release(CONFIG, provider, BLACKJACK, 'release', TAG, attempts=2)
        self.assertEqual(sleep.call_count, 1)

    def test_manual_catch_up_selects_latest_and_ignores_older_release_events(self):
        provider = Provider()
        self.assertFalse(NOTIFY.ready_release(CONFIG, provider, BLACKJACK, 'release', 'v0.12.8'))
        self.assertEqual(provider.calls, ['releases/latest'])
        self.assertTrue(NOTIFY.ready_release(CONFIG, provider, BLACKJACK, 'workflow_dispatch', ''))

    def test_unknown_repositories_never_call_github(self):
        provider = Provider()
        with self.assertRaisesRegex(NOTIFY.SYNC.Invalid, 'not a configured firmware source'):
            NOTIFY.ready_release(CONFIG, provider, 'someone/blackjack-trainer', 'release', TAG)
        self.assertEqual(provider.calls, [])

    def test_seeder_publisher_can_supply_the_latest_tag(self):
        project = next(entry for entry in CONFIG['projects'] if entry['project'] == 'seeder')
        tag = 'v2.2.1-ports.1'
        for event in ('push', 'workflow_dispatch'):
            with self.subTest(event=event):
                provider = Provider(tag=tag, required_checks=project['requiredChecks'])
                self.assertTrue(NOTIFY.ready_release(CONFIG, provider, project['repository'], event, '',
                                                     published_tag=tag))
                self.assertEqual(len(provider.calls), 3)

    def test_only_approved_publishers_can_use_an_explicit_tag(self):
        provider = Provider()
        with self.assertRaisesRegex(NOTIFY.SYNC.Invalid, 'requires an approved publisher'):
            NOTIFY.ready_release(CONFIG, provider, BLACKJACK, 'workflow_dispatch', '', published_tag=TAG)
        self.assertEqual(provider.calls, [])

    def test_dual_boot_publisher_requires_its_exact_checked_latest_tag(self):
        project = next(entry for entry in CONFIG['projects'] if entry['project'] == 'blackjack-phoenix-link')
        tag = 'v0.1.3'
        for event in ('push', 'workflow_dispatch'):
            with self.subTest(event=event):
                provider = Provider(tag=tag, required_checks=project['requiredChecks'])
                self.assertTrue(NOTIFY.ready_release(CONFIG, provider, project['repository'], event, '',
                                                     published_tag=tag))
                self.assertEqual(len(provider.calls), 3)
        provider = Provider(tag=tag, required_checks=project['requiredChecks'])
        self.assertFalse(NOTIFY.ready_release(CONFIG, provider, project['repository'], 'push', '',
                                             published_tag='v0.1.2'))
        self.assertEqual(provider.calls, ['releases/latest'])
        provider = Provider()
        with self.assertRaisesRegex(NOTIFY.SYNC.Invalid, 'release or manual sync'):
            NOTIFY.ready_release(CONFIG, provider, project['repository'], 'push', '')
        self.assertEqual(provider.calls, [])

    def test_wanted_development_channel_accepts_a_published_prerelease(self):
        provider = Provider(required_checks=('host',), prerelease=True)
        self.assertTrue(NOTIFY.ready_release(CONFIG, provider, 'xberenguer/wanted-dead-or-a-wild', 'release', TAG))
        self.assertEqual(provider.calls[0], 'releases?per_page=20')
