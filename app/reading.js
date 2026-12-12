// Resolve each stop from an actual outgoing edge in the selected Git snapshot.
function selectorReading() {
    const entry = state.entryIds.find(id =>
        node(id)[6].startsWith('org.apache.shenyu.admin.controller.SelectorController#detailSelector('));
    if (entry === undefined) return null;
    function edgeFrom(id, kind, signature) {
        if (id === undefined) return;
        return adjacency(id, false).map(index => state.data.edges[index]).find(edge =>
            edge[2] === kind && node(edge[1])[6].split('(')[0] === signature);
    }
    const admin = 'org.apache.shenyu.admin.';
    const service = edgeFrom(entry, '调用', admin + 'service.SelectorService#findById');
    const impl = edgeFrom(service?.[1], '实现候选', admin + 'service.impl.SelectorServiceImpl#findById');
    const mapper = edgeFrom(impl?.[1], '调用', admin + 'mapper.SelectorMapper#selectById');
    const xml = edgeFrom(mapper?.[1], 'Mapper 绑定', admin + 'mapper.SelectorMapper.selectById');
    const result = edgeFrom(entry, '调用', admin + 'model.result.ShenyuAdminResult#success');
    if (!xml || !result) return null;
    const check = edgeFrom(impl[1], '调用', admin + 'service.DataPermissionChecker#requireSelectorReadable');
    const steps = [
        {id: entry, line: service[4], title: '接收详情请求', note: '从路径参数 id 开始，看控制器把它传给了谁。'},
        {id: impl[1], line: mapper[4], title: '按 id 读取选择器', note: '接口 findById 在图中连到实现候选。看实现把哪个值交给 selectById。'}
    ];
    if (check && check[4] < mapper[4]) steps.splice(1, 0, {
        id: impl[1], line: check[4], title: '检查读取权限',
        note: '看 requireSelectorReadable 收到的两个参数，再看这次检查发生在哪个查询之前。'
    });
    const sql = node(xml[1]);
    const sqlLines = state.data.text[sql[3]].split(/\r?\n/).slice(sql[4]-1,sql[5]);
    const where = sqlLines.findIndex(line => /\bwhere\b/i.test(line));
    steps.push({id: xml[1], line: sql[4]+Math.max(0,where), title: '读 Mapper 中的 SQL', note: '在这条查询里找 WHERE 条件，看请求里的 id 匹配哪一列。'});
    const build = edgeFrom(impl[1], '调用', admin + 'model.vo.SelectorVO#buildSelectorVO');
    if (build) steps.push({id: impl[1], line: build[4], title: '把查询结果组装成详情',
        note: '回到服务方法，看 buildSelectorVO 接收了哪些数据，以及最终返回哪个对象。'});
    steps.push({id: entry, line: result[4], title: '回到请求入口看返回值', note: '沿原路回到控制器，看它怎样把查询得到的 selectorVO 放进响应。'}
    );
    const positions = [[entry,0,0], [service[1],160,70], [impl[1],160,195],
        [mapper[1],0,270], [xml[1],0,380]];
    if (build) positions.push([build[1],325,395]);
    if (check) positions.push([check[1],330,265]);
    return {title:'查看一个选择器的详情', steps, positions};
}

