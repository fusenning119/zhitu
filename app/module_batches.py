"""Build isolated javac source sets from Git paths and reactor POMs."""
import base64
import collections
import xml.etree.ElementTree as ET
from pathlib import Path, PurePosixPath

def write_batches(repo, work, paths, worker_count=2):
    def get(node, key, default=''):
        child = node.find('{*}' + key)
        return child.text.strip() if child is not None and child.text else default
    modules, coordinates = {}, {}
    for path in (p for p in paths if p.endswith('pom.xml')):
        if Path(path).name != 'pom.xml': continue
        try: pom = ET.parse(repo/path).getroot()
        except ET.ParseError: continue
        if not pom.tag.endswith('project'): continue
        module=str(PurePosixPath(path).parent)
        parent = pom.find('{*}parent')
        group = get(pom,'groupId') or (get(parent,'groupId') if parent is not None else '')
        key = (group,get(pom,'artifactId'))
        if key in coordinates: coordinates[key]=None
        else: coordinates[key]=module
        pkey=(get(parent,'groupId'),get(parent,'artifactId')) if parent is not None else None
        deps=[]
        for d in pom.findall('{*}dependencies/{*}dependency'):
            depgroup=get(d,'groupId').replace('${project.groupId}',group)
            deps.append(((depgroup,get(d,'artifactId')),get(d,'scope','compile'), get(d,'optional')=='true',get(d,'type')=='test-jar' or get(d,'classifier')=='tests'))
        modules[module]=(pkey,deps)
    def effective_deps(module):
        found=set()
        while module in modules and module not in found:
            found.add(module)
            parent,deps=modules[module]
            yield from deps
            module=coordinates.get(parent)
    def sources(module,tests):
        q=collections.deque([(module,tests,True)])
        seen=set()
        roots=[]
        while q:
            mod,is_test,is_root=q.popleft()
            if (mod,is_test) in seen: continue
            seen.add((mod,is_test))
            if is_test:
                test=repo/mod/'src/test/java'
                if test.is_dir():roots.append(str(test))
            main=repo/mod/'src/main/java'
            if main.is_dir():roots.append(str(main))
            for key,scope,optional,testjar in effective_deps(mod):
                if scope=='import' or ((scope=='test' and not (is_test and is_root)) or (not is_root and (scope=='provided' or optional))): continue
                target=coordinates.get(key)
                if target is not None: q.append((target,testjar,False))
        return list(dict.fromkeys(roots))
    files=[p for p in paths if p.endswith('.java') and Path(p).name != 'module-info.java']
    by=collections.defaultdict(list)
    for path in files:
        prefixed='/'+path
        is_test='/src/test/java/' in prefixed
        marker='/src/test/java/' if is_test else '/src/main/java/'
        if marker in prefixed: module=prefixed.split(marker,1)[0].lstrip('/') or '.'
        else: module=next((str(x) for x in PurePosixPath(path).parents if str(x) in modules),'.')
        by[(module,is_test)].append(path)
    # One compiler task per module and source set protects genuinely duplicated names in different modules.
    jobs=sorted(by, key=lambda k: (0 if k==('shenyu-plugin/shenyu-plugin-base',False) else 1, -len(by[k])))
    workers=min(worker_count,len(jobs))
    bins=[[] for _ in range(workers)]
    loads=[0]*workers
    for key in jobs:
        slot=loads.index(min(loads))
        bins[slot].append(key); loads[slot]+=len(by[key])
    def encoded(paths):
        return ','.join(base64.b64encode(path.encode('utf-8')).decode('ascii') for path in paths)
    for i,sets in enumerate(bins):
        with (work/f'batch{i}').open('w',encoding='ascii') as f:
            for module,tests in sets:
                roots=sources(module,tests)
                print(encoded(roots),encoded(by[(module,tests)]),sep='\t',file=f)
    return files, jobs, workers
