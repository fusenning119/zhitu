'use strict';

let activeFlow = null;

function hasMethodFlow(id) {
    return Number.isInteger(id) && Array.isArray(state.data?.methodFlows?.[id]);
}

function methodFlowLocation() {
    const sql=sourceCanvasMode==='graph'?state.sqlView:null;
    return {sqlRoot:sql?.root,sqlStatement:sql?.statement,sqlTable:sql?.table,sqlEntry:sql?.entry,sqlAll:sql?.all,
        methodMode:activeFlow?'flow':null, methodStep:activeFlow?.selectedKey??null,flowReturnGraph:!!activeFlow && flowReturnGraph,
        flowPathVisit:activeFlow?flowPathVisit:null,canvasMode:sourceCanvasMode,pathModel:currentSourcePath,pathOrigin};
}

function closeMethodFlow(discardSnapshot = false) {
    activeFlow = null;
    const host = $('methodFlow');
    host.hidden = true;
    if (discardSnapshot) {
        host.onscroll = null;
        host.replaceChildren();
        methodFlowPositions.delete(host);
    }
    $('canvas').classList.toggle('method-flow-open', false);
    $('showMethodFlow').hidden = true;
}

function updateMethodFlowButton() {
    $('showMethodFlow').hidden = tab !== 'symbols' || !!activeFlow || !hasMethodFlow(state.active);
}

function buildMethodFlow(id) {
    const file = node(id)[3], links = fileLinks(file), editLines = changedLines.get(file) || [];
    const changed = new Set(editLines);
    const constructors = new Map(), steps = new Map();
    // javac's link for "new T()" can point to T. Only use the recorded
    // constructor edge when both its owner and the occurrence are unambiguous.
    const body = state.data.methodFlows[id];
    function countConstructors(rows) {
        for (const step of rows) {
            for (const call of step.calls || []) {
                if (call.kind !== 'construct') continue;
                const key = call.line + '/' + call.name;
                constructors.set(key, (constructors.get(key) || 0) + 1);
            }
            for (const branch of step.branches || []) countConstructors(branch.body);
        }
    }
    countConstructors(body);
    function targetOf(call) {
        const matches = (links.get(call.line) || []).filter(([col,len]) => col === call.col && len === call.name.length);
        const direct = [...new Set(matches.map(row => row[2]).filter(target => node(target)[0] === 'method'))];
        if (direct.length === 1) return direct[0];
        if (call.kind !== 'construct' || constructors.get(call.line + '/' + call.name) !== 1) return;
        const types = new Set(matches.map(row => row[2]).filter(target => node(target)[0] === 'type'));
        if (!types.size) return;
        const targets = new Set();
        for (const ei of adjacency(id, false)) {
            const e = state.data.edges[ei];
            if (e[2] === '构造' && e[3] === file && e[4] === call.line && types.has(node(e[1])[2])) targets.add(e[1]);
        }
        if (targets.size === 1) return targets.values().next().value;
    }
    function mapSteps(rows, prefix) {
        return rows.map((row,i) => {
            const key = prefix + i;
            const mark = changed.has(row.line) || row.calls?.some(call => changed.has(call.line))
                || (!row.branches?.length && row.end > row.line && editLines.some(n => row.line < n && n <= row.end));
            const step = {...row, key, changed:!!mark};
            if (row.calls) step.calls = row.calls.map(call => ({...call, stepKey:key, id:targetOf(call)}));
            if (row.branches) step.branches = row.branches.map((branch,j) => ({...branch,body:mapSteps(branch.body,key+'.'+j+'.')}));
            steps.set(key,step);
            return step;
        });
    }
    return {snapshot:state.data, id, body:mapSteps(body,''), steps, selectedKey:null};
}

function renderActiveFlow() {
    const flow = activeFlow;
    const context = flowPathVisit ? '返回所选路径' : tab === 'symbols' ? (flowReturnGraph ? '返回已展开的图' : null) :
        tab === 'scenarios' || inChangeScene() ? '返回场景图' : '返回调用链';
    renderMethodFlow($('methodFlow'), {
        id:flow.id, name:displayName(flow.id), body:flow.body, selectedKey:flow.selectedKey, selectedStep:flow.steps.get(flow.selectedKey),
        selectedLine:focusLine, returnLabel:context, snapshot:flow.snapshot
    }, (action,item) => {
        if (activeFlow !== flow) return;
        if (action === 'relations') { showFlowContext(); return; }
        const step = action === 'call' ? flow.steps.get(item.stepKey) : item;
        if (!step) return;
        flow.selectedKey = step.key;
        fileId = null; changeId = null; relationInfo = null; pane = 'source'; methodPatchId = null;
        focusLine = item.line;
        renderActiveFlow(); inspect();
        if (action !== 'call' || !Number.isInteger(item.id)) return;
        explicitSourceJump = true;
        try { selectNode(item.id,true,true,null,'flow'); } finally { explicitSourceJump = false; }
    });
}

function openMethodFlow(id, selectedKey = null) {
    if (!hasMethodFlow(id)) return false;
    setSourceCanvas(null);
    if (activeFlow?.id !== id || activeFlow.snapshot !== state.data) activeFlow = buildMethodFlow(id);
    activeFlow.selectedKey = activeFlow.steps.has(selectedKey) ? selectedKey : null;
    $('canvas').classList.add('method-flow-open');
    $('methodFlow').hidden = false;
    $('showMethodFlow').hidden = true;
    $('routes').hidden = true;
    renderActiveFlow();
    return true;
}

function showFlowContext(record = true) {
    const previous=sourceVisits.indexOf(flowPathVisit);
    if(previous>=0 && previous!==sourceCursor){moveSourceHistory(previous-sourceCursor);return}
    closeMethodFlow();
    if (tab==='symbols' && flowReturnGraph) {
        setSourceCanvas('graph');drawGraph();
    } else if (tab==='symbols') {
        readSourceNode(state.active);
    } else if (inChangeScene()) refreshChangeScene();
    else if (tab==='scenarios') refreshScenarioCanvas();
    else drawGraph();
    flowReturnGraph=false;
    updateMethodFlowButton();
    if (record) inspect();
}
