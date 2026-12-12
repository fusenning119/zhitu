'use strict';
const $=id=>document.getElementById(id);
const svgNS='http://www.w3.org/2000/svg';
function svg(tag,attrs,parent) {
    const el=document.createElementNS(svgNS,tag);
    for(const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
    parent.append(el);return el;
}
const state={data:null,active:-1,points:new Map(),parents:new Map(),children:new Map(),
    camera:{x:0,y:0,z:1},history:[],tests:false,edge:null,drag:null};
// A file is a view-only grouping node. Membership never enters the call index.
const FILE_HUB=-2;
const node=i=>i===FILE_HUB?state.fileGraph?.node:state.data.nodes[i];
const isTest=i=>state.data.files[node(i)[3]].match(/(^|\/)src\/test\//) || node(i)[7]==='测试';
function allowed(i){return state.tests || !isTest(i) || i===state.active}
function adjacency(i,up) {return (up?state.parents:state.children).get(i)||[]}
function indexGraph(data) {
    state.sqlView=null;state.data=data;state.parents=new Map();state.children=new Map();state.members=new Map();
    state.byFile=new Map();state.entryIds=[];state.symbolIds=[];state.lines=new Map();
    for(let id=0;id<data.nodes.length;id++) {
        const n=node(id);
        if(n[2]>=0){if(!state.members.has(n[2]))state.members.set(n[2],[]);state.members.get(n[2]).push(id)}
        if(!state.byFile.has(n[3]))state.byFile.set(n[3],[]);
        state.byFile.get(n[3]).push(id);
        if(n[7])state.entryIds.push(id);
        if(n[0]!=='var')state.symbolIds.push(id);
    }
    data.edges.forEach((e,id)=>{
        if(!state.children.has(e[0]))state.children.set(e[0],[]);
        if(!state.parents.has(e[1]))state.parents.set(e[1],[]);
        state.children.get(e[0]).push(id);state.parents.get(e[1]).push(id);
    });
}
function displayName(i) {
    const n=node(i);
    return n[1]==='<init>' && n[2]>=0?node(n[2])[1]+'()':n[1];
}
function fullName(i){const n=node(i);return n[0]==='lambda'?state.data.files[n[3]].split('/').pop()+' · λ L'+n[4]:n[6]||n[1]}
function color(i){
    const n=node(i);if(n[7])return '#208062';
    if(['xml','sql','file','statement','table'].includes(n[0]))return '#3379ae';
    if(n[0]==='lambda')return '#aa5389';return '#8155ae';
}
function place(id,x=0,y=0){
    if(!state.points.has(id))state.points.set(id,{x,y});
}
function resetGraph(id){
    state.sqlView=null;
    if(['sql','statement','table'].includes(node(id)[0]) &&
        setupSqlView(node(id)[3],[id],null,{active:id,updateInspector:false}))return;
    state.points.clear();state.fileGraph=null;place(id);
    expand(id,false,false);expand(id,true,false);
    if(node(id)[7])for(const child of [...state.points.keys()])if(node(child)[0]==='lambda')expand(child,false,false);
    relax();fitGraph();
}
function expand(id,up,paint=true){
    const p=state.points.get(id)||{x:0,y:0};place(id,p.x,p.y);
    const others=[...new Set(adjacency(id,up).map(e=>state.data.edges[e][up?0:1]).filter(allowed))];
    others.forEach((k,j)=>{
        const a=2*Math.PI*j/Math.max(others.length,5)+(up?Math.PI:0.3);
        place(k,p.x+(up?-110:110)+100*Math.cos(a),p.y+120*Math.sin(a));
    });
    if(paint){relax();fitGraph();notice(others.length?'已展开 '+others.length+' 个相邻节点':'当前索引未发现更多'+(up?'上游':'下游'))}
}
function drawnEdges(){
    const rows=[];
    for(const id of state.points.keys())for(const e of adjacency(id,false)){
        const row=state.data.edges[e];
        if(state.sqlView && row[2]==='传入 SQL' && !state.sqlView.runSites.has(row[3]+'/'+row[4]))continue;
        if(state.points.has(row[1]))rows.push(e);
    }
    return rows;
}
// A deterministic force layout. Newly expanded neighbours settle around the current constellation.
function relax(){
    const ps=[...state.points.entries()],edges=drawnEdges(),n=ps.length;
    if(n>240){
        // Concentric rings encode shortest graph distance from the selected node.
        const center=state.points.has(state.active)?state.active:ps[0][0],depth=new Map([[center,0]]),queue=[center],rings=[];
        for(let j=0;j<queue.length;j++){
            const id=queue[j],d=depth.get(id);(rings[d]||=[]).push(id);
            for(const up of [true,false])for(const eid of adjacency(id,up)){
                const next=state.data.edges[eid][up?0:1];
                if(state.points.has(next)&&!depth.has(next)){depth.set(next,d+1);queue.push(next)}
            }
        }
        const rest=ps.map(([id])=>id).filter(id=>!depth.has(id));if(rest.length)rings.push(rest);
        let radius=0;rings.forEach((ring,d)=>{
            if(d)radius=Math.max(radius+145,ring.length*68/(2*Math.PI));
            ring.forEach((id,j)=>{const angle=j*2*Math.PI/ring.length+d*.31;
                state.points.set(id,{x:radius*Math.cos(angle),y:radius*Math.sin(angle)})});
        });return;
    }
    for(let step=0;step<68;step++){
        const shift=new Map(ps.map(([k])=>[k,{x:0,y:0}]));
        for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
            const [a,p]=ps[i],[b,q]=ps[j];let dx=q.x-p.x,dy=q.y-p.y;
            if(Math.abs(dx)+Math.abs(dy)<0.1){dx=Math.cos(i+j);dy=Math.sin(i+j)}
            const d=Math.max(1,Math.hypot(dx,dy)),f=Math.min(10,2200/(d*d));
            shift.get(a).x-=dx/d*f;shift.get(b).x+=dx/d*f;shift.get(a).y-=dy/d*f;shift.get(b).y+=dy/d*f;
        }
        for(const edge of edges){
            const [a,b]=state.data.edges[edge];if(a===b)continue;
            const p=state.points.get(a),q=state.points.get(b),dx=q.x-p.x,dy=q.y-p.y,d=Math.max(1,Math.hypot(dx,dy)),f=(d-148)*0.032;
            shift.get(a).x+=dx/d*f;shift.get(b).x-=dx/d*f;shift.get(a).y+=dy/d*f;shift.get(b).y-=dy/d*f;
        }
        for(const [id,p] of ps){p.x+=shift.get(id).x;p.y+=shift.get(id).y}
    }
}
function fitGraph(){
    const ps=[...state.points.values()];if(!ps.length)return;
    const xs=ps.map(p=>p.x),ys=ps.map(p=>p.y),w=$('graph').clientWidth,h=$('graph').clientHeight;
    const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
    const sql=!!state.sqlView;
    const z=Math.min(1.4,Math.max(.035,(w-34)/(maxX-minX+152)),Math.max(.035,(h-(sql?230:152))/(maxY-minY+66)));
    state.camera={z,x:w/2-z*(maxX+minX)/2,y:h/2+(sql?52:12)-z*(maxY+minY)/2};drawGraph();
}
function transform(){const c=state.camera;$('world').setAttribute('transform','translate('+c.x+' '+c.y+') scale('+c.z+')')}
function drawGraph(){
    const world=$('world');world.replaceChildren();transform();const edges=drawnEdges(),seen=new Map();
    const fg=state.points.has(FILE_HUB)?state.fileGraph:null;
    if(fg){
        const hub=state.points.get(FILE_HUB);
        for(const id of fg.seeds){
            const p=state.points.get(id);
            if(p)svg('line',{x1:hub.x,y1:hub.y,x2:p.x,y2:p.y,stroke:'#8a7557','stroke-dasharray':'2 5'},world);
        }
    }
    for(const eid of edges){
        const e=state.data.edges[eid],[a,b,kind]=e,p=state.points.get(a),q=state.points.get(b);
        const key=Math.min(a,b)+'/'+Math.max(a,b),j=seen.get(key)||0;seen.set(key,j+1);
        const dx=q.x-p.x,dy=q.y-p.y,dist=Math.hypot(dx,dy)||1,ux=dx/dist,uy=dy/dist;
        const bend=(j%2?1:-1)*Math.ceil(j/2)*19;
        const mx=(p.x+q.x)/2-uy*bend,my=(p.y+q.y)/2+ux*bend;
        const path=a===b?'M '+(p.x-4)+' '+(p.y-8)+' c -44 -51 46 -54 9 0':
            'M '+(p.x+ux*10)+' '+(p.y+uy*10)+' Q '+mx+' '+my+' '+(q.x-ux*13)+' '+(q.y-uy*13);
        const g=svg('g',{class:'edge'},world);
        svg('path',{d:path,fill:'none',stroke:state.edge===eid?'#673797':kind.startsWith('Mapper 同表')?'#3379ae':'#8a8097','stroke-width':state.edge===eid?2:1.4,'marker-end':'url(#arrow)','stroke-dasharray':(kind.startsWith('Mapper 同表')||['实现候选','注册回调','方法引用'].includes(kind))?'5 4':'none'},g);
        svg('path',{d:path,fill:'none',stroke:'transparent','stroke-width':13},g);
        svg('title',{},g).textContent=kind+' · '+(e[6]||e[5]||'L'+e[4]);
        if((state.edge===eid || edges.length<10 || (state.sqlView && kind.startsWith('Mapper 同表'))) && a!==b)svg('text',{x:mx,y:my-5,class:'edge-label','text-anchor':'middle'},g).textContent=(kind.startsWith('Mapper 同表')?kind:(e[6]?e[6].split(' · ')[0]:kind)).slice(0,20);
        g.onclick=()=>showEdge(eid);
    }
    for(const [id,p] of state.points){
        const g=svg('g',{class:'node','data-node':id,transform:'translate('+p.x+' '+p.y+')',tabindex:0,role:'button','aria-label':fullName(id)},world);
        const active=id===state.active,col=color(id);
        if(active){svg('circle',{r:19,fill:col,opacity:.12},g);svg('circle',{r:14,stroke:col,fill:'none','stroke-opacity':.65},g)}
        if(id===FILE_HUB)svg('rect',{x:-8,y:-8,width:16,height:16,rx:3,fill:'#bf8536',transform:'rotate(45)'},g);
        else svg('circle',{r:active?8:6.8,fill:col},g);
        if(id===FILE_HUB || isChanged(id))svg('circle',{cx:7,cy:-6,r:3,fill:'#ad670c'},g);
        svg('text',{y:25,'text-anchor':'middle'},g).textContent=displayName(id);
        const n=node(id);
        if(n[2]>=0 && ['method','lambda','field'].includes(n[0])){
            const label=svg('text',{y:39,'text-anchor':'middle',class:'owner-label'},g);
            label.textContent=node(n[2])[1];
        }
        svg('title',{},g).textContent=fullName(id);
        g.onkeydown=ev=>{if(ev.key==='Enter')selectNode(id,false,true,null,'relations')};
    }
    $('graphCount').textContent=state.points.size+' 节点 · '+edges.length+' 条关系';
    const caption=$('fileCaption');
    $('sqlTools').hidden=!state.sqlView;caption.hidden=!fg&&!state.sqlView;
    if(fg)caption.textContent=fg.caption;
}
function traceUp(id,includeEdge=null){
    const next=new Map([[id,null]]),queue=[id],roots=[],ends=[];
    for(let i=0;i<queue.length;i++){
        const at=queue[i];if(node(at)[7])roots.push(at);
        const incoming=adjacency(at,true).filter(e=>allowed(state.data.edges[e][0]) && (!includeEdge||includeEdge(state.data.edges[e],at)));
        if(!incoming.length){if(!node(at)[7])ends.push(at);continue}
        for(const edge of incoming){
            const parent=state.data.edges[edge][0];if(next.has(parent))continue;
            next.set(parent,{edge,to:at});queue.push(parent);
        }
    }
    return {id,next,roots,ends,queue};
}
function drawRoute(start,trace){
    state.points.clear();let id=start,step=0;
    for(;;){place(id,step++*145,Math.sin(step)*44);const hop=trace.next.get(id);if(!hop)break;id=hop.to}
    $('routes').hidden=true;fitGraph();
}
// A secondary click opens a native context-menu gesture on macOS. Track the
// physical mouse press through release independently of pointer capture.
function bindDiagramPan(surface,onDelta,canStart) {
    const doc = surface.ownerDocument;
    const win = doc.defaultView;
    let drag = null;
    let dragEnd = null;
    function finish() {
        if (!drag) return;
        drag = null;
        delete surface.dataset.dragging;
        win.removeEventListener('mousemove',move,true);
        win.removeEventListener('mouseup',up,true);
        win.removeEventListener('blur',finish);
        win.removeEventListener('mouseover',reenter,true);
        win.removeEventListener('dragstart',preventNativeDrag,true);
        doc.removeEventListener('visibilitychange',visibility);
    }
    function move(event) {
        if (surface.isConnected === false) return finish();
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx,dy) < 3) return;
        drag.moved = true;
        drag.x = event.clientX;
        drag.y = event.clientY;
        if (dx || dy) onDelta(dx,dy);
    }
    function up(event) {
        if (event.button !== drag.button) {
            if (!event.buttons) finish();
            return;
        }
        // Some devices only report the final few pixels on mouseup.
        move(event);
        if (!drag) return;
        if (drag.moved) dragEnd = event.target;
        finish();
    }
    function reenter(event) {
        // If the mouse was released outside the window, stop on returning.
        if (event.relatedTarget === null && event.buttons === 0) finish();
    }
    function visibility() { if (doc.hidden) finish(); }
    function preventNativeDrag(event) { event.preventDefault(); }
    function down(event) {
        dragEnd = null;
        if ((event.button !== 0 && event.button !== 2) || !canStart(event.target)) return;
        if (event.button === 0 && !event.ctrlKey && (event.shiftKey || event.altKey || event.metaKey)) return;
        event.preventDefault();
        if (drag) finish();
        drag = {x:event.clientX,y:event.clientY,button:event.button,moved:false};
        surface.dataset.dragging = 'true';
        win.addEventListener('mousemove',move,true);
        win.addEventListener('mouseup',up,true);
        win.addEventListener('blur',finish);
        win.addEventListener('mouseover',reenter,true);
        win.addEventListener('dragstart',preventNativeDrag,true);
        doc.addEventListener('visibilitychange',visibility);
    }
    function menu(event) {
        if (drag || ((event.button === 2 || event.ctrlKey) && (event.target === dragEnd || canStart(event.target)))) {
            event.preventDefault();
        }
    }
    function click(event) {
        // Ignore a trailing mouse click from a canvas drag released over a control.
        if (event.detail > 0 && event.target === dragEnd) {
            dragEnd = null;
            event.preventDefault();
            event.stopPropagation();
        }
    }
    surface.addEventListener('mousedown',down,true);
    surface.addEventListener('contextmenu',menu,true);
    surface.addEventListener('click',click,true);
    return () => {
        finish();
        surface.removeEventListener('mousedown',down,true);
        surface.removeEventListener('contextmenu',menu,true);
        surface.removeEventListener('click',click,true);
    };
}
const graph=$('graph');
bindDiagramPan(graph,(dx,dy)=>{
    state.camera.x+=dx;state.camera.y+=dy;transform();
},target=>!state.drag && !target.closest('[data-node]') && !target.closest('.edge'));
graph.addEventListener('pointerdown',ev=>{
    if(ev.target.closest('.edge'))return;
    const hit=ev.target.closest('[data-node]');
    // Mouse drags on the background belong to bindDiagramPan. Leave the original
    // node gestures and direct touch/pen manipulation on the pointer path.
    if(!hit && ev.pointerType==='mouse')return;
    state.drag={pointerId:ev.pointerId,id:hit?Number(hit.dataset.node):null,x:ev.clientX,y:ev.clientY,startX:ev.clientX,startY:ev.clientY,moved:false};
    graph.setPointerCapture(ev.pointerId);
});
graph.addEventListener('pointermove',ev=>{
    const d=state.drag;if(!d || d.pointerId!==ev.pointerId)return;
    if(!d.moved && Math.hypot(ev.clientX-d.startX,ev.clientY-d.startY)<3)return;
    d.moved=true;const dx=ev.clientX-d.x,dy=ev.clientY-d.y;d.x=ev.clientX;d.y=ev.clientY;
    if(d.id===null){state.camera.x+=dx;state.camera.y+=dy;transform()}
    else{const p=state.points.get(d.id);p.x+=dx/state.camera.z;p.y+=dy/state.camera.z;drawGraph()}
});
graph.addEventListener('pointerup',ev=>{
    const d=state.drag;if(!d || d.pointerId!==ev.pointerId)return;
    state.drag=null;
    if(!d.moved && d.id!==null)selectNode(d.id,false,true,null,'relations');
});
graph.addEventListener('pointercancel',ev=>{if(state.drag?.pointerId===ev.pointerId)state.drag=null});
graph.addEventListener('wheel',ev=>{
    ev.preventDefault();const r=graph.getBoundingClientRect(),x=ev.clientX-r.left,y=ev.clientY-r.top,c=state.camera;
    const z=Math.max(.025,Math.min(6,c.z*Math.exp(-ev.deltaY*.002))),factor=z/c.z;
    c.x=x-(x-c.x)*factor;c.y=y-(y-c.y)*factor;c.z=z;transform();
},{passive:false});
