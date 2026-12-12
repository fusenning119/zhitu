const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const code = readFileSync(join(__dirname,'../app/scenario-view.js'),'utf8');
const changeView = readFileSync(join(__dirname,'../app/change-scene-view.js'),'utf8');
const graph = readFileSync(join(__dirname,'../app/graph.js'),'utf8');
const panCode = graph.slice(graph.indexOf('function bindDiagramPan('), graph.indexOf("const graph=$('graph');"));
const clamp = (value,max) => Math.max(0,Math.min(max,value));

function fixture() {
    const width=600, naturalHeight=1000;
    const origin={left:73,top:52};
    let viewport,frame,overview,node,stageClicks=0;
    const changeActions=[];
    class EventTarget {
        constructor() { this.events=new Map(); }
        addEventListener(type,fn,options) {
            const entry={fn,capture:options===true || !!options?.capture};
            const handlers=this.events.get(type) || [];
            handlers.push(entry);
            this.events.set(type,handlers);
        }
        removeEventListener(type,fn,options) {
            const capture=options===true || !!options?.capture;
            this.events.set(type,(this.events.get(type)||[]).filter(entry=>entry.fn!==fn || entry.capture!==capture));
        }
        send(type,fields={}) {
            const event={type,target:this,clientX:0,clientY:0,button:0,buttons:0,ctrlKey:false,
                deltaMode:0,deltaY:0,detail:0,defaultPrevented:false,
                preventDefault(){this.defaultPrevented=true;},
                stopPropagation(){this.stopped=true;},
                stopImmediatePropagation(){this.stopped=this.immediate=true;},...fields};
            const ancestors=[];
            for(let parent=this.parentElement;parent;parent=parent.parentElement) ancestors.push(parent);
            const invoke=(target,capture)=>{
                event.currentTarget=target;
                for(const handler of [...(target.events.get(type)||[])]) {
                    if(handler.capture===capture) handler.fn.call(target,event);
                    if(event.immediate) break;
                }
                if(!capture && !event.immediate) target['on'+type]?.(event);
            };
            for(const el of [...ancestors].reverse()){
                invoke(el,true);
                if(event.stopped)return event;
            }
            invoke(this,true);
            if(!event.immediate)invoke(this,false);
            for(const el of ancestors){
                if(event.stopped)break;
                invoke(el,false);
            }
            return event;
        }
    }
    const window=new EventTarget(), document=new EventTarget();
    document.visibilityState='visible';
    document.hidden=false;
    document.defaultView=window;
    document.parentElement=window;
    class Element extends EventTarget {
        constructor(tag,cls='',text='') {
            super();
            this.ownerDocument=document;
            this.tag=tag; this.className=cls; this.textContent=text;
            this.children=[]; this.style={}; this.attrs={}; this.dataset={};
            this._left=0; this._top=0;
            const classes=new Set(cls.split(' '));
            this.classList={add:k=>classes.add(k),remove:k=>classes.delete(k),
                toggle:(k,on)=>on?classes.add(k):classes.delete(k),contains:k=>classes.has(k)};
        }
        append(...children) {
            for (const child of children) { child.parentElement=this; this.children.push(child); }
        }
        replaceChildren(...children) {
            for(const child of this.children)child.parentElement=null;
            this.children=[];
            this.append(...children);
        }
        contains(el) { return this===el || this.children.some(child=>child.contains(el)); }
        click() { this.send('click',{isTrusted:false,detail:0}); }
        setAttribute(k,v) { this.attrs[k]=String(v); }
        getAttribute(k) { return this.attrs[k]; }
        closest(selector) {
            const choices=selector.split(',').map(part=>part.trim());
            for (let el=this;el instanceof Element;el=el.parentElement) {
                if (choices.some(part=>part===el.tag || part.startsWith('.') && el.classList.contains(part.slice(1)))) return el;
            }
            return null;
        }
        get clientWidth() { return width; }
        get clientHeight() {
            if (this.className==='host') return 750;
            if (this===viewport) return parseFloat(this.style.height) ||
                Math.min(parseFloat(this.style.maxHeight) || 720,parseFloat(frame.style.height)||720);
            return this.offsetHeight;
        }
        get clientLeft() { return 0; }
        get clientTop() { return 0; }
        get offsetHeight() { return this===overview ? naturalHeight : parseFloat(this.style.height)||0; }
        get offsetWidth() { return parseFloat(this.style.width)||width; }
        get scrollWidth() { return this===viewport?Math.max(width,frame.offsetWidth):width; }
        get scrollHeight() { return this===viewport?Math.max(this.clientHeight,frame.offsetHeight):this.clientHeight; }
        get scrollLeft() { return this._left; }
        set scrollLeft(x) { this._left=clamp(x,this.scrollWidth-this.clientWidth); }
        get scrollTop() { return this._top; }
        set scrollTop(y) { this._top=clamp(y,this.scrollHeight-this.clientHeight); }
        getBoundingClientRect() {
            let left=origin.left, top=origin.top, w=width, h=this.clientHeight;
            if (this.className==='host') top-=30;
            if (this===frame || this===overview) {
                w=frame.offsetWidth; h=frame.offsetHeight;
                const [panX,panY]=translation();
                left+=Math.max(0,(width-w)/2)+panX-viewport.scrollLeft;
                top+=panY-viewport.scrollTop;
            }
            return {left,top,right:left+w,bottom:top+h,width:w,height:h};
        }
    }
    const element=(tag,cls,text)=>{
        const el=new Element(tag,cls,text);
        if (cls==='scenario-chart-viewport') viewport=el;
        if (cls==='scenario-chart-frame') frame=el;
        return el;
    };
    const host=element('main','host'), body=element('section','body'),grid=element('div','grid');
    host.parentElement=document;
    host.append(body);
    const context=vm.createContext({window,document,ResizeObserver:class{observe(){} disconnect(){}},getComputedStyle:el=>({
        paddingLeft:'0',paddingRight:'0',borderLeftWidth:'0',borderRightWidth:'0',paddingBottom:'0',
        minWidth:el===grid?'800px':'0',direction:'ltr'
    })});
    document.createElement=tag=>new Element(tag);
    document.createElementNS=(_,tag)=>new Element(tag);
    vm.runInContext(panCode,context);
    vm.runInContext(code,context);
    const model={};
    function translation() {
        const transform=frame.style.transform;
        if (!transform || transform==='none') return [0,0];
        const match=/^translate\(\s*([-+.\deE]+)px,\s*([-+.\deE]+)px\s*\)$/.exec(transform);
        assert.ok(match,'unexpected frame translation '+transform);
        return [Number(match[1]),Number(match[2])];
    }
    function mount(workflow=model) {
        overview=element('div','scenario-overview');
        overview.append(grid);
        node=element('button','scenario-node');
        node.dataset.stage='entry';
        node.append(element('span','scenario-node-title','接收请求'));
        node.onclick=()=>stageClicks++;
        grid.append(node);
        const diagram=context.scenarioDiagram(host,workflow,overview,{grid,draw(){}},element);
        body.append(diagram.chart);
        diagram.mount();
        return diagram.chart.children[0].children.filter(el=>el.tag==='button');
    }
    function showLegacy() {
        vm.runInContext(changeView,context);
        const diagram=context.scenarioDiagram;
        context.scenarioDiagram=(owner,model,drawing,graph)=>{
            overview=drawing;
            return diagram(owner,model,drawing,graph,element);
        };
        const model={groupKey:'request',journey:{nodes:[{key:'entry',title:'接收请求'}],edges:[]},
            sections:[],files:[],symbols:[]};
        context.renderChangeScene(host,model,(...args)=>changeActions.push(args));
        const svg=overview.children[0];
        node=svg.children.find(el=>el.tag==='foreignObject').children[0];
        assert.equal(node.dataset.sceneControl,'landmark/entry');
    }
    const controls=mount();
    const scale=()=>Number(overview.style.transform.match(/scale\((.+)\)/)[1]);
    function mouse(target,type,x,y,button=0,buttons=0,ctrlKey=false) {
        return target.send(type,{clientX:x,clientY:y,button,buttons,ctrlKey,
            isTrusted:true,detail:type==='click'?1:0});
    }
    function drag(dx,dy) {
        mouse(viewport,'mousedown',230,185,2,2);
        mouse(window,'mousemove',230+dx,185+dy,0,2);
        mouse(window,'mouseup',230+dx,185+dy,2,0);
    }
    return {get viewport(){return viewport;},get frame(){return frame;},get node(){return node;},
        get stageClicks(){return stageClicks;},showLegacy,changeActions,grid,window,document,scale,controls,translation,mouse,drag,mount};
}

