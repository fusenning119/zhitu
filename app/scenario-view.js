'use strict';

const scenarioViewports = new WeakMap();

function clearScenarioCanvas(host) {
    const previous = scenarioViewports.get(host);
    if (!previous) return;
    previous.observer.disconnect();
    previous.unbindPan();
    scenarioViewports.delete(host);
}

function scenarioDiagram(host, model, overview, graph, element, expanded = false) {
    const chart = element('div','scenario-chart');
    const toolbar = element('div','scenario-zoom');
    toolbar.setAttribute('role','group');
    toolbar.setAttribute('aria-label','流程图缩放');
    const viewport = element('div','scenario-chart-viewport');
    viewport.tabIndex = 0;
    viewport.setAttribute('role','region');
    viewport.setAttribute('aria-label','流程关系图');
    viewport.setAttribute('aria-description','按住鼠标左键或右键拖动图中空白处可平移，滚轮可缩放。键盘可用加减号缩放、方向键平移、0 适应全图。');
    const frame = element('div','scenario-chart-frame');
    frame.append(overview);
    viewport.append(frame);
    chart.append(toolbar,viewport);

    const previous = scenarioViewports.get(host);
    const sameModel = previous?.model === model;
    const savedLeft = sameModel ? previous.viewport.scrollLeft : 0;
    const savedTop = sameModel ? previous.viewport.scrollTop : 0;
    const state = {model, viewport, allEdges:sameModel && !!previous.allEdges, zoom:sameModel ? previous.zoom : null,
        x:sameModel ? previous.x : 0, y:sameModel ? previous.y : 0, observer:null};
    clearScenarioCanvas(host);
    let fit = 1, scale = 1, naturalWidth = 0, naturalHeight = 0;
    const reset = element('button','','适应全图');
    reset.type = 'button';
    reset.onclick = () => zoomTo(null);
    const percent = element('output','scenario-zoom-level');
    percent.setAttribute('aria-label','当前缩放比例');
    if (graph?.setAllEdges) {
        const toggle = element('button','scenario-edge-toggle');
        toggle.type = 'button';
        toggle.dataset.flowViewToggle = 'true';
        function updateToggle() {
            toggle.setAttribute('aria-pressed',String(state.allEdges));
            toggle.textContent = state.allEdges ? '只看主要连线' : '显示全部连线（'+model.edges.length+'）';
            graph.setAllEdges(state.allEdges);
        }
        toggle.onclick = () => {
            state.allEdges = !state.allEdges;
            updateToggle();
            graph.draw();
        };
        updateToggle();
        toolbar.append(toggle);
        toolbar.setAttribute('aria-label','流程图显示与缩放');
    }
    toolbar.append(reset,percent);

    function panTo(x,y) {
        // Leave part of the graph within reach, including when the entire graph fits.
        const width = frame.offsetWidth, height = frame.offsetHeight;
        const vw = viewport.clientWidth, vh = viewport.clientHeight;
        const insetX = Math.min(32,width / 2,vw / 2), insetY = Math.min(32,height / 2,vh / 2);
        const left = Math.max(0,(vw - width) / 2) - viewport.scrollLeft, top = -viewport.scrollTop;
        state.x = Math.max(insetX - left - width,Math.min(x,vw - insetX - left));
        state.y = Math.max(insetY - top - height,Math.min(y,vh - insetY - top));
        frame.style.transform = 'translate(' + state.x + 'px, ' + state.y + 'px)';
        reset.setAttribute('aria-pressed',String(state.zoom === null && state.x === 0 && state.y === 0));
    }
    function applyScale() {
        scale = state.zoom === null ? fit : Math.max(fit,state.zoom);
        frame.style.width = Math.round(naturalWidth * scale) + 'px';
        frame.style.height = Math.round(naturalHeight * scale) + 'px';
        overview.style.transform = 'scale(' + scale + ')';
        percent.textContent = Math.round(scale * 100) + '%';
    }
    function zoomTo(value,x,y) {
        if (!naturalHeight) return;
        if (value === null) {
            state.zoom = null;
            applyScale();
            viewport.scrollLeft = viewport.scrollTop = 0;
            panTo(0,0);
            return;
        }
        const next = Math.max(fit,Math.min(2,value));
        if (next === scale) return;
        // The frame is centered while it fits. Its margin changes as it grows.
        const before = frame.getBoundingClientRect();
        const logicalX = (x - before.left) / scale, logicalY = (y - before.top) / scale;
        state.zoom = next === fit ? null : next;
        applyScale();
        const after = frame.getBoundingClientRect();
        panTo(state.x + x - after.left - logicalX * scale,state.y + y - after.top - logicalY * scale);
    }
    viewport.addEventListener('wheel',event => {
        if (!event.deltaY) return;
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
        zoomTo(scale * Math.exp(-event.deltaY * unit * .002),event.clientX,event.clientY);
    },{passive:false});

    state.unbindPan = bindDiagramPan(viewport,(dx,dy) => panTo(state.x + dx,state.y + dy),
        target => !target.closest('button, a, input, select, textarea, summary, [role="button"]'));
    viewport.onkeydown = event => {
        if (event.target !== viewport || event.ctrlKey || event.metaKey || event.altKey) return;
        const bounds = viewport.getBoundingClientRect();
        const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
        switch (event.key) {
        case '+': case '=': zoomTo(scale * 1.25,x,y); break;
        case '-': zoomTo(scale / 1.25,x,y); break;
        case '0': zoomTo(null); break;
        case 'ArrowLeft': panTo(state.x + 40,state.y); break;
        case 'ArrowRight': panTo(state.x - 40,state.y); break;
        case 'ArrowUp': panTo(state.x,state.y + 40); break;
        case 'ArrowDown': panTo(state.x,state.y - 40); break;
        default: return;
        }
        event.preventDefault();
    };

    function layout() {
        if (scenarioViewports.get(host) !== state) return;
        const width = chart.clientWidth;
        if (width > 0 && host.clientHeight > 0) {
            const style = getComputedStyle(overview);
            const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) +
                parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
            const gridWidth = graph ? parseFloat(getComputedStyle(graph.grid).minWidth) || 0 : 0;
            // Give narrow panes readable node proportions before scaling the whole diagram.
            naturalWidth = Math.ceil(Math.max(Math.min(width,740),gridWidth + padding,280));
            overview.style.width = naturalWidth + 'px';
            naturalHeight = overview.offsetHeight;
            if (!naturalHeight) return;
            const top = viewport.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop;
            const bottom = parseFloat(getComputedStyle(chart.parentElement).paddingBottom);
            const height = Math.max(1,Math.floor(host.clientHeight - top - bottom));
            fit = Math.min(1,width / naturalWidth,height / naturalHeight);
            viewport.style.maxHeight = height + 'px';
            // Blank canvas below short flows is also a place to grab the graph.
            if (!expanded) viewport.style.height = height + 'px';
            applyScale();
            panTo(state.x,state.y);
        }
        graph?.draw();
    }
    function mount() {
        state.observer = new ResizeObserver(layout);
        scenarioViewports.set(host,state);
        layout();
        // Splitter drags, window height changes and late text wrapping all affect fitting.
        for (const target of [host,chart,overview]) state.observer.observe(target);
        viewport.scrollLeft = savedLeft;
        viewport.scrollTop = savedTop;
    }
    return {chart,mount,sameModel};
}

