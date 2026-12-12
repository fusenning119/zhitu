const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const code = readFileSync(join(__dirname,'../app/scenario-view.js'),'utf8');
const graph = vm.createContext({});
vm.runInContext(code,graph);
const node = (row,left,top,right) => ({row,left,top,right,bottom:top+48});
const nodes = new Map([
    ['entry',node(1,20,12,160)], ['sibling',node(1,230,12,370)],
    ['decision',node(2,112,108,278)],
    ['accept',node(3,20,204,160)], ['reject',node(3,230,204,370)],
    ['done',node(4,112,300,278)]
]);
const links = [
    ['entry','decision'], ['entry','sibling'], ['decision','accept'],
    ['decision','reject'], ['accept','done'], ['reject','done'],
    ['done','entry'], ['decision','decision'], ['entry','done']
].map(([from,to])=>({from,to}));
const width = 390, height = 374;

test('branch, merge, skip, retry and self-loop edges connect to separate ports and avoid stages', () => {
    const routes = graph.scenarioEdgeRoutes(nodes,links,width,height);
    const occupiedPorts = new Set();
    for (const [index,points] of routes.entries()) {
        const {from,to} = links[index];
        const a = nodes.get(from), b = nodes.get(to), start = points[0], end = points.at(-1);
        assert.ok(start.x>a.left && start.x<a.right && end.x>b.left && end.x<b.right);
        assert.equal(start.y,b.row>=a.row ? a.bottom : a.top);
        assert.equal(end.y,b.row>a.row ? b.top-1 : b.bottom+1);
        assert.equal(end.x,points.at(-2).x);
        assert.equal(Math.sign(end.y-points.at(-2).y),b.row>a.row ? 1 : -1);
        for (const [x,y] of [[start.x,start.y],[end.x,b.row>a.row ? b.top : b.bottom]]) {
            const key = x+','+y;
            assert.ok(!occupiedPorts.has(key),'shared port '+key);
            occupiedPorts.add(key);
        }
        for (const [i,p] of points.entries()) {
            assert.ok(p.x>=0 && p.x<=width && p.y>=0 && p.y<=height);
            if (!i) continue;
            const before = points[i-1];
            assert.ok(before.x === p.x || before.y === p.y);
            for (const stage of nodes.values()) {
                const crossing = Math.max(before.x,p.x)>stage.left && Math.min(before.x,p.x)<stage.right &&
                    Math.max(before.y,p.y)>stage.top && Math.min(before.y,p.y)<stage.bottom;
                assert.ok(!crossing,from+' → '+to+' crosses a stage');
            }
        }
    }
});

test('wrapped and shortened relationship labels stay off nodes and other labels', () => {
    const routes = graph.scenarioEdgeRoutes(nodes,links,width,height);
    const occupied = [...nodes.values()];
    const label = '配置与凭证校验通过且上游返回指定的供应商错误后才会选择并验证备用服务';
    const accepted = [];
    for (const points of routes) {
        const prior = occupied.slice();
        const result = graph.scenarioEdgeLabel(label,points,routes,occupied,width,height);
        if (!result) continue;
        const box = occupied.at(-1);
        assert.ok(result.text.endsWith('…') && label.startsWith(result.text.slice(0,-1)));
        assert.ok(box.left>=0 && box.right<=width && box.top>=0 && box.bottom<=height);
        for (const other of prior) {
            assert.ok(box.right<=other.left || box.left>=other.right || box.bottom<=other.top || box.top>=other.bottom);
        }
        accepted.push(result);
    }
    assert.ok(accepted.length>=links.length/2,'most conditions must remain identifiable on the diagram');
});

test('edges keep their logical target and full condition after zooming a grid', () => {
    let zoom = 1;
    const logical = {width:310,height:190};
    const layout = {first:node(1,65,16,245),last:node(2,65,118,245)};
    class Element {
        constructor(tag) {
            this.tag=tag; this.children=[]; this.attrs={}; this.style={};
            this.classList={add(){}};
        }
        setAttribute(key,value) { this.attrs[key]=String(value); }
        append(...nodes) { this.children.push(...nodes); }
        replaceChildren() { this.children=[]; }
        get offsetWidth() { return logical.width; }
        get offsetHeight() { return logical.height; }
        getBoundingClientRect() {
            const box=layout[this.key] || {left:0,top:0,right:logical.width,bottom:logical.height};
            return {left:45+box.left*zoom,top:67+box.top*zoom,width:(box.right-box.left)*zoom,height:(box.bottom-box.top)*zoom};
        }
    }
    const document={createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag)};
    const context=vm.createContext({document});
    vm.runInContext(code,context);
    const label='只有在根据可信响应识别出指定的凭证错误之后才考虑继续尝试备用服务';
    const stages=Object.keys(layout).map(key=>({key,title:key,stops:[]}));
    const result=context.renderProjectStageGraph(new Element('div'),{
        stages,entryStages:['first'],edges:[{from:'first',to:'last',label}]
    },stage=>Object.assign(new Element('button'),{key:stage.key}),new Set());
    function draw() {
        result.draw();
        const [edge]=result.grid.children.find(el=>el.tag==='svg').children;
        assert.ok(edge.children.find(el=>el.tag==='title').textContent.includes(label));
        assert.ok(edge.attrs['aria-label'].includes(label));
        return edge.children.filter(el=>el.tag==='path').map(el=>el.attrs.d);
    }
    const initial=draw();
    assert.match(initial[0],/L155 117$/);
    zoom=0.25;
    assert.deepEqual(draw(),initial);
    zoom=2;
    assert.deepEqual(draw(),initial);
});
