const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const endpoint = ['method', 'accept', -1, 0, 1, 3, 'Gateway#accept()', 'PostMapping'];
const plugin = ['method', 'apply', -1, 0, 4, 7, 'Plugin#apply()', ''];
const data = {files: ['Gateway.java', 'policy.yml'], text: ['1\n2\n3\n4\n5\n6\n7', 'a\nb']};
const legacy = [{id: 0, area: 'Gateway', section: 'Requests', label: 'Accept', route: 'POST /requests'},
    {id: 1, entry: 0, area: 'Gateway', section: 'Plugins', label: 'Apply plugin'}];

function load(features) {
    const nodes = [endpoint, plugin];
    const context = vm.createContext({
        state: {data, byFile: new Map([[0, [0, 1]]])},
        pathsIndex: new Map(data.files.map((file, i) => [file, i])),
        version: {graph: 'graph', tree: 'tree'},
        graphSide: 'after', catalog: {profile: 'shenyu', guidesByGraph: {graph: {scope: 'project', features}}},
        node: id => nodes[id], tab: 'reading', isTest: () => false,
    });
    for (const name of ['features', 'reading']) {
        vm.runInContext(readFileSync(join(__dirname, '../app', name + '.js'), 'utf8'), context);
    }
    context.shenyuFeatures = () => legacy.map(row => ({...row}));
    return context;
}

test('project guide preserves old directory paths, rooted plugin actions and precise source lines', () => {
    const authored = {
        file: data.files[0], symbol: plugin[6], area: 'Gateway', section: 'Plugins', label: 'Apply plugin'
    };
    const ctx = load([authored, {...authored, line: 6}, {...authored, label: 'Own policy', line: 5},
        {...authored, label: 'Expired anchor', line: 8}, {...authored, label: 'Alias for entry', symbol: endpoint[6]}]);
    const rows = ctx.projectFeatures();
    assert.equal(rows.length, 6);
    assert.deepEqual(Array.from(rows.slice(0, 2), row => row.label), ['Accept', 'Apply plugin']);
    assert.equal(rows[2].entry, 0);
    assert.equal(rows[2].line, 6);
    assert.equal(rows[3].line, 5);
    assert.equal(ctx.hasGuideLocation(rows[4]), false);
    assert.equal(rows[5].route, 'POST /requests');

    let start, target, line;
    ctx.downstreamIndex = id => { start = id; return {}; };
    ctx.projectPath = (id, _extend, _title, anchor) => { target = id; line = anchor.line; };
    ctx.openProjectFeature(rows[2]);
    assert.deepEqual([start, target, line], [0, 1, 6]);

    let entry;
    ctx.openProjectEntry = id => { entry = id; };
    ctx.openProjectFeature(rows[5]);
    assert.equal(entry, 0);
});

test('resource without an indexed declaration stays inside the feature reading menu', () => {
    const ctx = load([{file: data.files[1], line: 2, label: 'Policy', area: 'Admin', section: 'Rules'}]);
    let location;
    ctx.state.points = new Map();
    ctx.atLine = () => undefined;
    ctx.openFile = (file, line) => { location = [file, line]; };
    ctx.left = () => {};
    ctx.openProjectFeature(ctx.projectFeatures().at(-1));
    assert.deepEqual(location, [1, 2]);
    assert.equal(vm.runInContext('showDirectory', ctx), false);
    assert.equal(vm.runInContext('reading.steps[0].title', ctx), 'Policy');
    assert.equal(vm.runInContext('projectTree', ctx), null);
});
