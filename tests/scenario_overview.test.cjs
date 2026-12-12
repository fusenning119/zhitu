const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const graph = vm.createContext({});
vm.runInContext(readFileSync(join(__dirname,'../app/scenario-view.js'),'utf8'),graph);

function example() {
    const stages = ['open','admit','fetch','cache','reject','send','retry','return','fail']
        .map((key,i)=>({key,lane:'lane'+i%4,stops:[]}));
    const pairs = [
        ['open','admit'], ['admit','reject'], ['admit','fetch'], ['fetch','send'],
        ['fetch','cache'], ['cache','return'], ['send','return'], ['send','retry'],
        ['retry','fetch'], ['retry','fail'], ['fetch','fail'], ['admit','fail'],
        ['send','send'], ['send','return']
    ];
    const edges = pairs.map(([from,to],i)=>({from,to,label:'condition '+i}));
    return {guided:true,stages,edges,entryStages:['open'],outcomeStages:['return','fail','reject']};
}

function reached(roots,edges,source,target) {
    const found = new Set(roots);
    for (const key of found) {
        for (const edge of edges) if (edge[source]===key) found.add(edge[target]);
    }
    return found;
}

test('dense overview keeps each stage on a complete route and never fabricates a shortcut', () => {
    const model = example(), plan = graph.scenarioOverviewPlan(model);
    const keys = new Set(model.stages.map(stage=>stage.key));
    assert.ok(plan.edges.length < model.edges.length);
    assert.ok(plan.edges.every(edge=>model.edges.includes(edge)));
    assert.deepEqual(reached(model.entryStages,plan.edges,'from','to'),keys);
    assert.deepEqual(reached(model.outcomeStages,plan.edges,'to','from'),keys);
    assert.deepEqual(new Set(plan.positions.keys()),keys);
    assert.ok(plan.columns <= 3);
    const occupied = new Set();
    for (const {row,col} of plan.positions.values()) {
        assert.ok(Number.isInteger(row) && row >= 1);
        assert.ok(Number.isInteger(col) && col >= 0 && col < plan.columns);
        occupied.add(row+'/'+col);
    }
    assert.equal(occupied.size,keys.size);
    assert.deepEqual(Array.from(plan.path),['open','admit','fetch','send','return']);
    plan.path.forEach((key,index)=>{
        assert.equal(plan.positions.get(key).col,0);
        assert.equal(plan.positions.get(key).row,index+1);
    });
});

test('authored paths retain parallel conditions as well as exact changes and shared-state relations', () => {
    const model = example();
    model.mainPath=['open','admit','fetch','send','return'];
    const changed=model.edges.find(edge=>edge.from==='send' && edge.to==='send');
    changed.at={stage:'send',step:'changed-call'};
    model.stages.find(s=>s.key==='send').stops=[{key:'changed-call',lineChanged:true}];
    const write=model.edges.find(edge=>edge.from==='fetch' && edge.to==='fail');
    write.kind='write';
    const plan=graph.scenarioOverviewPlan(model);
    assert.ok(plan.edges.includes(write) && plan.edges.includes(changed));
    assert.equal(plan.edges.filter(edge=>edge.from==='send' && edge.to==='return').length,2);
    model.mainPath=['open','admit','fetch','cache','return'];
    assert.deepEqual(Array.from(graph.scenarioOverviewPlan(model).path),model.mainPath);
    for (const invalid of [['open','return'],['open','admit','fetch'],['open','admit','fetch','send','send','return'],['unknown']]) {
        assert.equal(graph.validScenarioPath(model,invalid),false);
    }
});

test('multiple triggers can join, while disconnected flows, dead ends and broken guides keep their existing view', () => {
    const model=example();
    const trigger={key:'event',lane:'queue',stops:[]};
    model.stages.unshift(trigger);
    model.entryStages.push('event');
    model.edges.push({from:'event',to:'fetch'});
    const plan=graph.scenarioOverviewPlan(model);
    assert.ok(plan.edges.some(edge=>edge.from==='event' && edge.to==='fetch'));
    model.edges.pop();
    assert.equal(graph.scenarioOverviewPlan(model),null);
    model.outcomeStages.push('event');
    assert.equal(graph.scenarioOverviewPlan(model),null); // A second, unrelated complete component.
    model.edges.push({from:'admit',to:'event'});
    model.entryStages.pop();
    model.outcomeStages.pop();
    assert.equal(graph.scenarioOverviewPlan(model),null); // A reachable stage with no observable exit.
    assert.equal(graph.scenarioOverviewPlan({...model,edges:[...model.edges,{from:'event',to:'unknown'}]}),null);
    assert.equal(graph.scenarioOverviewPlan({...example(),entryStages:undefined}),null);
    assert.equal(graph.scenarioOverviewPlan({...example(),guided:false}),null);
    assert.equal(graph.scenarioOverviewPlan({guided:true,stages:[{key:'a'}],edges:[],entryStages:['a'],outcomeStages:['a']}),null);
});

test('two triggers with their own exits keep the real transfer between the two paths', () => {
    const keys=['a0','a1','a2','a3','b0','b1','b2','b3'];
    const stages=keys.map((key,i)=>({key,lane:'lane'+i%4}));
    const edges=[['a0','a1'],['a1','a2'],['a2','a3'],['b0','b1'],['b1','b2'],['b2','b3'],
        ['b0','a3']].map(([from,to])=>({from,to}));
    const plan=graph.scenarioOverviewPlan({guided:true,stages,edges,entryStages:['a0','b0'],outcomeStages:['a3','b3']});
    assert.ok(plan.edges.includes(edges.at(-1)));
});