test('secondary drag starts on the open canvas and follows the mouse outside the pane', () => {
    for(const start of ['viewport','grid']){
        const scene=fixture();
        const {viewport,window,translation,mouse}=scene, target=scene[start];
        assert.equal(viewport.scrollWidth,viewport.clientWidth);
        assert.equal(viewport.scrollHeight,viewport.clientHeight);
        mouse(target,'mousedown',230,185,2,2);
        mouse(window,'mousemove',195,153,0,2);
        assert.deepEqual(translation(),[-35,-32]);
        assert.ok(mouse(target,'contextmenu',195,153,2,2).defaultPrevented);
        mouse(window,'mousemove',279,213,0,2);
        assert.deepEqual(translation(),[49,28]);
        mouse(window,'mouseup',279,213,2,0);
        mouse(window,'mousemove',294,151,0,0);
        assert.deepEqual(translation(),[49,28]);
        assert.deepEqual([viewport.scrollLeft,viewport.scrollTop],[0,0]);
        assert.equal(scene.stageClicks,0);
    }
});

test('primary drag from a blank viewport or grid continues beyond its edge and stops on window mouseup', () => {
    for (const start of ['viewport','grid']) {
        const scene=fixture();
        const {mouse,window,translation}=scene;
        mouse(scene[start],'mousedown',230,185,0,1);
        mouse(scene.grid,'mousemove',218,169,0,1);
        assert.deepEqual(translation(),[-12,-16]);
        mouse(window,'mousemove',40,110,0,1);
        assert.deepEqual(translation(),[-190,-75]);
        mouse(window,'mouseup',40,110,0,0);
        mouse(window,'mousemove',20,68,0,0);
        assert.deepEqual(translation(),[-190,-75]);
        assert.equal(scene.stageClicks,0);
    }
});