function renderScenarioCanvas(host, model, expandedKey, selectedId, onStage, onStop) {
    const stages = new Map(model.stages.map(stage => [stage.key,stage]));
    const element = (tag, cls, text) => {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text != null) el.textContent = text;
        return el;
    };
    const stopsOf = stage => stage?.stops || [];
    const hasSource = stop => (Number.isInteger(stop.id) && stop.id >= 0) ||
        (Number.isInteger(stop.file) && stop.file >= 0);
    const changedStages = new Set(model.stages.filter(stage =>
        stopsOf(stage).some(stop => hasSource(stop) && stop.changed)
    ).map(stage => stage.key));
    const changedCacheAccess = new Set(model.stages.flatMap(stage => stopsOf(stage)
        .filter(stop => hasSource(stop) && stop.lineChanged && stop.cacheAccess)
        .map(stop => stop.cacheAccess)));
    function badge(label='有改动') {
        return element('span','scenario-change',label);
    }

    // The overview expresses the relationship between operations. Source navigation
    // below uses individual indexed stops; these overview links are not Java calls.
    const overview = element('div','scenario-overview');
    overview.setAttribute('role','group');
    function stageButton(stage) {
        const key = stage.key;
        const btn = element('button',model.guided ? 'scenario-node' : 'scenario-node node-'+key);
        btn.type = 'button';
        btn.dataset.stage = key;
        btn.setAttribute('aria-expanded',String(expandedKey === key));
        const roles=[];
        if(model.entryStages?.includes(key))roles.push('入口');
        if(model.outcomeStages?.includes(key))roles.push('结果');
        if(roles.length)btn.append(element('small','scenario-role',roles.join(' · ')));
        btn.append(element('span','scenario-node-title',stage.title));
        if (changedStages.has(key)) {
            btn.classList.add('has-change');
            btn.append(badge());
        }
        if (!stopsOf(stage).some(hasSource)) btn.append(element('small','scenario-missing','未定位源码'));
        btn.onclick = () => onStage(key);
        return btn;
    }
    let graph;
    if (model.guided) {
        overview.classList.add('scenario-project-overview');
        overview.setAttribute('aria-label',model.title);
        graph = renderProjectStageGraph(overview,model,stageButton,changedStages,expandedKey);
    } else {
        overview.setAttribute('aria-label','配置更新和网关请求在共享缓存处的关系');
        overview.append(element('h3','scenario-lane config','配置更新'),element('h3','scenario-lane request','网关请求'));
        for (const key of ['save','sync','write','request','match','cache']) {
            if (stages.has(key)) overview.append(stageButton(stages.get(key)));
        }
        for (const [from,to] of [['save','sync'],['sync','write'],['request','match']]) {
            const link = element('span','scenario-flow '+from+'-'+to);
            if (stopsOf(stages.get(from)).some(hasSource) && stopsOf(stages.get(to)).some(hasSource)
                && (changedStages.has(from) || changedStages.has(to))) link.classList.add('has-change');
            link.setAttribute('aria-hidden','true');
            overview.append(link);
        }
        // These ports represent particular data accesses. Edits elsewhere in a
        // subscriber or in the matching algorithm do not change either access.
        for (const [cls,text,access] of [['write-cache','写入缓存','write'],['cache-match','读取缓存','read']]) {
            const link = element('span','scenario-data-link '+cls,text);
            if (changedCacheAccess.has(access)) {
                link.classList.add('has-change');
                link.title = text+'的源码行有改动';
                link.setAttribute('aria-label',link.title);
            }
            const port = element('i','scenario-cache-port');
            port.setAttribute('aria-hidden','true');
            link.append(port);
            overview.append(link);
        }
        const stateNote = element('p','scenario-state-note','虚线表示缓存读写。新配置同步到网关后才参与请求匹配。');
        overview.append(stateNote);
    }

    const surface = element('div','scenario-content');
    if (changedStages.size) {
        const legend = element('p','scenario-diff-legend',model.guided ? '黄色标记含源码改动的阶段。' :
            '黄色实线表示两端至少一个阶段含改动。黄色虚线表示对应的缓存读写行有改动。');
        surface.append(legend);
    }
    const diagram = scenarioDiagram(host,model,overview,graph,element,stages.has(expandedKey));
    surface.append(diagram.chart);
    const stage = stages.get(expandedKey);
    if (stage) {
        const detail = element('section','scenario-stage-detail');
        detail.setAttribute('aria-label',stage.title+'的阶段详情');
        detail.append(element('h3','',stage.title));
        if (stage.description) detail.append(element('p','scenario-description',stage.description));
        appendStageRelations(detail,stage.key,stages,model.edges,element,diagram.sameModel ? host : null);
        const stops = stopsOf(stage);
        if (!stops.length) detail.append(element('p','scenario-missing','当前快照未定位到这个阶段的源码。'));
        function sourceList(items,offset) {
            const list = element('ol','scenario-stops');
            for (const [position,stop] of items.entries()) {
                const index=position+offset;
                const item = element('li');
                const button = element('button','scenario-stop');
                button.type = 'button';
                button.dataset.stop = String(index);
                const sameAnchor = Number.isInteger(stop.file) ? selectedId?.file === stop.file :
                    (selectedId?.id ?? selectedId) === stop.id;
                const selected = hasSource(stop) && sameAnchor && (selectedId?.index == null || selectedId.index === index) &&
                    (selectedId?.line == null || selectedId.line === stop.line);
                if (selected) button.setAttribute('aria-current','step');
                button.append(element('span','scenario-stop-index',String(position+1)),
                    element('span','scenario-stop-title',stop.title));
                if (hasSource(stop) && stop.changed) {
                    button.classList.add('has-change');
                    button.append(badge(stop.lineChanged?'此行有改动':'所在节点有改动'));
                }
                if (hasSource(stop)) {
                    if (Number.isInteger(stop.line)) button.append(element('small','scenario-location','L'+stop.line));
                    button.onclick = () => onStop(stage.key,index);
                } else {
                    button.disabled = true;
                    button.append(element('small','scenario-missing','未定位源码'));
                }
                if (stop.note) button.append(element('span','scenario-stop-note',stop.note));
                item.append(button);
                list.append(item);
            }
            return list;
        }
        if(stops.length)detail.append(sourceList(stops,0));
        if(stage.evidence?.length){
            const evidence=element('details','scenario-evidence');
            evidence.dataset.stageEvidence=stage.key;
            const previous=host.querySelector?.('details.scenario-evidence');
            evidence.open=previous?.dataset.stageEvidence===stage.key && previous.open ||
                Number.isInteger(selectedId?.index) && selectedId.index>=stops.length;
            evidence.append(element('summary','','查看验证依据（'+stage.evidence.length+'）'),
                sourceList(stage.evidence,stops.length));
            detail.append(evidence);
        }
        surface.append(detail);
    }

    const previous = host.contains(document.activeElement) ? document.activeElement : null;
    const scroll = diagram.sameModel ? host.scrollTop : 0;
    const focusStage = previous?.dataset?.stage;
    const focusStop = previous?.dataset?.stop;
    host.classList.add('scenario-canvas');
    host.replaceChildren(surface);
    host.scrollTop = scroll;
    diagram.mount();
    // Replacing the diagram after a selection should preserve keyboard navigation.
    if (focusStage !== undefined || focusStop !== undefined) {
        const controls = surface.querySelectorAll('button');
        for (const control of controls) {
            if ((focusStage !== undefined && control.dataset.stage === focusStage)
                || (focusStop !== undefined && control.dataset.stop === focusStop)) {
                control.focus({preventScroll:true});
                break;
            }
        }
    }
}

