#!/usr/bin/env python3
"""Build an offline 枝图 reader from Git snapshots using the fixed bundled interface."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
READER_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(READER_ROOT / 'app'))
import build
from export import export
from guide_flows import stage_references
from guide_inventory import references_for, write_inventory
from guide_versions import attach_version_guides, guide_history_dir


SHENYU_ANCHORS = (
    'shenyu-web/src/main/java/org/apache/shenyu/web/handler/ShenyuWebHandler.java',
    'shenyu-plugin/shenyu-plugin-api/src/main/java/org/apache/shenyu/plugin/api/ShenyuPlugin.java',
)


def git_path(repo, option):
    return Path(os.fsdecode(build.git(repo, 'rev-parse', option).rstrip(b'\n')))


def project_locations(repo):
    common = (repo / git_path(repo, '--git-common-dir')).resolve()
    key = hashlib.sha256(os.fsencode(common)).hexdigest()[:16]
    project_name = common.parent.name if common.name == '.git' else common.stem
    slug = re.sub(r'[^\w.-]+', '-', project_name).strip('-') or 'project'
    identity = f'{slug}-{key}'
    if sys.platform == 'darwin':
        data, cache = Path.home() / 'Library/Application Support', Path.home() / 'Library/Caches'
    elif os.name == 'nt':
        data = cache = Path(os.environ.get('LOCALAPPDATA', Path.home() / 'AppData/Local'))
    else:
        data, cache = Path.home() / '.local/share', Path.home() / '.cache'
    data = Path(os.environ.get('XDG_DATA_HOME', data)) / 'zhitu' / identity
    cache = Path(os.environ.get('XDG_CACHE_HOME', cache)) / 'zhitu' / identity / 'packs'
    versioned = repo / '.zhitu' / 'guide.json'
    return (versioned if versioned.is_file() else data / 'guide.json'), cache


def writable_directory(path):
    path.mkdir(parents=True, exist_ok=True)
    # On a managed desktop os.access() can be true even when writes are sandboxed.
    with tempfile.TemporaryFile(dir=path):
        pass


def guide_location(default_guide, dest, project_key, prepare):
    sidecar = dest.parent / '枝图导读' / project_key / 'guide.json'
    for path in (default_guide, sidecar):
        if path.is_file():
            return path
    if prepare:
        try:
            writable_directory(default_guide.parent)
        except PermissionError:
            writable_directory(sidecar.parent)
            return sidecar
    return default_guide


def required_text(row, keys, context):
    if not isinstance(row, dict):
        raise ValueError(f'{context} 应为对象')
    for key in keys:
        if not isinstance(row.get(key), str) or not row[key].strip():
            raise ValueError(f'{context}.{key} 应为非空字符串')


def rows(parent, key, context, required=False):
    values = parent.get(key, [])
    if not isinstance(values, list) or (required and not values):
        raise ValueError(f'{context}.{key} 应为' + ('非空' if required else '') + '数组')
    return enumerate(values)


def check_anchor(row, context, allow_file):
    if not allow_file or 'symbol' in row:
        required_text(row, ('symbol',), context)
    if 'line' in row and (type(row['line']) is not int or row['line'] < 1):
        raise ValueError(f'{context}.line 应为正整数')


def check_steps(parent, context, required=False, allow_file=False):
    ids = set()
    for i, step in rows(parent, 'steps', context, required):
        required_text(step, ('title', 'file'), f'{context}.steps[{i}]')
        check_anchor(step, f'{context}.steps[{i}]', allow_file)
        optional_text(step, 'note', f'{context}.steps[{i}]')
        if 'id' in step:
            register_id(step, ids, f'{context}.steps[{i}]')


def optional_text(row, key, context):
    if key in row and not isinstance(row[key], str):
        raise ValueError(f'{context}.{key} 应为字符串')


def register_id(row, seen, context):
    required_text(row, ('id',), context)
    if row['id'] in seen:
        raise ValueError(f"{context}.id 重复：{row['id']}")
    seen.add(row['id'])


def check_stage_path(path, context, scenario=None):
    if (not isinstance(path, list) or not path
            or any(not isinstance(key, str) or not key.strip() for key in path)
            or len(set(path)) != len(path)):
        raise ValueError(f'{context} 应为非空且不重复的阶段 ID 数组')
    if scenario is None:  # Review paths bind to the actual before/after guides during export.
        return
    keys = {stage['id'] for stage in scenario.get('stages', [])}
    if not set(path) <= keys:
        raise ValueError(f'{context} 含有当前版本不存在的阶段')
    if (path[0] not in stage_references(scenario, 'entryStages', keys)
            or path[-1] not in stage_references(scenario, 'outcomeStages', keys)):
        raise ValueError(f'{context} 应从 entryStages 中的入口连到 outcomeStages 中的结果')
    edges = {(edge['from'], edge['to']) for edge in scenario.get('relations', [])}
    for source, target in zip(path, path[1:]):
        if (source, target) not in edges:
            raise ValueError(f'{context} 的 {source} → {target} 缺少对应方向的关系')


def check_scenario(scenario, context):
    required_text(scenario, ('title',), context)
    optional_text(scenario, 'description', context)
    if 'category' in scenario:
        required_text(scenario, ('category',), context)
    if 'stages' not in scenario:
        if 'mainPath' in scenario:
            raise ValueError(f'{context}.mainPath 需要对应的 stages')
        if scenario.get('relations'):
            raise ValueError(f'{context}.relations 需要对应的 stages')
        check_steps(scenario, context, required=True, allow_file=True)
        return
    if 'steps' in scenario:
        raise ValueError(f'{context} 的 steps 应放在各自的 stage 中')
    stage_ids = set()
    steps_by_stage = {}
    for index, stage in rows(scenario, 'stages', context, required=True):
        path = f'{context}.stages[{index}]'
        required_text(stage, ('title',), path)
        register_id(stage, stage_ids, path)
        optional_text(stage, 'description', path)
        if 'lane' in stage:
            required_text(stage, ('lane',), path)
        check_steps(stage, path, required=True, allow_file=True)
        evidence_ids = set()
        for j, evidence in rows(stage, 'evidence', path):
            origin = f'{path}.evidence[{j}]'
            required_text(evidence, ('file',), origin)
            check_anchor(evidence, origin, allow_file=True)
            if 'id' in evidence:
                register_id(evidence, evidence_ids, origin)
            for field in ('title', 'note'):
                optional_text(evidence, field, origin)
        steps_by_stage[stage['id']] = {step['id']: step for step in stage['steps'] if 'id' in step}
    for index, edge in rows(scenario, 'relations', context):
        path = f'{context}.relations[{index}]'
        required_text(edge, ('from', 'to', 'label'), path)
        if 'shortLabel' in edge:
            required_text(edge, ('shortLabel',), path)
        if edge['from'] not in stage_ids or edge['to'] not in stage_ids:
            raise ValueError(f'{path} 需要引用本场景的阶段 ID')
        if edge.get('kind', 'flow') not in ('flow', 'read', 'write'):
            raise ValueError(f'{path}.kind 应为 flow、read 或 write')
        if 'at' in edge:
            evidence = edge['at']
            required_text(evidence, ('stage', 'step'), f'{path}.at')
            stage = evidence['stage']
            stop = steps_by_stage.get(stage, {}).get(evidence['step'])
            if stage not in (edge['from'], edge['to']) or stop is None:
                raise ValueError(f'{path}.at 需要引用此连线端点阶段中的源码步骤')
            if edge.get('kind') in ('read', 'write') and 'line' not in stop:
                raise ValueError(f'{path}.at 的源码步骤需要标出实际读写行号')
    if 'mainPath' in scenario:
        check_stage_path(scenario['mainPath'], f'{context}.mainPath', scenario)


def check_review(review):
    if not isinstance(review, dict) or 'groups' not in review:
        raise ValueError('review 应为包含 groups 数组的对象')
    optional_text(review, 'title', 'review')
    for i, support in rows(review, 'supportFiles', 'review'):
        context = f'review.supportFiles[{i}]'
        required_text(support, ('reason',), context)
        if 'files' in support:
            for j, path in rows(support, 'files', context, required=True):
                if not isinstance(path, str) or not path.strip():
                    raise ValueError(f'{context}.files[{j}] 应为非空路径字符串')
        else:
            required_text(support, ('file',), context)
    for i, group in rows(review, 'groups', 'review'):
        context = f'review.groups[{i}]'
        required_text(group, ('title',), context)
        optional_text(group, 'description', context)
        if any(k in group for k in ('scenarioId', 'beforeScenarioId', 'afterScenarioId')):
            required_text(group, ('scenarioId',), context)
            for key in ('beforeScenarioId', 'afterScenarioId'):
                if group.get(key) is not None:
                    required_text(group, (key,), context)
        if 'reviewPath' in group:
            required_text(group, ('scenarioId',), context)
            paths = group['reviewPath']
            if not isinstance(paths, dict) or not paths or paths.keys() - {'before', 'after'}:
                raise ValueError(f'{context}.reviewPath 需按 before 或 after 指定路径')
            for side, path in paths.items():
                if group.get(side + 'ScenarioId', group['scenarioId']) is None:
                    raise ValueError(f'{context}.reviewPath.{side} 所在侧没有业务流程')
                check_stage_path(path, f'{context}.reviewPath.{side}')
        if 'files' not in group:
            raise ValueError(f'{context}.files 缺少文件列表')
        for j, path in rows(group, 'files', context, required=True):
            if not isinstance(path, str) or not path.strip():
                raise ValueError(f'{context}.files[{j}] 应为非空路径字符串')
        check_steps(group, context, allow_file=True)
        for j, step in rows(group, 'steps', context):
            if 'side' in step and step['side'] not in ('before', 'after'):
                raise ValueError(f'{context}.steps[{j}].side 应为 before 或 after')


def review_support_files(review):
    """Single-file and grouped support entries ({"file": p} or {"files": [p, ...]})."""
    files = set()
    for item in review.get('supportFiles', []):
        files.update(path for path in (item.get('files') or [item.get('file')]) if path)
    return files


def require_review_flows(review, before, after, changes):
    """Check explicit review bindings against the actual two guides and the Git diff."""
    check_review(review)
    versions = {'before': before, 'after': after}
    indexes = {side: {s['id']: s for s in (guide or {}).get('scenarios', [])}
               for side, guide in versions.items()}
    seen = {key: set() for key in ('review', 'before', 'after')}
    covered = set()
    aliases = {}
    for _, old, new, *_ in changes:
        aliases.setdefault(old, set()).add(new)
        aliases.setdefault(new, set()).add(old)
    for group in review['groups']:
        title, identity = group['title'], group.get('scenarioId')
        if not identity:
            raise ValueError(f'变更「{title}」需要用 scenarioId 关联从业务入口到结果的完整场景')
        if identity in seen['review']:
            raise ValueError(f'变更「{title}」重复使用 {identity}，请将同一流程的分支合并')
        seen['review'].add(identity)
        evidence_files = set()
        bindings = {side: group.get(side + 'ScenarioId', identity) for side in versions}
        for side, guide in versions.items():
            if guide is None:
                raise ValueError(f'变更「{title}」需要先发布 {side} 侧完整项目导读才能核对流程')
            bound = bindings[side]
            if bound is None:
                if identity in indexes[side] or any(key in indexes[side] for key in bindings.values()):
                    raise ValueError(f'变更「{title}」在 {side} 侧存在，不能把这一侧标为缺失')
                continue
            if bound not in indexes[side]:
                raise ValueError(f'变更「{title}」在 {side} 侧找不到完整场景 {bound}，请核对该侧 ID')
            if bound in seen[side]:
                raise ValueError(f'{side} 侧的 {bound} 被重复拆分，请把分支归回同一个变更流程')
            seen[side].add(bound)
            scene = indexes[side][bound]
            if side in group.get('reviewPath', {}):
                check_stage_path(group['reviewPath'][side], f'变更「{title}」.reviewPath.{side}', scene)
            evidence_files.update(ref['file'] for ref in references_for(scene))
        if not evidence_files:
            raise ValueError(f'变更「{title}」需要至少一侧的完整流程')
        paths = set(group['files'])
        if not any(path in evidence_files or aliases.get(path, set()) & evidence_files for path in paths):
            raise ValueError(f'变更「{title}」的文件与流程源码没有交集，请在对应阶段补入改动或其证据')
        covered.update(paths)
    support = review_support_files(review)
    extra = (covered | support) - aliases.keys()
    if extra:
        raise ValueError('变更导读引用了比较以外的文件：' + '、'.join(sorted(extra)))
    for _, old, new, *_ in changes:
        names = {old, new}
        if names & covered and names & support:
            raise ValueError(f'{new} 同时归于业务流程和单独的辅助文件')
        if not names & (covered | support):
            raise ValueError(f'{new} 缺少所属的完整变更流程；独立辅助文件可在 supportFiles 说明原因')


def attach_flow_reviews(meta, cache):
    from flow_changes import automatic_flow_review
    guides = meta['guidesByGraph']
    reviews = {}
    for version in meta['versions']:
        key = version['diff']
        if key in reviews:
            continue
        script = (cache / key).read_text(encoding='utf-8')
        changes = json.loads(script[len('window.receiveDiff('):-2])
        base_graph = meta['baseGraphs'].get(version['base'])
        # A root commit has an empty Git tree for its base and no previous business flow.
        before = guides.get(base_graph) if base_graph else {'scenarios': []}
        after = guides[version['graph']]
        comparison = {'tree': version['tree'], 'base': version['base']}
        if meta.get('reviewVersion') == comparison and 'review' in meta:
            require_review_flows(meta['review'], before, after, changes)
            continue
        reviews[key] = automatic_flow_review(before, after, changes, cache / base_graph if base_graph else None,
                                             cache / version['graph'])
    meta['flowReviews'] = reviews


def load_guide(path):
    with path.open(encoding='utf-8') as stream:
        guide = json.load(stream)
    if not isinstance(guide, dict):
        raise ValueError(f'{path} 应为 JSON 对象')
    for i, row in rows(guide, 'features', 'guide'):
        required_text(row, ('area', 'section', 'label', 'file'), f'features[{i}]')
        check_anchor(row, f'features[{i}]', allow_file=True)
    scenario_ids = set()
    for i, scenario in rows(guide, 'scenarios', 'guide'):
        context = f'scenarios[{i}]'
        check_scenario(scenario, context)
        if 'id' in scenario:
            register_id(scenario, scenario_ids, context)
    if 'coverage' in guide and not isinstance(guide['coverage'], dict):
        raise ValueError(f'{path}: coverage 应为对象')
    if 'review' in guide:
        check_review(guide['review'])
    return guide


def has_shenyu_profile(repo, ref, commit):
    if ref == 'WORKTREE':
        paths = build.git(repo, 'ls-files', '-z', '--', *SHENYU_ANCHORS).split(b'\0')
        return all(os.fsencode(p) in paths and (repo / p).is_file() for p in SHENYU_ANCHORS)
    paths = build.git(repo, 'ls-tree', '-r', '--name-only', '-z', commit, '--', *SHENYU_ANCHORS)
    return all(os.fsencode(p) in paths.split(b'\0') for p in SHENYU_ANCHORS)


def check_destination(path, kind, repo):
    if path.is_relative_to(repo):
        rel = path.relative_to(repo).as_posix()
        if rel == '.git' or rel.startswith('.git/'):
            raise ValueError(f'输出路径位于 Git 元数据中：{path}')
        tracked = build.git(repo, '--literal-pathspecs', 'ls-files', '-z', '--', rel)
        if tracked:
            raise ValueError(f'输出路径是已跟踪的项目文件：{path}')
    if not path.exists():
        return
    if not path.is_file():
        raise ValueError(f'输出路径需要是文件：{path}')
    with path.open('rb') as stream:
        prefix = stream.read(1024)
    if kind == 'html':
        generated = prefix.startswith(b'<!doctype html>\n<!-- generated by zhitu -->')
        legacy = ('<title>枝图 · 源码阅读器</title><style>'.encode() in prefix
                  and prefix.startswith(b'<!doctype html>\n<html lang="zh-CN">'))
        if generated or legacy:
            return
    elif prefix.startswith(b'{"format":"zhitu-inventory-v1",'):
        return
    raise ValueError(f'已有同名文件，请选用其他输出路径：{path}')


def run(args):
    repo = git_path(args.repo.resolve(), '--show-toplevel').resolve()
    default_guide, default_cache = project_locations(repo)
    dest = args.output.resolve() if args.output else repo.with_name(repo.name + '-枝图.html')
    if not args.output:
        try:
            writable_directory(dest.parent)
        except PermissionError:
            cwd = Path.cwd().resolve()
            if cwd.is_relative_to(READER_ROOT) and (READER_ROOT / 'SKILL.md').is_file():
                raise ValueError('请通过 --output 指定可写工作目录中的 HTML 路径')
            dest = cwd / dest.name
    project_key = default_cache.parent.name
    guide_path = (args.guide.resolve() if args.guide else
                  guide_location(default_guide, dest, project_key, args.guide_path))
    if args.guide_path:
        print(guide_path)
        return
    guide = load_guide(guide_path) if args.guide or guide_path.exists() else {}
    review = guide.pop('review', None)  # Older inputs kept comparison notes in the project guide.
    cache = args.cache_dir.resolve() if args.cache_dir else default_cache
    inventory = args.inventory.resolve() if args.inventory else None
    prior_path = args.previous_inventory.resolve() if args.previous_inventory else None
    review_path = args.review.resolve() if args.review else None
    inputs = {guide_path, cache}
    if prior_path:
        inputs.add(prior_path)
    if review_path:
        inputs.add(review_path)
    if dest in inputs or inventory and (inventory in inputs or inventory == dest):
        raise ValueError('导读、变更分组、索引清单、缓存和输出 HTML 需要各自的路径')
    if review_path:
        with review_path.open(encoding='utf-8') as stream:
            review = json.load(stream)
        check_review(review)
    if not args.inventory_only:
        check_destination(dest, 'html', repo)
    if inventory:
        check_destination(inventory, 'inventory', repo)
    if repo == cache:
        raise ValueError('--cache-dir 请指定保存索引的子目录或仓库外目录')
    excluded = [path.relative_to(repo).as_posix() for path in (dest, cache, guide_path, review_path, inventory, prior_path)
                if path and path.is_relative_to(repo)]

    meta = build.revisions(repo)
    history = guide_history_dir(guide_path)
    if any(path and path.is_relative_to(history) for path in (inventory, dest)):
        raise ValueError('已确认导读记录目录不能用作输出位置')
    if history.is_relative_to(repo):
        excluded.append(history.relative_to(repo).as_posix())
    refs = list(dict.fromkeys(args.ref or ['WORKTREE']))
    # A full ref resolves to a commit before comparison but the original label stays on screen.
    targets = [(ref, build.resolve(repo, 'HEAD' if ref == 'WORKTREE' else ref)) for ref in refs]
    base = build.resolve(repo, args.base) if args.base else None
    try:
        writable_directory(cache)
    except PermissionError:
        if args.cache_dir:
            raise
        cache = Path(tempfile.gettempdir()) / 'zhitu-cache' / project_key / 'packs'
        writable_directory(cache)
    build.OUT = cache
    meta['profile'] = 'shenyu' if has_shenyu_profile(repo, *targets[0]) else 'generic'
    meta['guide'] = guide
    meta['versions'] = []
    manifests = {} if inventory else None
    for ref, target in targets:
        before = build.git(repo, 'merge-base', base, target).decode().strip() if args.merge_base else base
        version = build.build(repo, ref if ref == 'WORKTREE' else target, before, args.classpath,
                              exclude_paths=excluded, manifests=manifests)
        version['ref'] = ref
        meta['versions'].append(version)
    primary = meta['versions'][0]
    guide_tree = guide.get('coverage', {}).get('tree')
    if review is not None and (review_path or not guide_tree or guide_tree == primary['tree']):
        meta['review'] = review
        meta['reviewVersion'] = {'tree': primary['tree'], 'base': primary['base']}
    build.attach_base_graphs(repo, meta, args.classpath, manifests=manifests)
    attach_version_guides(repo, meta, guide_path, load_guide, args.require_reviewed)
    if args.require_reviewed and not args.inventory_only:
        attach_flow_reviews(meta, cache)
    if inventory:
        from guide_store import previous_inventory
        def prior_for_ref(ref):
            return prior_path or previous_inventory(guide_path, project_key, meta['branch'], ref)
        write_inventory(inventory, meta, cache, manifests, project_key, prior_for_ref)
    if args.inventory_only:
        print(f'已生成导读核对清单 {inventory}')
    else:
        dest.parent.mkdir(parents=True, exist_ok=True)
        if 'guidesByGraph' in meta:
            # Only the guides selected for this export belong in the offline catalog.
            del meta['guide']
        export(dest, catalog=meta, pack_dir=cache)
        print(f'已生成 {dest}')
    for version in meta['versions']:
        print(f"{version['ref']}  {version['base'][:12]} → {version['tree'][:12]}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', required=True, type=Path, help='本地 Git 仓库或其子目录')
    parser.add_argument('--output', type=Path, help='离线 HTML，默认为仓库同级的“仓库名-枝图.html”')
    parser.add_argument('--ref', action='append', help='收录此版本；可重复，默认 WORKTREE')
    parser.add_argument('--base', help='Git 比较起点；默认工作区与 HEAD 比较，提交与第一父提交比较')
    parser.add_argument('--merge-base', action='store_true', help='用 --base 与各版本的共同祖先为起点')
    parser.add_argument('--guide', type=Path, help='使用指定的项目导读 JSON')
    parser.add_argument('--require-reviewed', action='store_true',
                        help='仅在显式收录的目标快照均有已发布导读时导出')
    parser.add_argument('--review', type=Path, help='本次比较专用的变更分组 JSON')
    parser.add_argument('--inventory', type=Path, help='另存各版本索引中的文件、精确符号和 Git 变更清单')
    parser.add_argument('--inventory-only', action='store_true', help='只生成导读核对清单，保留现有 HTML')
    parser.add_argument('--previous-inventory', type=Path, help='上次已确认的清单，默认自动查找本项目同一版本的最近审阅记录')
    parser.add_argument('--guide-path', action='store_true', help='打印该仓库的项目导读路径并退出')
    parser.add_argument('--cache-dir', type=Path, help='指定存放版本索引的目录')
    parser.add_argument('--classpath', help='Java 依赖类路径，默认使用本地 Maven 仓库')
    args = parser.parse_args()
    if args.previous_inventory and not args.inventory:
        parser.error('--previous-inventory 需要同时给出 --inventory 新清单路径')
    if args.inventory_only and not args.inventory:
        parser.error('--inventory-only 需要 --inventory 新清单路径')
    if args.merge_base and not args.base:
        parser.error('--merge-base 需要 --base REF')
    try:
        run(args)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f'枝图生成失败：{exc}\n')


if __name__ == '__main__':
    main()