test('a primary drag from the text inside a stage leaves the canvas still and a click opens the stage', () => {
    const scene=fixture();
    const {mouse,node,window,translation}=scene;
    const title=node.children[0];
    assert.equal(title.tag,'span');
    mouse(title,'mousedown',230,185,0,1);
    mouse(window,'mousemove',40,110,0,1);
    mouse(window,'mouseup',40,110,0,0);
    assert.deepEqual(translation(),[0,0]);
    assert.equal(scene.stageClicks,0);
    assert.equal(mouse(title,'mousedown',230,185,0,1).defaultPrevented,false);
    mouse(title,'mouseup',230,185,0,0);
    mouse(title,'click',230,185);
    assert.equal(scene.stageClicks,1);
});

test('a plain primary click reaches a stage without panning the chart', () => {
    const scene=fixture();
    const {node,window,translation,mouse}=scene;
    const down=mouse(node,'mousedown',230,185,0,1);
    mouse(window,'mousemove',232,187,0,1);
    mouse(node,'mouseup',232,187);
    mouse(node,'click',232,187);
    assert.equal(down.defaultPrevented,false);
    assert.deepEqual(translation(),[0,0]);
    assert.equal(scene.stageClicks,1);
});

test('the pointer stays on the same graph point when a panned, centered diagram grows beyond its pane', () => {
    const {viewport,frame,scale,drag}=fixture();
    const origin=viewport.getBoundingClientRect(), x=origin.left+165, y=origin.top+198;
    assert.ok(frame.getBoundingClientRect().left>origin.left,'the fit frame starts centered');
    drag(28,-19);
    let extendedBeyondPane=false;
    for (const deltaY of [-100,-80,60,1200]) {
        const old=frame.getBoundingClientRect(), oldScale=scale();
        const logicalX=(x-old.left)/oldScale, logicalY=(y-old.top)/oldScale;
        const wheel=viewport.send('wheel',{deltaY,clientX:x,clientY:y});
        assert.ok(wheel.defaultPrevented);
        assert.equal(Math.sign(scale()-oldScale),-Math.sign(deltaY));
        const next=frame.getBoundingClientRect();
        extendedBeyondPane ||= next.width>origin.width;
        assert.ok(Math.abs(next.left+logicalX*scale()-x)<1.1,'cursor lost its horizontal graph coordinate');
        assert.ok(Math.abs(next.top+logicalY*scale()-y)<1.1,'cursor lost its vertical graph coordinate');
        assert.deepEqual([viewport.scrollLeft,viewport.scrollTop],[0,0],'zoom should translate the canvas');
    }
    assert.ok(extendedBeyondPane);
    const atMinimum=frame.getBoundingClientRect();
    viewport.send('wheel',{deltaY:120,clientX:x,clientY:y});
    assert.deepEqual(frame.getBoundingClientRect(),atMinimum,'wheel at the minimum scale must preserve pan');
});