function appendStageRelations(detail,key,stages,edges,element,previousHost) {
    const incoming = element('ul'), outgoing = element('ul');
    for (const edge of edges || []) {
        const fromHere = edge.from === key;
        if (!fromHere && edge.to !== key) continue;
        const peer = stages.get(fromHere ? edge.to : edge.from);
        if (!peer) continue;
        const item = element('li');
        item.append(element('strong','',peer.title));
        if (edge.label) item.append(element('span','',' · '+edge.label));
        (fromHere ? outgoing : incoming).append(item);
    }
    for (const [direction,heading,list] of [['incoming','来自哪些阶段',incoming],['outgoing','通往哪些阶段',outgoing]]) {
        if (!list.children.length) continue;
        const fold = list.children.length > 4;
        const group = element(fold ? 'details' : 'div','scenario-stage-relations');
        if (fold) {
            group.dataset.relationDirection = direction;
            group.dataset.relationStage = key;
            const previous = previousHost?.querySelector?.('[data-relation-direction="'+direction+'"]');
            group.open = previous?.dataset.relationStage === key && previous.open;
        }
        group.append(element(fold ? 'summary' : 'h4','',fold ? heading+'（'+list.children.length+' 条）' : heading),list);
        detail.append(group);
    }
}

// Place independent entries together and wait for all predecessors at a merge.
// A bounded retry may point back to a stage. Start that cycle at its first
// reached stage so its feedback edge can be drawn around the forward flow.
function scenarioLayers(model){
    const pending=new Set(model.stages.map(stage=>stage.key));
    const incoming=new Map(model.stages.map(stage=>[stage.key,[]]));
    for(const edge of model.edges||[])incoming.get(edge.to)?.push(edge.from);
    const layers=[];
    let ready=model.entryStages.filter(key=>pending.has(key));
    while(pending.size){
        if(!ready.length){
            const reached=[...pending].find(key=>incoming.get(key).some(from=>!pending.has(from)));
            ready=[reached??pending.values().next().value];
        }
        layers.push(ready);
        for(const key of ready)pending.delete(key);
        ready=[...pending].filter(key=>incoming.get(key).every(from=>!pending.has(from)));
    }
    return layers;
}

