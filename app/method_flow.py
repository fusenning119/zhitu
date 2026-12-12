"""Attach parse-only Java method bodies to declarations from the same frozen source."""
import json
import subprocess
import tempfile
from collections import defaultdict
from pathlib import Path


def add_method_flows(graph):
    by_file = defaultdict(lambda: defaultdict(list))
    for node_id, node in enumerate(graph['nodes']):
        kind, name, _, file_id, start, end = node[:6]
        if kind in ('method', 'lambda'):
            by_file[file_id][(name, start, end)].append(node_id)

    flows = {}
    if by_file:
        with tempfile.TemporaryDirectory(prefix='reader-java-flow-') as directory:
            work = Path(directory)
            inputs = work / 'sources'
            inputs.mkdir()
            for file_id in by_file:
                # File names from Git are never used as paths on this machine.
                (inputs / f'{file_id}.java').write_bytes(graph['text'][file_id].encode('utf-8'))
            output = work / 'flow.json'
            subprocess.run(['javac', '-encoding', 'UTF-8', '-d', str(work),
                            str(Path(__file__).with_name('MethodFlow.java'))], check=True)
            subprocess.run(['java', '-Xmx768m', '-cp', str(work), 'MethodFlow',
                            str(inputs), str(output)], check=True)
            with output.open(encoding='utf-8') as stream:
                parsed = json.load(stream)
        for file_id, records in parsed.items():
            groups = defaultdict(list)
            for record in records:
                key = (record['name'], record['start'], record['end'])
                groups[key].append(record)
            for key, bodies in groups.items():
                declarations = by_file[int(file_id)].get(key, ())
                if len(declarations) != len(bodies):
                    # Incomplete declarations cannot safely disambiguate overloads or lambdas.
                    continue
                # SourceGraph visits declarations in javac tree order, including nested
                # lambdas with identical start/end lines. The second scan uses the same tree.
                for node_id, record in zip(declarations, bodies):
                    if 'body' in record:
                        flows[node_id] = record['body']
    graph['methodFlows'] = flows
    return len(flows)
