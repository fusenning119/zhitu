from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
from build import write_graph
from flow_changes import automatic_flow_review


def flow(identifier, step, evidence=()):
    return {'id': identifier, 'title': identifier, 'entryStages': ['entry'], 'outcomeStages': ['entry'],
            'stages': [{'id': 'entry', 'title': identifier, 'steps': [dict(title='操作', **step)],
                        'evidence': list(evidence)}], 'relations': []}


class AutomaticFlowReviewTest(unittest.TestCase):
    def test_real_edit_positions_select_flows_and_allow_shared_evidence(self):
        file = 'Gateway.java'
        scenes = [flow('入口', {'file': file, 'line': 21}),
                  flow('决策', {'file': file, 'symbol': 'Gate#check()'}),
                  flow('其他方法', {'file': file, 'symbol': 'Gate#other()'}),
                  flow('文件目录', {'file': file}),
                  flow('类型声明', {'file': file, 'symbol': 'Gate'}),
                  flow('上下文行', {'file': file, 'line': 20}),
                  flow('全限定步骤', {'file': file, 'line': 20, 'symbol': 'Gate#check()'}),
                  flow('另一条流程', {'file': 'Other.java', 'line': 2}, [{'file': file, 'line': 21}])]
        graph = {'files': [file], 'nodes': [['type', 'Gate', -1, 0, 2, 100, 'Gate', ''],
                 ['method', 'check', 0, 0, 15, 30, 'Gate#check()', ''],
                 ['method', 'other', 0, 0, 40, 80, 'Gate#other()', '']]}
        changes = [['M', file, file, '@@ -20,3 +20,3 @@\n leading context\n-old\n+new\n trailing context', []],
                   ['M', 'ui.css', 'ui.css', '@@ -1 +1 @@\n-old\n+new', []]]
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / 'graph.js'
            write_graph(pack, graph)
            review = automatic_flow_review({'scenarios': scenes}, {'scenarios': scenes}, changes, pack, pack)
        self.assertEqual([g['scenarioId'] for g in review['groups']], ['入口', '决策', '另一条流程'])
        self.assertTrue(all(g['files'] == [file] for g in review['groups']))
        self.assertEqual([row['file'] for row in review['supportFiles']], ['ui.css'])

    def test_renames_deletions_and_independent_missing_guides(self):
        before = {'scenarios': [flow('改名', {'file': 'old', 'line': 4}),
                                flow('删除', {'file': 'gone'})]}
        after = {'scenarios': [flow('改名', {'file': 'new', 'line': 9}),
                               flow('新增', {'file': 'added'}),
                               flow('仅改文件名', {'file': 'moved', 'line': 1})]}
        changes = [['R', 'old', 'new', '@@ -4 +9 @@\n-before\n+after', []],
                   ['D', 'gone', 'gone', '', []], ['A', 'added', 'added', '', []],
                   ['R', 'once', 'moved', 'similarity index 100%', []]]
        review = automatic_flow_review(before, after, changes)
        by_id = {row['scenarioId']: row for row in review['groups']}
        self.assertEqual(by_id['改名'], {'scenarioId': '改名', 'title': '改名', 'files': ['new']})
        self.assertIsNone(by_id['删除']['afterScenarioId'])
        self.assertIsNone(by_id['新增']['beforeScenarioId'])
        self.assertEqual([row['file'] for row in review['supportFiles']], ['moved'])
        unknown = automatic_flow_review(None, after, changes)
        self.assertTrue(all('beforeScenarioId' not in row for row in unknown['groups']))

    def test_insertions_and_removals_do_not_match_an_unchanged_opposite_anchor(self):
        changes = [['M', 'A', 'A', '@@ -3,0 +4 @@\n+new\n@@ -12 +12,0 @@\n-old', []]]
        before = {'scenarios': [flow('removed', {'file': 'A', 'line': 12}),
                                flow('unchanged-before', {'file': 'A', 'line': 3})]}
        after = {'scenarios': [flow('inserted', {'file': 'A', 'line': 4}),
                               flow('unchanged-after', {'file': 'A', 'line': 12})]}
        result = automatic_flow_review(before, after, changes)
        self.assertEqual([group['scenarioId'] for group in result['groups']], ['inserted', 'removed'])


if __name__ == '__main__':
    unittest.main()
