'use strict';

// Split one source line into plain text, indexed links and unresolved call names.
// Links come from the index; unresolved names are calls whose target is outside the
// indexed graph. Both can name the same word, so the earliest start wins and an
// already covered range is dropped instead of drawn twice.
function sourceSegments(text, links, unresolved) {
    const marks = [];
    for (const [col, len, target] of links || []) marks.push({col, len, target});
    for (const [name, reason] of unresolved || []) {
        const at = text.lastIndexOf(name);
        if (at >= 0) marks.push({col: at, len: name.length, name, reason});
    }
    marks.sort((a, b) => a.col - b.col || b.len - a.len);
    const segments = [];
    let cursor = 0;
    for (const mark of marks) {
        if (!Number.isInteger(mark.col) || mark.col < cursor || mark.col + mark.len > text.length) continue;
        if (mark.col > cursor) segments.push({text: text.slice(cursor, mark.col)});
        segments.push({...mark, text: text.slice(mark.col, mark.col + mark.len)});
        cursor = mark.col + mark.len;
    }
    if (cursor < text.length) segments.push({text: text.slice(cursor)});
    return segments;
}

// Choose the code window for a declaration. The whole file stays visible so the
// surrounding class can be read; the declaration's own lines are highlighted by the
// caller. Only an explicit "只看此方法" narrows the window.
function sourceWindow(node, rangeOnly) {
    const start = node[4], end = node[5];
    const hasRange = Number.isInteger(start) && Number.isInteger(end) && end > start;
    if (!hasRange) return {start: 1, end: Infinity, range: null};
    return rangeOnly ? {start, end, range: null} : {start: 1, end: Infinity, range: [start, end]};
}
