'use strict';

const scenarioName='修改选择器后，请求怎样命中新配置';
const scenarioModels=new WeakMap();
let activeScenario=null, scenarioStage=null, scenarioStep=null, unavailableScenario=null, scenarioCategory=null;

function scenarioSourceStop(step){
    return {...guideLocation(step),key:step.id??JSON.stringify([step.file,step.symbol,step.line,step.title]),
        title:step.title||step.symbol||step.file,note:step.note||'',symbol:step.symbol||step.file,
        exactLine:Number.isInteger(step.line)};
}

// Source navigation includes the supporting evidence after the runtime stops.
// Graph construction, stage highlighting and edge evidence only use stage.stops.
function scenarioLocations(stage){
    return stage?.evidence?.length?[...stage.stops,...stage.evidence]:stage?.stops||[];
}

function markScenarioChanges(model){
    for(const stage of model.stages)for(const stop of scenarioLocations(stage)){
        const file=Number.isInteger(stop.id)?node(stop.id)[3]:stop.file;
        stop.lineChanged=(changedLines.get(file)||[]).includes(stop.line);
        if(model.entryStages && stop.exactLine)stop.changed=stop.lineChanged;
        else stop.changed=Number.isInteger(stop.id)?isChanged(stop.id):stop.wholeFile?fileChanges.has(file):stop.lineChanged;
    }
    return model;
}

