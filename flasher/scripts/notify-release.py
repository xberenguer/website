#!/usr/bin/env python3
"""Choose an eligible, checked release before requesting a signed catalog sync."""
import argparse
import importlib.util
from pathlib import Path
import time


HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('release_sync', HERE / 'sync-releases.py')
SYNC = importlib.util.module_from_spec(spec)
spec.loader.exec_module(SYNC)


def ready_release(config, github, repository, event, event_tag, *, published_tag='', attempts=30, interval=20):
    project = next((name for name, repo in SYNC.REPOSITORIES.items() if repo == repository), None)
    SYNC.need(project is not None, 'The caller is not a configured firmware source')
    entries = [item for item in config['projects'] if item['project'] == project]
    SYNC.need(len(entries) == 1 and entries[0]['repository'] == repository,
              'The caller does not match the release configuration')
    if published_tag:
        SYNC.need(project in ('seeder', 'blackjack-phoenix-link') and event in ('push', 'workflow_dispatch'),
                  'An explicit tag requires an approved publisher job')
    else:
        SYNC.need(event in ('release', 'workflow_dispatch'), 'A release or manual sync is required')
    expected_tag = published_tag or (event_tag if event == 'release' else None)
    source = entries[0]
    release = SYNC.selected_release(github, source)
    if expected_tag is not None and release.get('tag_name') != expected_tag:
        return False

    tag = SYNC.release_metadata(release, repository, allow_prerelease=source.get('channel') == 'development')
    commit = SYNC.source_commit(github, repository, tag)
    for attempt in range(attempts):
        try:
            SYNC.successful_checks(github, repository, commit, source.get('requiredChecks', []))
        except SYNC.Invalid:
            if attempt == attempts - 1:
                raise
            time.sleep(interval)
        else:
            return True
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repository', required=True)
    parser.add_argument('--event', required=True, choices=['release', 'workflow_dispatch', 'push'])
    parser.add_argument('--tag', default='')
    parser.add_argument('--published-tag', default='')
    args = parser.parse_args()
    config = SYNC.strict_json((HERE.parent / 'releases.config.json').read_bytes())
    try:
        ready = ready_release(config, SYNC.GitHub(), args.repository, args.event, args.tag,
                              published_tag=args.published_tag)
    except SYNC.Invalid as error:
        parser.exit(1, f'Flasher notification stopped. {error}\n')
    print('ready=true' if ready else 'ready=false')
    if ready:
        project = next(name for name, repo in SYNC.REPOSITORIES.items() if repo == args.repository)
        print('project=' + project)


if __name__ == '__main__':
    main()
