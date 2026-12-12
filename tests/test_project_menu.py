"""Regression coverage for project menus in an issue comparison."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from guide_coverage import audit
from guide_versions import attach_version_guides
from zhitu import load_guide


class ProjectMenuTest(unittest.TestCase):
    def test_issue_exceptions_cannot_waive_an_entry(self):
        entry = {'file': 'Gateway.java', 'symbol': 'Gateway#handle()'}
        inventory = {
            'versions': [{'tree': 'tree', 'graph': 'graph', 'ref': 'HEAD'}],
            'snapshots': {'graph': {
                'files': ['Gateway.java', 'Proxy.java'],
                'anchors': [{**entry, 'entry': 'HTTP'}],
            }},
        }
        for status in ('out-of-scope', 'support'):
            with self.subTest(status=status):
                guide = {
                    'features': [{'area': 'AI', 'section': '代理', 'label': '切换凭证', 'file': 'Proxy.java'}],
                    'scenarios': [{'title': '凭证异常', 'steps': [{'title': '切换', 'file': 'Proxy.java'}]}],
                    'coverage': {'tree': 'tree', 'exceptions': [
                        {'status': status, 'reason': '本次审阅涉及代理', 'entries': [entry]},
                    ]},
                }
                result = audit(inventory, guide)
                self.assertFalse(result['complete'])
                self.assertEqual(result['missingEntries'], [{**entry, 'missing': ['features', 'scenarios']}])

    def test_unpublished_or_issue_scoped_guide_cannot_replace_project_menu_in_a_review(self):
        tree = 'a' * 40
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'guide.json'
            history = path.with_suffix('.history')
            archive = history / (tree + '.json')
            version = {'ref': 'HEAD', 'tree': tree, 'graph': 'target'}
            anchor = {'file': 'proxy.py', 'line': 1}
            feature = {'area': 'Proxy', 'section': 'Retry', 'label': 'Fallback', **anchor}
            for scope in (None, 'issue', 'out-of-scope'):
                with self.subTest(scope=scope):
                    guide = {'features': [feature]}
                    if scope:
                        history.mkdir(exist_ok=True)
                        guide['coverage'] = {'tree': tree}
                        if scope == 'issue':
                            guide['scope'] = 'issue'
                        else:
                            guide['coverage']['exceptions'] = [{'status': scope, 'reason': 'Issue only'}]
                        archive.write_text(json.dumps(guide))
                    meta = {'versions': [version], 'baseGraphs': {}, 'guide': guide, 'review': {'groups': []}}
                    attach_version_guides(tmp, meta, path, load_guide)
                    self.assertEqual(meta['guidesByGraph'], {})
                    self.assertNotIn('draftGuidesByGraph', meta)
                    with self.assertRaises(ValueError):
                        attach_version_guides(tmp, meta, path, load_guide, require_reviewed=True)

    def test_export_keeps_both_project_features_and_binds_review_to_comparison(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            repo = directory / 'repo'
            repo.mkdir()

            def git(*args):
                return subprocess.check_output(['git', '-C', repo, *args], text=True).strip()

            def run(name, *args):
                subprocess.run([sys.executable, '-B', ROOT / 'scripts' / name, *args],
                               check=True, capture_output=True, text=True)

            git('init', '-q')
            git('config', 'user.name', 'Reader test')
            git('config', 'user.email', 'test@example.invalid')
            for name in ('gateway', 'proxy'):
                (repo / (name + '.py')).write_text('enabled = True\n')
            git('add', '.')
            git('commit', '-qm', 'base')
            (repo / 'proxy.py').write_text('enabled = False\n')
            git('commit', '-qam', 'review')

            inventory = directory / 'inventory.json'
            candidate = directory / 'candidate.json'
            guide = directory / 'published.json'
            review = directory / 'review.json'
            html = directory / 'reader.html'
            common = ['--repo', repo, '--ref', 'HEAD', '--ref', 'HEAD^', '--base', 'HEAD^',
                      '--output', html, '--cache-dir', directory / 'cache']
            run('zhitu.py', *common, '--inventory', inventory, '--inventory-only')
            tree = git('rev-parse', 'HEAD^{tree}')
            project = {'features': [], 'scenarios': [], 'coverage': {'tree': tree}}
            for name in ('gateway', 'proxy'):
                path = name + '.py'
                project['features'].append({'id': name, 'area': name, 'section': name, 'label': name, 'file': path})
                project['scenarios'].append({
                    'id': name, 'title': name, 'features': [name], 'entryStages': ['read'], 'outcomeStages': ['read'],
                    'stages': [{'id': 'read', 'title': name, 'steps': [{'title': name, 'file': path}]}], 'relations': [],
                })
            for ref in ('HEAD^', 'HEAD'):
                project['coverage']['tree'] = git('rev-parse', ref + '^{tree}')
                candidate.write_text(json.dumps(project))
                run('guide_coverage.py', '--inventory', inventory, '--ref', ref, '--guide', candidate, '--publish-to', guide)
            review.write_text(json.dumps({'title': 'Issue', 'groups': [
                {'title': 'Proxy change', 'scenarioId': 'proxy', 'files': ['proxy.py']}]}))
            run('zhitu.py', *common, '--guide', guide, '--review', review, '--require-reviewed')

            catalog = json.loads(re.search(r'window\.catalog=(.*?);</script>', html.read_text()).group(1))
            target = catalog['versions'][0]
            menu = catalog['guidesByGraph'][target['graph']]
            self.assertEqual([item['id'] for item in menu['features']], ['gateway', 'proxy'])
            self.assertEqual([item['title'] for item in menu['scenarios']], ['gateway', 'proxy'])
            self.assertNotIn('review', menu)
            self.assertNotIn('review', catalog.get('guide', {}))
            self.assertEqual(catalog['review'], json.loads(review.read_text()))
            self.assertEqual(catalog['reviewVersion'], {'tree': tree, 'base': git('rev-parse', 'HEAD^')})
            self.assertIn(catalog['baseGraphs'][target['base']], catalog['guidesByGraph'])
            self.assertIn(catalog['versions'][1]['diff'], catalog['flowReviews'])


if __name__ == '__main__':
    unittest.main()
