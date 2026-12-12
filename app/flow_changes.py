"""Associate a Git comparison with complete flows in its two published project guides."""
from bisect import bisect_left
from collections import defaultdict
import base64
import gzip
import json
from pathlib import Path
import re

from guide_inventory import references_for


def edited_lines(patch):
    """Return changed lines on each side, excluding surrounding unified-diff context."""
    lines = ([], [])
    pos = None
    for row in patch.split('\n'):
        if row.startswith('@@ '):
            header = re.match(r'^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@', row)
            pos = [int(header[1]), int(header[2])] if header else None
        elif row.startswith('diff --git '):
            pos = None
        elif pos is not None and row:
            if row[0] == ' ':
                pos[0] += 1
                pos[1] += 1
            elif row[0] in '-+':
                side = int(row[0] == '+')
                lines[side].append(pos[side])
                pos[side] += 1
    return lines


def declaration_ranges(pack, wanted):
    if pack is None or not wanted:
        return {}
    if isinstance(pack, dict):
        graph = pack
    else:
        payload = Path(pack).read_bytes().split(b'"', 2)[1]
        graph = json.loads(gzip.decompress(base64.b64decode(payload)))
    found = {}
    for kind, name, owner, file_id, first, last, signature, _ in graph['nodes']:
        if kind in ('var', 'lambda'):
            continue
        if kind == 'field' and owner >= 0:
            signature = graph['nodes'][owner][6] + '#' + name
        key = (graph['files'][file_id], signature)
        if key in wanted:
            # A reference to a type does not identify every method in its body.
            found[key] = None if key in found else (first, first if kind == 'type' else last)
    return found


def flow_files(scenes, edits, pack):
    references = [(scene['id'], ref) for scene in scenes for ref in references_for(scene)
                  if ref['file'] in edits]
    needed = {(ref['file'], ref['symbol']) for _, ref in references if ref.get('symbol')
              and 'line' not in ref and not edits[ref['file']][1]}
    bounds = declaration_ranges(pack, needed)
    matched = defaultdict(set)
    for identifier, ref in references:
        path = ref['file']
        lines, whole_file, canonical = edits[path]
        if not whole_file:
            line = ref.get('line')
            span = (line, line) if line is not None else bounds.get((path, ref.get('symbol')))
            if span is None:
                continue
            at = bisect_left(lines, span[0])
            if at == len(lines) or lines[at] > span[1]:
                continue
        matched[identifier].add(canonical)
    return matched


def automatic_flow_review(before_guide, after_guide, changes, before_pack=None, after_pack=None):
    """Return complete-flow groups plus a file-diff route for changes awaiting attribution."""
    edits = ({}, {})
    paths = []
    for status, old, new, patch, *_ in changes:
        canonical = old if status == 'D' else new
        paths.append(canonical)
        removed, added = edited_lines(patch)
        if removed or status == 'D':
            edits[0][old] = (removed, status == 'D', canonical)
        if added or status == 'A':
            edits[1][new] = (added, status == 'A', canonical)
    before = {s['id']: s for s in (before_guide or {}).get('scenarios', []) if s.get('id')}
    after = {s['id']: s for s in (after_guide or {}).get('scenarios', []) if s.get('id')}
    old_matches = flow_files(before.values(), edits[0], before_pack)
    new_matches = flow_files(after.values(), edits[1], after_pack)
    groups, attributed = [], set()
    for identifier in dict.fromkeys([*after, *before]):
        files = old_matches[identifier] | new_matches[identifier]
        if not files:
            continue
        scene = after.get(identifier) or before[identifier]
        group = {'scenarioId': identifier, 'title': scene['title'],
                 'files': [path for path in paths if path in files]}
        # A missing guide is unknown. Explicit absence requires the other side's guide.
        if before_guide is not None and identifier not in before:
            group['beforeScenarioId'] = None
        if after_guide is not None and identifier not in after:
            group['afterScenarioId'] = None
        groups.append(group)
        attributed.update(files)
    support = [{'file': path, 'reason': '尚无业务阶段或验证证据的锚点命中这项差异，可从文件 diff 核对归属。'}
               for path in paths if path not in attributed]
    return {'groups': groups, 'supportFiles': support}
