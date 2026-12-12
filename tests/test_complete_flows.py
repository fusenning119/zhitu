"""Publication gates for rooted runtime flows, including archived guides on the same tree."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from guide_coverage import audit, check_refresh
from guide_flows import flow_issues
from guide_inventory import affected_side, guide_delta
from guide_store import publish_guide
from guide_versions import attach_version_guides
from zhitu import load_guide


def stage(key):
    return {'id': key, 'title': key, 'steps': [{'title': key, 'file': 'orders.py'}]}


def link(source, target):
    return {'from': source, 'to': target, 'label': 'transfer'}


def scene():
    return {'id': 'orders', 'title': '处理订单', 'entryStages': ['request', 'configure'],
            'outcomeStages': ['response', 'reject'], 'stages': list(map(stage, ['request', 'configure', 'cache',
                                                                             'check', 'response', 'reject'])),
            'relations': [link('request', 'check'), link('configure', 'cache'), link('cache', 'check'),
                          link('check', 'reject'), link('check', 'response')]}


class CompleteFlowTest(unittest.TestCase):
    def setUp(self):
        self.scene = scene()
        self.tree = 'a' * 40
        self.version = {'tree': self.tree, 'graph': 'graph', 'ref': 'HEAD'}
        self.snap = {'files': ['orders.py', 'tests/test_orders.py'], 'anchors': [], 'relations': [], 'blobs': {}}
        self.inv = {'projectKey': 'demo', 'branch': 'main', 'versions': [self.version],
                    'snapshots': {'graph': self.snap}}
        self.guide = {'features': [{'area': '订单', 'section': '入口', 'label': '下单', 'file': 'orders.py'}],
                      'scenarios': [self.scene], 'coverage': {'tree': self.tree}}

    def test_async_roots_branches_and_single_step_completion(self):
        self.assertTrue(audit(self.inv, self.guide)['complete'])
        only = dict(self.scene, entryStages=['done'], outcomeStages=['done'], stages=[stage('done')], relations=[])
        self.assertEqual(flow_issues({'scenarios': [only]}), [])
        self.assertTrue(flow_issues({'scenarios': [only, only]}))

    def test_distinct_components_cannot_pass_by_declaring_every_endpoint(self):
        self.scene['relations'].pop(2)
        self.scene['outcomeStages'].append('cache')
        self.assertIn('彼此分离', str(audit(self.inv, self.guide)['flowIssues']))

    def test_dead_ends_missing_roots_and_unreachable_cycles(self):
        self.scene['outcomeStages'] = ['response']
        self.assertIn('无法到达业务结果', str(flow_issues(self.guide)))
        for bad in (['absent'], [], ['request', 'request'], 'request'):
            with self.subTest(value=bad):
                self.scene['entryStages'] = bad
                self.assertIn('entryStages', str(flow_issues(self.guide)))
        self.scene['entryStages'] = ['request']
        self.scene['relations'].append(link('cache', 'configure'))
        self.assertIn('从业务入口无法到达', str(flow_issues(self.guide)))

    def test_stage_test_evidence_checked_and_included_in_incremental_review(self):
        step = {'title': '拒绝后原样返回', 'file': 'tests/test_orders.py', 'line': 2}
        self.scene['stages'][-1]['steps'].append(step)
        self.snap['lineCounts'] = {'tests/test_orders.py': 4}
        self.assertIn('evidence', str(audit(self.inv, self.guide)['flowIssues']))
        self.scene['stages'][-1]['steps'].remove(step)
        self.scene['stages'][-1]['evidence'] = [step]
        self.assertTrue(audit(self.inv, self.guide)['complete'])
        affected = affected_side(self.snap, set(), {'tests/test_orders.py'}, self.guide)
        self.assertEqual([s['title'] for s in affected['scenarios']], ['处理订单'])
        step['line'] = 5
        self.assertIn('invalidLine', str(audit(self.inv, self.guide)['issues']))
        step.update(file='orders.py', symbol='verify')
        del step['line']
        self.snap['anchors'] = [{'file': 'orders.py', 'symbol': 'verify', 'entry': '测试'}]
        self.scene['stages'][-1]['steps'].append(step)
        self.assertIn('evidence', str(audit(self.inv, self.guide)['flowIssues']))

    def test_renamed_business_flows_retain_their_id_during_incremental_refresh(self):
        old = affected_side(self.snap, set(), {'orders.py'}, self.guide)['scenarios']
        delta = dict(mode='incremental', fromTree='before', toTree='after', before={'scenarios': old})
        refresh = {'refresh': {'fromTree': 'before', 'scenarios': [
            {'title': '处理订单', 'current': '提交订单', 'reason': '更名', 'action': 'updated'}]}}
        changed = dict(self.scene, title='提交订单')
        self.assertEqual(check_refresh(refresh, delta, {}, {'提交订单': changed}), [])
        changed['id'] = 'removed-id'
        self.assertIn('changedScenarioId', str(check_refresh(refresh, delta, {}, {'提交订单': changed})))

    def test_flat_archive_and_checkpoint_are_reviewed_again_on_unchanged_tree(self):
        old = deepcopy(self.guide)
        old['scenarios'] = [{'title': '截取的分支', 'steps': [{'title': '条件', 'file': 'orders.py'}]}]
        with tempfile.TemporaryDirectory() as space:
            path = Path(space) / 'guide.json'
            archive = path.with_suffix('.history') / (self.tree + '.json')
            archive.parent.mkdir()
            archive.write_text(json.dumps(old))
            meta = {'guide': old, 'baseGraphs': {}, 'versions': [self.version]}
            attach_version_guides(space, meta, path, load_guide)
            self.assertEqual(meta['guidesByGraph']['graph']['scenarios'], old['scenarios'])
            with self.assertRaisesRegex(ValueError, '截取的分支'):
                attach_version_guides(space, meta, path, load_guide, require_reviewed=True)
            with self.assertRaisesRegex(ValueError, '需要归并'):
                publish_guide(path, self.inv, old)
            prior = dict(self.version, projectGuideReviewed=True, guide=old)
            self.assertEqual(guide_delta(self.inv, prior, self.version, self.snap)['mode'], 'full')
            publish_guide(path, self.inv, self.guide)
            attach_version_guides(space, meta, path, load_guide, require_reviewed=True)
            self.assertEqual(meta['guidesByGraph']['graph']['scenarios'][0]['id'], 'orders')


if __name__ == '__main__':
    unittest.main()
