'use strict';

let sourceSearchScope='all',sourceEntriesOnly=false;
const sourceIndexes=new WeakMap();

function sourceControls(box){
    const input=make('input');input.type='search';input.id='sourceQuery';
    input.placeholder='搜索文件、路径、类或方法…';input.setAttribute('aria-label','搜索源码');input.value=query;
    input.oninput=()=>{query=input.value;listResults()};
    const controls=make('div',null,'source-filters'),scope=make('select');
    scope.id='sourceScope';scope.setAttribute('aria-label','源码搜索范围');
    sqlOptions(scope,[['all','全部源码'],['symbols','仅符号'],['files','仅文件']],sourceSearchScope);
    const tests=make('input'),entries=make('input');tests.type=entries.type='checkbox';
    tests.checked=state.tests;entries.checked=sourceEntriesOnly;entries.id='onlyEntries';
    tests.onchange=()=>{state.tests=tests.checked;if(state.active>=0)resetGraph(state.active);listResults()};
    entries.onchange=()=>{sourceEntriesOnly=entries.checked;listResults()};
    const flags=make('div',null,'source-flags'),testLabel=make('label'),entryLabel=make('label');
    testLabel.append(tests,'包含测试');testLabel.title='包含测试符号和测试调用';
    entryLabel.append(entries,'仅入口符号');flags.append(testLabel,entryLabel);
    flags.hidden=sourceSearchScope==='files';
    scope.onchange=()=>{sourceSearchScope=scope.value;flags.hidden=sourceSearchScope==='files';listResults()};
    controls.append(scope,flags);box.append(input,controls);
}

function sourceFilesAndSymbols(){
    if(sourceIndexes.has(state.data))return sourceIndexes.get(state.data);
    const data=state.data,files=data.files.map((path,id)=>{
        const key=path.toLowerCase(),name=key.slice(key.lastIndexOf('/')+1);
        return {id,kind:'file',key,name,stem:name.replace(/\.[^.]+$/,'')};
    });
    const symbols=state.symbolIds.map(id=>{
        const n=node(id);
        const name=displayName(id).toLowerCase(),qualified=fullName(id).toLowerCase().replace('#','.');
        return {id,kind:'symbol',name,qualified,file:n[3],entry:!!n[7],test:!!isTest(id)};
    });
    const index={files,symbols,match:null};sourceIndexes.set(data,index);return index;
}

function rankSourceName(name,q){
    if(name===q)return 0;
    if(name.startsWith(q))return 2;
    if(name.includes(q))return 3;
    return Infinity;
}

function matchingSources(q){
    const index=sourceFilesAndSymbols(),{files,symbols,match:sourceMatch}=index;
    if(sourceMatch && sourceMatch.q===q && sourceMatch.scope===sourceSearchScope &&
        sourceMatch.tests===state.tests && sourceMatch.entries===sourceEntriesOnly)return sourceMatch;
    const buckets=Array.from({length:6},()=>[]);
    let fileCount=0,symbolCount=0;
    if(sourceSearchScope!=='symbols'){
        for(const f of files){
            let score=rankSourceName(f.name,q);
            if(f.key===q || f.key.endsWith('/'+q))score=0;
            else if(f.stem===q)score=Math.min(score,1);
            else if(f.key.includes(q))score=Math.min(score,4);
            if(Number.isFinite(score)){buckets[score].push(f);fileCount++}
        }
    }
    if(sourceSearchScope!=='files'){
        const signature=q.replace('#','.');
        for(const s of symbols){
            if((!state.tests && s.test) || (sourceEntriesOnly && !s.entry))continue;
            let score=rankSourceName(s.name,q);
            if(score!==0){
                if(s.qualified===signature || s.qualified.endsWith('.'+signature) || s.qualified.includes('.'+signature+'('))score=Math.min(score,1);
                else if(s.qualified.includes(signature))score=Math.min(score,4);
                else if(files[s.file]?.key.includes(q))score=Math.min(score,5);
            }
            if(Number.isFinite(score)){buckets[score].push(s);symbolCount++}
        }
    }
    index.match={q,scope:sourceSearchScope,tests:state.tests,entries:sourceEntriesOnly,rows:buckets.flat(),fileCount,symbolCount};
    return index.match;
}

function sourceResult(box,row){
    const {id}=row;
    if(row.kind==='file'){
        const path=state.data.files[id],name=path.slice(path.lastIndexOf('/')+1);
        const button=item(box,name,'文件 · '+path,()=>openFile(id),fileId===id);
        button.dataset.sourceFile=String(id);
    }else{
        const n=node(id);
        const button=item(box,displayName(id),(labels[n[0]]||n[0])+' · '+fullName(id)+' · '+state.data.files[n[3]]+' · L'+n[4],
            ()=>selectNode(id,true),fileId===null && changeId===null && state.active===id);
        button.dataset.sourceSymbol=String(id);
    }
}

