"""Build a frozen, navigable Git snapshot in an isolated checkout."""
import argparse
import base64
import concurrent.futures
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from collections import defaultdict
from pathlib import Path
from xml.parsers import expat

from module_batches import write_batches
from method_flow import add_method_flows
from sql_graph import add_sql_graph

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / 'reader-data'
SCHEMA = '14'

def git(repo, *args, **kwargs):
    return subprocess.check_output(['git', '-C', str(repo), *map(str, args)], **kwargs)

def resolve(repo, ref):
    return git(repo, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}').decode().strip()

def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))

def atomic(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(value)
    os.replace(f.name, path)

def graph_cache_path(tree, cp, schema=SCHEMA):
    dependency_key='local-m2' if cp is None else cp
    identity = hashlib.sha256((schema + tree + dependency_key).encode()).hexdigest()[:18]
    return OUT / (identity + '.js')

def write_graph(path, graph):
    payload = base64.b64encode(gzip.compress(dump(graph).encode(), compresslevel=5, mtime=0))
    atomic(path, b'window.receiveGraph("' + payload + b'");')

def upgrade_java_flows(source, dest):
    packed = source.read_bytes().split(b'"', 2)[1]
    graph = json.loads(gzip.decompress(base64.b64decode(packed)))
    count = add_method_flows(graph)
    write_graph(dest, graph)
    return count

def upgrade_cached_graph(name, tree, cp):
    previous = graph_cache_path(tree, cp, schema='12')
    if name != previous.name or not previous.is_file():
        return name
    # This migration only adds method flows to the old compilation layout.
    dest = graph_cache_path(tree, cp, schema='13')
    if not dest.exists():
        count = upgrade_java_flows(previous, dest)
        print(f'{tree[:7]}: 从缓存的源码补齐 {count} 个方法或回调流程', flush=True)
    return dest.name

def revisions(repo):
    refs = git(repo,'for-each-ref','--format=%(refname:short)%09%(objectname)','refs/heads','refs/remotes').decode().splitlines()
    branch = git(repo,'rev-parse','--abbrev-ref','HEAD').decode().strip()
    return {'repo':repo.name,'branch':branch,'head':resolve(repo,'HEAD'),'refs':[s.split('\t') for s in refs]}

def changed(repo, base, tree):
    records = iter(git(repo,'diff','--name-status','-M','-z',base,tree).split(b'\0')[:-1])
    result=[]
    for status in records:
        kind=status.decode()[0]
        old=os.fsdecode(next(records)); new=os.fsdecode(next(records)) if kind=='R' else old
        paths=list(dict.fromkeys([old,new]))
        diff=git(repo,'--literal-pathspecs','diff','--no-ext-diff','--no-textconv','--no-color','--unified=3',base,tree,'--',*paths).decode('utf8','replace')
        ranges=[]
        for a,b,c,d in re.findall(r'^@@ -(\d+),?(\d*) \+(\d+),?(\d*) @@',diff,re.M):
            ranges.append([int(a),int(b or 1),int(c),int(d or 1)])
        result.append([kind,old,new,diff,ranges])
    return result

def load_sources(snap, paths):
    sources={}
    for path in paths:
        p=snap/path
        if not p.is_file(): continue
        raw=p.read_bytes()
        if b'\0' not in raw:
            try: sources[path]=raw.decode('utf8')
            except UnicodeDecodeError: pass
    return sources

def collect_java(snap, work, sources, cp):
    paths=list(sources)
    _,_,workers=write_batches(snap,work,paths,2)
    if not workers: return []
    for tool in ('javac','java'):
        if shutil.which(tool) is None:
            raise ValueError(f'仓库包含 Java 源码，但未找到 {tool}，请安装 JDK 21+ 后重试（可先运行 scripts/preflight.py 检查环境）')
    subprocess.run(['javac','-encoding','UTF-8','-d',str(work),str(HERE/'SourceGraph.java')],check=True)
    if cp is None:
        # Local dependency jars aid binding. Never use a previously compiled copy of the project itself.
        jars=Path.home()/'.m2/repository'
        cp=os.pathsep.join(str(p) for p in sorted(jars.rglob('*.jar'),reverse=True)
            if not p.name.endswith(('-sources.jar','-javadoc.jar','-tests.jar')) and not p.name.startswith('shenyu-'))
    (work/'classpath').write_text(cp,encoding='utf-8')
    def run(i):
        dst=work/f'graph{i}'
        subprocess.run(['java','-Xmx1900m','-cp',str(work),'SourceGraph',str(snap),str(work/f'batch{i}'),str(work/'classpath'),str(dst)],check=True)
        return dst
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(run,range(workers)))

