'use strict';

const sourceContextPanels = new WeakMap();
const sourceContextTypes = new WeakMap();

// Only a unique declaration with the exact type name is a safe jump target.
function sourceDeclaredType(signature) {
    const data = state.data;
    let index = sourceContextTypes.get(data);
    if (!index) {
        index = new Map();
        data.nodes.forEach((n, id) => {
            if (n[0] === 'type' && n[6]) index.set(n[6], index.has(n[6]) ? -1 : id);
        });
        sourceContextTypes.set(data, index);
    }
    return index.get(signature);
}

function renderSourceContext(host, {fileId, symbolId}, onSelect) {
    const data = state.data;
    const file = Number.isInteger(fileId) && data?.files[fileId] !== undefined ? fileId : null;
    const id = file == null && Number.isInteger(symbolId) && symbolId >= 0 && data?.nodes[symbolId] ? symbolId : null;
    const key = file != null ? 'f' + file : id != null ? 'n' + id : '';
    const old = sourceContextPanels.get(host);
    if (old && old.data === data && old.key === key && host.firstElementChild === old.view) {
        old.onSelect = onSelect;
        return;
    }
    const view = make('section', null, 'source-context-view');
    const panel = {data, key, view, onSelect};
    sourceContextPanels.set(host, panel);
    host.replaceChildren(view);
    host.scrollTop = 0;
    if (file == null && id == null) {
        view.append(make('p', '从左侧选择文件或符号。', 'sx-empty'));
        return;
    }
    const kinds = {
        type:'类型', constructor:'构造方法', method:'方法', field:'字段', lambda:'回调',
        statement:'SQL 语句', xml:'Mapper 映射', runner:'脚本节点', table:'数据库表',
        sql:'SQL 文件', var:'参数与变量'
    };
    function kindOf(target) {
        const n = data.nodes[target];
        return n[0] === 'method' && n[1] === '<init>' ? 'constructor' : n[0];
    }
    function symbolName(target) {
        const n = data.nodes[target];
        const name = displayName(target);
        if (n[0] !== 'method') return name;
        const params = n[6]?.indexOf('(') ?? -1;
        if (params < 0) return name;
        const shortParams = n[6].slice(params).replace(/\b(?:[a-z_$][\w$]*\.)+(?=[A-Z_$])/g, '');
        return name.replace(/\(\)$/, '') + shortParams;
    }
    function lines(n) {
        return n[4] > 0 ? 'L' + n[4] + (n[5] > n[4] ? '–' + n[5] : '') : '';
    }
    function row(target, ownerNames = false) {
        const n = data.nodes[target];
        const b = make('button', null, 'sx-symbol');
        b.type = 'button';
        b.dataset.symbolId = String(target);
        const owner = ownerNames && n[2] >= 0 ? data.nodes[n[2]] : null;
        const prefix = owner ? owner[1] + '.' : '';
        b.append(make('span', prefix + symbolName(target), 'sx-name'), make('small', lines(n), 'sx-line'));
        b.title = [fullName(target), data.files[n[3]], lines(n)].filter(Boolean).join(' · ');
        b.onclick = () => panel.onSelect(target);
        return b;
    }
    function group(title, targets, expand, ownerNames = false) {
        if (!targets.length) return;
        const details = make('details', null, 'sx-group');
        details.open = expand;
        const summary = make('summary', title);
        summary.append(make('span', String(targets.length), 'sx-count'));
        const list = make('div', null, 'sx-items');
        details.append(summary, list);
        view.append(details);
        let cursor = 0;
        function page() {
            const end = Math.min(cursor + 24, targets.length);
            const first = cursor;
            let firstRow;
            for (; cursor < end; cursor++) {
                const b = row(targets[cursor], ownerNames);
                if (cursor === first) firstRow = b;
                list.append(b);
            }
            if (cursor < targets.length) {
                const more = make('button', '继续显示 · 剩余 ' + (targets.length - cursor), 'sx-more');
                more.type = 'button';
                more.onclick = () => {
                    const focused = document.activeElement === more;
                    more.remove();
                    const next = page();
                    if (focused) next?.focus({preventScroll:true});
                };
                list.append(more);
            }
            return firstRow;
        }
        if (expand) page();
        else details.ontoggle = () => { if (details.open && !cursor) page(); };
    }
    function declarationGroups(targets, fromFile) {
        const groups = new Map();
        for (const target of targets) {
            const kind = kindOf(target);
            if (!groups.has(kind)) groups.set(kind, []);
            groups.get(kind).push(target);
        }
        const hasMembers = (groups.get('method')?.length || groups.get('constructor')?.length);
        for (const kind of new Set([...Object.keys(kinds), ...groups.keys()])) {
            const ids = groups.get(kind);
            if (!ids) continue;
            ids.sort((a, b) => data.nodes[a][4] - data.nodes[b][4] || a - b);
            const owners = new Set(ids.map(target => data.nodes[target][2]));
            const expand = kind !== 'var' && kind !== 'lambda' && (kind !== 'field' || !hasMembers);
            group(kinds[kind] || kind, ids, expand, fromFile && owners.size > 1);
        }
    }
    const current = id == null ? null : data.nodes[id];
    const path = data.files[file ?? current[3]];
    if (file != null) view.dataset.fileId = String(file);
    else view.dataset.symbolId = String(id);
    const title = file != null ? path.split('/').pop() : symbolName(id);
    const header = make('div', null, 'sx-head');
    header.append(make('small', file != null ? '文件结构' : (kinds[kindOf(id)] || current[0]), 'sx-mode'),
        make('h2', title, 'sx-title'));
    const location = file != null ? path.slice(0, Math.max(0, path.lastIndexOf('/'))) : path + ' · ' + lines(current);
    if (location) header.append(make('p', location, 'sx-path'));
    view.append(header);
    if (file != null) {
        const targets = state.byFile.get(file) || [];
        if (targets.length) declarationGroups(targets, true);
        else view.append(make('p', '源码已在右侧打开。', 'sx-empty'));
        return;
    }
    if (current[2] >= 0) {
        const owner = data.nodes[current[2]];
        group(owner[0] === 'type' ? '所属类型' : '所属声明', [current[2]], true);
    }
    if ((current[0] === 'field' || current[0] === 'var') && current[6]) {
        const declared = sourceDeclaredType(current[6]);
        if (declared >= 0) group('声明类型', [declared], true);
        else view.append(make('p', '声明类型 · ' + current[6], 'sx-detail'));
    }
    declarationGroups(state.members.get(id) || [], false);
    if (current[0] === 'method' || current[0] === 'xml') {
        for (const [up, relation, title] of [
            [false, '实现候选', '实现候选'], [true, '实现候选', '被覆写的声明'],
            [false, 'Mapper 绑定', 'Mapper 映射'], [true, 'Mapper 绑定', '对应的 Mapper 方法']
        ]) {
            const matches = new Set();
            for (const edgeIndex of adjacency(id, up)) {
                const edge = data.edges[edgeIndex];
                if (edge[2] === relation) matches.add(edge[up ? 0 : 1]);
            }
            group(title, [...matches], true, true);
        }
    }
}
