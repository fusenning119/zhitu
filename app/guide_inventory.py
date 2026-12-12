"""Describe the indexed repository and compare project guides across frozen Git trees."""
import base64
from collections import defaultdict
from functools import lru_cache
import gzip
import hashlib
import json
import os
from pathlib import Path
import tempfile

from build import dump
from guide_flows import flow_issues
from guide_store import archived_project_guide


def inventory_snapshot(pack, blobs):
    graph = json.loads(gzip.decompress(base64.b64decode(pack.read_bytes().split(b'"', 2)[1])))
    files = graph['files']
    # Offsets index directly into each source string. Repeatedly splitting a
    # large file for every declaration would make the initial audit quadratic.
    texts = graph['text']
    offsets = []
    for text in texts:
        lines = [0]
        for line in text.splitlines(keepends=True):
            lines.append(lines[-1] + len(line))
        offsets.append(lines)
    anchors = []
    mapped = {}
    for i, (kind, name, owner, file_id, start, end, symbol, entry) in enumerate(graph['nodes']):
        if kind in ('var', 'lambda') or not symbol:
            continue
        if kind == 'field' and owner >= 0:
            symbol = graph['nodes'][owner][6] + '#' + name
        lines = offsets[file_id]
        first = min(max(start - 1, 0), len(lines)-1)
        last = min(max(end, first), len(lines)-1)
        body = texts[file_id][lines[first]:lines[last]]
        digest = hashlib.sha256(body.encode('utf-8')).hexdigest()
        anchor = dict(file=files[file_id], symbol=symbol, kind=kind, start=start, end=end, digest=digest)
        if entry:
            anchor['entry'] = entry
        mapped[i] = len(anchors)
        anchors.append(anchor)

    # Keep opaque graph nodes (e.g. lambdas) so indirect reachability through
    # them survives. The anchor numbers occupy the first part of the new index.
    for i in range(len(graph['nodes'])):
        if i not in mapped:
            mapped[i] = len(mapped)
    relations = sorted({(mapped[src], mapped[dst]) for src, dst, *_ in graph['edges'] if src != dst})
    return {'files': files, 'blobs': blobs, 'anchors': anchors, 'relations': relations,
            'lineCounts': {file: text.count('\n') + 1 for file,text in zip(files,texts)}}


def file_delta(old, new):
    removed = set(old) - new.keys()
    added = set(new) - old.keys()
    rows = []

    def add(kind, before, after):
        rows.append(dict(status=kind, before=before, after=after,
                         beforeBlob=old.get(before), afterBlob=new.get(after)))

    # An exact unique Git blob can identify renames even if the previous dirty
    # worktree no longer exists. Ambiguous or edited moves remain explicit D/A.
    sources, targets = defaultdict(list), defaultdict(list)
    for path in removed:
        sources[old[path]].append(path)
    for path in added:
        targets[new[path]].append(path)
    for blob in sources.keys() & targets.keys():
        if len(sources[blob]) == len(targets[blob]) == 1:
            before, after = sources[blob][0], targets[blob][0]
            add('R', before, after)
            removed.remove(before)
            added.remove(after)
    for path in removed:
        add('D', path, None)
    for path in added:
        add('A', None, path)
    for path in old.keys() & new.keys():
        if old[path] != new[path]:
            add('M', path, path)
    return sorted(rows, key=lambda item: item['after'] or item['before'])


def source_key(row):
    return row['file'], row.get('symbol')


def changed_anchors(snapshot, other, paths):
    if not paths:
        return set()
    signatures = defaultdict(set)
    for row in other['anchors']:
        if row['file'] in paths:
            signatures[source_key(row)].add(row['digest'])
    return {i for i, row in enumerate(snapshot['anchors'])
            if row['file'] in paths and row['digest'] not in signatures[source_key(row)]}


def guide_steps(item):
    yield from item.get('steps', [])
    for stage in item.get('stages', []):
        yield from stage['steps']


def guide_evidence(item):
    yield from item.get('evidence', [])
    for stage in item.get('stages', []):
        yield from stage.get('evidence', [])


def references_for(item):
    if item.get('file'):
        yield item
    yield from guide_steps(item)
    yield from guide_evidence(item)