test('fit restores the initial centered frame and size, even after panning at fit scale', () => {
    const {viewport,frame,scale,controls,drag,translation}=fixture();
    const initial=scale(), bounds=frame.getBoundingClientRect();
    assert.deepEqual(controls.map(el=>el.textContent),['适应全图']);
    for (const deltaY of [0,-180]) {
        viewport.send('wheel',{deltaY,clientX:204,clientY:211});
        drag(57,-42);
        assert.notDeepEqual(translation(),[0,0]);
        controls[0].send('click');
        assert.equal(scale(),initial);
        assert.deepEqual(translation(),[0,0]);
        assert.deepEqual(frame.getBoundingClientRect(),bounds);
    }
});

test('reopening a stage on the same flow preserves the zoom and translation', () => {
    const scene=fixture();
    scene.viewport.send('wheel',{deltaY:-160,clientX:250,clientY:228});
    scene.drag(55,72);
    const scale=scene.scale(), pan=scene.translation(), bounds=scene.frame.getBoundingClientRect();
    assert.notDeepEqual(pan,[0,0]);
    scene.mount();
    assert.equal(scene.scale(),scale);
    assert.deepEqual(scene.translation(),pan);
    assert.deepEqual(scene.frame.getBoundingClientRect(),bounds);
});

for (const kind of ['stage','legacy landmark']) {
    function setup() {
        const scene=fixture();
        if(kind==='legacy landmark') scene.showLegacy();
        return scene;
    }

    test('the canvas leaves presses on a '+kind+' to its original button handler', () => {
        for(const [button,buttons,ctrl] of [[0,1,false],[2,2,false],[0,1,true]]) {
            const scene=setup();
            const {mouse,node,translation}=scene;
            const target=node.children[0] || node;
            for(const offset of [0,24]) {
                assert.equal(mouse(target,'mousedown',230,185,button,buttons,ctrl).defaultPrevented,false);
                if(offset) mouse(target,'mousemove',230+offset,185,0,buttons,ctrl);
                mouse(target,'mouseup',230+offset,185,button,0,ctrl);
                assert.deepEqual(translation(),[0,0]);
                assert.equal(scene.stageClicks,0);
                assert.deepEqual(scene.changeActions,[]);
            }
            // A native button activation is still handled exactly once.
            mouse(target,'mousedown',254,202,0,1);
            mouse(target,'mouseup',254,202);
            mouse(target,'click',254,202);
            if(kind==='stage') assert.equal(scene.stageClicks,1);
            else assert.deepEqual(scene.changeActions,[['landmark','entry']]);
        }
    });

    test('dragging from empty canvas across a '+kind+' only moves the drawing', () => {
        for(const [button,buttons,ctrl] of [[0,1,false],[2,2,false],[0,1,true]]) {
            const scene=setup();
            const {mouse,viewport,node,translation}=scene;
            mouse(viewport,'mousedown',230,185,button,buttons,ctrl);
            mouse(node,'mousemove',233,185,0,buttons,ctrl);
            assert.deepEqual(translation(),[3,0]);
            mouse(node,'mouseup',249,192,button,0,ctrl);
            // A click spanning two elements targets their common ancestor.
            if(button===0 && !ctrl) mouse(viewport,'click',249,192);
            assert.deepEqual(translation(),[19,7]);
            assert.equal(scene.stageClicks,0);
            assert.deepEqual(scene.changeActions,[]);
        }
    });
}