let reading = null, readingIndex = 0;
function startReadingStep(index, remember = true) {
    const route = tab==='changes' ? review?.route : reading;
    const stop = route?.steps[index];
    if (!stop) return;
    if(tab==='changes')review.step=index;
    else readingIndex=index;
    state.sqlView = null;
    state.fileGraph = null;
    state.points.clear();
    if(Number.isInteger(stop.file)){
        state.active=-1;
        openFile(stop.file,stop.line);
        return;
    }
    for (const [id,x,y] of route.positions) place(id,x,y);
    selectNode(stop.id, false, remember, stop.line);
    fitGraph();
}
function readingList(box) {
    if(tab==='reading' && (showDirectory || pickTarget)){directoryList(box);return}
    const route=tab==='changes'?review?.route:reading;
    if(!route)return;
    box.append(make('h3',route.title,'reading-title'));
    route.steps.forEach((step,index) => {
        if(Number.isInteger(step.file)){
            item(box,(index+1)+'. '+step.title,state.data.files[step.file]+' · L'+step.line,
                ()=>startReadingStep(index),fileId===step.file && focusLine===step.line);
            return;
        }
        const current = state.active === step.id && focusLine === step.line &&
            relationInfo === null && fileId === null && changeId === null;
        const scope=changeScope(step.id);
        item(box,(index+1)+'. '+step.title,tab==='changes' && step.id===review.target && scope?scope.description+' · '+scope.range:displayName(step.id)+' · L'+step.line+(scope?' · '+scope.description:''),
            ()=>startReadingStep(index),current);
    });
}
function readingControls(box,id) {
    const route=tab==='changes'?review?.route:tab==='reading'?reading:null;
    const index=tab==='changes'?review?.step:readingIndex;
    const step=route?.steps[index];
    if (!step || step.id!==id || step.line!==focusLine) return;
    const card = make('div',null,'reading-card');
    card.append(make('strong',step.title),make('p',step.note));
    const nav = make('div',null,'actions');
    if (index > 0) nav.append(action('上一步',()=>startReadingStep(index-1),'chip'));
    if (index+1 < route.steps.length) {
        nav.append(action('下一步 · '+route.steps[index+1].title,()=>startReadingStep(index+1),'chip'));
    }

    card.append(nav);
    box.append(card);
}

// A traversal stores one predecessor per reachable node. Other calls remain in the graph.
function downstreamIndex(entry,blocked=new Set()) {
    const via = new Map([[entry,null]]), ids = [entry];
    for (let i=0; i<ids.length; i++) {
        for (const edgeId of adjacency(ids[i],false)) {
            const dest = state.data.edges[edgeId][1];
            if (isTest(dest) || via.has(dest) || blocked.has(dest)) continue;
            via.set(dest,edgeId);
            ids.push(dest);
        }
    }
    return {entry,via,ids};
}

