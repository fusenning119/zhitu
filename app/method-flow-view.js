'use strict';

const methodFlowPositions = new WeakMap();

function renderMethodFlow(host, model, onAction) {
    const transfers = new Set(['return', 'throw', 'break', 'continue', 'yield']);
    const names = {
        if: '判断', loop: '循环', switch: '选择', try: '异常处理', return: '返回',
        throw: '抛出异常', break: '跳出', continue: '下一轮', yield: '产生分支值',
        deferred: '延迟执行', shortCircuit: '短路求值', conditional: '条件表达式',
        assert: '断言', synchronized: '同步块', label: '标签', eval: '求值'
    };
    function el(tag, cls, content) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (content != null) node.textContent = content;
        return node;
    }
    const body = Array.isArray(model.body) ? model.body : [];
    const view = el('section', 'method-flow-view');
    const identity = String(model.methodId ?? model.id ?? model.name ?? '');
    const last = host.firstElementChild;
    let history = methodFlowPositions.get(host);
    const sameSnapshot = history && history.snapshot === model.snapshot;
    if (!sameSnapshot) {
        history = {snapshot: model.snapshot, positions: new Map()};
        methodFlowPositions.set(host, history);
    }
    const positions = history.positions;
    const hadFocus = host.contains(document.activeElement);
    if (sameSnapshot && last?.dataset?.method != null) {
        const open = new Map();
        for (const fold of last.querySelectorAll('details[data-flow-fold]')) {
            open.set(fold.dataset.flowFold, fold.open);
        }
        const id = last.dataset.method;
        const focus = hadFocus ? document.activeElement.dataset.flowControl : positions.get(id)?.focus;
        // A hidden panel can temporarily report zero. An actual scroll to the
        // top is recorded by the visible panel's scroll listener below.
        const visible = !host.hidden && (!host.getClientRects || host.getClientRects().length > 0);
        const top = (visible && host.scrollTop) || positions.get(id)?.top || 0;
        positions.delete(id);
        positions.set(id, {open, top, selected:last.dataset.selected, focus});
        if (positions.size > 32) positions.delete(positions.keys().next().value);
    }
    const saved = positions.get(identity);
    const controls = new Map();
    const branchPath = new Set();
    let selected = null;
    let closest = Infinity;
    let exact = false;
    const requestedKey = model.selectedKey ?? (typeof model.selectedStep === 'string' ? model.selectedStep : null);
    function locate(steps, prefix, parents) {
        steps.forEach((step, index) => {
            const key = prefix + index;
            const end = step.end ?? step.line;
            const match = step === model.selectedStep ||
                (requestedKey != null && (step.key ?? key) === requestedKey);
            const span = end - step.line;
            if (match || (!exact && Number.isInteger(model.selectedLine) &&
                model.selectedLine >= step.line && model.selectedLine <= end && span < closest)) {
                exact = match;
                closest = span;
                selected = key;
                branchPath.clear();
                for (const parent of parents) branchPath.add(parent);
            }
            (step.branches || []).forEach((branch, i) => {
                const foldKey = key + '/b' + i;
                locate(branch.body || [], foldKey + '/', [...parents, foldKey]);
            });
        });
    }
    locate(body, '', []);
    view.dataset.method = identity;
    view.dataset.selected = selected ?? '';
    const newSelection = saved?.selected !== view.dataset.selected;
    function track(node, key) {
        node.dataset.flowControl = key;
        controls.set(key, node);
        return node;
    }
    function fold(cls, key, text, initial) {
        const details = el('details', cls);
        details.dataset.flowFold = key;
        details.open = saved?.open.get(key) ?? initial;
        if (newSelection && branchPath.has(key)) details.open = true;
        details.append(track(el('summary', '', text), key));
        return details;
    }
    const heading = el('div', 'mf-head');
    const title = el('div', 'mf-title');
    title.append(el('span', 'mf-mode', '方法逻辑链'), el('h2', '', model.name || '方法'));
    heading.append(title);
    const relations = track(el('button', 'mf-relations', model.returnLabel || '查看调用关系'), 'relations');
    relations.type = 'button';
    relations.onclick = () => onAction('relations');
    if(model.returnLabel)heading.append(relations);
    view.append(heading);

    function callList(step, key) {
        const list = fold('mf-calls', key + '/calls', '调用顺序 · ' + step.calls.length, key === selected);
        if (newSelection && key === selected) list.open = true;
        const entries = el('ol', 'mf-targets');
        for (const [index, call] of step.calls.entries()) {
            const resolved = Number.isInteger(call.id) && call.id >= 0;
            const link = track(el('button', 'mf-call', call.name), key + '/c' + index);
            link.type = 'button';
            link.dataset.line = String(call.line ?? step.line);
            if (resolved) link.dataset.target = String(call.id);
            link.classList.toggle('mf-call-external', !resolved);
            link.title = (resolved ? '进入方法定义' : '外部或未解析的调用，点击定位到调用处') + ' · L' + link.dataset.line;
            link.setAttribute('aria-label', call.name + ' · ' + link.title);
            link.onclick = () => onAction('call', call);
            const entry = el('li', 'mf-call-entry');
            entry.append(link);
            entries.append(entry);
        }
        list.append(entries);
        return list;
    }
    function endsInTransfer(steps) {
        const last = steps?.at(-1);
        if (!last) return false;
        if (transfers.has(last.kind)) return true;
        const branches = last.branches || [];
        if (last.kind === 'if') {
            return branches.some(b => b.label === '否则') && branches.every(b => endsInTransfer(b.body));
        }
        if (last.kind === 'synchronized') return endsInTransfer(branches[0]?.body);
        if (last.kind === 'try') {
            const cleanup = branches.find(b => b.label.startsWith('finally'));
            const paths = branches.filter(b => b.label === '执行 try 块' || b.label.startsWith('catch'));
            return endsInTransfer(cleanup?.body) || (paths.length > 0 && paths.every(b => endsInTransfer(b.body)));
        }
        return false;
    }
    function sequence(steps, prefix, depth) {
        const list = el('ol', 'mf-sequence');
        steps.forEach((step, index) => {
            const key = prefix + index;
            const branches = step.branches || [];
            const item = el('li', 'mf-item');
            const previous = steps[index - 1];
            if (previous && !endsInTransfer([previous])) {
                // Only siblings share a continuation. Never draw an outgoing arrow
                // from the last leaf of one branch into another alternative.
                const edge = el('div', previous.branches?.length ? 'mf-next mf-resume' : 'mf-next');
                const branches = previous.branches || [];
                if (previous.kind === 'if' && branches.length === 1 && endsInTransfer(branches[0].body)) {
                    edge.append(el('span', '', '条件不成立时继续'));
                } else {
                    edge.setAttribute('aria-hidden', 'true');
                }
                item.append(edge);
            } else if (previous) {
                item.classList.add('mf-disconnected');
            }
            const row = el('div', 'mf-row');
            const node = track(el('button', 'mf-step'), key);
            node.type = 'button';
            node.dataset.kind = step.kind || 'statement';
            node.dataset.line = String(step.line);
            node.classList.toggle('mf-control', branches.length > 0);
            node.classList.toggle('mf-transfer', transfers.has(step.kind));
            node.classList.toggle('mf-changed', !!step.changed);
            const label = step.label || names[step.kind] || '语句';
            const line = Number.isInteger(step.line) ? 'L' + step.line : '';
            const range = step.end > step.line ? line + '–' + step.end : line;
            if (key === selected) node.setAttribute('aria-current', 'step');
            node.title = [names[step.kind], range, label, step.changed ? '有改动' : ''].filter(Boolean).join(' · ');
            node.append(el('span', 'mf-dot'), el('span', 'mf-label', label));
            if (step.changed) {
                const mark = el('span', 'mf-change-mark');
                mark.setAttribute('role', 'img');
                mark.setAttribute('aria-label', '有改动');
                node.append(mark);
            }
            if (line) node.append(el('small', 'mf-line', line));
            node.onclick = () => onAction('step', step);
            row.append(node);
            item.append(row);
            if (step.calls?.length) item.append(callList(step, key));
            if (branches.length) {
                const group = el('div', 'mf-offshoots');
                for (const [i, branch] of branches.entries()) {
                    const foldKey = key + '/b' + i;
                    const children = branch.body || [];
                    const part = fold('mf-branch', foldKey, branch.label || '分支', depth < 2 && step.kind !== 'deferred');
                    if (children.length) part.append(sequence(children, foldKey + '/', depth + 1));
                    else part.append(el('span', 'mf-empty-branch', '无语句'));
                    group.append(part);
                }
                item.append(group);
            }
            list.append(item);
        });
        return list;
    }
    if (body.length) view.append(sequence(body, '', 0));
    else view.append(el('p', 'mf-empty', '此方法没有可展开的语句。'));
    host.replaceChildren(view);
    host.scrollTop = saved?.top ?? 0;
    if (!saved) positions.set(identity, {open:new Map(), top:0});
    host.onscroll = () => {
        if (!host.hidden && (!host.getClientRects || host.getClientRects().length > 0)) {
            positions.get(identity).top = host.scrollTop;
        }
    };
    if (hadFocus) (controls.get(saved?.focus) || view.querySelector('button'))?.focus({preventScroll:true});
}
