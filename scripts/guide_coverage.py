"""Check a project's authored feature and scenario guide against a frozen source inventory."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path, PurePosixPath
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'app'))
from guide_flows import flow_issues, test_source, wording_warnings
from guide_inventory import guide_evidence, guide_item_digest, guide_steps
from guide_store import project_scope_issues

def items(obj, field):
    rows = obj.get(field, [])
    if not isinstance(rows, list):
        raise ValueError(f'{field} 应为数组')
    return rows


def record(value):
    if not isinstance(value, dict):
        raise ValueError('清单条目应为对象')
    return value


def name(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('名称、路径或理由应为非空字符串')
    return value


def anchor(obj):
    return name(record(obj).get('file')), name(obj['symbol']) if 'symbol' in obj else None


def location(obj):
    path, symbol = anchor(obj)
    if symbol:
        return path, symbol, None
    line = obj.get('line', 1)
    if type(line) is not int or line < 1:
        raise ValueError(f'{path} 的文件锚点行号应为正整数')
    return path, symbol, line


def feature_key(row):
    return tuple(name(record(row).get(field)) for field in ('area', 'section', 'label'))


def category(path):
    """Context files remain visible in the report and may still be referenced explicitly."""
    p = PurePosixPath(path.lower())
    if test_source(path):
        return 'tests'
    if p.suffix in {'.md', '.rst', '.adoc'} or p.stem in {'license', 'licence', 'notice', 'copying', 'authors'}:
        return 'documents'
    return 'production'


def check_refresh(coverage, delta, features, scenes):
    gaps = []
    if not delta or delta.get('mode') != 'incremental' or delta['fromTree'] == delta['toTree']:
        return gaps
    refresh = record(coverage.get('refresh', {}))
    if refresh.get('fromTree') != delta['fromTree']:
        gaps.append({'missing': 'fromTree', 'expected': delta['fromTree']})
    old = record(delta.get('before', {}))
    valid_titles = set(scenes) | {name(r['title']) for r in items(old, 'scenarios')}
    files = set()
    changed = items(delta, 'files')
    paths = {p for row in changed for p in (row.get('before'), row.get('after')) if p}
    for group in items(refresh, 'files'):
        name(record(group).get('reason'))
        for path in items(group, 'files'):
            if name(path) not in paths:
                gaps.append({'unexpectedFile': path})
            files.add(path)
        for title in items(group, 'scenarios'):
            if name(title) not in valid_titles:
                gaps.append({'unknownScenario': title})
    for row in changed:
        if not ({row.get('before'), row.get('after')} & files):
            gaps.append({'unreviewedFile': row.get('after') or row['before'], 'status': row['status']})
    for key, identity, current_items in (('features', feature_key, features),
                                         ('scenarios', lambda r: name(record(r).get('title')), scenes)):
        reviewed = set()
        prior = {identity(row): row for row in items(old, key)}
        for row in items(refresh, key):
            previous = identity(row)
            action = row.get('action')
            name(row.get('reason'))
            if previous in reviewed or action not in {'updated', 'removed', 'unchanged'}:
                gaps.append({'invalidDecision': previous, 'action': action})
            reviewed.add(previous)
            if action == 'removed':
                if previous in current_items:
                    gaps.append({'stillPresent': previous})
            else:
                current = row.get('current')
                target = (feature_key(current) if key == 'features' else name(current)) if current is not None else previous
                if target not in current_items:
                    gaps.append({'currentItemMissing': target})
                elif previous in prior and prior[previous].get('digest'):
                    if key == 'scenarios' and prior[previous].get('id') and current_items[target].get('id') != prior[previous]['id']:
                        gaps.append({'changedScenarioId': previous, 'expected': prior[previous]['id'],
                                     'actual': current_items[target].get('id')})
                    changed = guide_item_digest(current_items[target]) != prior[previous]['digest']
                    if changed != (action == 'updated'):
                        gaps.append({'decisionDoesNotMatchGuide': previous, 'action': action})
        for missing in sorted(prior.keys() - reviewed):
            gaps.append({'unreviewed': key, 'previous': missing})
    return gaps


def audit(inventory, guide, ref=None):
    """Return a JSON report. complete means that all inventory checks pass for this tree."""
    record(inventory)
    record(guide)
    versions = items(inventory, 'versions')
    selected = next((v for v in versions if ref is None or ref == v.get('ref')), None)
    if selected is None:
        raise ValueError('清单中没有所选版本')
    snap = record(inventory.get('snapshots', {}).get(selected['graph']))
    files = set(map(name, items(snap, 'files')))
    # javac also indexes local anonymous types. They have no linkable guide signature.
    rows = [row for row in items(snap, 'anchors') if record(row).get('symbol') and
            isinstance(row['symbol'], str) and row['symbol'].strip()]
    counts = Counter(anchor(row) for row in rows)
    bounds = {anchor(row): (row.get('start'), row.get('end')) for row in rows}
    entries = {anchor(row) for row in rows if row.get('entry') and row['entry'] != '测试'
               and category(row['file']) == 'production'}
    coverage = record(guide.get('coverage', {}))
    issues, pending = [], []
    named = {'features': defaultdict(set), 'scenarios': defaultdict(set)}

    def resolve(obj, where):
        key = anchor(obj)
        path, symbol = key
        if 'line' in obj:
            line = obj['line']
            bound = snap.get('lineCounts', {}).get(path)
            start, end = bounds.get(key, (None, None))
            if (type(line) is not int or line < 1 or (bound is not None and line > bound)
                    or (start is not None and line < start) or (end is not None and line > end)):
                issues.append({'item': where, 'file': path, 'invalidLine': line})
                return None
        if path not in files or (symbol is not None and counts[key] != 1):
            issues.append({'item': where, 'file': path, 'symbol': symbol,
                           'matches': counts[key] if symbol else int(path in files)})
            return None
        return key

    def collect(row, primary, section, title):
        found = set()
        for obj in [*primary, *guide_evidence(row)]:
            key = resolve(obj, title)
            if key is not None:
                found.add(key)
                named[section][key].add(title)
        return found

    features, ids, feature_starts, feature_rows = {}, {}, {}, {}
    for row in items(guide, 'features'):
        key = feature_key(row)
        if key in features:
            issues.append({'duplicateFeature': key})
        features[key] = collect(row, [row], 'features', key)
        feature_starts[key] = location(row)
        feature_rows[key] = row
        if 'id' in row:
            identifier = name(row['id'])
            if identifier in ids:
                issues.append({'duplicateFeatureId': identifier})
            ids[identifier] = key
    scenes, linked = {}, set()
    anchor_owners = defaultdict(set)
    for key, start in feature_starts.items():
        anchor_owners[start].add(key)
    for row in items(guide, 'scenarios'):
        title = name(record(row).get('title'))
        if title in scenes:
            issues.append({'duplicateScenario': title})
        scenes[title] = row
        steps = list(guide_steps(row))
        if not steps:
            issues.append({'noSteps': title})
        for step in steps:
            name(record(step).get('title'))
        evidence = collect(row, steps, 'scenarios', title)
        for obj in [*steps, *guide_evidence(row)]:
            if anchor(obj) not in evidence:
                continue
            start = location(obj)
            owners = anchor_owners.get(start, set())
            if len(owners) == 1:
                linked.update(owners)
        for identifier in items(row, 'features'):
            if name(identifier) in ids:
                feature = ids[identifier]
                linked.add(feature)
                for key in features[feature] & entries:
                    named['scenarios'][key].add(title)
            else:
                issues.append({'item': title, 'unknownFeatureId': identifier})

    accounted_files = set()
    for obj in items(coverage, 'exceptions'):
        status = record(obj).get('status')
        if status not in {'support', 'out-of-scope', 'pending'}:
            raise ValueError('exceptions[].status 应为 support、out-of-scope 或 pending')
        reason = name(obj.get('reason'))
        group_files, group_entries = items(obj, 'files'), items(obj, 'entries')
        if not group_files and not group_entries:
            issues.append({'emptyException': reason})
        for path in group_files:
            if name(path) not in files:
                issues.append({'exceptionFileMissing': path})
            if status == 'support':
                accounted_files.add(path)
        for obj_entry in group_entries:
            key = resolve(obj_entry, reason)
            if key is not None and key not in entries:
                issues.append({'exceptionIsNotProductionEntry': key})
        if status == 'pending':
            pending.append({'reason': reason, 'files': group_files, 'entries': group_entries})
    issues.extend(project_scope_issues(guide))

    missing_entries = []
    for key in sorted(entries):
        missing = [kind for kind in named if not named[kind].get(key)]
        if missing:
            missing_entries.append({'file': key[0], 'symbol': key[1], 'missing': missing})
    for refs in named.values():
        accounted_files.update(path for path, _ in refs)
    context = defaultdict(list)
    for path in sorted(files):
        context[category(path)].append(path)
    production = set(context.pop('production', []))
    context['unindexed'] = sorted(set(snap.get('blobs', {})) - files)
    missing_files = sorted(production - accounted_files)
    unlinked = sorted(set(features) - linked)
    if features and not scenes:
        issues.append({'noBusinessScenarios': True})
    if scenes and not features:
        issues.append({'noProjectFeatures': True})
    if not features and not scenes and production and not coverage.get('noBusinessReason'):
        issues.append({'missingBusinessGuide': True})
    if 'noBusinessReason' in coverage:
        name(coverage['noBusinessReason'])
    refresh = check_refresh(coverage, selected.get('guideDelta'), feature_rows, scenes)
    tree_matches = bool(selected.get('tree') and selected.get('tree') == coverage.get('tree'))
    flows = flow_issues(guide, rows)
    warnings = wording_warnings(guide)
    complete = tree_matches and not any([missing_entries, missing_files, unlinked, issues, pending, refresh, flows])
    return {
        'format': 'zhitu-guide-coverage-v1', 'complete': complete, 'ref': selected['ref'],
        'tree': selected['tree'], 'guideTree': coverage.get('tree'),
        'counts': {'features': len(features), 'scenarios': len(scenes), 'indexedTextFiles': len(files),
                   'productionFiles': len(production), 'productionEntries': len(entries)},
        'missingEntries': missing_entries, 'unaccountedFiles': missing_files, 'featuresWithoutScenario': unlinked,
        'issues': issues, 'pending': pending, 'refreshGaps': refresh, 'flowIssues': flows,
        'warnings': warnings, 'contextFiles': dict(context),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inventory', type=Path, required=True)
    parser.add_argument('--guide', type=Path, required=True)
    parser.add_argument('--ref', help='版本清单中的 ref，默认第一个版本')
    parser.add_argument('--report', type=Path, help='覆盖报告 JSON，默认输出到终端')
    parser.add_argument('--publish-to', type=Path, help='通过核对后保存正式导读和快照检查点')
    args = parser.parse_args()
    try:
        def load(path):
            with path.open(encoding='utf-8') as stream:
                return json.load(stream)
        paths = [p.resolve() for p in (args.inventory, args.guide, args.publish_to, args.report) if p]
        if len(set(paths)) != len(paths):
            raise ValueError('清单、导读草稿、报告和正式导读需要各自的文件路径')
        inventory = load(args.inventory)
        from zhitu import load_guide
        guide = load_guide(args.guide)
        result = audit(inventory, guide, args.ref)
        data = json.dumps(result, ensure_ascii=False, indent=2)
        if args.report:
            if args.report.exists() and args.report.stat().st_size and record(load(args.report)).get('format') != result['format']:
                raise ValueError('同名文件已有其他内容，请使用独立的报告文件')
            from guide_store import save_json
            save_json(args.report, result)
        else:
            print(data)
        if result['complete'] and args.publish_to:
            from guide_store import publish_guide
            publish_guide(args.publish_to, inventory, guide, args.ref)
        return 0 if result['complete'] else 1
    except (ValueError, OSError, TypeError, KeyError) as exc:
        parser.exit(2, f'覆盖检查输入无效：{exc}\n')


if __name__ == '__main__':
    sys.exit(main())
