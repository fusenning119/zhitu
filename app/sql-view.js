'use strict';

// Starting at a shared table, walk toward application callers. A second SQL script
// writing the same table is not an upstream caller of the selected script.
function tableCallers(table){
    return traceUp(table,(e,at)=>at!==table || e[2].startsWith('Mapper 同表'));
}
function routeIds(trace,first){
    const path=[];
    for(let id=first;id!==undefined;id=trace.next.get(id)?.to)path.push(id);
    return path;
}
function sqlOptions(select,items,selected){
    select.replaceChildren();
    items.forEach(([value,label])=>{
        const opt=make('option',label);opt.value=String(value);select.append(opt);
    });
    select.value=String(selected);
}
function entryLabel(id){
    const n=node(id);
    return n[2]>=0?node(n[2])[1]+'.'+displayName(id):displayName(id);
}
function sqlTables(statement){
    if(statement===undefined)return [];
    return [...new Set(adjacency(statement,false).map(i=>state.data.edges[i][1]).filter(id=>node(id)[0]==='table'))];
}
function setupSqlView(file,preferred=[],changeIndex=null,options={}){
    const ids=state.byFile.get(file)||[],root=ids.find(i=>node(i)[0]==='sql');
    if(root===undefined)return false;
    const chosen=preferred.filter(id=>node(id)?.[3]===file);
    const touched=chosen.filter(id=>node(id)[0]==='statement');
    const statements=changeIndex!==null && touched.length?touched:ids.filter(id=>node(id)[0]==='statement');
    const table=options.table??chosen.find(id=>node(id)[0]==='table');
    let statement=statements.includes(options.statement)?options.statement:touched[0];
    if(table!==undefined && !sqlTables(statement).includes(table)){
        statement=statements.find(id=>sqlTables(id).includes(table));
    }else statement??=statements[0];
    const active=options.active??(changeIndex===null?chosen[0]:undefined)??statement??root;
    const runSites=new Set(adjacency(root,true).map(e=>state.data.edges[e]).filter(e=>e[2]==='执行脚本内容').map(e=>e[3]+'/'+e[4]));
    state.sqlView={root,statements,changeIndex,execution:traceUp(root),runSites};
    state.fileGraph=null;$('routes').hidden=true;
    selectSqlStatement(statement,{...options,table,active});return true;
}
function selectSqlStatement(id,options={}){
    const ctx=state.sqlView;ctx.statement=id;
    const select=$('sqlStatement');
    sqlOptions(select,ctx.statements.map(i=>[i,displayName(i)+' · L'+node(i)[4]]),id);
    select.hidden=!ctx.statements.length;
    const tables=sqlTables(id),preferred=options.table??ctx.table;
    const table=tables.includes(preferred)?preferred:tables[0];
    sqlOptions($('sqlTable'),tables.map(i=>[i,displayName(i)]),table);
    $('sqlTable').hidden=tables.length<2;
    selectSqlTable(table,{...options,active:options.active??id??ctx.root});
}
function selectSqlTable(id,options={}){
    const ctx=state.sqlView;ctx.table=id;ctx.trace=id===undefined?null:tableCallers(id);
    $('sqlTable').value=String(id??'');
    const roots=ctx.trace?.roots.slice()||[];
    const simple=id===undefined?'':displayName(id).split('.').pop().replaceAll('_','');
    const rank=i=>{
        const n=node(i);
        const own=n[2]>=0?node(n[2])[1].toLowerCase():'';
        return (own.startsWith(simple+'controller')?8:0)+(n[7]==='GetMapping'?4:0)+(/query|list/i.test(n[1])?2:0);
    };
    roots.sort((a,b)=>rank(b)-rank(a)||entryLabel(a).localeCompare(entryLabel(b)));
    ctx.roots=roots;
    // Preserve a partially indexed path if no recognized entry is available.
    const entries=roots.length?roots:(ctx.trace?.ends.filter(i=>i!==id)||[]);
    ctx.entries=entries;
    const preferred=options.entry??ctx.entry;
    const entry=entries.includes(preferred)?preferred:entries[0];
    sqlOptions($('sqlEntry'),entries.map(i=>[i,(roots.length?'业务入口 · ':'上游边界 · ')+entryLabel(i)]),entry);
    $('sqlEntry').hidden=!entries.length;$('sqlAll').hidden=!ctx.trace;
    $('sqlDiff').hidden=ctx.changeIndex===null;
    drawSqlPath(entry,options.all??false,{...options,active:options.active??id??ctx.statement??ctx.root});
}
function drawSqlPath(entry,all=false,{active=state.active,updateInspector=true}={}){
    const ctx=state.sqlView;state.points.clear();
    if(updateInspector)state.edge=null;
    ctx.entry=ctx.entries.includes(entry)?entry:ctx.entries[0];ctx.all=all;
    $('sqlEntry').value=String(ctx.entry??'');
    const {execution,statement,root,table,trace}=ctx;
    const ci=execution.roots.find(i=>node(i)[7]==='CI 入口')??execution.roots[0]??execution.ends[0]??root;
    const script=routeIds(execution,ci);
    if(statement!==undefined)script.push(statement);
    const business=trace && ctx.entry!==undefined?routeIds(trace,ctx.entry):table!==undefined?[table]:[];
    function column(path,x){
        path.forEach((id,j)=>place(id,x,j*78));
    }
    column(script,business.length?-145:0);
    column(business,145);
    // The loader sends this file's contents into Engine.sql at the recorded callsite.
    for(const caller of script){
        for(const ei of adjacency(caller,false)){
            const e=state.data.edges[ei];
            if(e[2]==='传入 SQL' && ctx.runSites.has(e[3]+'/'+e[4])){
                const p=state.points.get(caller);const lane=p.x-145;
                place(e[1],lane,p.y+60);
                for(const step of adjacency(e[1],false)){
                    const send=state.data.edges[step];if(send[2]!=='传递执行命令')continue;
                    place(send[1],lane,p.y+138);
                    for(const tail of adjacency(send[1],false)){
                        const client=state.data.edges[tail];
                        if(client[2]==='客户端标准输入')place(client[1],lane,p.y+216);
                    }
                }
            }
        }
    }
    if(all && trace){
        for(const [j,id] of [...trace.queue,...execution.queue].entries())place(id,Math.cos(j*2.4)*Math.sqrt(j)*90,Math.sin(j*2.4)*Math.sqrt(j)*90);
    }
    state.active=state.points.has(active)?active:statement??root;
    if(all && trace)relax();
    if(updateInspector){
        changeId=ctx.changeIndex;fileId=null;pane='source';relationInfo=null;focusLine=null;
        // A table's source range is its first statement in this file.
        if(state.active===table && statement!==undefined){
            const edge=adjacency(statement,false).map(i=>state.data.edges[i]).find(e=>e[1]===table);
            if(edge && edge[4]>=node(table)[4] && edge[4]<=node(table)[5])focusLine=edge[4];
        }
        inspect();
    }
    fitGraph();
    const text=ctx.roots.length?ctx.roots.length+' 个可达业务入口':(ctx.table===undefined?'未解析到表':'当前表未追到业务入口');
    $('fileCaption').textContent=(graphSide==='before'?'修改前':'修改后')+' · '+text+' · 蓝色虚线表示同表读写';
}
$('sqlStatement').onchange=ev=>selectSqlStatement(Number(ev.target.value));
$('sqlTable').onchange=ev=>selectSqlTable(Number(ev.target.value));
$('sqlEntry').onchange=ev=>drawSqlPath(Number(ev.target.value));
$('sqlAll').onclick=()=>drawSqlPath(state.sqlView.entry,true);
$('sqlDiff').onclick=()=>openChange(state.sqlView.changeIndex,graphSide);
