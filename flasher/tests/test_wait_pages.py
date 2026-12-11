"""Commit-bound Pages wait regressions; no network or deployment calls."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('wait_pages', Path(__file__).resolve().parents[1] / 'scripts/wait-pages.py')
W = importlib.util.module_from_spec(spec)
spec.loader.exec_module(W)
REPO = 'owner/site'
COMMIT = 'a' * 40
OTHER = 'b' * 40
PREFIX = 'repos/' + REPO + '/'


def build(status, commit=COMMIT, number=1):
    return {'status': status, 'commit': commit,
            'url': 'https://api.github.com/' + PREFIX + 'pages/builds/' + str(number)}


def run(status='completed', conclusion='success', commit=COMMIT):
    return {'id': 10, 'status': status, 'conclusion': conclusion, 'head_sha': commit,
            'path': 'dynamic/pages/pages-build-deployment', 'event': 'dynamic',
            'name': 'pages build and deployment', 'html_url': 'https://github.com/owner/site/actions/runs/10'}


class Fixture:
    def __init__(self, latest, selected=(), head=COMMIT, mode='legacy', runs=None, jobs=None):
        self.latest = list(latest)
        self.selected = list(selected)
        self.calls = []
        self.head, self.mode, self.now = head, mode, 0
        self.runs = list(runs if runs is not None else [run()])
        self.jobs = jobs if jobs is not None else [{'name': 'deploy', 'status': 'completed', 'conclusion': 'success'}]

    def request(self, method, endpoint):
        self.calls.append((method, endpoint))
        if endpoint == PREFIX + 'pages':
            return {'build_type': self.mode, 'source': {'branch': 'main', 'path': '/'}}
        if endpoint == PREFIX + 'git/ref/heads/main':
            return {'object': {'sha': self.head}}
        if endpoint.startswith(PREFIX + 'actions/runs?'):
            result = self.runs.pop(0) if len(self.runs) > 1 else self.runs[0]
            return {'workflow_runs': [] if result is None else [result]}
        if endpoint.endswith('/jobs?per_page=100'):
            return {'total_count': len(self.jobs), 'jobs': self.jobs}
        if method == 'POST':
            return {'url': 'https://api.github.com/' + PREFIX + 'pages/builds/2'}
        rows = self.latest if endpoint.endswith('/latest') else self.selected
        if len(rows) > 1:
            return rows.pop(0)
        return rows[0]

    def sleep(self, seconds):
        self.now += seconds

    def run(self, **kwargs):
        return W.wait(REPO, COMMIT, self, timeout=6, interval=1, trigger_grace=2,
                      clock=lambda: self.now, sleep=self.sleep, emit=lambda *a, **k: None, **kwargs)

    def posts(self):
        return [c for c in self.calls if c[0] == 'POST']


class PagesWaitTests(unittest.TestCase):
    def test_matching_finished_build_needs_no_new_request(self):
        f = Fixture([build('built')])
        self.assertEqual(f.run()['commit'], COMMIT)
        self.assertEqual(f.posts(), [])

    def test_existing_live_build_is_reused_and_waited_to_completion(self):
        f = Fixture([build('queued')], [build('building'), build('built')])
        result = f.run()
        self.assertEqual(result['status'], 'built')
        self.assertFalse(result['requested'])
        self.assertEqual(f.posts(), [])
        self.assertGreaterEqual(f.now, 2)

    def test_automatic_build_appearing_during_grace_is_reused(self):
        f = Fixture([build('built', OTHER), build('queued')], [build('built')])
        self.assertFalse(f.run()['requested'])
        self.assertEqual(f.posts(), [])

    def test_missing_automatic_build_is_requested_exactly_once(self):
        f = Fixture([build('built', OTHER)], [build('queued', number=2), build('built', number=2)])
        self.assertTrue(f.run()['requested'])
        self.assertEqual(f.posts(), [('POST', PREFIX + 'pages/builds')])
        self.assertGreaterEqual(f.now, 2)

    def test_failed_old_attempt_gets_one_fresh_attempt(self):
        f = Fixture([build('errored')], [build('built', number=2)])
        self.assertTrue(f.run()['requested'])
        self.assertEqual(len(f.posts()), 1)

    def test_selected_build_failure_is_reported_without_another_request(self):
        f = Fixture([build('errored')], [build('errored', number=2)])
        with self.assertRaisesRegex(W.DeploymentError, 'deployment failed'):
            f.run()
        self.assertEqual(len(f.posts()), 1)

    def test_unrelated_success_cannot_satisfy_publication(self):
        f = Fixture([build('built', OTHER)], [build('built', OTHER, 2)])
        with self.assertRaisesRegex(W.DeploymentError, 'different commit'):
            f.run()

    def test_main_advance_refuses_to_request_wrong_publication(self):
        f = Fixture([build('built', OTHER)], head=OTHER)
        with self.assertRaisesRegex(W.DeploymentError, 'Main advanced'):
            f.run()
        self.assertEqual(f.posts(), [])

    def test_build_that_never_finishes_has_a_bounded_timeout(self):
        f = Fixture([build('building')], [build('building')])
        with self.assertRaisesRegex(W.DeploymentError, 'Timed out'):
            f.run()
        self.assertEqual(f.now, 6)
        self.assertEqual(f.posts(), [])

    def test_wrong_pages_source_is_not_silently_changed(self):
        f = Fixture([build('built')], mode='workflow')
        with self.assertRaisesRegex(W.DeploymentError, 'source'):
            f.run()
        self.assertEqual(f.posts(), [])

    def test_built_is_not_enough_while_actual_deployment_is_running(self):
        f = Fixture([build('built')], [build('built')],
                    runs=[run('in_progress', None), run()])
        result = f.run()
        self.assertEqual(result['deployment_run_id'], 10)
        self.assertGreaterEqual(f.now, 1)
        self.assertEqual(f.posts(), [])

    def test_unrelated_green_workflow_cannot_replace_actual_pages_deploy(self):
        wrong = run()
        wrong['path'] = '.github/workflows/flasher-checks.yml'
        f = Fixture([build('built')], [build('built')], runs=[wrong])
        with self.assertRaisesRegex(W.DeploymentError, 'Timed out'):
            f.run()
        self.assertEqual(f.posts(), [])

    def test_finished_build_with_late_actions_index_is_not_requested_again(self):
        f = Fixture([build('built')], [build('built')],
                    runs=[None, None, None, None, run()])
        self.assertEqual(f.run()['deployment_run_id'], 10)
        self.assertGreater(f.now, 2)  # index appeared after the trigger grace.
        self.assertEqual(f.posts(), [])

    def test_green_run_must_include_successful_deploy_job(self):
        f = Fixture([build('built')], jobs=[{'name': 'build', 'status': 'completed', 'conclusion': 'success'}])
        with self.assertRaisesRegex(W.DeploymentError, 'no successful deployment job'):
            f.run()

    def test_cross_repository_and_unidentified_build_urls_are_rejected(self):
        for url in ['https://api.github.com/repos/other/site/pages/builds/1',
                    'https://example.com/repos/owner/site/pages/builds/1',
                    'https://api.github.com/repos/owner/site/pages/builds/latest']:
            with self.subTest(url=url), self.assertRaises(W.DeploymentError):
                W.build_endpoint({'url': url}, REPO)

    def test_transport_rejects_unexpected_operation_before_network(self):
        c = W.GitHub(REPO, 'not-a-real-token')
        for method, endpoint in [('POST', PREFIX + 'pages'), ('GET', 'repos/other/site/pages'),
                                 ('DELETE', PREFIX + 'pages/builds/1')]:
            with self.subTest(method=method, endpoint=endpoint), self.assertRaises(W.DeploymentError):
                c.request(method, endpoint)


if __name__ == '__main__':
    unittest.main()