// Keep buttons in the document layout for wrapping and keyboard access.
function renderProjectStageGraph(overview, model, stageButton, changedStages, expandedKey) {
    const grid = document.createElement('div');
    grid.className = 'scenario-stage-grid';
    overview.append(grid);
    const lanes = [...new Set(model.stages.map(stage => stage.lane || ''))];
    const stageByKey = new Map(model.stages.map(stage=>[stage.key,stage]));
    const plan = scenarioOverviewPlan(model);
    const layers = !plan && model.entryStages?.length ? scenarioLayers(model) : null;
    const tracks = lanes.map(lane=>layers && layers.some(layer=>
        layer.filter(key=>(stageByKey.get(key).lane||'')===lane).length>1)?2:1);
    let columns=0;
    const starts=tracks.map(width=>{const start=columns;columns+=width;return start});
    if (plan) {
        columns=plan.columns;
        grid.classList.add('scenario-compact-grid');
    }
    grid.style.gridTemplateColumns = 'repeat('+columns+',minmax(0,1fr))';
    if (columns > 1) grid.style.minWidth = (columns * 124)+'px';
    const headingLanes = plan ? [] : lanes;
    for (const [index,lane] of headingLanes.entries()) {
        if (!lane) continue;
        const heading = document.createElement('h3');
        heading.className = 'scenario-lane';
        heading.textContent = lane;
        heading.style.gridColumn = (starts[index]+1)+' / span '+tracks[index];
        heading.style.gridRow = '1';
        grid.append(heading);
    }

    const firstRow = lanes.some(Boolean) ? 2 : 1;
    const placed = new Map();
    const edges = model.edges || [];
    function place(stage,lane,col,row,width){
        const button = stageButton(stage);
        if (plan && stage.lane) {
            const actor = document.createElement('small');
            actor.className = 'scenario-actor';
            actor.textContent = stage.lane;
            button.append(actor);
        }
        button.style.gridColumn = (col+1)+' / span '+width;
        button.style.gridRow = String(row);
        if (lane % 2) button.classList.add('scenario-secondary-lane');
        grid.append(button);
        placed.set(stage.key,{row,stage,button});
    }
    if(plan){
        for(const stage of model.stages) {
            const {row,col}=plan.positions.get(stage.key);
            place(stage,lanes.indexOf(stage.lane||''),col,row,1);
        }
    }else if(layers){
        let row=firstRow;
        for(const layer of layers){
            let height=1;
            lanes.forEach((name,lane)=>{
                const keys=layer.filter(key=>(stageByKey.get(key).lane||'')===name);
                keys.forEach((key,index)=>{
                    const width=keys.length===1?tracks[lane]:1;
                    place(stageByKey.get(key),lane,starts[lane]+index%tracks[lane],row+Math.floor(index/tracks[lane]),width);
                });
                height=Math.max(height,Math.ceil(keys.length/tracks[lane]));
            });
            row+=height;
        }
    }else{
        const nextRows=lanes.map(()=>firstRow);
        for(const stage of model.stages){
            const lane=lanes.indexOf(stage.lane||'');
            let row=nextRows[lane];
            for(const edge of edges){
                if(edge.to===stage.key && placed.has(edge.from))row=Math.max(row,placed.get(edge.from).row+1);
            }
            place(stage,lane,lane,row,1);
            nextRows[lane]=row+1;
        }
    }
    const all = edges.filter(edge => placed.has(edge.from) && placed.has(edge.to));
    if (!all.length) return {grid,draw() {}};
    const retained = plan && new Set(plan.edges);
    const incident = edge => edge.from===expandedKey || edge.to===expandedKey;
    const overviewEdges = retained ? all.filter(edge=>retained.has(edge)||incident(edge)) : all;
    let visible = overviewEdges;
    if (all.some(edge => placed.get(edge.from).row === placed.get(edge.to).row)) {
        grid.style.paddingBottom = '30px';
    }
    const ns = 'http://www.w3.org/2000/svg';
    const layer = document.createElementNS(ns,'svg');
    layer.setAttribute('class','scenario-stage-links');
    layer.setAttribute('role','group');
    layer.setAttribute('aria-label','阶段关系');
    grid.append(layer);
    const readingHops = new Map();
    if (validScenarioPath(model,model.mainPath)) {
        model.mainPath.slice(1).forEach((to,index)=>readingHops.set(model.mainPath[index],to));
    }
    function draw() {
        const bounds = grid.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        // CSS transforms change screen coordinates but SVG paths use the grid's layout units.
        const width = grid.offsetWidth || bounds.width, height = grid.offsetHeight || bounds.height;
        const scaleX = width / bounds.width, scaleY = height / bounds.height;
        const positions = new Map();
        for (const [key,{button,row}] of placed) {
            const rect = button.getBoundingClientRect();
            const left = (rect.left - bounds.left) * scaleX, top = (rect.top - bounds.top) * scaleY;
            positions.set(key,{row,left,top,right:left + rect.width * scaleX,bottom:top + rect.height * scaleY});
        }
        const routes = scenarioEdgeRoutes(positions,visible,width,height);
        const labelBoxes = [...positions.values()];
        layer.replaceChildren();
        for (const [index,edge] of visible.entries()) {
            const points = routes[index];
            const group = document.createElementNS(ns,'g');
            const stateLink = edge.kind === 'read' || edge.kind === 'write';
            let changed = changedStages.has(edge.from) || changedStages.has(edge.to);
            if (stateLink || model.entryStages || edge.at) {
                const at = edge.at;
                // A state edge describes one concrete read or write, even if
                // several other lines in either endpoint changed.
                changed = typeof at?.step === 'string' && (at.stage === edge.from || at.stage === edge.to)
                    && placed.get(at.stage).stage.stops.some(stop => stop.key === at.step && stop.lineChanged);
            }
            const onReadingPath = readingHops.get(edge.from)===edge.to;
            group.setAttribute('class','scenario-stage-link'+(stateLink?' state-link':'')+
                (onReadingPath?' reading-path':'')+(plan && incident(edge)?' selected-link':'')+(changed?' has-change':''));
            const description = placed.get(edge.from).stage.title+' → '+
                placed.get(edge.to).stage.title+(edge.label?' · '+edge.label:'');
            const shortLabel = edge.shortLabel || edge.label;
            const anchor = shortLabel && scenarioEdgeLabel(shortLabel,points,routes,labelBoxes,width,height);
            scenarioDrawEdge(group,points,description,anchor);
            layer.append(group);
        }
    }
    const setAllEdges = plan && plan.edges.length < all.length
        ? show => { visible = show ? all : overviewEdges; } : null;
    return {grid,draw,setAllEdges};
}

