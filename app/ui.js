'use strict';
const labels={statement:'SQL 语句',table:'数据库表',runner:'脚本',method:'方法',type:'类型',field:'字段',var:'变量',lambda:'回调',sql:'SQL 文件',xml:'Mapper XML'};
const live=!window.catalog?.standalone && (location.protocol==='http:' || location.protocol==='https:');
let catalog=window.catalog,version,changes=[],tab='reading',pane='source',query='',fileId=null,changeId=null,focusLine=null;
let pathsIndex=new Map(),changedLines=new Map(),resultLimit=80,relationInfo=null,loading=false,statusTimer;
let targetSnapshot=null,baseSnapshot=null,graphSide='after',navigation=0,sourceViewMode=null;
const make=(tag,text,cls)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el};
function action(text,fn,cls=''){const b=make('button',text,cls);b.onclick=fn;return b}
function item(parent,title,subtitle,fn,active=false){
    const b=action('',fn,'listitem'+(active?' active':''));b.append(make('b',title),make('small',subtitle));parent.append(b);return b;
}
function hint(parent,t){parent.append(make('p',t,'hint'))}
function notice(t){clearTimeout(statusTimer);$('status').textContent=t;if(t)statusTimer=setTimeout(()=>$('status').textContent='',5200)}
function paged(parent,items,render,max=80){
    let i=0;function append(){const end=Math.min(i+max,items.length);for(;i<end;i++)render(items[i]);
        if(i<items.length){const more=action('继续显示 · 剩余 '+(items.length-i),()=>{more.remove();append()},'more');parent.append(more)}}
    append();
}
async function decompress(payload){
    const raw=atob(payload), bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
let packQueue=Promise.resolve();
async function loadPack(name,cb){
    const packed=document.getElementById('pack-'+name);
    if(packed){
        const content=packed.textContent.trim();
        return cb==='receiveGraph'?content:await decompress(content);
    }
    const read=packQueue.then(()=>new Promise((resolve,reject)=>{
        const el=document.createElement('script');let payload;
        const cleanup=()=>{el.remove();delete window[cb]};
        window[cb]=value=>{payload=value};el.src='reader-data/'+name;
        el.onload=()=>{cleanup();if(payload!==undefined)resolve(payload);else reject(new Error('快照内容缺失 '+name))};
        el.onerror=()=>{cleanup();reject(new Error('读取失败 '+name))};
        document.head.append(el);
    }));
    packQueue=read.catch(()=>{});
    return read;
}
// Both sides use the line numbers from the patch. Context and removal anchors
// on the opposite side must never mark an unrelated method as changed.
function diffLines(patch){
    const locations={before:[],after:[],only:{before:new Set(),after:new Set()}};
    nodePatchBlocks(patch,block=>{
        for(const side of ['before','after']){
            const pure=block[side==='before'?'after':'before'].length===0;
            for(const {line} of block[side]){
                locations[side].push(line);
                if(pure)locations.only[side].add(line);
            }
        }
    });
    return locations;
}
let changeLocations=[], fileChanges=new Map(), methodPatchId=null;
function changeScope(id){
    const n=node(id), index=fileChanges.get(n[3]);
    if(index===undefined)return null;
    const loc=changeLocations[index], lines=loc[graphSide].filter(l=>l>=n[4] && l<=n[5]);
    if(!lines.length)return null;
    const adding=graphSide==='after', verb=adding?'新增':'删除';
    const full=lines.length===n[5]-n[4]+1;
    const isolated=full && lines.every(l=>loc.only[graphSide].has(l));
    const kind=labels[n[0]]||'节点';
    const title=isolated?verb+kind:full?'整段'+verb+'行':'局部改动';
    return {title,index,count:lines.length,description:(adding?'修改后':'修改前')+' · '+verb+' '+lines.length+' 行',
        range:'L'+lines[0]+(lines.length>1?'–'+lines[lines.length-1]:'')};
}
function indexChanges(){
    methodPatchId=null;fileChanges.clear();changedLines.clear();pathsIndex=new Map(state.data.files.map((p,i)=>[p,i]));
    changeLocations=changes.map(ch=>diffLines(ch[3]));
    changes.forEach((ch,i)=>{
        const f=pathsIndex.get(ch[graphSide==='before'?1:2]);
        if(f!==undefined){fileChanges.set(f,i);changedLines.set(f,changeLocations[i][graphSide])}
    });
}
function versionLabel(){
    if(graphSide==='before')return '修改前快照 '+version.base.slice(0,7);
    return version.ref==='WORKTREE'?'工作区快照 '+version.tree.slice(0,7):'提交 '+version.commit.slice(0,7);
}
function isChanged(id){
    const n=node(id);return (changedLines.get(n[3])||[]).some(v=>v>=n[4]&&v<=n[5]);
}
function versionOptions(){
    const select=$('versions');select.replaceChildren();
    const option=(group,t,v)=>{const o=make('option',t);o.value=v;group.append(o)};
    for(const v of catalog.versions)option(select,(v.ref==='WORKTREE'?'工作区 · '+catalog.branch:v.ref)+'  '+v.commit.slice(0,7),'pack:'+v.graph+'/'+v.diff+'/'+v.ref);
    const other=catalog.refs.filter(([ref,sha])=>!catalog.versions.some(v=>v.ref===ref));
    if(other.length){const g=make('optgroup');g.label=live?'其他 Git 分支':'未收录的分支';for(const [ref] of other)option(g,ref,'ref:'+ref);g.disabled=!live;select.append(g)}
    if(version)select.value='pack:'+version.graph+'/'+version.diff+'/'+version.ref;
}
async function loadVersion(v,prefer){
    if(loading)return;
    const selectedPath=tab==='symbols' && fileId!==null?state.data?.files[fileId]:null;
    navigation++;loading=true;$('versions').disabled=true;$('versionState').textContent='正在载入索引…';
    try{
        const compressed=await loadPack(v.graph,'receiveGraph');
        const data=await decompress(compressed);const diff=await loadPack(v.diff,'receiveDiff');
        clearReadingCanvas(true);
        targetSnapshot=data;baseSnapshot=null;graphSide='after';state.fileGraph=null;
        indexGraph(data);changes=diff;version=v;indexChanges();versionOptions();
        state.history=[];state.edge=null;state.points.clear();state.active=-1;fileId=null;changeId=null;relationInfo=null;focusLine=null;
        const found=prefer?data.nodes.findIndex(n=>n[6]===prefer && n[0]==='method'):-1;
        let first=found>=0?found:data.nodes.findIndex(n=>n[6].includes('ShenyuWebHandler#handle('));
        if(first<0)first=state.entryIds.find(i=>!isTest(i))??state.symbolIds[0];
        resetReadings();
        if(inChangeScene()){openChangeScenes(changeScene.group?.key)}
        else if(tab==='scenarios'){openSelectorScenario(scenarioStage,scenarioStep)}
        else if(tab==='reading' && showDirectory){showMenuCanvas()}
        else if(selectedPath!=null){
            const id=pathsIndex.get(selectedPath);
            if(id!==undefined)openFile(id);
            else{showEmptySources();notice('此版本未收录 '+selectedPath)}
        }else if(first!=null && first>=0){selectNode(first,true,false);state.history=[]}
        else if(data.files.length){openFile(0);drawGraph()}
        $('versionState').textContent=versionLabel();
        left();$('routes').hidden=true;
    }finally{loading=false;$('versions').disabled=false}
}
async function obtain(ref,base){
    if(loading)return null;
    const known=catalog.versions.find(v=>(v.ref===ref||v.commit===ref&&v.ref!=='WORKTREE')&&(!base||v.base===base));
    if(known)return known;
    if(!live){notice('生成枝图时可以指定要收录的分支');return null}
    $('versionState').textContent='正在建立 '+ref.slice(0,32)+' 的全仓索引…';$('versions').disabled=true;
    try{
        const res=await fetch('/api/build?'+new URLSearchParams({ref,...(base?{base}:{})}));const v=await res.json();
        if(!res.ok)throw new Error(v.error||'无法建立索引');
        catalog.versions.push(v);return v;
    }finally{$('versions').disabled=false}
}
function fail(e){notice(String(e.message||e));$('versionState').textContent='读取失败';if(version)versionOptions()}
$('versions').onchange=async ev=>{
    const val=ev.target.value,prev=state.active>=0?node(state.active)[6]:'';
    try{const v=val.startsWith('pack:')?catalog.versions.find(p=>'pack:'+p.graph+'/'+p.diff+'/'+p.ref===val):await obtain(val.slice(4));
        if(v)await loadVersion(v,prev)}catch(e){fail(e)}
};
function selectNode(id,reset,remember=true,line=null,mode=null){
    if(id===FILE_HUB && state.fileGraph){openChange(state.fileGraph.index,state.fileGraph.side);return}
    if(!Number.isInteger(id)||id<0||!node(id))return;
    navigation++;
    if(remember && state.active>=0 && state.active!==id)state.history.push(state.active);
    state.active=id;state.edge=null;relationInfo=null;changeId=null;fileId=null;focusLine=line;pane='source';$('routes').hidden=true;
    if(mode==='path' && currentSourcePath){
        drawSelectedPath();
    }else if(mode==='source' || mode==='flow' || (mode===null && tab==='symbols')){
        flowReturnGraph=false;flowPathVisit=null;
        readSourceNode(id);
    }else{
        clearReadingCanvas();
        if(inChangeScene())refreshChangeScene();
        else if(tab==='scenarios')refreshScenarioCanvas();
        else{
            if(tab==='symbols')setSourceCanvas('graph');
            if(reset || !state.points.has(id))resetGraph(id);else drawGraph();
            updateMethodFlowButton();
        }
    }
    inspect();listResults();
}
function openFile(id,line,keepScenario=false){
    navigation++;fileId=id;changeId=null;focusLine=line??null;relationInfo=null;state.edge=null;pane='source';
    if(tab==='symbols')state.active=-1;
    if(keepScenario && inChangeScene())refreshChangeScene();
    else if(keepScenario)refreshScenarioCanvas();
    else openSourceOverview();
    inspect();listResults();
}
function listResults(){
    const box=$('results');
    if(tab!=='symbols' || !state.data){sourceList=null;box.replaceChildren()}
    if(!state.data)return;
    const q=query.trim().toLowerCase();
    if(inChangeScene()){
        changeSceneMenu(box);
    }else if(tab==='scenarios'){
        scenarioSidebar(box);
    }else if(tab==='reading'){
        readingList(box);
    }else if(tab==='changes' && review){
        readingList(box);
    }else if(tab==='changes' && changeView==='entries'){
        impactedList(box,q);
    }else if(tab==='changes'){
        const arr=changes.map((ch,i)=>[ch,i]).filter(([ch])=>(ch[1]+' '+ch[2]).toLowerCase().includes(q));
        paged(box,arr,([ch,i])=>item(box,ch[0]+'  '+ch[2].split('/').pop(),ch[2],()=>openChange(i),changeId===i));if(!arr.length)hint(box,'此比较没有匹配的变更文件。');
    }else if(tab==='symbols'){sourceResults(box,q)}
    $('sideFoot').textContent=state.data.files.length.toLocaleString()+' 文件 · '+state.data.edges.length.toLocaleString()+' 条关系';
}
function left(){
    syncSourceHistoryScope();
    document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab));
    const box=$('leftTop');box.replaceChildren();
    if(inChangeScene()){changeSceneTools(box);listResults();return}
    if(tab==='scenarios'){
        if(version)box.append(make('small',versionLabel(),'subtle'),action(graphSide==='after'?'看修改前场景':'看修改后场景',compareScenarioSide,'chip'));
        scenarioMenuBack(box);
        listResults();return;
    }
    if(tab==='reading'){if(state.data)directoryTools(box);listResults();return}
    if(tab==='changes' && review){reviewMenu(box);listResults();return}
    if(tab==='symbols'){sourceControls(box);listResults();return}
    if(tab==='changes' && changeView==='files'){
        const search=make('input');search.type='search';search.placeholder='筛选文件路径…';search.value=query;
        search.oninput=()=>{query=search.value;listResults()};box.append(search);
    }
    if(tab==='changes' && version){
        changeTools(box);
        box.append(make('small','比较 '+version.base.slice(0,7)+' → '+(version.ref==='WORKTREE'?'工作区':version.commit.slice(0,7))+' · '+changes.length+' 文件','subtle'));
        if(live){
            box.append(action('选择比较分支或历史提交',gitDialog,'chip'));
        }
    }
    listResults();
}
async function gitDialog(){
    const box=$('routes');box.hidden=false;box.replaceChildren(action('关闭',()=>box.hidden=true,'chip'));
    box.append(make('div','分支比较 · 从共同祖先开始','section-title'));const base=make('select');
    for(const [ref] of catalog.refs){const o=make('option',ref);o.value=ref;base.append(o)}if(catalog.refs.some(x=>x[0]==='master'))base.value='master';box.append(base);
    box.append(action('比较',async()=>{try{const res=await fetch('/api/base?'+new URLSearchParams({left:base.value,right:version.commit}));const b=await res.json();if(!res.ok)throw Error(b.error);
        const v=await obtain(version.ref,b.base);if(v)await loadVersion(v)}catch(e){fail(e)}}));
    box.append(make('div','提交历史 · 点击查看该次提交与父提交的差异','section-title'));
    let offset=0;
    async function logs(){
        const r=await fetch('/api/log?'+new URLSearchParams({ref:version.commit,skip:offset}));const rows=await r.json();if(!r.ok)throw Error(rows.error);
        rows.forEach(([sha,date,title])=>item(box,title,date+' · '+sha.slice(0,9),async()=>{try{const v=await obtain(sha);if(v)await loadVersion(v)}catch(e){fail(e)}}));
        offset+=rows.length;if(rows.length===60){const more=action('更早的提交',()=>{more.remove();logs().catch(fail)});box.append(more)}
    }
    try{await logs()}catch(e){fail(e)}
}
function fileLinks(f){
    if(!state.lines.has(f)){
        const by=new Map();
        for(const [line,col,len,id] of state.data.links[f]||[]){if(!by.has(line))by.set(line,[]);by.get(line).push([col,len,id])}
        for(const list of by.values())list.sort((a,b)=>a[0]-b[0]);
        state.lines.set(f,by);
    }
    return state.lines.get(f);
}
function codeView(box,f,start,end,focus,range=null,unresolved=null){
    const visit=sourceVisits[sourceCursor];
    if(visit?.anchor?.file===f)focus=visit.anchor.line;
    const reviewing=fileChanges.has(f) || tab==='changes';
    const marked=new Set(reviewing?changedLines.get(f):[]);
    const added=graphSide==='after';
    const lines=state.data.text[f].split(/\r?\n/),links=fileLinks(f),pre=make('div',null,'code');
    const unresolvedByLine=new Map();
    for(const [line,name,reason] of unresolved||[]){
        if(!unresolvedByLine.has(line))unresolvedByLine.set(line,[]);
        unresolvedByLine.get(line).push([name,reason]);
    }
    for(let i=start;i<=Math.min(end,lines.length);i++){
        const changed=marked.has(i);
        const changeClass=changed?(added?' source-added':' source-removed'):'';
        const inRange=range && i>=range[0] && i<=range[1];
        const focusClass=i===focus?(reviewing?' source-focus':' highlight'):'';
        const row=make('div',null,'codeline'+changeClass+focusClass+(inRange?' source-range':''));row.dataset.line=i;
        if(reviewing)row.append(make('span',changed?(added?'+':'−'):'','diff-sign'));
        row.append(make('span',String(i),'ln'));const s=lines[i-1];
        for(const seg of sourceSegments(s,links.get(i),unresolvedByLine.get(i))){
            if(seg.target!==undefined){
                const a=make('span',seg.text,'sym');a.title=fullName(seg.target);a.onclick=()=>{
                    if(visit)visit.anchor={file:f,line:i};
                    // A recursive call can land in the same method but at a new scroll position.
                    explicitSourceJump=true;
                    try{selectNode(seg.target,!state.points.has(seg.target),true,null,activeFlow?'flow':null)}finally{explicitSourceJump=false}
                };row.append(a);
            }else if(seg.name!==undefined){
                const a=make('span',seg.text,'sym-unresolved');
                a.title=seg.reason+' · 不在索引内，点击搜索同名符号';
                a.onclick=()=>searchSymbol(seg.name);
                row.append(a);
            }else row.append(seg.text);
        }
        pre.append(row);
    }
    box.append(pre);
    if(focus && !replayingSource)requestAnimationFrame(()=>pre.isConnected!==false && pre.querySelector('[data-line="'+focus+'"]')?.scrollIntoView({block:'nearest'}));
}
// Unresolved calls still lead somewhere: search the indexed repository for the name.
function searchSymbol(name){
    if(!name || !state.data)return;
    navigation++;tab='symbols';query=name;changeId=null;fileId=null;relationInfo=null;
    state.active=-1;state.edge=null;pane='source';
    setSourceCanvas('overview');left();
}
// A matching declaration on the other side also attributes edits at method boundaries.
function inspectNodePatch(box,id,index){
    const ch=changes[index], side=graphSide, data=state.data, n=node(id);
    const patchBox=make('div');
    box.append(patchBox);renderNodePatch(patchBox,id,ch[3],side);
    if(!['method','type','field','xml'].includes(n[0]) || ['A','D'].includes(ch[0]))return;
    const peer=side==='before'?targetSnapshot:
        (baseSnapshot||catalog.baseGraphs?.[version.base]?beforeSnapshot():null);
    if(!peer)return;
    Promise.resolve(peer).then(snapshot=>{
        if(!snapshot||!patchBox.isConnected||state.data!==data||methodPatchId!==id)return;
        const file=snapshot.files.indexOf(ch[side==='before'?2:1]);
        const matches=snapshot.nodes.filter(m=>m[3]===file && m[0]===n[0] && m[6]===n[6]);
        if(matches.length!==1)return;
        patchBox.replaceChildren();
        renderNodePatch(patchBox,id,ch[3],side,matches[0].slice(4,6));
    }).catch(()=>{ /* The current-side patch is already visible. */ });
}
function ownerOf(id){
    let n=node(id);while(n && n[0]!=='type'){if(n[2]<0)return -1;id=n[2];n=node(id)}return id;
}
function showEdge(eid){
    const e=state.data.edges[eid];
    if(!e)return;
    if(sourceCanvasMode==='path' && currentSourcePath?.edges.includes(eid)){
        openSourcePath(currentSourcePath,eid);
        return;
    }
    closeMethodFlow();updateMethodFlowButton();
    navigation++;state.edge=eid;relationInfo=eid;changeId=null;fileId=null;pane='source';focusLine=e[4];
    if(inChangeScene()){refreshChangeScene();listResults()}else if(tab==='scenarios'){refreshScenarioCanvas();listResults()}else drawGraph();
    inspect();
}
async function beforeSnapshot(){
    if(!baseSnapshot){
        const base=version.base;
        baseSnapshot=(async()=>{
            const name=catalog.baseGraphs?.[base]??(await obtain(base))?.graph;
            return name?decompress(await loadPack(name,'receiveGraph')):null;
        })();
    }
    const request=baseSnapshot;
    try{return await request}
    catch(e){if(baseSnapshot===request)baseSnapshot=null;throw e}
}
function setGraphSide(side,data){
    if(state.data!==data){
        clearReadingCanvas(true);
        indexGraph(data);resetReadings();state.history=[];state.points.clear();state.fileGraph=null;state.active=-1;
    }
    if(graphSide!==side){graphSide=side;indexChanges()}
    $('versionState').textContent=versionLabel();
}
function fileSymbols(file,lines){
    const candidates=(state.byFile.get(file)||[]).filter(id=>!['var','table'].includes(node(id)[0]));
    // Assign each edited line to its narrowest enclosing declaration.
    const order=candidates.sort((a,b)=>(node(a)[5]-node(a)[4])-(node(b)[5]-node(b)[4])||
        Number(node(a)[0]==='type')-Number(node(b)[0]==='type'));
    const ids=new Set();
    for(const line of lines){
        const id=order.find(i=>node(i)[4]<=line && line<=node(i)[5]);
        if(id!==undefined)ids.add(id);
    }
    return [...ids];
}
function drawFileChange(i,side,available=true,message=''){
    clearReadingCanvas();
    const ch=changes[i],path=ch[side==='before'?1:2],f=available?pathsIndex.get(path):undefined;
    const lines=changeLocations[i][side];
    const touched=fileSymbols(f,lines);
    if(f!==undefined && path.toLowerCase().endsWith('.sql') && setupSqlView(f,touched,i))return;
    state.sqlView=null;
    const seeds=touched.length?touched:(state.byFile.get(f)||[]).filter(id=>!['var','lambda','field'].includes(node(id)[0]));
    const name=path.split('/').pop();
    let caption=side==='before'?'修改前':'修改后';
    if(message)caption+=' · '+message;
    else if(seeds.length)caption+=' · '+seeds.length+(touched.length?' 个变更符号':' 个文件内符号')+' · 点线表示文件归属';
    else caption+=' · 此文件的变更位置没有已索引的调用节点';
    state.fileGraph={index:i,side,seeds,caption,node:['file',name,-1,f??-1,1,1,path,'']};
    state.points.clear();place(FILE_HUB);
    state.active=seeds.find(id=>['method','lambda','xml','sql'].includes(node(id)[0]))??seeds[0]??-1;
    seeds.forEach((id,j)=>{
        const angle=2*Math.PI*j/seeds.length;
        place(id,145*Math.cos(angle),145*Math.sin(angle));
        expand(id,true,false);expand(id,false,false);
    });
    relax();fitGraph();
}
async function openChange(i,preferredSide,fromMenu=false){
    if(loading)return;
    if(inChangeScene()){const scene=changeScene;await openChangeSceneFile(i,preferredSide);if(inChangeScene() && changeScene===scene && scene.fileIndex===i)showChangeSceneDiff();return}
    const token=++navigation,ch=changes[i],lines=changeLocations[i];
    if(review || (tab==='changes' && changeView==='entries')){review=null;changeView=fromMenu?'entries':'files';impactEntry=null;query='';left()}
    const side=preferredSide??(ch[0]==='D'||(!lines.after.length&&lines.before.length)?'before':'after');
    changeId=i;fileId=null;relationInfo=null;focusLine=null;state.edge=null;pane='source';$('routes').hidden=true;
    if(!targetSnapshot)targetSnapshot=state.data;
    if(side==='after'){
        setGraphSide(side,targetSnapshot);drawFileChange(i,side);
    }else if(graphSide==='before'){
        drawFileChange(i,side);
    }else{
        drawFileChange(i,side,false,'正在读取修改前的调用关系…');inspect();listResults();
        try{
            const data=await beforeSnapshot();if(token!==navigation)return;
            if(data){setGraphSide(side,data);drawFileChange(i,side)}
            else drawFileChange(i,side,false,'本页未收录该基线的索引');
        }catch(e){
            if(token!==navigation)return;
            drawFileChange(i,side,false,'基线索引读取失败，可重新选择文件重试');notice(e.message);
        }
    }
    inspect();listResults();
}
function atLine(f,line){
    const ids=(state.byFile.get(f)||[]).filter(i=>{const n=node(i);return n[4]<=line && n[5]>=line && !['var','table'].includes(n[0])});
    ids.sort((a,b)=>(node(a)[5]-node(a)[4])-(node(b)[5]-node(b)[4]));return ids[0];
}
async function diffSource(ch,before,line){
    const token=++navigation;
    try{
        const data=before?await beforeSnapshot():targetSnapshot;
        if(!data||token!==navigation)return;
        setGraphSide(before?'before':'after',data);
        if(inChangeScene()){
            loadChangeJourney();
            const i=changes.indexOf(ch);
            const f=pathsIndex.get(ch[before?1:2]);
            if(f===undefined){notice('此版本没有可打开的文本源码');return}
            const id=atLine(f,line);
            await openChangeSceneFile(i,before?'before':'after',{file:f,id,line});
            return;
        }
        openDiffSource(ch[before?1:2],line,changes.indexOf(ch));
    }catch(e){if(token===navigation)fail(e)}
}
function openDiffSource(path,line,index){
    const f=pathsIndex.get(path);if(f===undefined){notice('此版本没有可打开的文本源码');return}
    const id=atLine(f,line);
    if(tab==='changes' && id!==undefined && changeLocations[index]?.[graphSide].includes(line)){
        beginReview(index,id,line);startReadingStep(review.route.steps.findIndex(s=>s.id===id && s.line===line));return;
    }
    if(id!==undefined){selectNode(id,true);focusLine=line;inspect()}else{if(!state.points.size)drawFileChange(changeId,graphSide);openFile(f,line)}
}
let parallelDiff=true;
function pairedDiff(box,ch){
    const grid=make('div',null,'diffgrid');box.append(grid);
    grid.append(make('div','修改前','colhead'),make('div','修改后','colhead'));
    let old=0,now=0,inside=false,minus=[],plus=[];
    function cell(data,before,cls){
        if(!data)return make('div',' ');
        return action(data[0]+'  '+data[1],()=>diffSource(ch,before,data[0]),cls);
    }
    function flush(){
        for(let j=0;j<Math.max(minus.length,plus.length);j++)grid.append(cell(minus[j],true,'diffdel'),cell(plus[j],false,'diffadd'));
        minus=[];plus=[];
    }
    for(const s of ch[3].split('\n')){
        const h=/^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(s);
        if(h){flush();old=Number(h[1]);now=Number(h[2]);inside=true;grid.append(make('div',s,'diffhunk'));continue}
        if(!inside)continue;
        if(s[0]==='-')minus.push([old++,s.slice(1)]);
        else if(s[0]==='+')plus.push([now++,s.slice(1)]);
        else if(s[0]===' '){flush();grid.append(cell([old++,s.slice(1)],true,''),cell([now++,s.slice(1)],false,''))}
    }
    flush();if(!inside)hint(box,ch[3]||'仅文件元数据发生变化');
}
function showDiff(box,ch){
    if(!inChangeScene())reviewLauncher(box,changeId);
    const actions=make('div',null,'actions');box.append(actions);
    if(ch[0]!=='D')actions.append(action('修改后源码',()=>diffSource(ch,false,changeLocations[changeId].after[0]||1),'chip'));
    if(ch[0]!=='A')actions.append(action('修改前源码',()=>diffSource(ch,true,changeLocations[changeId].before[0]||1),'chip'));
    if(ch[0]!=='A'&&ch[0]!=='D'){
        const next=(state.fileGraph?.side??graphSide)==='before'?'after':'before';
        actions.append(action(next==='before'?'看修改前枝图':'看修改后枝图',()=>openChange(changeId,next),'chip'));
    }
    actions.append(action(parallelDiff?'切换统一 diff':'切换并排 diff',()=>{parallelDiff=!parallelDiff;inspect()},'chip'));
    if(parallelDiff){pairedDiff(box,ch);return}
    const pre=make('div',null,'code');let line=null,oldLine=null;
    for(const s of ch[3].split('\n')){
        const m=/^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(s);
        if(m){oldLine=Number(m[1]);line=Number(m[2])}
        const row=make('div',s,'codeline '+(m?'diffhunk':line!==null && s.startsWith('+')?'diffadd':oldLine!==null && s.startsWith('-')?'diffdel':''));
        if(!m && line!==null && s.startsWith('+')){const at=line++;row.classList.add('sym');row.onclick=()=>diffSource(ch,false,at)}
        else if(!m && oldLine!==null && s.startsWith('-')){const at=oldLine++;row.classList.add('sym');row.onclick=()=>diffSource(ch,true,at)}
        else if(!m && line!==null && s.startsWith(' ')){line++;oldLine++}
        pre.append(row);
    }
    box.append(pre);
}
// Source history tracks right-panel locations independently of graph navigation.
let sourceVisits=[],sourceCursor=-1,sourceScope=[],replayingSource=false,explicitSourceJump=false;
function updateSourceButtons(){
    $('sourceBack').disabled=sourceCursor<1;
    $('sourceForward').disabled=sourceCursor+1>=sourceVisits.length;
}
function clearSourceHistory(){
    sourceVisits=[];sourceCursor=-1;sourceScope=[];updateSourceButtons();
}
function syncSourceHistoryScope(){
    const route=tab==='scenarios'?activeScenario:tab==='changes'?review?.route:tab==='reading'?reading:null;
    const scene=tab==='changes' && typeof changeScene!=='undefined'?changeScene:null;
    const scope=[state.data,version,graphSide,tab,route,scene?.group?.key,scene?.sectionKey,scene?.fileIndex,scene?.symbolId,scene?.landmarkKey];
    const blank=state.active<0 && fileId===null && changeId===null && relationInfo===null;
    if(blank || scope.some((key,i)=>key!==sourceScope[i])){
        sourceVisits=[];sourceCursor=-1;sourceScope=scope;updateSourceButtons();
    }
}
function sourceLocation(){
    return {id:state.active,fileId,changeId,relationInfo,pane,focusLine,methodPatchId,
        ...methodFlowLocation(),
        parallel:changeId!==null?parallelDiff:null,
        stage:tab==='scenarios'?scenarioStage:null,step:tab==='scenarios'?scenarioStep:null,
        readingStep:tab==='reading'?readingIndex:null,reviewStep:tab==='changes'?review?.step:null,
        changeSceneStep:tab==='changes' && typeof changeScene!=='undefined'?changeScene?.step:null,
        changeFlowStage:tab==='changes' && typeof changeScene!=='undefined'?changeScene?.flowStage:null,
        changeFlowStop:tab==='changes' && typeof changeScene!=='undefined'?changeScene?.flowStop:null};
}
function saveSourceScroll(){
    const visit=sourceVisits[sourceCursor];
    if(visit){visit.top=$('detail').scrollTop;visit.left=$('detail').scrollLeft}
}
function trackSourceLocation(){
    if(replayingSource)return;
    syncSourceHistoryScope();
    if(state.active<0 && fileId===null && changeId===null && relationInfo===null)return;
    const next=sourceLocation(),previous=sourceVisits[sourceCursor];
    if(!explicitSourceJump && previous && Object.keys(next).every(key=>next[key]===previous.location[key]))return;
    explicitSourceJump=false;
    saveSourceScroll();
    sourceVisits.splice(sourceCursor+1);
    sourceVisits.push({location:next,top:0,left:0,anchor:null});
    if(sourceVisits.length>120)sourceVisits.shift();
    sourceCursor=sourceVisits.length-1;updateSourceButtons();
}
function moveSourceHistory(delta){
    if(loading)return;
    syncSourceHistoryScope();
    const next=sourceVisits[sourceCursor+delta];
    if(!next)return;
    saveSourceScroll();
    sourceCursor+=delta;navigation++;
    const s=next.location;
    state.active=s.id;state.edge=s.relationInfo;
    fileId=s.fileId;changeId=s.changeId;relationInfo=s.relationInfo;pane=s.pane;focusLine=s.focusLine;methodPatchId=s.methodPatchId;
    if(s.parallel!==null)parallelDiff=s.parallel;
    if(tab==='scenarios'){scenarioStage=s.stage;scenarioStep=s.step}
    if(tab==='changes' && changeScene){
        changeScene.step=s.changeSceneStep;changeScene.flowStage=s.changeFlowStage;changeScene.flowStop=s.changeFlowStop;
    }
    if(tab==='reading')readingIndex=s.readingStep;
    if(tab==='changes' && review)review.step=s.reviewStep;
    replayingSource=true;
    try{
        if(!restoreReadingCanvas(s)){
            if(tab==='scenarios')refreshScenarioCanvas();
            else if(inChangeScene())refreshChangeScene();
            else drawGraph();
        }
        inspect();
    }finally{replayingSource=false}
    const detail=$('detail');
    detail.scrollTop=next.top;detail.scrollLeft=next.left;
    if(s.methodMode==='flow' && s.methodStep!==null && s.pane==='source'){
        const row=detail.querySelector('[data-line="'+(next.anchor?.line??s.focusLine)+'"]');
        row?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    listResults();updateSourceButtons();
}
$('sourceBack').onclick=()=>moveSourceHistory(-1);
$('sourceForward').onclick=()=>moveSourceHistory(1);
function inspect(){
    trackSourceLocation();
    const box=$('detail');box.replaceChildren();box.scrollTop=0;box.scrollLeft=0;
    const id=state.active,n=id>=0?node(id):null;const standalone=changeId!==null||fileId!==null;
    $('insTabs').hidden=standalone;
    document.querySelectorAll('[data-pane]').forEach(b=>b.classList.toggle('on',b.dataset.pane===pane));
    if(changeId!==null){
        const ch=changes[changeId];$('title').textContent=ch[2].split('/').pop();$('path').textContent=ch[2];$('kind').textContent='Git diff · '+ch[0];showDiff(box,ch);return;
    }
    changeSceneEvidence(box);
    if(fileId!==null){
        const path=state.data.files[fileId];$('title').textContent=path.split('/').pop();$('path').textContent=path;$('kind').textContent='文件原文';
        const symbols=(state.byFile.get(fileId)||[]).filter(i=>!['var','field','lambda'].includes(node(i)[0]));
        if(symbols.length && sourceCanvasMode!=='overview'){const list=make('select');list.style.margin='8px 12px';list.append(make('option','转到符号…'));for(const i of symbols){const o=make('option',displayName(i)+' · L'+node(i)[4]);o.value=i;list.append(o)}list.onchange=()=>selectNode(Number(list.value),true);box.append(list)}
        scenarioInspector(box,null);
        codeView(box,fileId,1,Infinity,focusLine);return;
    }
    if(!n)return;
    const scope=changeScope(id);
    $('kind').textContent=(labels[n[0]]||n[0])+(n[7]?' · '+n[7]:'')+(scope?' · '+scope.title+' · '+scope.description:isChanged(id)?' · 有改动':'');
    $('title').textContent=displayName(id);$('path').textContent=state.data.files[n[3]]+' · L'+n[4]+'–'+n[5];
    if(pane==='object'){
        const owner=ownerOf(id);if(owner<0){hint(box,'此节点没有 Java 所属类型。');return}
        const t=node(owner);item(box,t[1],t[6],()=>selectNode(owner,true));
        for(const k of ['field','method','type']){
            const members=(state.members.get(owner)||[]).filter(i=>node(i)[0]===k);if(!members.length)continue;
            box.append(make('div',labels[k]+' · '+members.length,'section-title'));paged(box,members,i=>item(box,displayName(i),fullName(i),()=>selectNode(i,true)));
        }
    }else if(pane==='relations'){
        renderRelationPaths(box,id);
        const more=make('details',null,'block');
        more.append(make('summary','整图和全部上下游'));
        const actions=make('div',null,'actions');
        actions.append(action('展开调用关系图',()=>showFullRelations(id),'chip'));
        if(adjacency(id,true).some(ei=>allowed(state.data.edges[ei][0]))){
            actions.append(action('查看全部上游',routes,'chip'));
        }
        if(adjacency(id,false).some(ei=>allowed(state.data.edges[ei][1]))){
            actions.append(action('查看全部下游',allDownstream,'chip'));
        }
        more.append(actions);box.append(more);
        for(const up of [true,false]){
            const es=adjacency(id,up).filter(e=>allowed(state.data.edges[e][up?0:1]));
            box.append(make('div',(up?'直接上游':'直接下游')+' · '+es.length,'section-title'));
            paged(box,es,ei=>{
                const e=state.data.edges[ei],path=state.data.files[e[3]];
                item(box,entryLabel(e[up?0:1]),e[2]+' · '+path.split('/').pop()+' · L'+e[4],()=>{
                    if(sourceCanvasMode==='graph' && state.points.has(e[0]) && state.points.has(e[1])){
                        showEdge(ei);
                        return;
                    }
                    const model=sourceCanvasMode==='path' && currentSourcePath?.edges.includes(ei)
                        ?currentSourcePath:{ids:[e[0],e[1]],edges:[ei]};
                    openSourcePath(model,ei);
                });
            },12);
        }
        const gaps=state.data.gaps[id]||[];if(gaps.length){box.append(make('div','外部与未解析 · '+gaps.length,'section-title'));paged(box,gaps,g=>item(box,g[1],g[2]+' · L'+g[0],()=>openFile(n[3],g[0])))}
    }else if(relationInfo!==null){
        const e=state.data.edges[relationInfo],card=make('div',null,'block edgecard');
        $('kind').textContent=e[2];
        card.append(make('div',displayName(e[0])+' → '+displayName(e[1])));
        if(['statement','table','sql','runner'].some(kind=>node(e[1])[0]===kind) || node(e[0])[0]==='runner'){
            if(e[6])card.append(make('div','源码依据  '+e[6]));
            if(e[2].startsWith('Mapper 同表'))card.append(make('div','按 SQL 表名关联；具体涉及哪些记录取决于查询条件。'));
        }else{
            for(const t of ['接收者  '+(e[5]||'—'),'实参及类型  '+(e[6]||'—'),'返回类型  '+(e[7]||'—')])card.append(make('div',t));
        }
        box.append(card);
        const acts=make('div',null,'actions');
        const mode=sourceCanvasMode==='path'?'path':sourceCanvasMode==='graph'?'relations':null;
        acts.append(action('打开起点',()=>selectNode(e[0],false,true,null,mode),'chip'),
            action('打开终点',()=>selectNode(e[1],false,true,null,mode),'chip'));
        box.append(acts);
        const target=node(e[2]==='实现候选'||e[2]==='Mapper 绑定'?e[1]:e[0]);
        const relevant=target[3]===e[3]&&target[4]<=e[4]&&target[5]>=e[4];
        $('title').textContent=displayName(e[0])+' → '+displayName(e[1]);$('path').textContent=state.data.files[e[3]]+' · L'+e[4];
        codeView(box,e[3],relevant?target[4]:Math.max(1,e[4]-4),relevant?target[5]:e[4]+5,e[4]);
    }else{
        readingControls(box,id);scenarioInspector(box,id);
        const override=sourceViewMode?.id===id?sourceViewMode.mode:null;
        const view=sourceWindow(n,override==='range');
        const focused=view.range===null && n[5]>n[4];
        const actions=make('div',null,'actions');actions.append(action('打开原文件',()=>openFile(n[3],n[4]),'chip'));
        if(n[5]>n[4])actions.append(action(focused?'看完整文件':'只看此方法',()=>{
            sourceViewMode=focused?null:{id,mode:'range'};inspect();
        },'chip'));
        if(tab==='symbols' || (tab==='reading' && !reading?.steps.some(s=>s.id===id)))actions.append(action('从此节点沿下游阅读',()=>openProjectEntry(id),'chip'));
        if((tab!=='symbols' || currentSourcePath) && !activeFlow && hasMethodFlow(id))
            actions.append(action('查看方法逻辑链',openCurrentMethodLogic,'chip'));
        const index=fileChanges.get(n[3]);
        if(index!==undefined){
            const kind=labels[n[0]]||'节点';
            actions.append(action(methodPatchId===id?'查看完整源码':'查看'+kind+' diff',()=>{
                methodPatchId=methodPatchId===id?null:id;inspect();
            },'chip'));
        }
        box.append(actions);
        if(index!==undefined && methodPatchId===id)inspectNodePatch(box,id,index);
        else codeView(box,n[3],view.start,view.end,focusLine??n[4],view.range,state.data.gaps[id]);
    }
}
function allDownstream(){
    if(state.active<0)return;
    if(tab!=='symbols' || sourceCanvasMode!=='graph')showFullRelations(state.active);
    const ids=new Set([state.active]),queue=[state.active];
    for(let j=0;j<queue.length;j++)for(const ei of adjacency(queue[j],false)){
        const id=state.data.edges[ei][1];
        if(allowed(id)&&!ids.has(id)){ids.add(id);queue.push(id)}
    }
    state.points.clear();
    queue.forEach((id,j)=>place(id,Math.cos(j*2.4)*Math.sqrt(j)*90,Math.sin(j*2.4)*Math.sqrt(j)*90));
    relax();fitGraph();notice('已展开全部可达下游 · '+queue.length+' 个节点');
}
function routes(){
    if(state.active<0)return;
    if(tab!=='symbols' || sourceCanvasMode!=='graph')showFullRelations(state.active);
    if(state.sqlView && ['sql','statement','table'].includes(node(state.active)[0])){
        const ctx=state.sqlView;drawSqlPath(ctx.entries[0],true);return;
    }
    const t=traceUp(state.active);
    $('routes').hidden=true;state.points.clear();
    for(const [j,id] of t.queue.entries())place(id,Math.cos(j*2.4)*Math.sqrt(j)*90,Math.sin(j*2.4)*Math.sqrt(j)*90);
    relax();fitGraph();notice('已展开全部可达上游 · '+t.queue.length+' 个节点 · '+t.roots.length+' 个入口');
}
$('showMethodFlow').onclick=openCurrentMethodLogic;
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
    if(b.dataset.tab!==tab)clearReadingCanvas();
    if(b.dataset.tab==='changes'){openChangeScenes();return}
    const leavingChanges=inChangeScene();
    if(leavingChanges)leaveChangeScenes();
    if(b.dataset.tab==='scenarios'){openScenarioDirectory();return}
    const leavingScenario=tab==='scenarios';
    if(leavingScenario)closeSelectorScenario();
    navigation++;tab=b.dataset.tab;query='';if(tab==='reading' && targetSnapshot && graphSide==='before'){setGraphSide('after',targetSnapshot);changeId=null;fileId=null;relationInfo=null}
    if(tab==='symbols'){
        if(fileId!==null)openFile(fileId,focusLine);
        else if(state.active>=0)selectNode(state.active,true,false);
        else showEmptySources();
    }else if(tab==='reading' && showDirectory || tab==='changes' && changeView==='entries' && !review)showMenuCanvas();
    else if(tab==='reading' && reading)startReadingStep(readingIndex);
    else if(tab==='changes' && review)startReadingStep(review.step);
    else if((leavingScenario || leavingChanges) && state.active>=0)selectNode(state.active,true,false);
    else if(leavingScenario || leavingChanges)showMenuCanvas();
    else inspect();left()});
document.querySelectorAll('[data-pane]').forEach(b=>b.onclick=()=>{pane=b.dataset.pane;relationInfo=null;inspect()});
$('back').onclick=()=>{const i=state.history.pop();if(i!==undefined)selectNode(i,!state.points.has(i),false,null,sourceCanvasMode==='graph'?'relations':null);else notice('已到最初的节点')};
if(catalog){$('repo').textContent=catalog.repo;versionOptions();loadVersion(catalog.versions[0]).catch(fail)}
else $('title').textContent='请先双击启动阅读器生成索引';
