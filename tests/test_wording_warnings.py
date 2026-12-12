"""Non-failing wording checks reported alongside a guide audit."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
from guide_flows import wording_warnings


def scene(stages, relations=(), entries=None, title='流程', identifier='s'):
    return {'id': identifier, 'title': title, 'entryStages': entries or ['start'],
            'outcomeStages': [], 'relations': list(relations),
            'stages': [{'id': key, 'title': label,
                        'steps': [{'title': label, 'file': 'A.java', 'symbol': 'A#m()'}]}
                       for key, label in stages]}


class WordingWarningsTest(unittest.TestCase):
    def kinds(self, guide):
        return [row['kind'] for row in wording_warnings(guide)]

    def test_templated_entry_title(self):
        guide = {'scenarios': [scene([('start', '接收需要凭请求密钥访问受保护接口的请求')])]}
        self.assertEqual(self.kinds(guide), ['templatedEntryTitle'])

    def test_plain_receive_prefix_is_templated(self):
        guide = {'scenarios': [scene([('start', '接收读取执行插件及顺序请求')])]}
        self.assertEqual(self.kinds(guide), ['templatedEntryTitle'])

    def test_concrete_entry_title_is_not_reported(self):
        guide = {'scenarios': [scene([('start', '按 ID 和命名空间更新选择器')])]}
        self.assertEqual(wording_warnings(guide), [])

    def test_repeated_label_reports_count_and_examples(self):
        guide = {'scenarios': [scene(
            [('a', '取出事件'), ('b', '复用事件槽')],
            [{'from': 'a', 'to': 'b', 'label': '复用事件槽'}])]}
        rows = wording_warnings(guide)
        self.assertEqual([row['kind'] for row in rows], ['repeatedLabel'])
        self.assertEqual(rows[0]['count'], 1)
        self.assertEqual(rows[0]['examples'], ['a → b'])

    def test_label_matching_another_stage_is_not_reported(self):
        guide = {'scenarios': [scene(
            [('a', '取出事件'), ('b', '复用事件槽'), ('c', '交付数据')],
            [{'from': 'a', 'to': 'b', 'label': '交付数据'}])]}
        self.assertEqual(wording_warnings(guide), [])

    def test_missing_entry_list_falls_back_to_first_stage(self):
        guide = {'scenarios': [{'id': 's', 'title': 't', 'stages': [
            {'id': 'x', 'title': '接收需要某功能的请求', 'steps': []}], 'relations': []}]}
        self.assertEqual(self.kinds(guide), ['templatedEntryTitle'])

    def test_flat_legacy_scenarios_are_skipped(self):
        guide = {'scenarios': [{'title': '旧格式', 'steps': [{'title': '接收请求', 'file': 'A.java'}]}]}
        self.assertEqual(wording_warnings(guide), [])


if __name__ == '__main__':
    unittest.main()
