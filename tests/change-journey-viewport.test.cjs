const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

test('legacy landmarks use the shared diagram viewport and retain their selection actions', () => {
    class Element {
        constructor(tag) { this.tag=tag; this.dataset={}; this.attrs={}; this.children=[]; }
        append(...children) { this.children.push(...children); }
        replaceChildren(...children) { this.children=children; }
        setAttribute(key,value) { this.attrs[key]=String(value); }
        contains(target) { return this===target || this.children.some(el=>el.contains(target)); }
    }
    const host=new Element('main'), diagrams=[], actions=[];
    const ctx=vm.createContext({
        document:{createElement:t=>new Element(t),createElementNS:(_,t)=>new Element(t)},
        scenarioDiagram(owner,model,drawing,_graph,el) {
            assert.equal(owner,host);
            const chart=el('div','scenario-chart');
            chart.append(drawing);
            diagrams.push({model,drawing});
            return {chart,mount(){assert.ok(host.contains(chart),'mount after replacing the old view');}};
        },
        clearScenarioCanvas(owner) { assert.equal(owner,host); diagrams.push(null); },
        scenarioEdgeRoutes:()=>[], scenarioEdgeLabel:()=>null, scenarioDrawEdge(){},
    });
    vm.runInContext(readFileSync(join(__dirname,'../app/change-scene-view.js'),'utf8'),ctx);
    const journey={nodes:[{key:'in',title:'接收请求'},{key:'out',title:'返回响应'}],edges:[]};
    const model={groupKey:'request',journey,sections:[],files:[],symbols:[]};
    const show=data=>ctx.renderChangeScene(host,data,(...args)=>actions.push(args));
    show(model);
    const svg=diagrams[0].drawing.children[0];
    assert.equal(svg.tag,'svg');
    assert.equal(svg.attrs['aria-label'],'变更逻辑图');
    const trigger=svg.children.find(el=>el.tag==='foreignObject').children[0];
    trigger.onclick();
    assert.deepEqual(actions,[['landmark','in']]);
    show({...model,landmarkKey:'in'});
    assert.equal(diagrams[0].model,diagrams[1].model,'redrawing a selected landmark retains the camera identity');
    const selected=diagrams[1].drawing.children[0].children.find(el=>el.tag==='foreignObject').children[0];
    assert.equal(selected.attrs['aria-pressed'],'true');
    show({...model,groupKey:'other',journey:{...journey}});
    assert.notEqual(diagrams[1].model,diagrams[2].model,'another journey starts fitted');
    show({...model,journey:null});
    assert.equal(diagrams.at(-1),null,'a filesystem-only view releases the camera');
});
