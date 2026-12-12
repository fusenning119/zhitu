const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const code=readFileSync(join(__dirname,'../app/graph.js'),'utf8');

class EventSurface {
    constructor() {
        this.listeners=new Map();
        this.attrs={};
        this.dataset={};
    }
    addEventListener(type,listener) {
        if (!this.listeners.has(type)) this.listeners.set(type,new Set());
        this.listeners.get(type).add(listener);
    }
    removeEventListener(type,listener) { this.listeners.get(type)?.delete(listener); }
    dispatch(type,options) {
        const event={type,target:this,defaultPrevented:false,
            preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.stopped=true;},...options};
        for (const listener of this.listeners.get(type)||[]) listener(event);
        return event;
    }
    closest(selector) {
        const matches=selector==='[data-node]' ? this.dataset.node!==undefined : selector==='.edge' && this.isEdge;
        return matches ? this : this.parentElement?.closest(selector) ?? null;
    }
    setAttribute(key,value) { this.attrs[key]=value; }
    setPointerCapture() {}
}

function fixture() {
    const graph=new EventSurface(), world=new EventSurface(), win=new EventSurface(), doc=new EventSurface();
    doc.getElementById=id=>({graph,world})[id];
    doc.defaultView=win;
    graph.ownerDocument=doc;
    function child(parent) {
        const target=new EventSurface();
        target.parentElement=parent;
        return target;
    }
    world.parentElement=graph;
    const first=child(world), edge=child(world);
    first.dataset.node='4';
    edge.isEdge=true;
    const targets={background:graph,node:child(first),edge:child(edge)};
    const selected=[];
    const context=vm.createContext({window:win,document:doc,selectNode:id=>selected.push(id)});
    vm.runInContext(code,context);
    const state=vm.runInContext('state',context);
    state.camera={x:12,y:-8,z:2};
    state.points.set(4,{x:30,y:45});
    // An isolated model suffices for gestures; rendering the source index is exercised separately.
    vm.runInContext('drawGraph=()=>transform()',context);
    function event(type,kind,button,buttons,x,y,control=false,pointerType='mouse') {
        const target=targets[kind];
        const options={target,button,buttons,ctrlKey:control,clientX:x,clientY:y};
        if (type.startsWith('pointer')) Object.assign(options,{pointerId:3,pointerType});
        if (type==='mousemove' || type==='mouseup') return win.dispatch(type,options);
        return graph.dispatch(type,options);
    }
    return {state,selected,event};
}

const mouseInputs=[
    {name:'reported left',button:0,buttons:1},
    {name:'reported right',button:2,buttons:2},
    {name:'Control-click',button:0,buttons:1,control:true}
];

test('a mouse drag from the background pans once, including when the browser reports only primary mouse events', () => {
    for (const {name,button,buttons,control} of mouseInputs) {
        for (const withPointer of [false,true]) {
            const {state,selected,event}=fixture();
            if (withPointer) event('pointerdown','background',button,buttons,200,100,control);
            event('mousedown','background',button,buttons,200,100,control);
            if (withPointer) event('pointermove','node',-1,buttons,224,143,control);
            event('mousemove','node',0,buttons,224,143,control);
            assert.deepEqual(state.camera,{x:36,y:35,z:2},name);
            if (withPointer) event('pointerup','node',button,0,224,143,control);
            event('mouseup','node',button,0,224,143,control);
            event('mousemove','background',0,0,300,160,control);
            assert.deepEqual(state.camera,{x:36,y:35,z:2});
            assert.deepEqual(state.points.get(4),{x:30,y:45});
            assert.deepEqual(selected,[]);
        }
    }
});

test('the original SVG node click opens source once, including clicks from a captured pointer', () => {
    for (const {name,button,buttons,control} of mouseInputs) {
        const {state,selected,event}=fixture();
        event('pointerdown','node',button,buttons,200,100,control);
        // Capturing the pointer on the root SVG can retarget compatibility mouse events.
        event('mousedown','background',button,buttons,200,100,control);
        event('pointermove','background',-1,buttons,202,101,control);
        event('mousemove','background',0,buttons,202,101,control);
        event('pointerup','background',button,0,202,101,control);
        event('mouseup','background',button,0,202,101,control);
        event(button===2?'auxclick':'click','background',button,0,202,101,control);
        assert.deepEqual(selected,[4],name);
        assert.deepEqual(state.camera,{x:12,y:-8,z:2});
        assert.deepEqual(state.points.get(4),{x:30,y:45});
    }
});

test('starting a drag on an SVG node moves only that node, even when capture retargets mouse events', () => {
    for (const {name,button,buttons,control} of mouseInputs) {
        const {state,selected,event}=fixture();
        event('pointerdown','node',button,buttons,200,100,control);
        event('mousedown','background',button,buttons,200,100,control);
        event('pointermove','background',-1,buttons,218,126,control);
        event('mousemove','background',0,buttons,218,126,control);
        assert.deepEqual(state.points.get(4),{x:39,y:58},name);
        assert.deepEqual(state.camera,{x:12,y:-8,z:2},name);
        event('pointermove','background',-1,buttons,200,100,control);
        event('mousemove','background',0,buttons,200,100,control);
        event('pointerup','background',button,0,200,100,control);
        event('mouseup','background',button,0,200,100,control);
        assert.deepEqual(state.points.get(4),{x:30,y:45});
        assert.deepEqual(selected,[],'dragging back to the starting point must not select the node');
    }
});

test('pressing an SVG edge leaves its own click and context-menu events alone', () => {
    for (const {name,button,buttons,control} of mouseInputs) {
        const {state,selected,event}=fixture();
        event('pointerdown','edge',button,buttons,200,100,control);
        const down=event('mousedown','edge',button,buttons,200,100,control);
        assert.ok(!down.defaultPrevented && !down.stopped,name);
        event('pointermove','background',-1,buttons,224,143,control);
        event('mousemove','background',0,buttons,224,143,control);
        event('pointerup','edge',button,0,224,143,control);
        event('mouseup','edge',button,0,224,143,control);
        const click=event(button===2?'auxclick':'click','edge',button,0,224,143,control);
        assert.ok(!click.stopped && !click.defaultPrevented);
        if (button===2 || control) assert.equal(event('contextmenu','edge',button,0,224,143,control).defaultPrevented,false);
        assert.deepEqual(state.camera,{x:12,y:-8,z:2});
        assert.deepEqual(selected,[]);
    }
});

test('touch and pen can still pan an empty SVG via pointer events alone', () => {
    for (const type of ['touch','pen']) {
        const {state,selected,event}=fixture();
        event('pointerdown','background',0,1,200,100,false,type);
        event('pointermove','background',-1,1,218,126,false,type);
        event('pointerup','background',0,0,218,126,false,type);
        assert.deepEqual(state.camera,{x:30,y:18,z:2},type);
        assert.deepEqual(state.points.get(4),{x:30,y:45});
        assert.deepEqual(selected,[]);
    }
});
