'use strict';

// Each block holds consecutive changes between two lines of unchanged context.
function nodePatchBlocks(patch,visit) {
    let before,after,block;
    function finish(){
        if(block)visit(block);
        block=null;
    }
    for(const text of patch.split('\n')){
        const h=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
        if(h){
            finish();
            // For an empty side, Git gives the last line before the insertion.
            before=Number(h[1])+(h[2]==='0'?1:0);
            after=Number(h[3])+(h[4]==='0'?1:0);
        }else if(text.startsWith('diff --git ')){
            finish();before=undefined;
        }else if(before!==undefined){
            const sign=text[0];
            if(sign==='+'||sign==='-'){
                if(!block)block={before:[],after:[],beforeStart:before,afterStart:after};
                const line=sign==='+'?after++:before++;
                block[sign==='+'?'after':'before'].push({line,text:text.slice(1)});
            }else if(sign===' '){
                finish();before++;after++;
            }
        }
    }
    finish();
}

function renderNodePatch(box,id,patch,side,oppositeRange){
    const n=node(id),start=n[4],end=n[5],other=side==='after'?'before':'after';
    const pre=make('div',null,'code node-patch');
    let added=0,removed=0,ambiguous=false;
    function render(rows,version){
        for(const row of rows){
            const add=version==='after',el=make('div',null,'codeline '+(add?'diffadd':'diffdel'));
            el.dataset.side=version;
            el.dataset.line=row.line;
            el.append(make('span',(add?'+':'−')+' '+row.line,'ln'),row.text);
            pre.append(el);
            if(add)added++;else removed++;
        }
    }
    nodePatchBlocks(patch,block=>{
        const here=block[side],there=block[other],at=block[side+'Start'];
        const own=here.filter(r=>r.line>=start&&r.line<=end);
        let opposite=[];
        if(oppositeRange){
            opposite=there.filter(r=>r.line>=oppositeRange[0]&&r.line<=oppositeRange[1]);
        }else{
            // Both unchanged anchors lie within this declaration. At a boundary,
            // a deletion on the other side may instead belong to a neighbouring method.
            const internal=at>start && at+here.length<=end;
            if(internal)opposite=there;
            else if(own.length&&there.length)ambiguous=true;
        }
        if(side==='before'){render(own,'before');render(opposite,'after')}
        else{render(opposite,'before');render(own,'after')}
    });
    if(added||removed)box.append(pre);
    else hint(box,'此节点范围内没有可定位的增删行。');
    if(ambiguous)hint(box,'部分改动位于声明边界，可在文件 diff 中查看另一侧完整片段。');
    return {added,removed};
}
