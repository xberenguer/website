#!/usr/bin/env python3
"""Wait for this publication's legacy Pages build before checking its live bytes.

A matching automatic build is reused. A missing/previously failed build is
requested once, after checking that main still names the expected commit.
"""
import argparse
import json
import os
from pathlib import Path
import re
import time
import urllib.error
import urllib.request


class DeploymentError(RuntimeError):
    pass


class GitHub:
    def __init__(self, repository, token):
        if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repository) or any(
                part in {'.', '..'} for part in repository.split('/')):
            raise DeploymentError('Invalid GitHub repository')
        if not token:
            raise DeploymentError('GH_TOKEN is required')
        self.prefix = 'repos/' + repository + '/'
        self.token = token

    def request(self, method, endpoint):
        if not endpoint.startswith(self.prefix) or not re.fullmatch(
                re.escape(self.prefix) + r'(?:pages(?:/builds(?:/(?:latest|[0-9]+))?)?|git/ref/heads/main|actions/runs\?head_sha=[0-9a-f]{40}&per_page=20|actions/runs/[0-9]+/jobs\?per_page=100)', endpoint):
            raise DeploymentError('Unexpected Pages API endpoint')
        if method not in {'GET', 'POST'} or (method == 'POST' and endpoint != self.prefix + 'pages/builds'):
            raise DeploymentError('Unexpected Pages API operation')
        request = urllib.request.Request('https://api.github.com/' + endpoint, method=method,
            headers={'Authorization': 'Bearer ' + self.token,
                     'Accept': 'application/vnd.github+json',
                     'X-GitHub-Api-Version': '2022-11-28',
                     'User-Agent': 'Firmware-Pages-Deployment'})

        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *args, **kwargs):
                raise DeploymentError('Pages API redirect rejected')

        try:
            with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as response:
                data = response.read(1048577)
        except urllib.error.HTTPError as error:
            if method == 'GET' and endpoint == self.prefix + 'pages/builds/latest' and error.code == 404:
                return {}
            raise DeploymentError('Pages API HTTP ' + str(error.code)) from None
        except OSError:
            raise DeploymentError('Pages API request failed') from None
        if len(data) > 1048576:
            raise DeploymentError('Pages API response exceeds limit')
        return json.loads(data)


def build_endpoint(value, repository):
    prefix = 'https://api.github.com/repos/' + repository + '/pages/builds/'
    url = value.get('url', '')
    if not isinstance(url, str) or not url.startswith(prefix) or not re.fullmatch(r'[0-9]+', url[len(prefix):]):
        raise DeploymentError('Pages build lacks a repository-bound identity')
    return url.removeprefix('https://api.github.com/')


def deployment_run(client, prefix, commit):
    """Pages build status alone must not stand in for the deployment job."""
    value = client.request('GET', prefix + 'actions/runs?head_sha=' + commit + '&per_page=20')
    rows = [r for r in value.get('workflow_runs', [])
            if r.get('head_sha') == commit and r.get('event') == 'dynamic'
            and r.get('path') == 'dynamic/pages/pages-build-deployment'
            and r.get('name') == 'pages build and deployment'
            and r.get('conclusion') != 'cancelled']
    if not rows:
        return None
    row = max(rows, key=lambda r: r['id'])
    if row.get('status') == 'completed' and row.get('conclusion') == 'success':
        jobs = client.request('GET', prefix + 'actions/runs/' + str(row['id']) + '/jobs?per_page=100')
        if jobs.get('total_count', 0) > 100 or not any(
                j.get('name') == 'deploy' and j.get('status') == 'completed'
                and j.get('conclusion') == 'success' for j in jobs.get('jobs', [])):
            raise DeploymentError('Pages run has no successful deployment job')
    return row


