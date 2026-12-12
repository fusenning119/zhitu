const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(readFileSync(join(__dirname, '../app/source-segments.js'), 'utf8'), context);
const {sourceSegments} = context;

const plain = segments => Array.from(segments, s => s.text);

test('text without marks stays one segment', () => {
    assert.deepEqual(plain(sourceSegments('return order;', [], [])), ['return order;']);
    assert.deepEqual(plain(sourceSegments('', [], [])), []);
});

test('indexed links split the line into clickable symbols and plain text', () => {
    const segments = Array.from(sourceSegments('order.save(order);', [[0, 5, 7], [6, 4, 9]], []));
    assert.deepEqual(segments.map(s => [s.text, s.target]),
        [['order', 7], ['.', undefined], ['save', 9], ['(order);', undefined]]);
});

test('unresolved calls mark the last occurrence so the receiver stays plain', () => {
    const segments = Array.from(sourceSegments('log.info(msg);', [], [['info', '外部或合成声明']]));
    assert.deepEqual(segments.map(s => [s.text, s.name]),
        [['log.', undefined], ['info', 'info'], ['(msg);', undefined]]);
    assert.equal(segments[1].reason, '外部或合成声明');
});

test('a name inside an indexed link is skipped instead of overlapping', () => {
    const segments = Array.from(sourceSegments('foo(bar);', [[4, 3, 2]], [['bar', '未解析']]));
    assert.deepEqual(segments.map(s => [s.text, s.target, s.name]),
        [['foo(', undefined, undefined], ['bar', 2, undefined], [');', undefined, undefined]]);
});

test('marks outside the line are ignored and order is preserved', () => {
    const segments = Array.from(sourceSegments('abc', [[9, 2, 1], [1, 1, 3]], [['zzz', '未解析']]));
    assert.deepEqual(segments.map(s => [s.text, s.target]),
        [['a', undefined], ['b', 3], ['c', undefined]]);
});

const {sourceWindow} = context;
const method = [null, 'save', -1, 3, 40, 72, 'S#save()'];

const windowOf = (...args) => {
    const view = sourceWindow(...args);
    return [view.start, view.end, view.range && Array.from(view.range)];
};

test('every declaration keeps the whole file visible until narrowed explicitly', () => {
    assert.deepEqual(windowOf(method, false), [1, Infinity, [40, 72]]);
    assert.deepEqual(windowOf(method, true), [40, 72, null]);
});

test('a declaration without a range never tries to highlight one', () => {
    const point = [null, 'x', -1, 3, 12, 12, 'X#x()'];
    assert.deepEqual(windowOf(point, false), [1, Infinity, null]);
});
