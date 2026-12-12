'use strict';

function changeSceneMark(record){
    if(!record.changed)return '';
    return record.lineChanged?'此行有改动':'节点有改动';
}

// Membership in a change set and a source-index route are two distinct diagrams.
function renderChangeScene(host,model,onAction){
    function el(tag,cls,text){
        const item=document.createElement(tag);
        if(cls)item.className=cls;
        if(text!==undefined && text!==null)item.textContent=text;
        return item;
    }
    const view=el('div','change-scene-view');
    const previous=host.contains?.(document.activeElement)?document.activeElement.dataset?.sceneControl:null;
    const scroll=host.scrollTop;
    const file=model.files.find(f=>f.index===model.fileIndex);
    const symbol=model.symbols.find(s=>s.id===model.symbolId);
    const section=model.sections.find(s=>s.key===model.sectionKey);
    const kindNames={method:'方法',type:'类型',field:'字段',lambda:'回调',sql:'SQL 文件',table:'数据库表',xml:'Mapper XML',statement:'SQL 语句',runner:'脚本'};
    const statuses={M:'修改',A:'新增',D:'删除',R:'重命名',C:'复制',T:'类型变更'};
    const controls=new Map();
    function button(kind,value,text,cls){
        const b=el('button',cls,text);
        b.type='button';
        const key=kind+'/'+String(value);
        b.dataset.sceneControl=key;
        controls.set(key,b);
        b.onclick=()=>onAction(kind,value);
        return b;
    }
    function selectable(kind,value,title,caption,selected){
        const b=button(kind,value,null,'cs-node');
        b.append(el('strong','',title));
        if(caption)b.append(el('small','',caption));
        b.setAttribute('aria-pressed',String(selected));
        return b;
    }
    const oldToggles=new Map();
    if(host.dataset.changeGroup===model.groupKey){
        for(const group of host.querySelectorAll?.('details[data-fold]')||[])oldToggles.set(group.dataset.fold,group.open);
    }
    host.dataset.changeGroup=model.groupKey;
    function fold(key,title,initial){
        const group=el('details','cs-fold');
        group.dataset.fold=key;
        group.open=oldToggles.get(key)??initial;
        group.append(el('summary','',title));
        return group;
    }
    let browse=view, journeyDiagram=null;
    function branch(caption,options,selected,render){
        if(!options.length)return;
        const group=el('section','cs-branch');
        group.setAttribute('aria-label',caption);
        group.append(el('span','cs-link-label',caption));
        const displayed=el('div','cs-siblings');
        group.append(displayed);
        // Keep the current selection visible even in a large group.
        const visible=options.slice(0,6);
        if(selected && !visible.includes(selected))visible[visible.length-1]=selected;
        const hidden=options.filter(item=>!visible.includes(item));
        for(const item of visible)displayed.append(render(item));
        if(hidden.length){
            const more=fold(caption,'展开其余 '+hidden.length+' 项',false);
            more.className='cs-more';
            const rest=el('div','cs-siblings');
            for(const item of hidden)rest.append(render(item));
            more.append(rest);group.append(more);
        }
        browse.append(group);
    }
    if(!model.flowIds){
        const head=el('div','cs-head');
        head.append(el('h2','',model.title||'变更场景'));
        if(model.summary)head.append(el('p','',model.summary));
        if(model.journey?.nodes?.length || model.route?.steps?.length){
            const legend=el('p','cs-change-legend');
            legend.append(el('span','cs-legend-mark','有改动的节点'),el('span','cs-legend-link','黄线指向有改动的节点'));
            head.append(legend);
        }
        view.append(head);
        if(model.journey?.nodes?.length){
            const overview=fold('overview','变更逻辑图',true);
            const drawing=el('div','scenario-overview cs-journey-overview');
            drawing.append(changeJourneyGraph(model.journey,model,button));
            journeyDiagram=scenarioDiagram(host,model.journey,drawing,null,el);
            overview.append(journeyDiagram.chart);
            view.append(overview);
        }
    }else if(!model.flow){
        const side=model.side==='before'?'修改前':'修改后';
        const message=model.flowIds[model.side]===null?side+'没有此业务流程。':side+'未收录此流程的导读。';
        view.append(el('p','cs-boundary',message));
    }
    if(model.flowIds || model.journey?.nodes?.length){
        browse=fold('browse','浏览分组、文件与改动节点',false);
        view.append(browse);
    }
    branch('变更分组',model.sections,section,s=>
        selectable('section',s.key,s.title,s.count==null?'':s.count+' 个文件',s===section));
    if(section || model.files.length)branch('组内文件',model.files,file,f=>{
        const b=selectable('file',f.index,f.name,statuses[f.status]||f.status,f===file);
        b.title=f.path||f.name;
        return b;
    });
    if(file){
        const actions=el('div','cs-actions');
        actions.append(el('small','',model.side==='before'?'修改前':'修改后'),
            button('diff',file.index,'查看文件 diff','chip'));
        if(model.otherSide){
            const side=model.side==='before'?'after':'before';
            actions.append(button('side',side,side==='after'?'看修改后':'看修改前','chip'));
        }
        browse.append(actions);
    }
    branch('文件中的改动节点',model.symbols,symbol,s=>{
        const info=[kindNames[s.kind]||s.kind,Array.isArray(s.range)?'L'+s.range.join('–'):s.range].filter(Boolean).join(' · ');
        return selectable('symbol',s.id,s.label,info,s===symbol);
    });
    const route=model.route;
    if(route?.steps?.length){
        const flow=el('section','cs-flow');
        flow.append(el('h3','',route.root===false?'已定位的上游路径':'源码关系路径'));
        if(route.root===false)flow.append(el('p','cs-boundary','此路径起点是当前索引可追溯的上游边界。'));
        if(route.choices?.length>1){
            const choice=el('select','cs-route-choice');
            choice.setAttribute('aria-label','选择源码路径起点');
            for(const r of route.choices){
                const option=el('option','',r.label);
                option.value=String(r.index);
                choice.append(option);
            }
            choice.value=String(route.choiceIndex);
            choice.onchange=()=>onAction('route',Number(choice.value));
            flow.append(choice);
        }
        const list=el('ol','cs-trace');
        const steps=route.steps;
        const active=route.index;
        function tracePart(from,to){
            for(let i=from;i<to;i++){
                const s=steps[i], li=el('li','cs-hop');
                const mark=changeSceneMark(s);
                const b=button('step',i,null,'cs-step'+(mark?' cs-changed':''));
                b.setAttribute('aria-current',i===active?'step':'false');
                b.append(el('b','',s.label||s.title));
                const info=[mark,kindNames[s.kind]||s.kind,
                    Number.isInteger(s.line)?'L'+s.line:''].filter(Boolean);
                if(info.length)b.append(el('small','',info.join(' · ')));
                if(s.note)b.title=s.note;
                if(s.id==null || s.id<0){b.disabled=true;b.append(el('small','','当前快照未定位源码'))}
                li.append(b);
                if(i<steps.length-1){
                    const m=s.edgeKind || s.note?.match(/^([^→]+?)\s*→/)?.[1]?.trim();
                    const shared=(m||s.note||'').includes('同表')||s.note?.includes('同一张表');
                    const changed=!!changeSceneMark(steps[i+1]);
                    const edge=el('div','cs-edge'+(shared?' cs-association':'')+(changed?' cs-into-change':''),shared?(m||'同表关联'):(m||''));
                    if(m||shared)edge.setAttribute('aria-label',m||'同表关联');
                    li.append(edge);
                }
                list.append(li);
            }
        }
        tracePart(0,steps.length);
        flow.append(list);
        const selected=steps[active];
        if(selected?.note)flow.append(el('p','cs-step-note',selected.note));
        const graphId=selected?.id??model.symbolId;
        if(graphId!=null && graphId>=0)flow.append(button('graph',graphId,'展开完整枝图','chip'));
        view.append(flow);
    }else if(file){
        const message=model.symbols.length
            ?(symbol?'当前索引没有可展示的入口路径。':'选择改动节点查看源码路径。')
            :'当前版本未定位到改动符号，可打开文件 diff 查看变更。';
        view.append(el('p','cs-boundary',message));
    }else if(!model.sections.length)view.append(el('p','cs-boundary','当前比较没有变更文件。'));
    if(model.flow){
        renderScenarioCanvas(host,model.flow,model.flowStage,model.selected,
            key=>onAction('flowStage',key),(key,index)=>onAction('flowStop',{key,index}));
        host.append(view);
    }else {
        if(!journeyDiagram)clearScenarioCanvas(host);
        host.replaceChildren(view);
        journeyDiagram?.mount();
    }
    host.scrollTop=scroll;
    if(previous)controls.get(previous)?.focus?.({preventScroll:true});
}

