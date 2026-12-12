const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../app/scenarios.js'), 'utf8');
const method = (name, owner) => ['method', name, owner];
const nodes = [
    method('createSelector', 10), method('createOrUpdate', 11), method('createOrUpdate', 12),
    method('delegate', 10), method('format', 13), method('otherCaller', 15),
    ['lambda', 'λ 回调', 10], ['xml', 'insert', -1],
];
const stage = id => ({key:String(id), stops:[{id}]});
function reader(edges) {
    const data = {nodes, edges};
    const context = vm.createContext({
        state:{data}, node:id=>nodes[id],
        adjacency:(id, up)=>edges.flatMap((e,i) => e[up?1:0]===id ? [i] : []),
        guideLocation:step=>({id:step.symbol}),
    });
    vm.runInContext(code, context);
    return {
        between:(...ids)=>Array.from(context.scenarioSourceEdges(ids.map(stage)), e=>e.label),
        authored:guide=>context.authoredScenario(guide),
    };
}

test('flat controller and service stages show the indexed interface hop and preserve candidate wording', () => {
    const edges = [[0,1,'调用'], [1,2,'实现候选'], [1,5,'实现候选'], [0,1,'调用']];
    assert.deepEqual(reader(edges).between(0,2), ['经 createOrUpdate → 实现候选']);
    assert.deepEqual(reader(edges).between(2,0), []);
    assert.deepEqual(reader([...edges,[0,2,'调用']]).between(0,2), ['调用']);
    assert.deepEqual(reader(edges).between(0,1,2), ['调用','实现候选']);
});

test('a local helper, a registered callback or a bound mapper needs both indexed links', () => {
    assert.deepEqual(reader([[0,3,'调用'],[3,2,'调用']]).between(0,2), ['经 delegate 调用']);
    assert.deepEqual(reader([[0,6,'注册回调'],[6,2,'调用']]).between(0,2), ['回调中调用']);
    assert.deepEqual(reader([[0,1,'调用'],[1,7,'Mapper 绑定']]).between(0,7), ['经 createOrUpdate → Mapper 绑定']);
    assert.deepEqual(reader([[0,6,'调用'],[6,2,'调用']]).between(0,2), []);
    assert.deepEqual(reader([[0,1,'方法引用'],[1,2,'实现候选']]).between(0,2), []);
    assert.deepEqual(reader([[0,1,'调用']]).between(0,2), []);
});

test('shared helpers, unrelated utility classes, long paths and competing bridges stay unconnected', () => {
    assert.deepEqual(reader([[0,3,'调用'],[3,2,'调用'],[5,3,'调用']]).between(0,2), []);
    assert.deepEqual(reader([[0,4,'调用'],[4,2,'调用']]).between(0,2), []);
    assert.deepEqual(reader([[0,3,'调用'],[3,1,'调用'],[1,2,'实现候选']]).between(0,2), []);
    assert.deepEqual(reader([[0,3,'调用'],[3,2,'调用'],[0,1,'调用'],[1,2,'实现候选']]).between(0,2), []);
    assert.deepEqual(reader([[0,1,'调用'],[1,2,'实现候选']]).between(0,5,2), []);
});

test('authored stages retain the explicit relations and their absence', () => {
    const r = reader([[0,1,'调用'], [1,2,'实现候选']]);
    const stages = [0,2].map(id=>({id:String(id), steps:[{symbol:id}]}));
    const relations = [{from:'0', to:'2', label:'项目定义的关系'}];
    assert.equal(r.authored({stages,relations}).edges, relations);
    assert.equal(r.authored({stages}).edges.length, 0);
});
