"""Persist inspected project guides and the corresponding per-ref inventory checkpoints."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from guide_flows import require_complete_flows


def history_dir(guide_path):
    return Path(guide_path).with_suffix('.history')


def project_scope_issues(guide):
    """Rules common to candidate audits and archived guides from older publishers."""
    issues = []
    coverage = guide.get('coverage', {})
    for item in (guide, coverage):
        if item.get('scope', 'project') != 'project':
            issues.append({'expectedScope': 'project', 'scope': item['scope']})
    groups = coverage.get('exceptions', [])
    if not isinstance(groups, list) or not all(isinstance(group, dict) for group in groups):
        raise ValueError('coverage.exceptions 应为对象数组')
    for group in groups:
        status = group.get('status')
        if status != 'support' or group.get('entries'):
            issues.append({'projectCoverageException': status, 'reason': group.get('reason')})
    return issues


def archived_project_guide(history, tree, load):
    if not re.fullmatch(r'[0-9a-f]{40}|[0-9a-f]{64}', tree):
        raise ValueError('无法识别导读对应的 Git 源码树')
    path = history / (tree + '.json')
    if not path.is_file():
        return None
    guide = load(path)
    coverage = guide.get('coverage', {})
    if coverage.get('tree') != tree:
        raise ValueError(f'导读记录与文件名中的源码树不匹配：{path}')
    return None if project_scope_issues(guide) else guide


def checkpoint_path(guide_path, project_key, branch, ref):
    # Symbolic HEAD and WORKTREE are local to the active branch. A named ref can be
    # generated while a different branch is checked out.
    identity = [project_key, branch if ref in ('HEAD', 'WORKTREE') else '', ref]
    key = hashlib.sha256(json.dumps(identity, ensure_ascii=True).encode()).hexdigest()
    return history_dir(guide_path) / 'checkpoints' / (key + '.json')


def previous_inventory(guide_path, project_key, branch, ref):
    path = checkpoint_path(guide_path, project_key, branch, ref)
    return path if path.is_file() else None


@contextmanager
def publication_lock(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / 'publish.lock').open('a+b') as lock:
        if os.name == 'nt':
            import msvcrt
            if lock.seek(0, 2) == 0:
                lock.write(b'0')
                lock.flush()
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            if os.name == 'nt':
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', dir=path.parent, encoding='utf-8', delete=False) as stream:
        temp = Path(stream.name)
        try:
            json.dump(value, stream, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
            stream.write('\n')
        except BaseException:
            stream.close()
            temp.unlink(missing_ok=True)
            raise
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def publish_guide(guide_path, inventory, guide, ref=None):
    """Called after semantic/structural checks. Advance the checkpoint last for safe retries."""
    path = Path(guide_path)
    versions = inventory.get('versions', [])
    if not versions:
        raise ValueError('清单中没有快照')
    ref = versions[0]['ref'] if ref is None else ref
    matches = [v for v in versions if v['ref'] == ref]
    if len(matches) != 1:
        raise ValueError('找不到唯一的目标版本 ' + ref)
    version = matches[0]
    tree = version['tree']
    if not re.fullmatch(r'(?:[0-9a-f]{40}|[0-9a-f]{64})', tree) or guide.get('coverage', {}).get('tree') != tree:
        raise ValueError('导读没有绑定到本次核对的源码树')
    if project_scope_issues(guide):
        raise ValueError('项目导读需覆盖整个源码快照，请将局部审阅写入 --review')
    guide = {**guide, 'coverage': {**guide['coverage'], 'scope': 'project'}}
    guide.pop('review', None)  # Comparison notes belong to one base and target.
    graph = version['graph']
    snapshot = inventory['snapshots'][graph]
    require_complete_flows(guide, '待发布导读', snapshot.get('anchors', ()))
    project_key = inventory.get('projectKey')
    if not project_key:
        raise ValueError('请用当前生成器重新导出包含项目标识的清单')
    branch = inventory.get('branch', '')
    dest = checkpoint_path(path, project_key, branch, ref)
    archived = history_dir(path) / (tree + '.json')
    if path.resolve() == dest.resolve() or path.resolve() == archived.resolve():
        raise ValueError('正式导读需要独立的保存位置')
    accepted = {k: v for k, v in version.items() if k != 'guideDelta'}
    accepted['projectGuideReviewed'] = True
    accepted['guide'] = {key: guide.get(key, []) for key in ('features', 'scenarios')}
    checkpoint = {k: v for k, v in inventory.items() if k not in ('versions', 'snapshots')}
    checkpoint.update(versions=[accepted], snapshots={graph: snapshot})
    with publication_lock(history_dir(path)):
        if path.is_file():
            with path.open(encoding='utf-8') as stream:
                current_guide = json.load(stream)
            if not isinstance(current_guide, dict) or not any(
                key in current_guide for key in ('features', 'scenarios', 'coverage', 'review')
            ):
                raise ValueError('正式导读位置已有其他内容，请选择已有项目导读或新路径')
        if dest.is_file():
            with dest.open(encoding='utf-8') as stream:
                previous = json.load(stream)
            if previous['versions'][0]['tree'] not in (version.get('guideDelta', {}).get('fromTree'), tree):
                raise ValueError('核对期间已有新的导读发布，请根据最新基线重新核对')
        save_json(archived, guide)
        save_json(path, guide)
        save_json(dest, checkpoint)
