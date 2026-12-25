"""Test Blood as an independent two-device project, before and after first publication."""
import copy
import json
import unittest

from test_sync_releases import COMMIT, NODE, ROOT, S, Provider, repair_image


class BloodTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.config=json.loads((ROOT/'releases.config.json').read_bytes())
        cls.project=next(p for p in cls.config['projects'] if p['project']=='blackjack-blood')
        cls.catalog=json.loads((ROOT/'catalog.json').read_bytes())
        cls.catalog['projects']=[p for p in cls.catalog['projects'] if p['id']!='blackjack-blood']
        for name in ('releases','recoveryReleases'):
            cls.catalog[name]=[r for r in cls.catalog.get(name,[]) if r['project']!='blackjack-blood']

    def setUp(self):
        self.provider=Provider(self.catalog,{'projects':[self.project]})
        self.meta=self.provider.meta[S.BJ.BLOOD_REPO]

    def entries(self):
        return S.BJ.releases(S,self.project,self.meta,COMMIT,self.provider)[0]

    def test_install_then_upgrade_preserves_original(self):
        rows=self.entries()
        self.assertEqual([r['device'] for r in rows],['sticks3','waveshare175c'])
        self.assertTrue(all(r['project']=='blackjack-blood' for r in rows))
        self.assertEqual([p['address'] for p in rows[1]['parts']],[0x200000])
        first=S.apply_entries(self.catalog,rows)
        self.assertEqual(first['releases'][:-2],self.catalog['releases'])
        self.assertEqual(first,S.apply_entries(first,rows))
        self.provider=Provider(first,{'projects':[self.project]})
        self.meta=self.provider.meta[S.BJ.BLOOD_REPO]
        second=S.apply_entries(first,self.entries())
        self.assertEqual(second['recoveryReleases'][-2:],rows)
        self.assertEqual(second['releases'][:-2],self.catalog['releases'])

    def test_mixed_releases_and_missing_device_rejected(self):
        rows=self.entries()
        for subset in [rows[:1],rows[::-1],rows[1:]]:
            with self.assertRaises(S.Invalid):
                S.apply_entries(self.catalog,subset)
        bad=copy.deepcopy(rows)
        bad[1]['upstream']['commit']='a'*40
        with self.assertRaises(S.Invalid):
            S.apply_entries(self.catalog,bad)

    def test_wrong_board_or_version_rejected_even_with_coherent_hashes(self):
        for device,offset in [('sticks3',48),('waveshare175c',80),('waveshare175c',2)]:
            self.setUp()
            data={a['name']:self.provider.data[a['browser_download_url']] for a in self.meta['assets']}
            manifest=json.loads(data['flasher-release.json'])
            row=next(r for r in manifest['releases'] if r['device']==device)
            name=row['files'][0]['id']
            app=bytearray(data[name])
            app[offset]^=1
            repair_image(app,0)
            data[name]=bytes(app)
            if device=='sticks3':
                merged=row['files'][1]['id']
                data[merged]=data[merged][:65536]+app
            for file in row['files']:
                file['sha256']=S.sha(data[file['id']])
            data['flasher-release.json']=S.encoded(manifest)
            data['SHA256SUMS']=''.join(S.sha(b)+'  '+n+'\n' for n,b in data.items() if n!='SHA256SUMS').encode()
            for a in self.meta['assets']:
                blob=data[a['name']]
                self.provider.data[a['browser_download_url']]=blob
                a.update(size=len(blob),digest='sha256:'+S.sha(blob))
            with self.assertRaisesRegex(S.Invalid,'Blood image'):
                self.entries()

    def test_required_checks_and_repository_are_fixed(self):
        for change in (dict(repository=S.REPOSITORIES['blackjack']),dict(requiredChecks=['native'])):
            with self.assertRaises(S.Invalid):
                S.BJ.releases(S,dict(self.project,**change),self.meta,COMMIT,self.provider)

    def test_targeted_sync_leaves_all_other_projects_unchanged(self):
        catalog=json.loads((ROOT/'catalog.json').read_bytes())
        provider=Provider(catalog,{'projects':[self.project]})
        result,blobs,status=S.sync(ROOT,self.config,provider,NODE,'blackjack-blood')
        current=next(p for p in status['projects'] if p['project']=='blackjack-blood')
        self.assertEqual(current['state'],'current',current['message'])
        self.assertEqual(len(blobs),3)
        others=lambda c:[r for r in c['releases'] if r['project']!='blackjack-blood']
        self.assertEqual(others(result),others(catalog))
        self.assertEqual({repo for repo,_ in provider.calls},{S.BJ.BLOOD_REPO})