// Old guides have no lane field. Use source roles only when all participating
// files identify one. Titles and the order of stops are not evidence of a role.
function legacyScenarioLane(file){
    if(/(?:^|\/)(?:test|tests|__tests__)\//.test(file))return '测试';
    if(/(?:^|\/)controllers?\//.test(file) || /Controller\.(?:java|kt|cs)$/.test(file))return '控制器';
    if(/(?:^|\/)services?\//.test(file) || /Service(?:Impl)?\.(?:java|kt|cs)$/.test(file))return '服务层';
    if(/(?:^|\/)mappers?\//.test(file) || /Mapper\.(?:java|kt|xml)$/.test(file))return '映射层';
    return '';
}
function legacyScenarioStages(steps){
    const stages=[], files=[], occurrences=new Map();
    let path;
    for(const step of steps){
        if(path!==step.file){
            path=step.file;
            const occurrence=occurrences.get(path)||0;
            occurrences.set(path,occurrence+1);
            files.push(path);
            stages.push({key:JSON.stringify([path,occurrence]),title:step.title,stops:[]});
        }
        stages[stages.length-1].stops.push(scenarioSourceStop(step));
    }
    let lanes=files.map(legacyScenarioLane);
    if(lanes.includes('') && lanes.includes('测试')){
        // A mixed implementation/test guide can identify its source sets even
        // when its runtime classes do not name architectural layers.
        lanes=files.map((file,index)=>{
            if(lanes[index]==='测试')return '测试';
            return /(?:^|\/)src\/main\/(?:java|kotlin|scala|groovy)\//.test(file)?'运行时代码':'';
        });
    }
    if(lanes.every(Boolean) && new Set(lanes).size>1){
        stages.forEach((stage,index)=>{stage.lane=lanes[index]});
    }
    return stages;
}
// Match one unlisted source declaration between two neighboring stages. Intersect
// the endpoints' indexes instead of searching the graph for any reachable method.
function legacyStageBridge(from,to,stageById){
    const incoming=new Map();
    for(const stop of to.stops){
        if(stageById.get(stop.id)!==to.key)continue;
        for(const index of adjacency(stop.id,true)){
            const edge=state.data.edges[index], via=edge[0];
            if(stageById.has(via))continue;
            if(!incoming.has(via))incoming.set(via,[]);
            incoming.get(via).push(edge);
        }
    }
    let bridge=null;
    for(const stop of from.stops){
        if(stageById.get(stop.id)!==from.key)continue;
        for(const index of adjacency(stop.id,false)){
            const first=state.data.edges[index], via=first[1];
            for(const second of incoming.get(via)||[]){
                const label=legacyBridgeLabel(first,second);
                if(!label)continue;
                if(bridge && (bridge.via!==via || bridge.label!==label))return null;
                bridge={from:from.key,to:to.key,via,label};
            }
        }
    }
    return bridge;
}
function legacyBridgeLabel(first,second){
    const [source,via,start]=first, [,target,end]=second, mid=node(via);
    if(start==='注册回调' && mid[0]==='lambda' && end==='调用')return '回调中调用';
    if(start!=='调用' || mid[0]!=='method')return null;
    if(end==='实现候选')return '经 '+mid[1]+' → 实现候选';
    if(end==='Mapper 绑定')return '经 '+mid[1]+' → Mapper 绑定';
    if(end!=='调用' || mid[2]<0 || (mid[2]!==node(source)[2] && mid[2]!==node(target)[2]))return null;
    // Only elide a local helper called exclusively by this source. A common
    // dispatcher or utility reached by unrelated callers does not prove this route.
    const shared=adjacency(via,true).some(index=>{
        const [caller,,kind]=state.data.edges[index];
        return caller!==source && (kind==='调用' || kind==='方法引用' || kind==='实现候选');
    });
    return shared?null:'经 '+mid[1]+' 调用';
}
function scenarioSourceEdges(stages){
    const stageById=new Map(), edges=[], seen=new Set(), connected=new Set();
    for(const stage of stages)for(const stop of stage.stops){
        if(!Number.isInteger(stop.id))continue;
        if(!stageById.has(stop.id))stageById.set(stop.id,stage.key);
        else if(stageById.get(stop.id)!==stage.key)stageById.set(stop.id,null);
    }
    for(const [id,from] of stageById){
        if(from===null)continue;
        for(const edgeIndex of adjacency(id,false)){
            const [,target,label]=state.data.edges[edgeIndex],to=stageById.get(target);
            if(to==null || from===to)continue;
            const key=JSON.stringify([from,to,label]);
            if(!seen.has(key)){seen.add(key);edges.push({from,to,label})}
            connected.add(JSON.stringify([from,to]));
        }
    }
    for(let i=1;i<stages.length;i++){
        const from=stages[i-1], to=stages[i];
        if(connected.has(JSON.stringify([from.key,to.key])) || connected.has(JSON.stringify([to.key,from.key])))continue;
        const bridge=legacyStageBridge(from,to,stageById);
        if(bridge)edges.push(bridge);
    }
    return edges;
}
function authoredScenario(scenario){
    const stages=scenario.stages?.length?scenario.stages.map(stage=>({
        key:stage.id,title:stage.title,description:stage.description,lane:stage.lane,
        stops:stage.steps.map(scenarioSourceStop),evidence:(stage.evidence||[]).map(scenarioSourceStop)
    })):legacyScenarioStages(scenario.steps||[]);
    return {id:scenario.id,title:scenario.title,description:scenario.description||'',
        entryStages:scenario.entryStages,outcomeStages:scenario.outcomeStages,mainPath:scenario.mainPath,
        guided:true,stages,edges:scenario.stages?.length?(scenario.relations||[]):scenarioSourceEdges(stages)};
}
function scenarioCategories(features){
    const byId=new Map(), byEntry=new Map();
    const anchor=(row,line)=>JSON.stringify([row.file,row.symbol||null,line??null]);
    for(const feature of features){
        const area=feature.area?.trim();
        if(!area)continue;
        if(feature.id)byId.set(feature.id,area);
        if(!feature.file)continue;
        const key=anchor(feature,feature.line);
        if(!byEntry.has(key))byEntry.set(key,area);
        else if(byEntry.get(key)!==area)byEntry.set(key,null);
    }
    return scenario=>{
        const explicit=scenario.category?.trim();
        if(explicit)return explicit;
        for(const id of scenario.features||[])if(byId.has(id))return byId.get(id);
        // Older catalogs can link a business operation by its entry declaration alone.
        const entries=scenario.entryStages?.length
            ?scenario.stages.filter(stage=>scenario.entryStages.includes(stage.id)).map(stage=>stage.steps[0])
            :[scenario.stages?.[0]?.steps[0]??scenario.steps?.[0]];
        const areas=new Set();
        for(const entry of entries){
            if(!entry?.file)continue;
            const exact=anchor(entry,entry.line);
            const area=byEntry.has(exact)?byEntry.get(exact):entry.symbol && byEntry.get(anchor(entry,null));
            if(area)areas.add(area);
        }
        return areas.size===1?[...areas][0]:null;
    };
}
function projectScenarios(){
    if(!state.data)return [];
    if(scenarioModels.has(state.data))return scenarioModels.get(state.data);
    const guide=projectGuide(), categoryFor=scenarioCategories(guide?.features||[]);
    const models=(guide?.scenarios||[]).map(scenario=>({...authoredScenario(scenario),category:categoryFor(scenario)}));
    const complete=model=>model.entryStages?.length && model.outcomeStages?.length;
    // A reviewed catalogue owns its top-level operations and branches, including
    // which workflows share a parent. The preset only supplements legacy guides.
    const hasCatalogue=models.length && models.every(complete);
    const authoredSelector=models.some(model=>complete(model) &&
        (model.id==='shenyu-selector-sync' || model.title===scenarioName));
    const selector=!hasCatalogue && !authoredSelector && usesShenyuGuide()?selectorScenario(state.data):null;
    if(selector){
        const anchored=key=>new Set(selector.stages.find(stage=>stage.key===key).stops
            .filter(hasGuideLocation).map(stop=>stop.id));
        const save=anchored('save'), write=anchored('write'), request=anchored('request');
        const usable=selector.stages.some(stage=>stage.stops.some(hasGuideLocation));
        // Older guides identified the preset by its display name. Verify both source paths.
        const index=models.findIndex(model=>{
            if(model.id==='shenyu-selector-sync')return usable;
            if(model.title!==scenarioName)return false;
            const ids=model.stages.flatMap(stage=>stage.stops.map(stop=>stop.id));
            return ids.some(id=>save.has(id)) && ids.some(id=>request.has(id));
        });
        const named=models.some(model=>model.title===scenarioName);
        if(index>=0 || (!named && usable && (!models.length || (save.size && write.size && request.size)))){
            const known=models[index];
            const model={...selector,id:known?.id??'shenyu-selector-sync',title:known?.title??scenarioName,
                category:known?.category||'路由配置',
                summary:'WebSocket 同步',description:known?.description||
                    '后台更新配置，网关接收后写入本地缓存。之后到达的请求读取选择器列表，并根据匹配结果决定是否进入后续处理。'};
            if(index>=0)models[index]=model;
            else models.unshift(model);
        }
    }
    for(const model of models)model.category??='其他业务场景';
    scenarioModels.set(state.data,models);return models;
}
function scenarioSurface(visible){
    if(visible)clearReadingCanvas();
    else clearScenarioCanvas($('scenarioCanvas'));
    $('canvas').classList.toggle('scenario-open',visible);
    $('scenarioCanvas').hidden=!visible;
}
function openScenarioDirectory(category=null){
    activeScenario=null;unavailableScenario=null;scenarioCategory=category;
    openSelectorScenario();
}
function openSelectorScenario(stageKey=null,stepIndex=null,index=null){
    if(!state.data)return;
    leaveChangeScenes();
    navigation++;
    tab='scenarios';query='';scenarioStage=null;scenarioStep=null;
    const models=projectScenarios();
    const previous=activeScenario??unavailableScenario?.model;
    if(index===null && unavailableScenario && stageKey===null){
        stageKey=unavailableScenario.stageKey;stepIndex=unavailableScenario.stepIndex;
    }
    const matching=index===null?models.find(model=>previous?.id && model.id===previous.id)
        || models.find(model=>(!previous?.id || !model.id) && model.title===previous?.title):models[index];
    const previousStage=previous?.stages.find(stage=>stage.key===stageKey);
    const previousStop=scenarioLocations(previousStage)[stepIndex];
    // Keep a retired scenario's place so the return trip can restore its source step.
    unavailableScenario=index===null && previous && !matching?{model:previous,stageKey,stepIndex}:null;
    activeScenario=matching||null;
    if(activeScenario){
        scenarioCategory=activeScenario.category;
        markScenarioChanges(activeScenario);
    }
    state.edge=null;state.fileGraph=null;state.sqlView=null;state.history=[];state.points.clear();
    $('routes').hidden=true;
    scenarioSurface(true);
    showScenarioSummary();
    left();
    const stage=(previous?matching:activeScenario)?.stages.find(s=>s.key===stageKey);
    if(stage){
        if(index===null && previousStop && matching!==previous){
            const key=previousStop.key??previousStop.title;
            const same=stop=>(stop.key??stop.title)===key;
            const evidence=stepIndex>=previousStage.stops.length;
            const candidates=evidence?(stage.evidence||[]):stage.stops;
            const matched=candidates.findIndex(same);
            if(!hasGuideLocation(candidates[matched]) || candidates.findLastIndex(same)!==matched){
                scenarioStage=stage.key;showScenarioSummary();left();return;
            }
            stepIndex=matched+(evidence?stage.stops.length:0);
        }
        if(hasGuideLocation(scenarioLocations(stage)[stepIndex]))openScenarioStop(stageKey,stepIndex);
        else toggleScenarioStage(stageKey);
    }
}
function scenarioStopForChange(id,line){
    const models=projectScenarios();
    // A diff can assign a changed line to a lambda inside a scenario method.
    for(let owner=id;Number.isInteger(owner) && owner>=0;owner=node(owner)[2]){
        let nearest=null;
        models.forEach((model,scenario)=>{
            for(const stage of model.stages)scenarioLocations(stage).forEach((stop,index)=>{
                if(stop.id!==owner)return;
                const distance=Math.abs(stop.line-line);
                if(!nearest || distance<nearest.distance)nearest={key:stage.key,index,scenario,distance};
            });
        });
        if(nearest)return nearest;
    }
    return null;
}
function closeSelectorScenario(){
    navigation++;
    scenarioSurface(false);
    activeScenario=null;scenarioStage=null;scenarioStep=null;unavailableScenario=null;scenarioCategory=null;
    if(tab==='scenarios')tab='reading';
}
function showScenarioSummary(){
    clearReadingCanvas();
    state.active=-1;fileId=null;changeId=null;relationInfo=null;focusLine=null;pane='source';
    const stage=activeScenario?.stages.find(s=>s.key===scenarioStage);
    $('kind').textContent=activeScenario?'场景概览':'业务场景';
    $('title').textContent=stage?.title??activeScenario?.title??(unavailableScenario?'当前版本没有此场景':
        scenarioCategory??(projectScenarios().length?'选择业务分类':'当前版本没有场景导读'));
    $('path').textContent=versionLabel();$('detail').replaceChildren();$('insTabs').hidden=true;
    if(activeScenario){
        const description=stage ? stage.description : activeScenario.description;
        if(description)$('detail').append(make('p',description,'block'));
        if(!stage)hint($('detail'),'点击图中的阶段查看本段源码。');
    }else if(!unavailableScenario && projectScenarios().length){
        hint($('detail'),scenarioCategory?'在左侧选择场景，查看从入口到结果的完整流程。':'在左侧选择分类，查看该业务下的场景。');
    }
    refreshScenarioCanvas();
}
function refreshScenarioCanvas(){
    if(tab!=='scenarios')return;
    const host=$('scenarioCanvas');
    if(!activeScenario){clearScenarioCanvas(host);host.replaceChildren();return}
    const selected=relationInfo===null && focusLine!==null?
        {id:fileId===null?state.active:null,file:fileId,line:focusLine,index:scenarioStep}:null;
    renderScenarioCanvas(host,activeScenario,scenarioStage,selected,toggleScenarioStage,openScenarioStop);
}
function toggleScenarioStage(key){
    const stage=activeScenario?.stages.find(s=>s.key===key);
    if(!stage)return;
    navigation++;
    if(scenarioStage===key){scenarioStage=null;scenarioStep=null;showScenarioSummary();left();return}
    scenarioStage=key;scenarioStep=null;
    const first=stage.stops.findIndex(hasGuideLocation);
    if(first>=0)openScenarioStop(key,first);
    else{showScenarioSummary();left()}
}
function openScenarioStop(key,index){
    const stage=activeScenario?.stages.find(s=>s.key===key),stop=scenarioLocations(stage)[index];
    if(!hasGuideLocation(stop))return;
    scenarioStage=key;scenarioStep=index;methodPatchId=null;
    if(Number.isInteger(stop.file)){
        state.active=-1;
        openFile(stop.file,stop.line,true);
    }else selectNode(stop.id,false,false,stop.line);
}
function scenarioInspector(box,id){
    if(tab!=='scenarios')return;
    const stage=activeScenario?.stages.find(s=>s.key===scenarioStage),stop=scenarioLocations(stage)[scenarioStep];
    if(!stop || stop.id!==id || (id===null && stop.file!==fileId) || stop.line!==focusLine)return;
    const card=make('div',null,'reading-card');
    card.append(make('strong',stage.title===stop.title?stage.title:stage.title+' · '+stop.title));
    if(stop.note)card.append(make('p',stop.note));
    box.append(card);
}
function focusScenarioChoice(label){
    const buttons=$('results').querySelectorAll('[data-scenario-choice]');
    const next=Array.from(buttons).find(button=>button.dataset.scenarioChoice===label)||buttons[0];
    next?.focus();
}
function scenarioMenuBack(box){
    if(!scenarioCategory)return;
    const prior=activeScenario??unavailableScenario?.model;
    box.append(action('‹ '+(prior?scenarioCategory:'全部分类'),()=>{
        const choice=prior?.title??scenarioCategory;
        openScenarioDirectory(prior?scenarioCategory:null);
        focusScenarioChoice(choice);
    },'chip'));
}
function scenarioSidebar(box){
    const models=projectScenarios();
    if(!scenarioCategory){
        box.append(make('div','业务分类','section-title'));
        const counts=new Map();
        for(const {category} of models)counts.set(category,(counts.get(category)||0)+1);
        const sorted=[...counts].sort(([a],[b])=>Number(a==='其他业务场景')-Number(b==='其他业务场景')||a.localeCompare(b,'zh-CN'));
        for(const [category,count] of sorted){
            const button=action('',()=>{openScenarioDirectory(category);focusScenarioChoice()},'feature-folder');
            button.dataset.scenarioChoice=category;
            button.append(make('b',category),make('small',count+' 个场景'),make('span','›'));
            box.append(button);
        }
        if(!models.length)hint(box,catalog.guidesByGraph&&!projectGuide()?'此版本尚无已核对的场景导读。':'可从「功能」选择入口，或从「源码」打开方法。');
        return;
    }
    box.append(make('div',scenarioCategory,'section-title'));
    if(unavailableScenario)hint(box,'当前版本没有「'+unavailableScenario.model.title+'」。可切回原版本或选择其他场景。');
    const matches=models.filter(model=>model.category===scenarioCategory);
    if(!matches.length)hint(box,'当前版本没有此分类的场景。');
    const rows=activeScenario?[activeScenario]:matches;
    for(const model of rows){
        const button=item(box,model.title,model.summary||model.stages.length+' 个阶段',()=>{
            openSelectorScenario(null,null,models.indexOf(model));
            focusScenarioChoice(model.title);
        },model===activeScenario);
        button.dataset.scenarioChoice=model.title;
    }
    if(!activeScenario)return;
    const changed=activeScenario.stages.filter(s=>s.stops.some(stop=>stop.changed));
    if(changed.length){
        box.append(make('div','此场景中有源码改动的阶段','section-title'));
        for(const stage of changed){
            const i=stage.stops.findIndex(stop=>stop.changed);
            const count=new Set(stage.stops.filter(stop=>stop.changed).map(stop=>stop.id??('file:'+stop.file))).size;
            item(box,stage.title,count+' 个源码节点有改动',()=>openScenarioStop(stage.key,i)).classList.add('scene-change-item');
        }
    }
    const stage=activeScenario.stages.find(s=>s.key===scenarioStage),stop=scenarioLocations(stage)[scenarioStep];
    const atStop=stop && stop.line===focusLine && relationInfo===null &&
        (Number.isInteger(stop.file)?stop.file===fileId:stop.id===state.active && fileId===null);
    if(stop && !atStop){
        box.append(action('返回本段源码',()=>openScenarioStop(stage.key,scenarioStep),'chip'));
    }
}
async function compareScenarioSide(){
    const token=++navigation, side=graphSide==='before'?'after':'before',key=scenarioStage,index=scenarioStep;
    try{
        const data=side==='before'?await beforeSnapshot():targetSnapshot;
        if(token!==navigation || tab!=='scenarios')return;
        if(!data){notice('当前离线包未包含修改前快照');return}
        setGraphSide(side,data);openSelectorScenario(key,index);
    }catch(e){if(token===navigation)notice(e.message)}
}