def xml_resources(sources,nodes,edges,resources):
    methods=defaultdict(list)
    for key,n in nodes.items():
        if n[0]=='method' and '#' in n[6]:
            methods[n[6].split('(')[0]].append(key)
    fragments=defaultdict(list); uses=[]
    for file,source in sources.items():
        if file.lower().endswith('.sql'):
            nodes[file]=['sql',Path(file).name,'',file,1,max(1,len(source.splitlines())),file,'']
        if not file.lower().endswith('.xml') or '<mapper' not in source: continue
        parser=expat.ParserCreate(); stack=[]; namespace=''; pending=[]; pending_uses=[]
        def begin(tag,attrs):
            nonlocal namespace
            if tag=='mapper' and not stack: namespace=attrs.get('namespace','')
            line=parser.CurrentLineNumber; key=None
            if namespace and len(stack)==1 and attrs.get('id'):
                name=attrs['id']; key=file+'@xml:'+name
                pending.append((key,['xml',name,'',file,line,line,namespace+'.'+name,''],tag))
                for target in attrs.get('resultMap','').split(','):
                    if target.strip(): pending_uses.append((key,target.strip(),line,'结果映射'))
            parent=next((k for _,k in reversed(stack) if k),None)
            if parent and tag=='include' and attrs.get('refid'):
                pending_uses.append((parent,attrs['refid'],line,'引用片段'))
            stack.append((tag,key))
        def finish(tag):
            _,key=stack.pop()
            if key: pending[-1][1][5]=parser.CurrentLineNumber
        parser.StartElementHandler=begin; parser.EndElementHandler=finish
        try: parser.Parse(source,True)
        except expat.ExpatError: continue
        for key,node,tag in pending:
            nodes[key]=node; fragments[namespace+'.'+node[1]].append(key)
            if tag in ('select','insert','update','delete'):
                for method in methods.get(namespace+'#'+node[1],[]):
                    edges.append([method,key,'Mapper 绑定',file,node[4],'','',''])
        uses.extend((src,(ref if '.' in ref else namespace+'.'+ref),kind,file,line) for src,ref,line,kind in pending_uses)
    for src,ref,kind,file,line in uses:
        for dst in fragments.get(ref,[]): edges.append([src,dst,kind,file,line,'','',''])
    for src,file,line,raw in resources:
        suffix=raw.removeprefix('classpath:').lstrip('/')
        targets=[p for p in sources if p==suffix or p.endswith('/'+suffix)] if suffix.endswith('.sql') else []
        if len(targets)==1: edges.append([src,targets[0],'资源路径',file,int(line),raw,'',''])

def assemble(sources,parts):
    nodes={}; edges=[]; links=defaultdict(list); gaps=defaultdict(list); resources=[]; aliases=defaultdict(set)
    unescape=re.compile(r'\\([\\trn])')
    table={'t':'\t','r':'\r','n':'\n','\\':'\\'}
    for part in parts:
        with part.open(encoding='utf-8') as stream:
            for record in stream:
                tag,*v=[unescape.sub(lambda m:table[m[1]],x) for x in record.rstrip('\n').split('\t')]
                if tag=='N': nodes[v[0]]=[*v[1:5],int(v[5]),int(v[6]),*v[7:]]
                elif tag=='E': edges.append([*v[:4],int(v[4]),*v[5:]])
                elif tag=='L': links[v[0]].append([int(v[1]),int(v[2]),int(v[3]),v[4]])
                elif tag=='R': resources.append(v)
                elif tag=='A': aliases[v[0]].add(v[1])
                elif tag=='U': gaps[v[0]].append([int(v[2]),v[3],v[4]])
    xml_resources(sources,nodes,edges,resources)
    # Intern paths and declaration IDs to keep large repositories small in the browser.
    idx={key:i for i,key in enumerate(nodes)}
    files=list(sources); paths={p:i for i,p in enumerate(files)}
    for n in nodes.values(): n[2]=idx.get(n[2],-1); n[3]=paths[n[3]]
    for alias,targets in aliases.items():
        if len(targets)==1: idx[alias]=idx[next(iter(targets))]
    resolved=[]
    for a,b,kind,file,line,receiver,args,ret in edges:
        if a in idx and b in idx:
            resolved.append([idx[a],idx[b],kind,paths[file],line,receiver,args,ret])
        elif a in idx: gaps[a].append([line,b.lstrip('~M'), '外部或合成声明' if b.startswith('~') else '目标未收录'])
    return {'files':files,'text':list(sources.values()),'nodes':list(nodes.values()),'edges':resolved,
            'links':{paths[f]:[[a,b,c,idx[t]] for a,b,c,t in values if t in idx] for f,values in links.items()},
            'gaps':{idx[k]:v for k,v in gaps.items() if k in idx}}