// Draw both project and change relationships with the arrow pointing into the actual target port.
function scenarioDrawEdge(group,points,description,anchor) {
    const svg = tag => document.createElementNS('http://www.w3.org/2000/svg',tag);
    const end = points[points.length-1], previous = points[points.length-2];
    const direction = end.y > previous.y ? 1 : -1;
    group.setAttribute('role','img');
    group.setAttribute('aria-label',description);
    group.style.pointerEvents = 'visiblePainted';
    const title = svg('title');
    title.textContent = description;
    const line = svg('path');
    line.setAttribute('d',points.map((p,i)=>(i?'L':'M')+p.x+' '+p.y).join(' '));
    const tip = svg('path');
    tip.setAttribute('class','scenario-arrow-tip');
    tip.setAttribute('d','M'+(end.x-3)+' '+(end.y-4*direction)+' l3 '+(4*direction)+' 3 '+(-4*direction));
    group.append(title,line,tip);
    if (anchor) {
        const label = svg('text');
        label.setAttribute('x',String(anchor.x));
        label.setAttribute('y',String(anchor.y+4));
        label.setAttribute('text-anchor','middle');
        label.textContent = anchor.text;
        group.append(label);
    }
}

// Reserve distinct attachment points on each side of a stage and horizontal
// tracks between rows. A link that skips rows uses a clear vertical gutter.
function scenarioEdgeRoutes(nodes,edges,width,height) {
    const rows = new Map(), connections = new Map(), channels = new Map();
    for (const node of nodes.values()) {
        const row = rows.get(node.row);
        rows.set(node.row,{top:Math.min(row?.top ?? height,node.top),bottom:Math.max(row?.bottom ?? 0,node.bottom)});
    }
    function port(key,side,other) {
        const node = nodes.get(key);
        const port = {key,side,y:node[side],otherX:(other.left+other.right)/2};
        if (!connections.has(key)) connections.set(key,{top:[],bottom:[]});
        connections.get(key)[side].push(port);
        return port;
    }
    function gapIndex(node,side) { return side === 'bottom' ? node.row : node.row-1; }
    const links = edges.map((edge,index) => {
        const a = nodes.get(edge.from), b = nodes.get(edge.to);
        const from = port(edge.from,b.row >= a.row ? 'bottom' : 'top',b);
        const to = port(edge.to,b.row > a.row ? 'top' : 'bottom',a);
        const first = gapIndex(a,from.side), last = gapIndex(b,to.side);
        for (const gap of new Set([first,last])) {
            if (!channels.has(gap)) channels.set(gap,[]);
            channels.get(gap).push(index);
        }
        return {from,to,first,last};
    });
    for (const [key,sides] of connections) {
        const node = nodes.get(key), center = (node.left+node.right)/2;
        for (const ports of [sides.top,sides.bottom]) {
            ports.sort((a,b)=>a.otherX-b.otherX);
            const spacing = Math.min(16,Math.max(node.right-node.left-14,0)/ports.length);
            ports.forEach((port,i)=>{ port.x = center+(i-(ports.length-1)/2)*spacing; });
        }
    }
    function channelY(gap,index) {
        const top = rows.get(gap)?.bottom ?? 0, bottom = rows.get(gap+1)?.top ?? height;
        const occupants = channels.get(gap);
        const spacing = Math.min(7,Math.max(0,bottom-top-8)/occupants.length);
        return (top+bottom)/2 + (occupants.indexOf(index)-(occupants.length-1)/2)*spacing;
    }
    const usedRails = [];
    function railX(link,y1,y2) {
        const low = Math.min(y1,y2), high = Math.max(y1,y2);
        const obstacles = [...nodes.values()].filter(node=>node.top<high && node.bottom>low)
            .sort((a,b)=>a.left-b.left);
        const gaps = [];
        let left = 3;
        for (const node of obstacles) {
            if (node.left-4 >= left) gaps.push([left,node.left-4]);
            left = Math.max(left,node.right+4);
        }
        if (width-3 >= left) gaps.push([left,width-3]);
        const x1 = link.from.x, x2 = link.to.x, midpoint = (x1+x2)/2;
        let bestX = 3, bestCost = Infinity;
        for (const [start,end] of gaps) {
            const center = (start+end)/2;
            const existing = usedRails.filter(r=>r.low<high && r.high>low && r.x>=start-6 && r.x<=end+6);
            for (const desired of [midpoint,center,x1,x2,start,end,...existing.flatMap(r=>[r.x-7,r.x+7])]) {
                const x = Math.max(start,Math.min(end,desired));
                const crowding = existing.reduce((sum,r)=>sum+Math.max(0,7-Math.abs(r.x-x)),0);
                const cost = Math.abs(x-x1)+Math.abs(x-x2)+crowding*20+Math.abs(x-center)*0.01;
                if (cost < bestCost) { bestX = x; bestCost = cost; }
            }
        }
        usedRails.push({x:bestX,low,high});
        return bestX;
    }
    return links.map((link,index)=>{
        const {from,to,first,last} = link;
        const y1 = channelY(first,index), y2 = channelY(last,index);
        const route = [{x:from.x,y:from.y},{x:from.x,y:y1}];
        if (first !== last) {
            const rail = railX(link,y1,y2);
            route.push({x:rail,y:y1},{x:rail,y:y2});
        }
        route.push({x:to.x,y:y2},{x:to.x,y:to.y+(to.side==='top'?-1:1)});
        return route.filter((p,i)=>i===0 || p.x!==route[i-1].x || p.y!==route[i-1].y);
    });
}

