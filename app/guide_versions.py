"""Read the project guide published for each tree in an offline comparison."""
from build import git
from guide_flows import require_complete_flows
from guide_store import archived_project_guide, history_dir as guide_history_dir, project_scope_issues


def require_version_guides(meta):
    missing = [v for v in meta['versions'] if v['graph'] not in meta.get('guidesByGraph', {})]
    if missing:
        labels = ', '.join(v['ref'] + ' (' + v['tree'][:12] + ')' for v in missing)
        raise ValueError('以下目标快照需要先完成项目导读核对并发布：' + labels)


def attach_version_guides(repo, meta, guide_path, load_guide, require_reviewed=False):
    history = guide_history_dir(guide_path)
    primary = meta['guide']
    primary_coverage = primary.get('coverage', {})
    meta.pop('draftGuidesByGraph', None)
    preview = (not require_reviewed and meta.get('review') is None
               and meta.get('reviewVersion') is None and primary.get('review') is None)
    if (preview and not primary_coverage.get('tree') and not history.is_dir()
            and not project_scope_issues(primary)):
        meta.pop('guidesByGraph', None)
        return  # Flat guides made before versioned authoring keep their original behaviour.
    trees = {v['graph']: v['tree'] for v in meta['versions']}
    for commit, graph in meta['baseGraphs'].items():
        if graph not in trees:
            trees[graph] = git(repo, 'rev-parse', '--verify', commit + '^{tree}').decode().strip()
    exact, drafts = {}, {}
    for graph, tree in trees.items():
        guide = archived_project_guide(history, tree, load_guide)
        if guide is not None:
            if require_reviewed:
                require_complete_flows(guide, f'归档 {tree[:12]}')
            exact[graph] = {'scope': 'project', 'features': guide.get('features', []),
                            'scenarios': guide.get('scenarios', [])}
        elif preview and tree == primary_coverage.get('tree') and not project_scope_issues(primary):
            drafts[graph] = {'scope': 'draft', 'features': primary.get('features', []),
                             'scenarios': primary.get('scenarios', [])}
    meta['guidesByGraph'] = exact
    if drafts:
        meta['draftGuidesByGraph'] = drafts
    if require_reviewed:
        require_version_guides(meta)
