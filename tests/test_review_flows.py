"""Full business flow bindings for both sides of a reviewed comparison."""
import copy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from zhitu import require_review_flows


def guide(identifier, file):
    return {'scenarios': [{'id': identifier, 'title': '订单交付', 'stages': [
        {'id': 'submit', 'steps': [{'file': file, 'line': 2}]}]}]}


class ReviewFlowsTest(unittest.TestCase):
    def setUp(self):
        self.before = guide('order', 'order.py')
        self.after = guide('order', 'order.py')
        self.review = {'groups': [{'title': '订单交付', 'scenarioId': 'order', 'files': ['order.py']}],
                       'supportFiles': [{'file': 'NOTES.md', 'reason': '独立的版本记录'}]}
        self.changes = [['M', 'order.py', 'order.py', ''], ['A', 'NOTES.md', 'NOTES.md', '']]

    def check(self):
        require_review_flows(self.review, self.before, self.after, self.changes)

    def test_complete_and_renamed_flows(self):
        self.check()
        self.before['scenarios'][0]['id'] = 'legacy-order'
        self.review['groups'][0]['beforeScenarioId'] = 'legacy-order'
        self.check()
        self.changes[0] = ['R', 'checkout.py', 'order.py', '']
        self.before['scenarios'][0]['stages'][0]['steps'][0]['file'] = 'checkout.py'
        self.check()

    def test_actual_new_or_retired_flow_requires_correct_side(self):
        self.review['groups'][0]['beforeScenarioId'] = None
        with self.assertRaisesRegex(ValueError, '标为缺失'):
            self.check()
        self.before = {'scenarios': []}
        self.check()
        self.before, self.after = self.after, self.before
        group = self.review['groups'][0]
        del group['beforeScenarioId']
        group['afterScenarioId'] = None
        self.check()
        self.before = None
        with self.assertRaisesRegex(ValueError, '发布 before'):
            self.check()

    def test_review_path_binds_each_side_independently(self):
        for snapshot in (self.before, self.after):
            scene = snapshot['scenarios'][0]
            scene.update(entryStages=['submit'], outcomeStages=['done'],
                         relations=[{'from': 'submit', 'to': 'done'}])
            scene['stages'].append({'id': 'done', 'steps': []})
        after = self.after['scenarios'][0]
        after['stages'].append({'id': 'check', 'steps': []})
        after['relations'].extend([{'from': 'submit', 'to': 'check'}, {'from': 'check', 'to': 'done'}])
        group = self.review['groups'][0]
        new_path = ['submit', 'check', 'done']
        group['reviewPath'] = {'after': new_path}
        self.check()
        group['reviewPath']['before'] = ['submit', 'done']
        self.check()
        group['reviewPath']['before'] = new_path
        with self.assertRaisesRegex(ValueError, 'reviewPath.before'):
            self.check()
        for paths in (None, {}, {'typo': new_path}, {'after': []}, {'before': ['submit', 'submit']}):
            group['reviewPath'] = paths
            with self.subTest(paths=paths), self.assertRaisesRegex(ValueError, 'reviewPath'):
                self.check()
        group.update(beforeScenarioId=None, reviewPath={'before': ['submit', 'done']})
        self.before = {'scenarios': []}
        with self.assertRaisesRegex(ValueError, 'reviewPath.before'):
            self.check()

    def test_rejects_fragments_unknown_files_and_silently_omitted_changes(self):
        original = copy.deepcopy(self.review)
        for patch, message in [({'groups': [{'title': '只看校验', 'files': ['order.py']}]}, 'scenarioId'),
                               ({'groups': self.review['groups'] * 2}, '重复'),
                               ({'supportFiles': []}, '缺少所属'),
                               ({'supportFiles': [{'file': 'missing', 'reason': '记录'}]}, '比较以外'),
                               ({'supportFiles': [{'file': 'order.py', 'reason': '记录'}]}, '同时归于')]:
            self.review = {**original, **patch}
            with self.subTest(patch=patch), self.assertRaisesRegex(ValueError, message):
                self.check()
        self.review = original
        self.review['groups'][0]['files'] = ['NOTES.md']
        with self.assertRaisesRegex(ValueError, '没有交集'):
            self.check()

    def test_support_files_can_be_grouped_under_one_reason(self):
        self.review['supportFiles'] = [{'files': ['NOTES.md', 'README.md'], 'reason': '文档记录'}]
        self.changes.append(['A', 'README.md', 'README.md', ''])
        self.check()
        self.review['supportFiles'] = [{'files': ['NOTES.md', 'README.md', 'missing.md'], 'reason': '文档记录'}]
        with self.assertRaisesRegex(ValueError, '比较以外'):
            self.check()
        self.review['supportFiles'] = [{'files': ['NOTES.md', 'order.py'], 'reason': '文档记录'}]
        with self.assertRaisesRegex(ValueError, '同时归于'):
            self.check()
        self.review['supportFiles'] = [{'files': [], 'reason': '文档记录'}]
        with self.assertRaises(ValueError):
            self.check()


if __name__ == '__main__':
    unittest.main()
