'use strict';

// The surrounding feature or scenario stays in place beneath these detail views.
let sourceCanvasMode=null, currentSourcePath=null, pathOrigin=null, flowReturnGraph=false, flowPathVisit=null;

function setSourceCanvas(mode,model=null,origin=null){
    const canvas=$('canvas');
    for(const [name,id] of [['overview','sourceContext'],['path','sourcePath']]){
        const host=$(id),visible=mode===name;
        canvas.classList.toggle('source-'+name+'-open',visible);
        if(!visible && !host.hidden)host.replaceChildren();
        host.hidden=!visible;
    }
    canvas.classList.toggle('scenario-open',mode!=='graph' && !$('scenarioCanvas').hidden);
    sourceCanvasMode=mode;
    currentSourcePath=model;
    pathOrigin=origin;
}

function clearReadingCanvas(discardSnapshot=false){
    closeMethodFlow(discardSnapshot);
    setSourceCanvas(null);
    if(discardSnapshot)sourceContextPanels.delete($('sourceContext'));
    flowReturnGraph=false;flowPathVisit=null;
}

function openSourceOverview(){
    closeMethodFlow();
    flowReturnGraph=false;flowPathVisit=null;
    setSourceCanvas('overview');
    $('routes').hidden=true;
    renderSourceContext($('sourceContext'),{fileId,symbolId:state.active>=0?state.active:null},
        id=>selectNode(id,true,true,null,'source'));
}

function showEmptySources(){
    changeId=null;fileId=null;state.active=-1;relationInfo=null;pane='source';
    openSourceOverview();
    $('insTabs').hidden=true;$('kind').textContent='源码';$('title').textContent='选择文件或符号';
    $('path').textContent='';$('detail').replaceChildren();
}

function openCurrentMethodLogic(){
    flowReturnGraph=sourceCanvasMode==='graph';
    flowPathVisit=sourceCanvasMode==='path'?sourceVisits[sourceCursor]:null;
    if(openMethodFlow(state.active))inspect();
}

function drawSelectedPath(){
    const model=currentSourcePath;
    renderSourcePath($('sourcePath'),model,state.active,id=>{
        if(currentSourcePath!==model)return;
        const index=model.ids.indexOf(id),edge=state.data.edges[model.edges[index]],n=node(id);
        const line=edge && edge[3]===n[3] && edge[4]>=n[4] && edge[4]<=n[5]?edge[4]:n[4];
        selectNode(id,false,true,line,'path');
    },()=>{
        if(currentSourcePath!==model)return;
        const index=sourceVisits.indexOf(pathOrigin);
        if(index>=0 && index!==sourceCursor){moveSourceHistory(index-sourceCursor);return}
        selectNode(state.active,true,false);
    });
}

function openSourcePath(model,edgeId=null){
    if(!model?.ids?.length)return;
    const origin=sourceCanvasMode==='path'?pathOrigin:sourceVisits[sourceCursor];
    const id=model.ids.includes(state.active)?state.active:model.ids[model.ids.length-1];
    closeMethodFlow();
    setSourceCanvas('path',model,origin);
    if(edgeId===null){selectNode(id,false,false,null,'path');return}
    // Show the actual call site without adding a second history entry.
    navigation++;state.active=id;state.edge=edgeId;relationInfo=edgeId;
    fileId=null;changeId=null;focusLine=state.data.edges[edgeId][4];pane='source';
    drawSelectedPath();inspect();listResults();
}

function showFullRelations(id){
    if(tab==='scenarios')closeSelectorScenario();
    if(inChangeScene())leaveChangeScenes();
    tab='symbols';
    selectNode(id,true,false,null,'relations');
    left();
}

function readSourceNode(id){
    if(openMethodFlow(id))return;
    if(['sql','statement','table'].includes(node(id)[0])){
        clearReadingCanvas();setSourceCanvas('graph');resetGraph(id);
    }else openSourceOverview();
}

function restoreReadingCanvas(loc){
    clearReadingCanvas();
    if(loc.methodMode==='flow'){
        flowReturnGraph=!!loc.flowReturnGraph;flowPathVisit=loc.flowPathVisit;
        return openMethodFlow(loc.id,loc.methodStep);
    }
    if(loc.canvasMode==='path' && loc.pathModel){
        setSourceCanvas('path',loc.pathModel,loc.pathOrigin);
        drawSelectedPath();return true;
    }
    if(loc.canvasMode==='overview'){
        openSourceOverview();return true;
    }
    if(loc.canvasMode==='graph'){
        setSourceCanvas('graph');
        if(Number.isInteger(loc.sqlRoot)){
            const file=node(loc.sqlRoot)[3];
            setupSqlView(file,[],loc.changeId,{
                active:loc.id,statement:loc.sqlStatement,table:loc.sqlTable,entry:loc.sqlEntry,
                all:loc.sqlAll,updateInspector:false
            });
        }else if(loc.id>=0 && (!state.points.has(loc.id) || state.sqlView))resetGraph(loc.id);
        else drawGraph();
        updateMethodFlowButton();return true;
    }
    return false;
}