def wait(repository, commit, client, timeout=900, interval=10, trigger_grace=20,
         clock=time.monotonic, sleep=time.sleep, emit=print):
    if not re.fullmatch(r'[0-9a-f]{40}', commit or ''):
        raise DeploymentError('Expected a complete publication commit')
    if not 1 <= timeout <= 1200 or not 0 < interval <= 30 or not 0 <= trigger_grace <= 60:
        raise DeploymentError('Invalid bounded deployment wait')
    prefix = 'repos/' + repository + '/'
    pages = client.request('GET', prefix + 'pages')
    if pages.get('build_type') != 'legacy' or pages.get('source') != {'branch': 'main', 'path': '/'}:
        raise DeploymentError('Pages source is not the configured legacy branch build')
    started = clock()
    chosen = None
    requested = False
    history = []
    previous = None
    while True:
        value = client.request('GET', chosen or prefix + 'pages/builds/latest')
        actual, status = value.get('commit'), value.get('status')
        if chosen and actual and actual != commit:
            raise DeploymentError('Pages built a different commit; publication was superseded')
        matching = actual == commit
        state = (actual, status)
        if state != previous:
            history.append({'commit': actual, 'status': status, 'seconds': round(clock() - started, 3)})
            emit('Pages ' + str(status or 'not started') + (' for expected commit' if matching else ' for another commit'), flush=True)
            previous = state
        if matching:
            build_endpoint(value, repository)
            if status == 'built':
                # A build already exists even while Actions' index is late.
                # Pin it and wait; never POST a duplicate just because its
                # deployment run is not visible yet.
                chosen = build_endpoint(value, repository)
                run = deployment_run(client, prefix, commit)
                if run and run.get('status') == 'completed' and run.get('conclusion') == 'success':
                    return {'status': 'built', 'commit': commit, 'build_url': value['url'],
                            'deployment_run_id': run['id'], 'deployment_run_url': run['html_url'],
                            'requested': requested, 'history': history,
                            'seconds': round(clock() - started, 3)}
                if run and run.get('status') != 'completed':
                    chosen = build_endpoint(value, repository)
                elif chosen and run:
                    raise DeploymentError('Pages deployment job failed for the expected commit')
            if status in {'queued', 'building'}:
                chosen = build_endpoint(value, repository)
            elif status == 'errored':
                if chosen:
                    raise DeploymentError('Pages deployment failed for the expected commit')
                # A failed earlier deployment can be retried once. Never
                # repeatedly request/cancel a live build for the same commit.
            elif status != 'built':
                raise DeploymentError('Unexpected Pages build status')
        if clock() - started >= timeout:
            raise DeploymentError('Timed out waiting for the expected Pages commit')
        if chosen is None and (clock() - started >= trigger_grace or (matching and status == 'errored')):
            head = client.request('GET', prefix + 'git/ref/heads/main')
            if head.get('object', {}).get('sha') != commit:
                raise DeploymentError('Main advanced before Pages request; publication was superseded')
            requested = True
            chosen = build_endpoint(client.request('POST', prefix + 'pages/builds'), repository)
            emit('Requested one Pages build for the expected main commit', flush=True)
        sleep(min(interval, max(0, timeout - (clock() - started))))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repository', required=True)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--timeout', type=float, default=900)
    parser.add_argument('--interval', type=float, default=10)
    parser.add_argument('--trigger-grace', type=float, default=20)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    try:
        result = wait(args.repository, args.commit, GitHub(args.repository, os.environ.get('GH_TOKEN')),
                      args.timeout, args.interval, args.trigger_grace)
    except (DeploymentError, ValueError, KeyError) as error:
        result = {'status': 'failed', 'commit': args.commit, 'message': str(error)}
        if args.output:
            args.output.write_text(json.dumps(result, indent=2) + '\n')
        raise SystemExit(result['message']) from None
    if args.output:
        args.output.write_text(json.dumps(result, indent=2) + '\n')
    print('Pages finished deploying the expected commit ' + result['commit'])


if __name__ == '__main__':
    main()