// Prefer the full relation beside its own link. If space is tight, the link
// tooltip and the stage's relation list still carry the complete condition.
function scenarioEdgeLabel(label,points,routes,occupied,width,height) {
    const chars = Array.from(label);
    const segments = points.slice(1).map((b,i)=>({a:points[i],b}))
        .sort((p,q)=>(Math.abs(q.a.x-q.b.x)+Math.abs(q.a.y-q.b.y))-(Math.abs(p.a.x-p.b.x)+Math.abs(p.a.y-p.b.y)));
    const intersects = (a,b) => a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top;
    for (const limit of [22,12,7,4]) {
        const text = chars.length<=limit ? label : chars.slice(0,limit-1).join('')+'…';
        const half = Array.from(text).reduce((n,c)=>n+(c.codePointAt(0)>255?12:7),4)/2;
        for (const {a,b} of segments) {
            const horizontal = a.y === b.y;
            for (const fraction of [0.5,0.25,0.75]) {
                const mx = a.x+(b.x-a.x)*fraction, my = a.y+(b.y-a.y)*fraction;
                for (const side of [-1,1]) {
                    const x = horizontal ? mx : mx+side*(half+4), y = horizontal ? my+side*10 : my;
                    const box = {left:x-half,right:x+half,top:y-8,bottom:y+8};
                    if (box.left<0 || box.top<0 || box.right>width || box.bottom>height ||
                        occupied.some(other=>intersects(box,other))) continue;
                    if (routes.some(route=>route.slice(1).some((q,i)=>{
                        const p = route[i];
                        return intersects(box,{left:Math.min(p.x,q.x)-1,right:Math.max(p.x,q.x)+1,
                            top:Math.min(p.y,q.y)-1,bottom:Math.max(p.y,q.y)+1});
                    }))) continue;
                    occupied.push(box);
                    return {x,y,text};
                }
            }
        }
        if (chars.length<=4) break;
    }
}