def guide_item_digest(item):
    canonical = json.dumps(item, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(canonical.encode('utf-8')).hexdigest()


def affected_side(snapshot, changed_ids, paths, guide):
    if not paths:
        return dict(declarations=[], entries=[], features=[], scenarios=[])
    reached = set(changed_ids)
    upstream = defaultdict(list)
    for caller, target in snapshot['relations']:
        upstream[target].append(caller)
    queue = list(reached)
    while queue:
        for caller in upstream.get(queue.pop(), ()):
            if caller not in reached:
                reached.add(caller)
                queue.append(caller)
    anchors = snapshot['anchors']
    upstream_keys = {source_key(anchors[i]) for i in reached if i < len(anchors)}
    upstream_files = {path for path, _ in upstream_keys}

    def touches(item):
        for ref in references_for(item):
            path = ref['file']
            if ref.get('symbol'):
                if source_key(ref) in upstream_keys:
                    return True
            elif path in paths or path in upstream_files:
                return True
        return False

    declarations = [dict(file=anchors[i]['file'],symbol=anchors[i]['symbol']) for i in sorted(changed_ids)]
    entries = [dict(file=row['file'],symbol=row['symbol']) for i,row in enumerate(anchors)
               if row.get('entry') and i in reached]
    affected_features = [item for item in guide.get('features', []) if touches(item)]
    feature_ids = {row['id'] for row in affected_features if isinstance(row.get('id'), str)}
    features = [{**{key: item[key] for key in ('area','section','label','file','symbol') if key in item},
                 'digest': guide_item_digest(item)} for item in affected_features]
    scenarios = [{**{key: item[key] for key in ('id', 'title') if key in item}, 'digest': guide_item_digest(item)}
                 for item in guide.get('scenarios',[])
                 if touches(item) or any(isinstance(key, str) and key in feature_ids
                                         for key in item.get('features', []))]
    return dict(declarations=declarations,entries=entries,features=features,scenarios=scenarios)


def previous_version(previous, project_key, branch, version):
    if previous is None or previous.get('projectKey') != project_key:
        return None
    old_versions = previous['versions']
    # HEAD and WORKTREE are relative to the checked-out branch. Reuse an
    # accepted snapshot across branches only if its tree is identical.
    same_tree = [v for v in old_versions if v['tree'] == version['tree']]
    same_ref = [v for v in old_versions if v['ref'] == version['ref']
                and (version['ref'] not in ('HEAD', 'WORKTREE') or previous.get('branch') == branch)]
    return next(iter(same_ref or same_tree), None)


def guide_delta(previous, old, version, snapshot):
    tree = version['tree']
    full = dict(mode='full', fromTree=None, toTree=tree)
    if old is None:
        return full
    full['fromTree'] = old['tree']
    if not old.get('projectGuideReviewed') or flow_issues(old.get('guide', {})):
        return full
    past = previous['snapshots'].get(old['graph'])
    if not past or 'relations' not in past or 'blobs' not in past:
        return full
    if old['tree'] == tree and old['graph'] != version['graph']:
        return full
    changes = file_delta(past['blobs'], snapshot['blobs'])
    before_paths = {row['before'] for row in changes if row['before']}
    after_paths = {row['after'] for row in changes if row['after']}
    sides = []
    for current, other, paths, guide in [(past, snapshot, before_paths, old.get('guide', {})),
                                          (snapshot, past, after_paths, version.get('guide', {}))]:
        ids = changed_anchors(current, other, paths)
        sides.append(affected_side(current, ids, paths, guide))
    return dict(mode='incremental',fromTree=old['tree'],toTree=tree,files=changes,
                before=sides[0],after=sides[1])


def write_inventory(dest, meta, cache, manifests, project_key, prior_for_ref):
    versions = []
    for version in meta['versions']:
        diff = (cache / version['diff']).read_text(encoding='utf-8')
        changes = json.loads(diff[len('window.receiveDiff('):-2])
        versions.append({**version, 'baseGraph': meta['baseGraphs'].get(version['base']),
                         'changes': [dict(status=row[0], before=row[1], after=row[2]) for row in changes]})
    graphs = {version['graph'] for version in versions} | set(meta['baseGraphs'].values())

    @lru_cache(maxsize=1)
    def previous_data(path):
        if path is None:
            return None
        with path.open(encoding='utf-8') as stream:
            data = json.load(stream)
        if not isinstance(data,dict) or data.get('format') != 'zhitu-inventory-v1':
            raise ValueError(f'上次导读清单格式不正确：{path}')
        # Older checkpoints stored only the menu arrays. Their archived guide
        # still records whether production entries were waived for an issue.
        if path.parent.name == 'checkpoints' and path.parent.parent.suffix == '.history':
            for version in data['versions']:
                if 'projectGuideReviewed' not in version:
                    archived = archived_project_guide(path.parent.parent, version['tree'],
                                                      lambda p: json.loads(p.read_text(encoding='utf-8')))
                    if archived is not None:
                        version['guide'] = {k: archived.get(k, []) for k in ('features', 'scenarios')}
                        version['projectGuideReviewed'] = True
        return data

    dest.parent.mkdir(parents=True, exist_ok=True)
    temp = tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=dest.parent, delete=False)
    try:
        with temp:
            temp.write('{"format":"zhitu-inventory-v1","projectKey":'+dump(project_key))
            temp.write(',"branch":'+dump(meta['branch'])+',"snapshots":{')
            for i, graph in enumerate(sorted(graphs)):
                snapshot = inventory_snapshot(cache / graph, manifests[graph])
                temp.write((',' if i else '') + dump(graph) + ':')
                json.dump(snapshot, temp, ensure_ascii=False, separators=(',', ':'))
                for version in versions:
                    if version['graph'] == graph:
                        prior = previous_data(prior_for_ref(version['ref']))
                        old = previous_version(prior, project_key, meta['branch'], version)
                        guide = meta.get('guidesByGraph', {}).get(graph)
                        version['projectGuideReviewed'] = guide is not None
                        if guide is None and old and old.get('projectGuideReviewed'):
                            guide = old.get('guide')
                        if guide is None:
                            guide = {} if 'guidesByGraph' in meta else meta.get('guide', {})
                        version['guide'] = {key: guide[key] for key in ('features','scenarios') if key in guide}
                        version['guideDelta'] = guide_delta(prior, old, version, snapshot)
                del snapshot
            temp.write('},"versions":'+dump(versions)+'}')
        os.replace(temp.name, dest)
    finally:
        Path(temp.name).unlink(missing_ok=True)