// A journey draws only the semantic edges supplied by its model. Call-chain rows below
// use the route from the index. Keeping both surfaces independent avoids splicing
// configuration publication and a later request into a fictitious synchronous call.
function changeJourneyGraph(journey,model,button){
    const ns='http://www.w3.org/2000/svg';
    function svg(tag,attrs,parent){
        const element=document.createElementNS(ns,tag);
        for(const [key,value] of Object.entries(attrs))element.setAttribute(key,String(value));
        if(parent)parent.append(element);
        return element;
    }
    const nodes=new Map(journey.nodes.map(n=>[n.key,n]));
    const edges=(journey.edges||[]).filter(e=>nodes.has(e.from)&&nodes.has(e.to));
    const depth=new Map(),unplaced=new Set(nodes.keys());
    while(unplaced.size){
        let ready=[...unplaced].filter(key=>edges.every(e=>e.to!==key||!unplaced.has(e.from)));
        // A feedback edge forms a cycle. Use the model's order to choose a starting point.
        if(!ready.length)ready=[[...unplaced][0]];
        for(const key of ready){
            const parents=edges.filter(e=>e.to===key&&depth.has(e.from));
            depth.set(key,Math.max(0,...parents.map(e=>depth.get(e.from)+1)));
            unplaced.delete(key);
        }
    }
    const levels=new Map();
    for(const n of nodes.values()){
        const level=depth.get(n.key);
        if(!levels.has(level))levels.set(level,[]);
        levels.get(level).push(n);
    }
    const positions=new Map();
    let row=0,cols=1;
    for(const level of [...levels.keys()].sort((a,b)=>a-b)){
        const layer=levels.get(level);
        for(let start=0;start<layer.length;start+=2){
            const slice=layer.slice(start,start+2);
            cols=Math.max(cols,slice.length);
            slice.forEach((n,i)=>positions.set(n.key,{fraction:(i+.5)/slice.length,row}));
            row++;
        }
    }
    const width=cols===1?334:470,cardWidth=cols===1?208:190,cardHeight=58,gap=61,top=12;
    const height=top*2+cardHeight*row+gap*(row-1);
    const chart=svg('svg',{class:'cs-journey',viewBox:'0 0 '+width+' '+height,'aria-label':'变更逻辑图',role:'group'});
    function point(key){const pos=positions.get(key);return {x:width*pos.fraction,y:top+(cardHeight+gap)*pos.row}}
    const boxes = new Map();
    for (const [key,pos] of positions) {
        const {x,y} = point(key);
        boxes.set(key,{row:pos.row,left:x-cardWidth/2,right:x+cardWidth/2,top:y,bottom:y+cardHeight});
    }
    const routes = scenarioEdgeRoutes(boxes,edges,width,height);
    const labelBoxes = [...boxes.values()];
    for (const [index,edge] of edges.entries()) {
        const changed = !!changeSceneMark(nodes.get(edge.to));
        const group = svg('g',{class:'cs-journey-edge'+(changed?' cs-into-change':'')},chart);
        const description = nodes.get(edge.from).title+' → '+nodes.get(edge.to).title+
            (edge.label?' · '+edge.label:'');
        const anchor = edge.label && scenarioEdgeLabel(edge.label,routes[index],routes,labelBoxes,width,height);
        scenarioDrawEdge(group,routes[index],description,anchor);
    }
    for(const n of nodes.values()){
        const {x,y}=point(n.key);
        const frame=svg('foreignObject',{x:x-cardWidth/2,y,width:cardWidth,height:cardHeight},chart);
        const mark=changeSceneMark(n);
        const b=button('landmark',n.key,n.title,'cs-landmark'+(mark?' cs-changed':''));
        const changeNote=mark || (n.symbolChanged?'所属符号有改动，此锚点无直接变更':'');
        b.title=[n.note||n.title,changeNote].filter(Boolean).join(' · ');
        if(mark)b.setAttribute('aria-label',n.title+' · '+mark);
        b.setAttribute('aria-pressed',String(model.landmarkKey===n.key));
        frame.append(b);
    }
    return chart;
}