function validScenarioPath(model,path) {
    if (!Array.isArray(path) || !path.length || new Set(path).size !== path.length ||
        !Array.isArray(model?.stages) || !Array.isArray(model.entryStages) || !Array.isArray(model.outcomeStages) ||
        !model.entryStages.includes(path[0]) || !model.outcomeStages.includes(path[path.length-1])) return false;
    const keys = new Set(model.stages.map(stage=>stage.key));
    const hops = new Map(path.slice(1).map((to,i)=>[path[i],to]));
    for (const edge of model.edges || []) {
        if (hops.has(edge.from) && hops.get(edge.from) === edge.to) hops.delete(edge.from);
    }
    return !hops.size && path.every(key=>keys.has(key));
}

// Order the default reading route by the guide's branches, without promising that it
// represents a typical request. A breadth-first route can skip the entire main service
// via a cache hit. Iterative DFS also handles loops and very long authored workflows.
function firstScenarioRoute(entries,outcome,outgoing) {
    const previous = new Map();
    const stack = [];
    for (const entry of entries) {
        if (previous.has(entry)) continue;
        previous.set(entry,null);
        stack.push({key:entry,next:0});
        while (stack.length) {
            const frame = stack[stack.length-1];
            if (frame.key === outcome) {
                const path = [];
                for (let key=outcome; key!==null; key=previous.get(key)) path.push(key);
                return path.reverse();
            }
            const edge = outgoing.get(frame.key)[frame.next++];
            if (!edge) stack.pop();
            else if (!previous.has(edge.to)) {
                previous.set(edge.to,frame.key);
                stack.push({key:edge.to,next:0});
            }
        }
    }
    return [];
}