test('a Control-drag from the canvas survives context-menu pointer cancellation', () => {
    const scene=fixture();
    const {viewport,node,window,translation,mouse}=scene;
    mouse(viewport,'mousedown',200,220,0,1,true);
    mouse(window,'mousemove',235,204,0,1,true);
    assert.deepEqual(translation(),[35,-16]);
    assert.ok(node.send('dragstart').defaultPrevented);
    assert.ok(mouse(node,'contextmenu',235,204,0,1,true).defaultPrevented);
    viewport.send('pointercancel',{pointerType:'mouse',pointerId:7});
    mouse(window,'mousemove',235,204,0,0);
    mouse(window,'mousemove',269,248,0,1);
    assert.deepEqual(translation(),[69,28]);
    mouse(window,'mouseup',269,248,0,0);
    mouse(viewport,'click',269,248,0,0,true);
    mouse(window,'mousemove',290,260,0,1);
    assert.deepEqual(translation(),[69,28]);
    assert.equal(scene.stageClicks,0);
});

test('window blur cancels the native mouse drag even if no mouseup was delivered', () => {
    const scene=fixture();
    const {window,translation,mouse}=scene;
    mouse(scene.viewport,'mousedown',200,220,2,2);
    mouse(window,'mousemove',224,235,0,2);
    window.send('blur');
    mouse(window,'mousemove',265,255,0,2);
    assert.deepEqual(translation(),[24,15]);
    scene.drag(12,8);
    assert.deepEqual(translation(),[36,23]);
});

test('only a return from outside the window with the button released cancels an in-progress drag', () => {
    const scene=fixture();
    const {node,window,translation,mouse}=scene;
    mouse(scene.viewport,'mousedown',200,220,2,2);
    mouse(window,'mousemove',217,240,0,2);
    node.send('mouseover',{relatedTarget:scene.viewport,buttons:0});
    mouse(window,'mousemove',233,251,0,2);
    assert.deepEqual(translation(),[33,31]);
    node.send('mouseover',{relatedTarget:null,buttons:0});
    mouse(window,'mousemove',240,266,0,0);
    assert.deepEqual(translation(),[33,31]);
});

test('a hidden document cancels an active drag', () => {
    const scene=fixture();
    const {document,window,translation,mouse}=scene;
    mouse(scene.viewport,'mousedown',200,220,2,2);
    mouse(window,'mousemove',219,242,0,2);
    document.visibilityState='hidden';
    document.hidden=true;
    document.send('visibilitychange');
    mouse(window,'mousemove',265,255,0,2);
    assert.deepEqual(translation(),[19,22]);
});

test('switching flows during a drag releases the old window listeners and starts centered', () => {
    const scene=fixture();
    const {window,mouse}=scene;
    const old=scene.frame;
    const listeners=()=>[...window.events.values()].reduce((count,items)=>count+items.length,0);
    const initialListeners=listeners();
    mouse(scene.viewport,'mousedown',200,220,2,2);
    mouse(window,'mousemove',235,204,0,2);
    const last=old.style.transform;
    scene.mount({});
    assert.equal(listeners(),initialListeners);
    mouse(window,'mousemove',254,238,0,2);
    assert.equal(old.style.transform,last);
    assert.deepEqual(scene.translation(),[0,0]);
    scene.drag(-11,15);
    assert.deepEqual(scene.translation(),[-11,15]);
});