def worktree_tree(repo, snap, work, commit, exclude_paths):
    """Use the user's ignore rules and index flags, writing Git objects and index only in the clone."""
    index=work/'worktree-index'
    source_index=Path(os.fsdecode(git(repo,'rev-parse','--git-path','index').rstrip(b'\n')))
    if not source_index.is_absolute(): source_index=repo/source_index
    env=dict(os.environ,GIT_INDEX_FILE=str(index),GIT_OBJECT_DIRECTORY=str(snap/'.git/objects'))
    def isolated(*args):
        return git(repo,'-c','core.splitIndex=false','-c','core.hooksPath='+str(work/'no-hooks'),*args,env=env)
    if source_index.is_file():
        shutil.copyfile(source_index,index)
    else:
        isolated('read-tree',commit)
    exclusions=[':(top,exclude,literal)'+p for p in exclude_paths]
    isolated('add','-A','--','.',*exclusions)
    return isolated('write-tree').decode().strip()

def build(repo, ref, base=None, cp=None, *, exclude_paths=(), manifests=None):
    OUT.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='graph-reader-') as tmp:
        work=Path(tmp).resolve(); snap=work/'snapshot'
        commit=resolve(repo,'HEAD' if ref=='WORKTREE' else ref)
        subprocess.run(['git','clone','-q','--shared','--no-checkout','--',str(repo),str(snap)],check=True)
        if ref=='WORKTREE':
            tree=worktree_tree(repo,snap,work,commit,exclude_paths)
            git(snap,'read-tree',tree)
        else:
            git(snap,'read-tree',commit)
        tree=git(snap,'write-tree').decode().strip()
        if base: before=resolve(repo,base)
        elif ref=='WORKTREE': before=commit
        else:
            parents=git(repo,'show','-s','--format=%P',commit).decode().split()
            before=parents[0] if parents else git(snap,'mktree',input=b'').decode().strip()
        dest=graph_cache_path(tree,cp)
        old=graph_cache_path(tree,cp,schema='13')
        previous=graph_cache_path(tree,cp,schema='12')
        if not dest.exists() and (old.is_file() or previous.is_file()):
            root_tests=git(snap,'ls-files','-z','--','src/test/java').split(b'\0')
            if cp!='' and os.name!='nt' and not any(path.endswith(b'.java') for path in root_tests):
                if not old.is_file(): upgrade_cached_graph(previous.name,tree,cp)
                if old.is_file(): dest=old
        if not dest.exists():
            git(snap,'-c','core.symlinks=false','checkout-index','--all')
            paths=[os.fsdecode(p) for p in git(snap,'ls-files','-z').split(b'\0') if p]
            sources=load_sources(snap,paths)
            print(f'{ref}: 正在索引 {len(sources)} 个文本文件',flush=True)
            parts=collect_java(snap,work,sources,cp)
            graph=assemble(sources,parts)
            add_sql_graph(graph)
            add_method_flows(graph)
            print(f'{ref}: {len(graph["nodes"])} 个符号，{len(graph["edges"])} 条关系',flush=True)
            write_graph(dest,graph)
        if manifests is not None and dest.name not in manifests:
            # WORKTREE objects may exist only in this temporary clone. Save Git
            # identities (including mode, binary blobs and submodules) for the audit.
            entries = git(snap,'ls-tree','-rz',tree).split(b'\0')
            manifest = {}
            for raw in entries:
                if raw:
                    info, path = raw.split(b'\t',1)
                    mode, _, oid = info.decode('ascii').split()
                    manifest[os.fsdecode(path)] = mode+' '+oid
            manifests[dest.name] = manifest
        changes=changed(snap,before,tree)
        diff_id=hashlib.sha256((before+tree).encode()).hexdigest()[:18]
        atomic(OUT/(diff_id+'.diff.js'),('window.receiveDiff('+dump(changes)+');').encode())
        return {'ref':ref,'commit':commit,'tree':tree,'base':before,'graph':dest.name,'diff':diff_id+'.diff.js'}

def attach_base_graphs(repo,catalog,cp=None,*,manifests=None):
    """Offline file review needs the old call graph for deletions."""
    graphs={v['commit']:v['graph'] for v in catalog['versions'] if v['ref']!='WORKTREE'}
    bases={}
    for v in catalog['versions']:
        base=v['base']
        if base in bases: continue
        if base not in graphs:
            if subprocess.run(['git','-C',str(repo),'cat-file','-e',base+'^{commit}'],stderr=subprocess.DEVNULL).returncode: continue
            graphs[base]=build(repo,base,base,cp,manifests=manifests)['graph']
        bases[base]=graphs[base]
    catalog['baseGraphs']=bases

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('repo',type=Path); parser.add_argument('ref',nargs='*',default=['WORKTREE','HEAD'])
    parser.add_argument('--base'); parser.add_argument('--classpath')
    args=parser.parse_args(); repo=args.repo.resolve()
    meta=revisions(repo); meta['versions']=[]
    for ref in args.ref:
        meta['versions'].append(build(repo,ref,args.base,args.classpath))
    attach_base_graphs(repo,meta,args.classpath)
    atomic(OUT/'catalog.js',('window.catalog='+dump(meta)+';').encode())