function scenarioOverviewPlan(model) {
    if (!model?.guided) return null;
    const {stages,edges,entryStages:entries,outcomeStages:outcomes} = model;
    if (!Array.isArray(stages) || stages.length < 8 || !Array.isArray(edges) ||
        !Array.isArray(entries) || !entries.length || !Array.isArray(outcomes) || !outcomes.length ||
        stages.some(stage=>typeof stage?.key!=='string' || !stage.key)) return null;
    const order = new Map(stages.map((stage,index)=>[stage.key,index]));
    if (order.size !== stages.length || ![...entries,...outcomes].every(key=>order.has(key))) return null;
    if (edges.length < stages.length+2 && new Set(stages.map(stage=>stage.lane)).size <= 3) return null;
    const outgoing = new Map(stages.map(stage=>[stage.key,[]]));
    const incoming = new Map(stages.map(stage=>[stage.key,[]]));
    for (const edge of edges) {
        if (!edge || !outgoing.has(edge.from) || !incoming.has(edge.to)) return null;
        outgoing.get(edge.from).push(edge);
        incoming.get(edge.to).push(edge);
    }
    const authored = validScenarioPath(model,model.mainPath);
    const path = authored ? model.mainPath : firstScenarioRoute(entries,outcomes[0],outgoing);
    if (!path.length) return null;
    const kept = new Set();
    const parent = new Map([...path,...entries].map(key=>[key,null]));
    for (let i=1;i<path.length;i++) {
        for (const edge of outgoing.get(path[i-1])) {
            if (edge.to !== path[i]) continue;
            kept.add(edge);
            if (!authored) break;
        }
    }
    function attach(edge) {
        kept.add(edge);
        parent.set(edge.to,edge.from);
    }
    // Prefer a link from the nearest preceding authored stage. This keeps a decision
    // together with the branch that supplied it instead of showing every shortcut.
    for (const {key} of stages) {
        if (parent.has(key)) continue;
        let best;
        for (const edge of incoming.get(key)) {
            if (parent.has(edge.from) && order.get(edge.from) < order.get(key) &&
                (!best || order.get(edge.from) > order.get(best.from))) best=edge;
        }
        if (best) attach(best);
    }
    // Stage order can differ from execution order. Reach the rest from the actual entries.
    for (const key of parent.keys()) {
        for (const edge of outgoing.get(key)) if (!parent.has(edge.to)) attach(edge);
    }
    if (parent.size !== stages.length) return null;

    const byKey = new Map(stages.map(stage=>[stage.key,stage]));
    for (const edge of edges) {
        const at = edge.at;
        if (edge.kind==='read' || edge.kind==='write' || (at && (at.stage===edge.from || at.stage===edge.to) &&
            byKey.get(at.stage).stops?.some(stop=>stop.key===at.step && stop.lineChanged))) kept.add(edge);
    }
    // The forward tree can leave a retry or fallback stranded. Keep an actual exit
    // for each such stage, preferring the original branch order amongst equal lengths.
    const finishes = new Set(outcomes);
    for (const key of finishes) {
        for (const edge of incoming.get(key)) if (kept.has(edge)) finishes.add(edge.from);
    }
    const distance = new Map([...finishes].map(key=>[key,0]));
    for (const [key,depth] of distance) {
        for (const edge of incoming.get(key)) if (!distance.has(edge.from)) distance.set(edge.from,depth+1);
    }
    if (distance.size !== stages.length) return null;
    for (const [key,depth] of distance) {
        if (depth) kept.add(outgoing.get(key).find(edge=>distance.get(edge.to) === depth-1));
    }
    if (entries.length > 1) {
        // Separate triggers may meet on a shared stage that each traversal can also
        // bypass. Keep a real connecting edge rather than displaying two unrelated flows.
        const connected = new Map(stages.map(stage=>[stage.key,stage.key]));
        function root(key) {
            while (connected.get(key)!==key) {
                connected.set(key,connected.get(connected.get(key)));
                key=connected.get(key);
            }
            return key;
        }
        let components = stages.length;
        for (const group of [kept,edges]) for (const edge of group) {
            const from = root(edge.from), to = root(edge.to);
            if (from!==to) {
                connected.set(to,from);
                components--;
                kept.add(edge);
            }
        }
        if (components>1) return null;
    }

    const positions = new Map(path.map((key,index)=>[key,{row:index+1,col:0}]));
    const nextRow = [0,1,1];
    for (const [key,source] of parent) {
        if (positions.has(key)) continue;
        const anchor = positions.get(source);
        const earliest = anchor ? anchor.row+1 : 1;
        const first = Math.max(earliest,nextRow[1]), second = Math.max(earliest,nextRow[2]);
        const col = first === second ? (anchor?.col || 1) : first < second ? 1 : 2;
        const row = col===1 ? first : second;
        positions.set(key,{row,col});
        nextRow[col]=row+1;
    }
    return {edges:edges.filter(edge=>kept.has(edge)),positions,columns:nextRow[2]>1?3:nextRow[1]>1?2:1,path};
}
