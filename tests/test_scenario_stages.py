"""Validate staged guide inputs and their source coverage without exporting a page."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from guide_coverage import audit
from guide_inventory import affected_side
from zhitu import check_review, load_guide


class ScenarioStagesTest(unittest.TestCase):
    def setUp(self):
        self.entry = {'file': 'Route.java', 'symbol': 'Route#read()'}
        self.step = {'id': 'read-config', 'title': '读取配置', **self.entry, 'line': 3}
        self.scene = {
            'id': 'route', 'title': '请求读取配置', 'entryStages': ['cache'], 'outcomeStages': ['request'], 'stages': [
                {'id': 'cache', 'title': '网关缓存', 'lane': '状态',
                 'steps': [{'title': '保存配置', 'file': 'Cache.java', 'line': 1}]},
                {'id': 'request', 'title': '路由请求', 'lane': '网关', 'steps': [self.step]},
            ], 'relations': [{'from': 'cache', 'to': 'request', 'label': '读取配置', 'kind': 'read',
                           'at': {'stage': 'request', 'step': 'read-config'}}],
        }
        self.guide = {'features': [{'area': '网关', 'section': '入口', 'label': '路由请求', **self.entry}],
                      'scenarios': [self.scene], 'coverage': {'tree': 'test-tree'}}
        self.snapshot = {'files': ['Route.java', 'Cache.java'], 'lineCounts': {'Route.java': 6, 'Cache.java': 2},
                         'anchors': [{**self.entry, 'entry': 'HTTP', 'start': 2, 'end': 5}], 'relations': []}
        self.inventory = {'versions': [{'ref': 'test', 'tree': 'test-tree', 'graph': 'test-index'}],
                          'snapshots': {'test-index': self.snapshot}}

    def load(self, guide):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'guide.json'
            path.write_text(json.dumps(guide), encoding='utf8')
            return load_guide(path)

    def test_stages_are_preserved_and_indexed(self):
        self.assertEqual(self.guide, self.load(self.guide))
        self.assertTrue(audit(self.inventory, self.guide)['complete'])
        delta = affected_side(self.snapshot, set(), {'Cache.java'}, self.guide)
        self.assertEqual([s['title'] for s in delta['scenarios']], [self.scene['title']])

    def test_optional_business_category_survives_loading_and_requires_a_name(self):
        self.scene['category'] = '网关路由'
        self.assertEqual('网关路由', self.load(self.guide)['scenarios'][0]['category'])
        for value in ['', '   ', 12, [], None]:
            self.scene['category'] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'category'):
                self.load(self.guide)

    def test_rejects_unresolvable_relations_and_ambiguous_steps(self):
        for patch in [
                {'steps': [self.step]},
                {'stages': [self.scene['stages'][0]] * 2},
                {'relations': [{'from': 'request', 'to': 'unknown', 'label': '读取'}]},
                {'relations': [{'from': 'request', 'to': 'cache', 'label': '读取', 'kind': 'unknown'}]},
                {'relations': [{'from': 'request', 'to': 'cache', 'label': '读取',
                                'at': {'stage': 'cache', 'step': 'read-config'}}]},
                {'stages': [{'id': 'request', 'title': '读取', 'steps': [self.step, self.step]}]}]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                self.load({**self.guide, 'scenarios': [{**self.scene, **patch}]})

    def test_main_path_requires_a_directed_route_from_entry_to_outcome(self):
        self.scene['mainPath'] = ['cache', 'request']
        self.assertEqual(self.load(self.guide), self.guide)
        for route in (None, [], 'cache', [None], ['cache', {}], ['cache', 'unknown'],
                      ['cache', 'cache', 'request'], ['request'], ['cache']):
            self.scene['mainPath'] = route
            with self.subTest(route=route), self.assertRaisesRegex(ValueError, 'mainPath'):
                self.load(self.guide)
        self.scene.update(mainPath=['request', 'cache'], entryStages=['request'], outcomeStages=['cache'])
        with self.assertRaisesRegex(ValueError, 'request → cache'):
            self.load(self.guide)
        self.scene.update(mainPath=['cache'], entryStages=['cache'])
        self.assertEqual(self.load(self.guide), self.guide)

        self.guide['scenarios'] = [{'title': '旧导读', 'steps': [self.step], 'mainPath': ['cache']}]
        with self.assertRaisesRegex(ValueError, 'mainPath'):
            self.load(self.guide)

    def test_short_label_is_optional_and_does_not_replace_the_full_condition(self):
        edge = self.scene['relations'][0]
        edge['shortLabel'] = '命中'
        self.assertEqual(self.load(self.guide), self.guide)
        for invalid in (' ', None, 1):
            edge['shortLabel'] = invalid
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, 'shortLabel'):
                self.load(self.guide)
        edge['shortLabel'] = '命中'
        del edge['label']
        with self.assertRaisesRegex(ValueError, 'label'):
            self.load(self.guide)

    def test_state_relation_evidence_requires_a_precise_line(self):
        del self.step['line']
        with self.assertRaisesRegex(ValueError, '读写行号'):
            self.load(self.guide)

    def test_line_must_be_inside_the_named_declaration(self):
        guide = copy.deepcopy(self.guide)
        guide['scenarios'][0]['stages'][1]['steps'][0]['line'] = 6
        self.assertFalse(audit(self.inventory, guide)['complete'])

    def test_existing_flat_scenarios_and_review_sides(self):
        old = {**self.guide, 'scenarios': [{'title': '旧项目导读', 'steps': [self.step]}]}
        self.assertEqual(old, self.load(old))
        step = {'title': '原设置', 'file': 'gateway.yaml', 'line': 3, 'side': 'before'}
        review = {'groups': [{'title': '配置更新', 'files': ['gateway.yaml'], 'steps': [step]}]}
        check_review(review)
        step['side'] = 'other'
        with self.assertRaises(ValueError):
            check_review(review)


if __name__ == '__main__':
    unittest.main()