const entryNames = new WeakMap();
function adminAction(n) {
    const resources={Selector:'选择器',Rule:'规则',Plugin:'插件',Namespace:'命名空间',AiProxyApiKey:'AI 代理密钥'};
    const owner=node(n[2])?.[1]?.replace(/Controller$/,'');
    const noun=resources[owner];
    if(!noun)return '';
    const name=n[1];
    if(name==='createOrUpdate')return '新建或更新'+noun;
    if(name==='batchEnabled')return '批量设置'+noun+'启用状态';
    if(name==='createPluginResource')return '创建插件资源';
    if(name==='detail'+owner || name==='findById')return '查看'+noun+'详情';
    if(/^(query|list$|findPageByQuery$)/.test(name))return '查询'+noun+'列表';
    if(/^(delete|batchDelete)/.test(name))return '删除'+noun;
    if(name==='create'||name==='create'+owner)return '创建'+noun;
    if(name==='update'||name==='update'+owner)return '更新'+noun;
    return '';
}
function entryCatalog() {
    let rows = entryNames.get(state.data);
    if (rows) return rows;
    const files = new Map();
    function declaration(id) {
        const n = node(id);
        if (!files.has(n[3])) files.set(n[3],state.data.text[n[3]].split(/\r?\n/));
        return files.get(n[3]).slice(n[4]-1,Math.min(n[4]+8,n[5])).join('\n');
    }
    rows = state.entryIds.filter(id=>!isTest(id)).map(id=>{
        const n=node(id), tag=n[7], owner=entryLabel(id);
        const module=state.data.files[n[3]].split('/')[0];
        let title=owner, route='', group='框架与事件';
        if (tag.endsWith('Mapping')) {
            group='HTTP 接口';
            const annotationPath=(source,pattern)=>source.match(pattern)?.[1] || '';
            const prefix=n[2]<0?'':annotationPath(declaration(n[2]),/@(?:RestApi|RequestMapping)\s*\(\s*(?:(?:path|value)\s*=\s*)?(?:\{\s*)?"([^"]*)"/);
            const suffix=annotationPath(declaration(id),/@(?:Get|Post|Put|Delete|Patch|Request)Mapping\s*\(\s*(?:(?:value|path)\s*=\s*)?(?:\{\s*)?"([^"]*)"/);
            const verb=tag==='RequestMapping'?'HTTP':tag.replace('Mapping','').toUpperCase();
            if (prefix||suffix) route=verb+' /'+[prefix,suffix].join('/').split('/').filter(Boolean).join('/');
            title=(usesShenyuGuide()&&module==='shenyu-admin'&&n[2]>=0&&adminAction(n)) || route || owner;
        } else if (tag==='main') group='应用启动';
        else if (tag.includes('脚本')||tag.includes('CI')) group='脚本与 CI';
        if(usesShenyuGuide() && n[6].includes('.ShenyuWebHandler#handle('))title='处理进入网关的请求';
        return {id,title,route,group,owner,module,search:(title+' '+route+' '+group+' '+owner+' '+module+' '+n[6]).toLowerCase()};
    });
    entryNames.set(state.data,rows);
    return rows;
}
function pathSteps(ids,edges,finalLine,finalTitle) {
    return ids.map((id,i)=>{
        const n=node(id), edge=edges[i], next=ids[i+1];
        if(!edge) return {id,line:finalLine??n[4],title:finalTitle||entryLabel(id),
            note:finalTitle?'查看当前版本中高亮的改动行。':'已到所选节点，可以在关系面板继续查看调用。'};
        const nextName=entryLabel(next);
        const cues={'实现候选':'查看接口的实现候选','Mapper 绑定':'定位 Mapper 对应的 SQL',
            '注册回调':'找到注册的回调','方法引用':'进入被引用的方法','执行脚本内容':'定位被执行的脚本',
            'Mapper 同表读取':'查看查询读取的表','Mapper 同表写入':'查看写入的表'};
        const stepTitle=i===0&&n[7]?'从'+(n[7].endsWith('Mapping')?' HTTP 接口':n[7])+'进入':cues[edge[2]]||entryLabel(id);
        const local=edge[3]===n[3] && edge[4]>=n[4] && edge[4]<=n[5];
        return {id,line:local?edge[4]:n[4],title:stepTitle,
            note:edge[2]+' → '+nextName+(edge[6]?' · '+edge[6]:'')};
    });
}
function routePositions(ids) {
    return ids.map((id,i)=>[id,(i%2)*130,i*93]);
}
function pathTo(tree,target){
    const ids=[target], edges=[];
    while(ids[ids.length-1]!==tree.entry){
        const edge=state.data.edges[tree.via.get(ids[ids.length-1])];
        edges.push(edge);ids.push(edge[0]);
    }
    return {ids:ids.reverse(),edges:edges.reverse()};
}
function extendToBottom(ids,edges){
    const start=ids[ids.length-1];
    if(['xml','sql','statement','table'].includes(node(start)[0]))return;
    const tree=downstreamIndex(start,new Set(ids.slice(0,-1)));
    const ai=usesShenyuGuide() && ids.some(id=>node(id)[6].includes('.AiProxyPlugin#doExecute('));
    const transport=ai?tree.ids.find(id=>node(id)[6].includes('.WebClientAiProxyTransport#exchange(')):undefined;
    const endpoint=transport ?? tree.ids.find(id=>['xml','statement'].includes(node(id)[0])) ??
        tree.ids.find(id=>id!==start && !adjacency(id,false).some(e=>!isTest(state.data.edges[e][1]))) ?? tree.ids.at(-1);
    const tail=pathTo(tree,endpoint);
    ids.push(...tail.ids.slice(1));edges.push(...tail.edges);
}
function beginProjectReading(route){
    reading=route;
    showDirectory=false;pickTarget=false;query='';
    startReadingStep(0);left();
}
function projectPath(target,toBottom=false,title,anchor){
    const {ids,edges}=pathTo(projectTree,target);
    if(toBottom)extendToBottom(ids,edges);
    const steps=pathSteps(ids,edges);
    if(anchor && Number.isInteger(anchor.line)){
        const stop=steps.find(s=>s.id===anchor.id);
        if(stop)stop.line=anchor.line;
    }
    beginProjectReading({title:title??entryCatalog().find(r=>r.id===projectTree.entry)?.title??entryLabel(projectTree.entry),
        steps,positions:routePositions(ids)});
}
function openProjectEntry(id,title,line) {
    tab='reading';projectTree=downstreamIndex(id);
    const example=usesShenyuGuide()?selectorReading():null;
    if (example && id===example.steps[0].id) {
        if(Number.isInteger(line))example.steps[0].line=line;
        beginProjectReading(example);return;
    }
    const ids=projectTree.ids;
    const gateway=usesShenyuGuide() && node(id)[6].includes('.ShenyuWebHandler#handle(');
    const target=(gateway?ids.find(i=>node(i)[6].includes('AbstractShenyuPlugin#execute(')):undefined) ?? id;
    projectPath(target,true,title,{id,line});
}
function openProjectFeature(row){
    tab='reading';
    let id=row.id;
    if(Number.isInteger(row.file)){
        if(!row.wholeFile)id=atLine(row.file,row.line);
        if(!Number.isInteger(id)){
            projectTree=null;
            beginProjectReading({title:row.label,steps:[{title:row.label,file:row.file,line:row.line}],positions:[]});
            return;
        }
    }
    if(!Number.isInteger(id))return;
    // Preserve the original route for known operations (including plugin
    // routes from the gateway). Resolve other authored anchors in this graph.
    let entry=row.entry;
    if(entry===undefined && row.guided && !node(id)[7] && !isTest(id)){
        entry=traceUp(id,edge=>!isTest(edge[0])).roots[0];
    }
    if(entry===undefined){openProjectEntry(id,row.label,row.sourceLine);return}
    projectTree=downstreamIndex(entry);
    projectPath(id,true,row.label,{id,line:row.sourceLine});
}
let projectTree=null, showDirectory=true, pickTarget=false, review=null;
function resetReadings() {
    reading=null;readingIndex=0;projectTree=null;review=null;impact=null;impactEntry=null;
    menuPath={reading:[],changes:[]};showDirectory=true;pickTarget=false;changeView='entries';
}
function directoryTools(box) {
    if(showDirectory){menuBack(box,'reading');return}
    box.append(action('‹ 返回功能菜单',()=>{showDirectory=true;pickTarget=false;query='';showMenuCanvas();left()},'chip'));
    if(!projectTree)return;
    box.append(action(pickTarget?'返回阅读步骤':'选择下游目的地',()=>{
        pickTarget=!pickTarget;query='';left();
    },'chip'));
    if(pickTarget){
        const input=make('input');input.type='search';input.placeholder='筛选下游节点…';input.value=query;
        input.oninput=()=>{query=input.value;listResults()};box.append(input);
    }
}
function directoryList(box) {
    const q=query.toLowerCase().trim();
    if(showDirectory){
        featureMenu(box,projectFeatures(),'reading',openProjectFeature);
    }else{
        const ids=projectTree.ids.filter(i=>!q||(entryLabel(i)+' '+fullName(i)+' '+state.data.files[node(i)[3]]).toLowerCase().includes(q));
        paged(box,ids,i=>item(box,entryLabel(i),state.data.files[node(i)[3]],()=>projectPath(i)),45);
        if(!ids.length)hint(box,'这条入口的下游没有匹配节点。');
    }
}
function affectedTables(id) {
    if(node(id)[0]!=='statement')return [];
    return adjacency(id,false).map(e=>state.data.edges[e]).filter(e=>e[2]==='语句涉及表').map(e=>e[1]);
}
function buildReviewRoute(target,line,choice) {
    const {trace,start,table}=choice;
    const ids=routeIds(trace,choice.via??start);
    const edges=ids.slice(0,-1).map(id=>state.data.edges[trace.next.get(id).edge]);
    if(choice.prefix){
        ids.unshift(...choice.prefix.ids.slice(0,-1));edges.unshift(...choice.prefix.edges);
    }
    const changedIndex=ids.length-1;
    if(table===undefined)extendToBottom(ids,edges);
    const steps=pathSteps(ids,edges);
    steps.forEach((step,i)=>{if(edges[i])step.edgeKind=edges[i][2]});
    const scope=changeScope(target);
    const label=(scope?.title||'改动')+' · '+entryLabel(target);
    if(table===undefined){
        const stop=steps[changedIndex];stop.line=line;stop.title=label;
        stop.note=(scope?.description||'查看改动行')+'。'+(changedIndex+1<steps.length?'下一步继续沿这个节点的下游阅读。':'');
    }
    if(table!==undefined){
        steps[steps.length-1].note='此表也出现在改动的 SQL 中。下一步打开对应语句。';
        steps[steps.length-1].edgeKind='同表关联';
        ids.push(target);
        steps.push({id:target,line,title:label,note:'业务侧与这条 SQL 涉及同一张表。脚本执行入口可在起点列表中单独选择。'});
    }
    return {title:'审阅 '+entryLabel(target),positions:routePositions(ids),steps};
}
function reviewPath(choice) {
    review.choice=choice;
    review.route=buildReviewRoute(review.target,review.line,choice);
    startReadingStep(0);left();
}
function reviewChoices(target,entry,via) {
    const trace=traceUp(target), choices=[];
    function addStarts(t,table) {
        const starts=t.roots.length?t.roots:t.ends.length?t.ends:[t.id];
        for(const start of starts)choices.push({trace:t,start,table,root:!!t.roots.length});
    }
    addStarts(trace);
    for(const table of new Set(affectedTables(target)))addStarts(tableCallers(table),table);
    if(via!==undefined){
        const base=choices.find(c=>c.trace.next.has(via));
        const tree=downstreamIndex(entry);
        if(base && tree.via.has(via))choices.unshift({...base,start:entry,via,root:true,prefix:pathTo(tree,via)});
    }
    return choices;
}
function beginReview(index,target,line,entry,via) {
    const choices=reviewChoices(target,entry,via);
    review={index,side:graphSide,target,line,choices,step:0,route:null};
    reviewPath(choices.find(c=>c.start===entry)??choices.find(c=>c.root)??choices[0]);
}
function reviewLauncher(box,index) {
    if (state.fileGraph && (state.fileGraph.side!==graphSide || state.fileGraph.node[3]<0)) return;
    const f=pathsIndex.get(changes[index][graphSide==='before'?1:2]);
    if(f===undefined)return;
    const lines=changeLocations[index][graphSide], ids=fileSymbols(f,lines);
    if(!ids.length){hint(box,'这些改动行未匹配到已索引的源码节点，可直接阅读下方 diff。');return}
    const group=make('div',null,'review-launch'),select=make('select');
    select.setAttribute('aria-label','选择改动节点');
    sqlOptions(select,ids.map(id=>[id,entryLabel(id)+' · L'+node(id)[4]]),ids[0]);
    group.append(select,action('从入口读到改动',()=>{
        const id=Number(select.value);
        const line=touchedLine(f,id,lines);
        beginReview(index,id,line);
    },'chip'));box.append(group);
}
function reviewMenu(box) {
    const {index,side,choice,choices}=review;
    box.append(action('‹ 返回变更功能',()=>{review=null;impactEntry=null;changeView='entries';query='';showMenuCanvas();left()},'chip'));
    if(impactEntry){
        box.append(make('strong',impactEntry.row.label,'menu-crumb'));
        if(impactEntry.points.length>1){
            const points=make('select');points.setAttribute('aria-label','这个功能的改动点');
            sqlOptions(points,impactEntry.points.map(id=>[id,(impactEntry.tree.via.has(id)?'改动 · ':'同表关联 · ')+entryLabel(id)+' · L'+node(id)[4]]),review.target);
            points.onchange=()=>openEditedPoint(Number(points.value));box.append(points);
        }
    }
    box.append(action('查看文件 diff',()=>openChange(index,side),'chip'));
    const stop=scenarioStopForChange(review.target,review.line);
    if(stop)box.append(action('在场景中查看这处改动',()=>openSelectorScenario(stop.key,stop.index,stop.scenario),'chip'));
    box.append(make('small',side==='before'?'修改前':'修改后','subtle'));
    const select=make('select');select.setAttribute('aria-label','选择审阅起点');
    sqlOptions(select,choices.map((c,i)=>[i,(c.table===undefined?'':'同表 '+displayName(c.table)+' · ')+
        (c.root?'入口 · ':'上游边界 · ')+entryLabel(c.start)]),choices.indexOf(choice));
    select.onchange=()=>reviewPath(choices[Number(select.value)]);box.append(select);
    if(!choice.root)hint(box,'索引未连到已识别的项目入口，以下从可定位的源码读起。');
}

let changeView='entries', impact=null, impactEntry=null;
function impactIndex(){
    if(impact?.data===state.data && impact.changes===changes && impact.side===graphSide)return impact;
    const targets=new Map(), tableTargets=new Map(), reachable=new Set(), queue=[];
    function enqueue(id){if(!reachable.has(id)){reachable.add(id);queue.push(id)}}
    changes.forEach((ch,index)=>{
        const file=pathsIndex.get(ch[graphSide==='before'?1:2]);
        if(file===undefined)return;
        const lines=changeLocations[index][graphSide];
        for(const id of fileSymbols(file,lines)){
            targets.set(id,index);
            enqueue(id);
            for(const table of affectedTables(id)){
                if(!tableTargets.has(table))tableTargets.set(table,new Set());
                tableTargets.get(table).add(id);
            }
        }
    });
    for(const table of tableTargets.keys()){
        for(const ei of adjacency(table,true)){
            const edge=state.data.edges[ei];
            if(edge[2].startsWith('Mapper 同表'))enqueue(edge[0]);
        }
    }
    for(let j=0;j<queue.length;j++){
        for(const ei of adjacency(queue[j],true)){
            const parent=state.data.edges[ei][0];
            if(reachable.has(parent)||isTest(parent))continue;
            reachable.add(parent);queue.push(parent);
        }
    }
    impact={data:state.data,changes,side:graphSide,targets,tableTargets,reachable,entries:entryCatalog().filter(row=>reachable.has(row.id))};
    return impact;
}
function editedPoints(model,tree){
    const found=new Set();
    for(const id of tree.ids){
        if(model.targets.has(id))found.add(id);
        if(node(id)[0]!=='xml')continue;
        for(const ei of adjacency(id,false)){
            const edge=state.data.edges[ei];
            if(edge[2].startsWith('Mapper 同表'))for(const target of model.tableTargets.get(edge[1])||[])found.add(target);
        }
    }
    return [...found];
}
function openEditedPoint(id){
    const row=impactEntry?.row,index=impactIndex().targets.get(id),n=node(id);
    beginReview(index,id,touchedLine(n[3],id,changeLocations[index][graphSide]),row?.entry??row?.id,row?.entry!==undefined?row.id:undefined);
}
function impactedList(box){
    const model=impactIndex();
    featureMenu(box,changeFeatures(model),'changes',r=>{
        if(r.diffIndex!==undefined){openChange(r.diffIndex,undefined,true);return}
        impactEntry=null;
        if(r.direct){openEditedPoint(r.id);return}
        const tree=downstreamIndex(r.id),points=editedPoints(model,tree);
        if(!points.length){notice('此入口在当前快照没有可定位的改动行');return}
        impactEntry={row:r,points,tree};
        openEditedPoint(points[0]);
    });
}
function touchedLine(file,id,lines){
    const n=node(id);
    return lines.find(l=>l>=n[4]&&l<=n[5]&&atLine(file,l)===id) ??
        lines.find(l=>l>=n[4]&&l<=n[5]);
}
function changeTools(box){
    box.append(action('按变更场景阅读',()=>openChangeScenes(),'chip'));
    if(changeView==='entries' && !impactEntry)menuBack(box,'changes');
    if(impactEntry)box.append(action('‹ 返回变更功能',()=>{impactEntry=null;query='';left()},'chip'));
    box.append(action(changeView==='entries'?'按文件看 diff':'按受影响入口阅读',()=>{
        changeView=changeView==='entries'?'files':'entries';impactEntry=null;query='';left();
    },'chip'));
    if(changeView==='entries')box.append(action(graphSide==='after'?'当前为修改后 · 切到修改前':'当前为修改前 · 切到修改后',async()=>{
        const side=graphSide==='after'?'before':'after',token=++navigation;
        try {
            const data=side==='before'?await beforeSnapshot():targetSnapshot;
            if(token!==navigation || tab!=='changes')return;
            if(!data){notice('离线包未收录此基线');return}
            setGraphSide(side,data);impactEntry=null;query='';changeId=null;fileId=null;relationInfo=null;
            state.edge=null;state.fileGraph=null;state.sqlView=null;state.points.clear();
            drawGraph();inspect();$('title').textContent='选择受影响的入口';$('path').textContent='';$('kind').textContent=versionLabel();left();
        }catch(e){if(token===navigation)notice(e.message)}
    },'chip'));
}