// Only the trailing section grows in the combined view, so scrolling through
// files never inserts another page of project entries above the reader.
let sourceList=null;

function appendNearbySources(){
    if(!sourceList?.nextPage)return;
    const box=$('results');
    if(!box.clientHeight)return;
    while(sourceList.nextPage && box.scrollHeight-box.scrollTop-box.clientHeight<=160){
        const height=box.scrollHeight;
        sourceList.nextPage();
        if(box.scrollHeight<=height)break;
    }
}
$('results').addEventListener('scroll',appendNearbySources,{passive:true});
new ResizeObserver(appendNearbySources).observe($('results'));

function scrollSourceRows(list,parent,count,rowAt,pageSize=48){
    let cursor=0;
    list.nextPage=()=>{
        const end=Math.min(count,cursor+pageSize);
        while(cursor<end)sourceResult(parent,rowAt(cursor++));
        if(cursor===count)list.nextPage=null;
    };
    list.nextPage();
    requestAnimationFrame(()=>{if(sourceList===list)appendNearbySources()});
}

function updateSourceSelection(list,box){
    const selectedFile=fileId,selectedSymbol=fileId===null && changeId===null?state.active:-1;
    if(list.file===selectedFile && list.symbol===selectedSymbol)return;
    for(const active of box.querySelectorAll('.listitem.active'))active.classList.toggle('active',false);
    if(list.current){
        const top=box.scrollTop,height=list.current.offsetHeight;
        list.current.replaceChildren();
        if(selectedFile!==null && sourceSearchScope!=='symbols'){
            list.current.append(make('div','当前文件','section-title'));
            sourceResult(list.current,{kind:'file',id:selectedFile});
        }else if(selectedSymbol>=0 && sourceSearchScope!=='files'){
            list.current.append(make('div','当前节点','section-title'));
            sourceResult(list.current,{kind:'symbol',id:selectedSymbol});
        }
        if(top>0 && top>=height)box.scrollTop=top+list.current.offsetHeight-height;
    }
    const selected=selectedFile!==null?'[data-source-file="'+selectedFile+'"]':
        selectedSymbol>=0?'[data-source-symbol="'+selectedSymbol+'"]':null;
    if(selected)for(const row of box.querySelectorAll(selected))row.classList.toggle('active',true);
    list.file=selectedFile;list.symbol=selectedSymbol;
}

function sourceResults(box,q){
    const key=JSON.stringify([q,sourceSearchScope,state.tests,sourceEntriesOnly]);
    if(sourceList?.data===state.data && sourceList.key===key){
        updateSourceSelection(sourceList,box);return;
    }
    const list=sourceList={data:state.data,key,nextPage:null,current:null};
    box.replaceChildren();box.scrollTop=0;
    if(q){
        const matches=matchingSources(q);
        if(!matches.rows.length){hint(box,'没有匹配的源码。');return}
        const counts=[];
        if(sourceSearchScope!=='symbols')counts.push(matches.fileCount+' 个文件');
        if(sourceSearchScope!=='files')counts.push(matches.symbolCount+' 个符号');
        box.append(make('div',counts.join(' · '),'section-title'));
        scrollSourceRows(list,box,matches.rows.length,i=>matches.rows[i]);
    }else{
        list.current=make('div',null,'source-current');
        box.append(list.current);
        function section(title,count){
            const group=make('section');
            group.append(make('div',title+' · '+count,'section-title'));
            box.append(group);return group;
        }
        if(sourceSearchScope!=='files'){
            const ids=state.tests?state.entryIds:state.entryIds.filter(id=>!isTest(id));
            const group=section('项目入口',ids.length);
            if(sourceSearchScope==='symbols'){
                scrollSourceRows(list,group,ids.length,i=>({kind:'symbol',id:ids[i]}));
            }else{
                for(const id of ids.slice(0,5))sourceResult(group,{kind:'symbol',id});
                if(ids.length>5)group.append(action('查看全部项目入口',()=>{
                    sourceSearchScope='symbols';left();
                },'source-all-entries chip'));
            }
        }
        if(sourceSearchScope!=='symbols'){
            const count=state.data.files.length,group=section('文件',count);
            scrollSourceRows(list,group,count,id=>({kind:'file',id}));
        }
    }
    updateSourceSelection(list,box);
}
