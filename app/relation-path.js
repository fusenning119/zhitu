'use strict';

// traceUp returns the nearest successor for each reachable caller. Following
// those pointers keeps call sites and parallel edges from different paths apart.
function renderRelationPaths(box,id) {
    if (!Number.isInteger(id) || id<0 || !node(id)) return;
    const group=make('section',null,'rp-picker');
    group.setAttribute('aria-label','上游入口路径');
    const button=action('追到入口',toggle,'rp-trace');
    button.type='button';
    button.dataset.sourceTrace=String(id);
    button.setAttribute('aria-expanded','false');
    const panel=make('div',null,'rp-candidates');
    panel.hidden=true;
    group.append(button,panel);
    box.append(group);
    const visit=sourceVisits[sourceCursor];
    let trace;
    if(visit?.pickerOpen)toggle();
    function toggle() {
        panel.hidden=!panel.hidden;
        button.setAttribute('aria-expanded',String(!panel.hidden));
        if(visit)visit.pickerOpen=!panel.hidden;
        if (panel.hidden || trace) return;
        trace=traceUp(id);
        if (trace.roots.length) choices('已识别入口',trace.roots);
        else hint(panel,'当前索引范围内没有连到已识别的入口。');
        if (trace.ends.length) choices('已知上游边界',trace.ends);
        else if (!trace.roots.length) {
            hint(panel,'上游关系形成环，可从已连通的节点查看路径。');
            choices('可达上游节点',trace.queue.length===1?[id]:trace.queue.filter(candidate=>candidate!==id));
        }
    }
    function choices(title,ids) {
        if (!ids.length) return;
        const list=make('div',null,'rp-results');
        list.append(make('h4',title+' · '+ids.length));
        paged(list,ids,start=>{
            const n=node(start);
            const name=entryLabel(start);
            const b=action('',()=>{
                const ids=routeIds(trace,start);
                const edges=ids.slice(0,-1).map(id=>trace.next.get(id).edge);
                openSourcePath({ids,edges});
            },'rp-root');
            b.type='button';
            b.dataset.sourceRoot=String(start);
            b.title=fullName(start);
            b.append(make('strong',name),make('small',
                (n[7]?n[7]+' · ':'')+state.data.files[n[3]]+' · L'+n[4]));
            list.append(b);
        },20);
        panel.append(list);
    }
}

function renderSourcePath(host,model,active,onNode,onClose) {
    const ids=model.ids,edges=model.edges;
    const previous=host.scrollTop;
    const focused=host.contains?.(document.activeElement)?document.activeElement?.dataset?.pathNode:undefined;
    const view=make('section',null,'rp-view');
    view.setAttribute('aria-label','选中的上游路径');
    const heading=make('div',null,'rp-heading');
    const first=node(ids[0]);
    heading.append(make('h2',first?.[7]?'入口路径':'上游路径'));
    const close=action('返回',onClose,'rp-close');
    close.type='button';
    close.dataset.closePath='';
    close.setAttribute('aria-label','返回原视图');
    heading.append(close);view.append(heading);
    const path=make('ol',null,'rp-path');
    let refocus=null;
    for (let i=0;i<ids.length;i++) {
        const id=ids[i],n=node(id),last=i===ids.length-1;
        const row=make('li',null,'rp-row');
        const b=action('',()=>onNode(id),'rp-node');
        b.type='button';
        b.dataset.pathNode=String(id);
        b.setAttribute('aria-pressed',String(id===active));
        if (focused===String(id)) refocus=b;
        const changed=isChanged(id);
        b.classList.toggle('rp-changed',changed);
        const roles=[];
        if (!i) roles.push(n[7]?'入口 · '+n[7]:'上游起点');
        if (last) roles.push('追踪目标');
        if (changed) roles.push('有改动');
        if (roles.length) b.append(make('small',roles.join(' · '),'rp-role'));
        b.append(make('strong',entryLabel(id)),make('span',
            state.data.files[n[3]].split('/').pop()+' · L'+n[4]+'–'+n[5],'rp-file'));
        b.title=fullName(id)+'\n'+state.data.files[n[3]];
        row.append(b);
        if (!last) {
            const e=state.data.edges[edges[i]];
            if (e && e[0]===id && e[1]===ids[i+1]) {
                const wire=make('div',null,'rp-wire');
                wire.dataset.pathEdge=String(edges[i]);
                wire.classList.toggle('rp-candidate',/候选|同表|注册回调|方法引用/.test(e[2]));
                wire.classList.toggle('rp-to-change',isChanged(e[1]));
                const where=state.data.files[e[3]];
                const detail=make('details',null,'rp-edge');
                const summary=make('summary',e[2]+' · L'+e[4]);
                detail.append(summary,make('span',where+' · L'+e[4]));
                if (e[5]) detail.append(make('span','接收者 '+e[5]));
                if (e[6]) detail.append(make('span',e[6]));
                if (e[7]) detail.append(make('span','返回类型 '+e[7]));
                wire.append(detail);row.append(wire);
            }
        }
        path.append(row);
    }
    view.append(path);host.replaceChildren(view);
    host.scrollTop=previous;
    refocus?.focus({preventScroll:true});
}
