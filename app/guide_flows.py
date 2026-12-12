"""Structural publication checks for business flows in a versioned project guide."""
from collections import Counter
from pathlib import PurePosixPath
import re

TEMPLATED_ENTRY = re.compile(r'^接收.*请求$')


def test_source(path):
    p = PurePosixPath(path.lower())
    return (not {'test', 'tests', '__tests__', 'fixtures', 'testdata'}.isdisjoint(p.parts)
            or p.name.startswith('test_') or p.name.endswith(('_test.go', '_test.py'))
            or p.suffix in {'.js', '.ts', '.jsx', '.tsx'} and p.stem.endswith(('.test', '.spec')))


def reachable(start, links):
    reached = set(start)
    pending = list(reached)
    while pending:
        for target in links[pending.pop()]:
            if target not in reached:
                reached.add(target)
                pending.append(target)
    return reached


def stage_references(scene, field, keys):
    values = scene.get(field)
    if (isinstance(values, list) and values
            and all(isinstance(value, str) and value in keys for value in values)
            and len(set(values)) == len(values)):
        return values
    return []


def wording_warnings(guide):
    """Non-failing text checks: hand-off labels repeating their target and templated entry titles."""
    warnings = []
    for scene in guide.get('scenarios', []):
        if not isinstance(scene, dict):
            continue
        stages = [stage for stage in scene.get('stages') or [] if isinstance(stage, dict)]
        if not stages:
            continue
        by_id = {stage.get('id'): stage for stage in stages}
        entries = [by_id[key] for key in scene.get('entryStages') or [] if key in by_id] or stages[:1]
        templated = [stage.get('title') for stage in entries
                     if isinstance(stage.get('title'), str) and TEMPLATED_ENTRY.match(stage['title'])]
        if templated:
            warnings.append({'scenario': scene.get('title', ''), 'id': scene.get('id'),
                             'kind': 'templatedEntryTitle', 'stages': templated})
        repeated = [edge for edge in scene.get('relations') or []
                    if isinstance(edge, dict) and edge.get('to') in by_id
                    and edge.get('label') == by_id[edge['to']].get('title')]
        if repeated:
            warnings.append({'scenario': scene.get('title', ''), 'id': scene.get('id'),
                             'kind': 'repeatedLabel', 'count': len(repeated),
                             'examples': [f"{edge.get('from')} → {edge.get('to')}" for edge in repeated[:3]]})
    return warnings


def flow_issues(guide, anchors=()):
    """Input shape and anchors are checked by load_guide/audit. Check paths separately."""
    problems = []
    scenes = guide.get('scenarios', [])
    identifiers = Counter(scene.get('id') for scene in scenes if isinstance(scene.get('id'), str))
    test_symbols = {(anchor['file'], anchor['symbol']) for anchor in anchors
                    if anchor.get('entry') == '测试' and anchor.get('symbol')}
    for scene in scenes:
        title = scene.get('title', '')
        messages = []
        identifier = scene.get('id')
        if not isinstance(identifier, str) or not identifier.strip() or identifiers[identifier] != 1:
            messages.append('为独立业务流程填写唯一、跨版本稳定的场景 id。')
        stages = scene.get('stages')
        if not stages:
            messages.append('将散列步骤及条件分支归入所属业务主图，填写 stages、relations、entryStages 和 outcomeStages。')
        else:
            keys = {stage['id'] for stage in stages}
            entries = stage_references(scene, 'entryStages', keys)
            outcomes = stage_references(scene, 'outcomeStages', keys)
            if not entries:
                messages.append('entryStages 需列出真实触发阶段，使用本场景不重复的阶段 ID。')
            if not outcomes:
                messages.append('outcomeStages 需列出可观察结果，使用本场景不重复的阶段 ID。')
            if not isinstance(scene.get('relations'), list):
                messages.append('填写有源码依据的 relations。完整的单阶段操作可填空数组。')

            forward = {key: set() for key in keys}
            backward = {key: set() for key in keys}
            for edge in scene.get('relations', []):
                src, dst = edge['from'], edge['to']
                if src not in keys or dst not in keys:
                    messages.append(f'关系 {src} → {dst} 的两端需引用本场景阶段。')
                    continue
                forward[src].add(dst)
                backward[dst].add(src)
            for roots, edges, label in ((entries, forward, '从业务入口无法到达'),
                                        (outcomes, backward, '无法到达业务结果')):
                if roots:
                    missing = keys - reachable(roots, edges)
                    if missing:
                        messages.append(f'{label}的阶段：' + '、'.join(sorted(missing)))
            # Multiple real triggers can meet through a shared state. Two independent
            # components still cannot claim to be one complete flow by listing four endpoints.
            undirected = {key: forward[key] | backward[key] for key in keys}
            if len(reachable([stages[0]['id']], undirected)) != len(keys):
                messages.append('主图包含彼此分离的阶段。核对消息、状态读写或调用两端，独立业务另建完整流程。')
            for stage in stages:
                for step in stage.get('steps', []):
                    path = step['file']
                    if test_source(path) or (path, step.get('symbol')) in test_symbols:
                        messages.append(f'阶段 {stage["id"]} 的测试 {path} 应放在所验证阶段的 evidence 中。')
        if messages:
            problems.append({'scenario': title, 'id': identifier, 'reasons': list(dict.fromkeys(messages))})
    return problems


def require_complete_flows(guide, context, anchors=()):
    problems = flow_issues(guide, anchors)
    if problems:
        first = problems[0]
        raise ValueError(f'{context} 有 {len(problems)} 个业务场景需要归并或补全。'
                         f'「{first["scenario"]}」{first["reasons"][0]}'
                         ' 用 guide_coverage.py 核查报告中的 flowIssues，按源码树重新发布。')
