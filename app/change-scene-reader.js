'use strict';

const groupedChanges=new WeakMap();
let changeScene=null;

function changeSceneGroups(){
    if(!version)return [];
    if(!groupedChanges.has(version))groupedChanges.set(version,buildChangeScenarios(changes,catalog,version));
    return groupedChanges.get(version);
}
function inChangeScene(){return tab==='changes' && changeScene!==null}
function sceneFileCount(group){return group.sections.reduce((sum,s)=>sum+s.files.length,0)}
function reviewSupportFiles(review){
    const items=review?.supportFiles;
    if(!Array.isArray(items))return [];
    return items.flatMap(item=>{
        const paths=Array.isArray(item?.files)?item.files:[item?.file];
        return paths.filter(path=>typeof path==='string' && path.trim())
            .map(path=>({file:path,reason:item.reason}));
    });
}

function openChangeScenes(key,sectionKey){
    if(!version)return;
    navigation++;
    if(tab==='scenarios')closeSelectorScenario();
    tab='changes';review=null;impactEntry=null;query='';
    const groups=changeSceneGroups(),group=groups.find(g=>g.key===key)??groups[0]??null;
    changeScene={group,sectionKey:null,fileIndex:null,symbols:[],symbolId:null,
        route:null,choices:[],choiceIndex:0,step:0,landmarkKey:null,journey:null,
        flow:null,flowStage:null,flowStop:null,flowReturn:null};
    loadChangeJourney();
    state.points.clear();state.history=[];state.edge=null;state.sqlView=null;state.fileGraph=null;
    $('routes').hidden=true;scenarioSurface(true);$('scenarioCanvas').classList.add('scenario-canvas');$('scenarioCanvas').scrollTop=0;
    if(group?.sections.some(s=>s.key===sectionKey)){return changeSceneAction('section',sectionKey)}
    changeSceneSummary(group?.title??(changes.length?'此次比较未关联已核对的业务流程':'本次比较没有变更'),group?.summary);
    left();
}
function loadChangeJourney(){
    const s=changeScene;
    if(s.group?.flowIds){
        const id=s.group.flowIds[graphSide];
        const flow=id && projectGuide()?.scenarios?.some(row=>row.id===id)
            && projectScenarios().find(model=>model.id===id);
        s.flow=flow?markScenarioChanges(flow):null;
        const path=s.group.reviewPath?.[graphSide];
        if(s.flow && path && validScenarioPath(s.flow,path))s.flow={...s.flow,mainPath:path};
        s.journey=null;
        return;
    }
    const journey=s.group && changeJourney(s.group,state.data,changes,graphSide);
    if(!journey){s.journey=null;return}
    // The cached journey describes source locations. Colour belongs to the active
    // side of the comparison, which can change while the user reads this scene.
    const nodes=journey.nodes.map(mark=>{
        const hasSymbol=Number.isInteger(mark.id);
        const file=mark.file??(hasSymbol?node(mark.id)[3]:pathsIndex.get(changes[mark.fileIndex]?.[graphSide==='before'?1:2]));
        const lineChanged=!!changedLines.get(file)?.includes(mark.line);
        let changed=lineChanged;
        if(Number.isInteger(mark.fileIndex)){
            const loc=changeLocations[mark.fileIndex];
            if(mark.wholeFile || (!loc.before.length && !loc.after.length))changed=file!==undefined;
        }else if(!hasSymbol && mark.sectionKey){
            const section=s.group.sections.find(row=>row.key===mark.sectionKey);
            changed=!!section?.files.some(index=>{
                const loc=changeLocations[index],status=changes[index][0];
                if((status==='A' && graphSide==='before')||(status==='D' && graphSide==='after'))return false;
                return loc[graphSide].length>0 || (!loc.before.length && !loc.after.length);
            });
        }
        const symbolChanged=hasSymbol && isChanged(mark.id);
        return {...mark,lineChanged,changed:changed || (!!mark.wholeSymbol && symbolChanged),symbolChanged};
    });
    s.journey={...journey,nodes};
}
function toggleChangeFlowStage(key){
    const s=changeScene,stage=s.flow?.stages.find(row=>row.key===key);
    if(!stage)return;
    navigation++;
    const closing=s.flowStage===key;
    s.flowStage=closing?null:key;s.flowStop=null;s.flowReturn=null;
    s.sectionKey=null;s.fileIndex=null;clearChangeSceneRoute(s);
    const first=stage.stops.findIndex(hasGuideLocation);
    if(!closing && first>=0)return openChangeFlowStop(key,first);
    changeSceneSummary(closing?s.group.title:stage.title,closing?s.group.summary:stage.description);left();
}
function openChangeFlowStop(key,index){
    const s=changeScene,stage=s.flow?.stages.find(row=>row.key===key);
    if(!stage)return;
    const stop=scenarioLocations(stage)[index];
    if(!hasGuideLocation(stop))return;
    s.flowStage=key;s.flowStop=index;s.flowReturn=null;methodPatchId=null;
    if(Number.isInteger(stop.file)){
        state.active=-1;openFile(stop.file,stop.line,true);
    }else selectNode(stop.id,false,false,stop.line);
}
async function compareChangeFlowSide(){
    const s=changeScene,token=++navigation,side=graphSide==='before'?'after':'before';
    const stage=s.flow?.stages.find(row=>row.key===s.flowStage);
    const stop=stage && scenarioLocations(stage)[s.flowStop];
    const position=s.flowReturn??(stage?{stage:stage.key,stop:stop?.key??stop?.title,
        evidence:s.flowStop!==null && s.flowStop>=stage.stops.length}:null);
    try{
        const data=side==='before'?await beforeSnapshot():targetSnapshot;
        if(token!==navigation || changeScene!==s || !inChangeScene())return;
        if(!data){notice('当前离线包未包含对应版本的源码');return}
        setGraphSide(side,data);loadChangeJourney();
        s.fileIndex=null;s.sectionKey=null;clearChangeSceneRoute(s);
        const next=s.flow?.stages.find(row=>row.key===position?.stage);
        s.flowStage=next?.key??null;s.flowStop=null;s.flowReturn=next?null:position;
        if(next && position.stop!=null){
            const candidates=position.evidence?(next.evidence||[]):next.stops;
            const same=row=>(row.key??row.title)===position.stop;
            const index=candidates.findIndex(same);
            if(index>=0 && index===candidates.findLastIndex(same) && hasGuideLocation(candidates[index])){
                openChangeFlowStop(next.key,index+(position.evidence?next.stops.length:0));left();return;
            }
            s.flowReturn=position;
        }
        changeSceneSummary(next?.title??s.group.title,next ? next.description : s.group.summary);left();
    }catch(error){if(token===navigation)notice(error.message)}
}
function changeSceneSummary(title,summary){
    clearReadingCanvas();
    state.active=-1;changeId=null;fileId=null;relationInfo=null;focusLine=null;methodPatchId=null;pane='source';
    $('kind').textContent='变更场景';$('title').textContent=title;$('path').textContent=versionLabel();
    $('insTabs').hidden=true;$('detail').replaceChildren();
    if(summary)$('detail').append(make('p',summary,'block'));
    refreshChangeScene();
}
function leaveChangeScenes(){
    if(!changeScene)return;
    navigation++;
    changeScene=null;scenarioSurface(false);
}
function changeSceneLegacy(mode){
    leaveChangeScenes();review=null;impactEntry=null;changeView=mode;tab='changes';query='';
    showMenuCanvas();left();
}
function changeSceneMenu(box){
    const groups=changeSceneGroups();
    const title=groups.some(g=>g.guideIndex!==undefined) && reviewForVersion(catalog,version)?.title;
    box.append(make('div',(typeof title==='string' && title.trim() ? title : '变更场景')+' · '+changes.length+' 个文件','section-title'));
    for(const g of groups){
        item(box,g.title,(g.flowIds?'':g.sections.length+' 个阶段 · ')+sceneFileCount(g)+' 个文件',
            ()=>openChangeScenes(g.key),inChangeScene() && changeScene.group===g);
    }
    const support=reviewSupportFiles(reviewForVersion(catalog,version));
    if(support.length){
        const files=make('details',null,'cs-more');
        files.append(make('summary','按文件查看其余 '+support.length+' 项'));
        files.ontoggle=()=>{
            if(!files.open || files.children.length>1)return;
            const indexes=new Map();
            changes.forEach((row,index)=>{indexes.set(row[1],index);indexes.set(row[2],index)});
            for(const item of support){
                const index=indexes.get(item.file);
                if(index===undefined)continue;
                const button=action(item.file,()=>{changeSceneLegacy('files');return openChange(index)},'listitem');
                if(item.reason)button.append(make('small',item.reason));
                files.append(button);
            }
        };
        box.append(files);
    }
    if(!groups.length && !support.length)hint(box,changes.length?'此次比较未关联业务流程。可按文件查看 diff。':'所选 Git 比较没有变更文件。');
    const section=changeScene.group?.sections.find(s=>s.key===changeScene.sectionKey);
    if(section){
        box.append(make('div',section.title+' · '+section.files.length+' 个文件','section-title'));
        paged(box,section.files,i=>{
            const ch=changes[i],path=ch[2]||ch[1];
            item(box,ch[0]+'  '+path.split('/').pop(),path,()=>changeSceneAction('file',i),i===changeScene.fileIndex);
        });
    }
}
function changeSceneTools(box){
    box.append(make('small','比较 '+version.base.slice(0,7)+' → '+(version.ref==='WORKTREE'?'工作区':version.commit.slice(0,7)),'subtle'));
    const row=make('div',null,'actions');
    if(changeScene.group?.flowIds)row.append(action(graphSide==='after'?'看修改前流程':'看修改后流程',compareChangeFlowSide,'chip'));
    row.append(action('按入口阅读',()=>changeSceneLegacy('entries'),'chip'),action('按文件看 diff',()=>changeSceneLegacy('files'),'chip'));
    if(live)row.append(action('选择比较分支或历史提交',()=>{
        // The Git picker sits on the regular graph canvas.
        changeSceneLegacy('files');gitDialog();
    },'chip'));
    box.append(row);
}
function refreshChangeScene(){
    if(!inChangeScene())return;
    const s=changeScene,g=s.group,host=$('scenarioCanvas');
    if(!g){clearScenarioCanvas(host);host.replaceChildren();return}
    const section=g.sections.find(row=>row.key===s.sectionKey);
    const ch=changes[s.fileIndex],opposite=graphSide==='before'?'after':'before';
    const otherSide=ch && !((opposite==='before'&&ch[0]==='A')||(opposite==='after'&&ch[0]==='D'))?opposite:null;
    const choice=s.choices[s.choiceIndex];
    const selected=relationInfo===null && focusLine!==null?
        {id:fileId===null?state.active:null,file:fileId,line:focusLine,index:s.flowStop}:null;
    const model={groupKey:g.key,title:g.title,summary:g.summary,journey:s.journey,landmarkKey:s.landmarkKey,
        flowIds:g.flowIds,flow:s.flow,flowStage:s.flowStage,selected,
        sections:g.sections.map(row=>({key:row.key,title:row.title,count:row.files.length})),sectionKey:s.sectionKey,
        files:(section?.files??[]).map(index=>{const c=changes[index],path=c[graphSide==='before'?1:2]||c[2]||c[1];return {index,path,name:path.split('/').pop(),status:c[0]}}),
        fileIndex:s.fileIndex,symbolId:s.symbolId,side:graphSide,otherSide,
        symbols:s.symbols.map(id=>{const n=node(id);return {id,label:entryLabel(id),kind:labels[n[0]]||n[0],range:'L'+n[4]+'–'+n[5]}}),
        route:s.route && {steps:s.route.steps,index:s.step,root:!!choice?.root,choiceIndex:s.choiceIndex,
            choices:s.choices.map((c,index)=>({index,label:(c.table===undefined?'':'同表 · ')+(c.root?'入口 · ':'上游边界 · ')+entryLabel(c.start)}))}};
    renderChangeScene(host,model,changeSceneAction);
}
function changeSceneEvidence(box){
    if(!inChangeScene() || pane!=='source' || changeId!==null || relationInfo!==null)return;
    const s=changeScene,mark=s.journey?.nodes.find(n=>n.key===s.landmarkKey);
    if(s.flow){
        const stage=s.flow.stages.find(row=>row.key===s.flowStage);
        const stop=stage && scenarioLocations(stage)[s.flowStop];
        if(!stop || stop.line!==focusLine || (Number.isInteger(stop.file)?fileId!==stop.file:
            fileId!==null || state.active!==stop.id))return;
        const card=make('div',null,'reading-card');
        card.append(make('strong',stage.title===stop.title?stage.title:stage.title+' · '+stop.title));
        if(stop.note)card.append(make('p',stop.note));
        const index=fileChanges.get(stop.file??node(stop.id)[3]);
        if(s.group.sections.some(section=>section.files.includes(index))){
            card.append(action('查看文件 diff',()=>openChange(index,graphSide),'chip'));
        }
        box.append(card);return;
    }
    const path=state.data.files[mark?.file]??changes[mark?.fileIndex]?.[graphSide==='before'?1:2];
    const atMark=mark && mark.line===focusLine && (fileId===null?mark.id===state.active:state.data.files[fileId]===path);
    if(!atMark)return;
    const card=make('div',null,'reading-card');
    card.append(make('strong',mark.title),make('p',mark.note));box.append(card);
}
function clearChangeSceneRoute(s){
    s.symbols=[];s.symbolId=null;s.route=null;s.choices=[];s.choiceIndex=0;s.step=0;s.landmarkKey=null;
}
function selectChangeSceneSymbol(id,line){
    const s=changeScene,n=node(id);
    if(!n)return;
    s.symbolId=id;
    const changed=changeLocations[s.fileIndex]?.[graphSide]??[];
    s.line=line??touchedLine(n[3],id,changed)??n[4];
    s.choices=reviewChoices(id);
    const primary=s.choices.findIndex(c=>c.root);
    selectChangeSceneRoute(primary<0?0:primary);
}
function selectChangeSceneRoute(index){
    const s=changeScene,choice=s.choices[index];
    if(!choice)return;
    s.choiceIndex=index;
    s.route=buildReviewRoute(s.symbolId,s.line,choice);
    for(const step of s.route.steps){
        step.label=entryLabel(step.id);step.kind=labels[node(step.id)[0]]||node(step.id)[0];
        step.changed=isChanged(step.id);
        step.lineChanged=step.changed && changedLines.get(node(step.id)[3]).includes(step.line);
    }
    const at=s.route.steps.findIndex(step=>step.id===s.symbolId && step.line===s.line);
    selectChangeSceneStep(at<0?0:at);
}
function selectChangeSceneStep(index){
    const s=changeScene,stop=s.route?.steps[index];
    if(!stop)return;
    s.step=index;methodPatchId=null;selectNode(stop.id,false,false,stop.line);
}
function showChangeSceneDiff(){
    const s=changeScene;
    if(s.fileIndex===null)return;
    clearReadingCanvas();
    state.active=-1;fileId=null;changeId=s.fileIndex;focusLine=null;relationInfo=null;methodPatchId=null;pane='source';
    inspect();refreshChangeScene();left();
}
async function openChangeSceneFile(index,preferredSide,anchor){
    const s=changeScene,sec=s.group.sections.find(row=>row.files.includes(index));
    if(!sec)return;
    const token=++navigation,ch=changes[index],loc=changeLocations[index];
    const side=ch[0]==='D'?'before':ch[0]==='A'?'after':preferredSide??
        (loc[graphSide].length || (!loc.before.length && !loc.after.length)?graphSide:graphSide==='after'?'before':'after');
    s.sectionKey=sec.key;s.fileIndex=index;clearChangeSceneRoute(s);
    s.flowStage=null;s.flowStop=null;s.flowReturn=null;
    if(side!==graphSide){
        try{
            const data=side==='before'?await beforeSnapshot():targetSnapshot;
            if(token!==navigation || !inChangeScene() || s!==changeScene)return;
            if(!data){showChangeSceneDiff();notice('当前离线包未包含对应版本的源码');return}
            setGraphSide(side,data);loadChangeJourney();
        }catch(e){if(token===navigation){showChangeSceneDiff();notice(e.message)}return}
    }
    const f=pathsIndex.get(ch[side==='before'?1:2]);
    s.symbols=f===undefined?[]:fileSymbols(f,loc[side]);
    // A rename or metadata-only change can still lead to the file's declarations.
    if(!s.symbols.length && !loc.before.length && !loc.after.length && f!==undefined){
        s.symbols=(state.byFile.get(f)||[]).filter(id=>['method','statement','xml','runner','type'].includes(node(id)[0]));
    }
    if(anchor && anchor.file===f && anchor.line!=null){
        s.landmarkKey=anchor.key??null;
        if(!Number.isInteger(anchor.id)){
            openChangeSceneSource(f,anchor.line);return;
        }
    }
    const id=(anchor?.file===f?anchor?.id:undefined)??s.symbols.find(id=>['method','statement','xml','runner'].includes(node(id)[0]))??s.symbols[0];
    if(id!==undefined && id!==null){
        if(!s.symbols.includes(id))s.symbols.push(id);
        selectChangeSceneSymbol(id,anchor?.file===f?anchor?.line:undefined);left();
    }else showChangeSceneDiff();
}
function openChangeSceneSource(file,line){
    state.active=-1;methodPatchId=null;
    openFile(file,line,!!changeScene.flow);left();
}
function openSceneLandmark(key){
    const s=changeScene,mark=s.journey?.nodes.find(m=>m.key===key);
    if(!mark)return;
    const section=s.group.sections.find(sec=>sec.key===mark.sectionKey || sec.files.includes(mark.fileIndex));
    if(Number.isInteger(mark.fileIndex)){
        const index=mark.fileIndex;
        const f=pathsIndex.get(changes[index][graphSide==='before'?1:2]);
        if(f!==undefined && mark.line){
            return openChangeSceneFile(index,graphSide,{file:f,id:mark.id,line:mark.line,key});
        }
        return openChangeSceneFile(index);
    }
    if(!Number.isInteger(mark.id) && section)return changeSceneAction('section',section.key);
    navigation++;clearChangeSceneRoute(s);s.sectionKey=section?.key??null;s.fileIndex=null;s.landmarkKey=key;
    if(Number.isInteger(mark.id)){selectNode(mark.id,false,false,mark.line??node(mark.id)[4]);left()}
    else if(Number.isInteger(mark.file)){openChangeSceneSource(mark.file,mark.line)}
    else{changeSceneSummary(mark.title,mark.note);left()}
}
function changeSceneAction(kind,value){
    if(!inChangeScene())return;
    const s=changeScene;
    if(kind==='flowStage')return toggleChangeFlowStage(value);
    if(kind==='flowStop')return openChangeFlowStop(value.key,value.index);
    if(kind==='landmark')return openSceneLandmark(value);
    if(kind==='section'){
        const sec=s.group.sections.find(row=>row.key===value);
        if(!sec)return;
        navigation++;clearChangeSceneRoute(s);s.fileIndex=null;
        s.sectionKey=s.sectionKey===value?null:value;
        if(s.sectionKey && sec.files.length)return openChangeSceneFile(sec.files[0]);
        changeSceneSummary(s.group.title,s.group.summary);left();return;
    }
    if(kind==='file')return openChangeSceneFile(Number(value));
    if(kind==='side' && s.fileIndex!==null)return openChangeSceneFile(s.fileIndex,value);
    if(kind==='symbol'){s.landmarkKey=null;return selectChangeSceneSymbol(Number(value))}
    if(kind==='step')return selectChangeSceneStep(Number(value));
    if(kind==='route')return selectChangeSceneRoute(Number(value));
    if(kind==='diff'){navigation++;return showChangeSceneDiff()}
    if(kind==='graph'){
        const step=s.route?.steps[s.step],mark=s.journey?.nodes.find(n=>n.key===s.landmarkKey);
        const id=Number.isInteger(value)?value:step?.id??mark?.id??s.symbolId;
        if(!Number.isInteger(id))return;
        const route=s.route;
        leaveChangeScenes();tab='symbols';query='';
        if(route){state.points.clear();for(const [n,x,y] of route.positions)place(n,x,y);selectNode(id,false,false,step?.id===id?step.line:null,'relations');fitGraph()}
        else selectNode(id,true,false,null,'relations');
        left();
    }
}
