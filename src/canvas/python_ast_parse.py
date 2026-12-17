import ast
import json
import sys

MAX_BYTES = 262144
SKIP = {'ctx', 'type_comment', 'type_ignores'}


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.write('\n')


def convert(node):
    if isinstance(node, ast.AST):
        data = {}
        line = getattr(node, 'lineno', None)
        col = getattr(node, 'col_offset', None)
        if isinstance(line, int):
            data['line'] = line
        if isinstance(col, int):
            data['col'] = col
        for name, value in ast.iter_fields(node):
            if name in SKIP or name == 'kind':
                continue
            data[name] = convert(value)
        data['kind'] = type(node).__name__
        return data
    if isinstance(node, list):
        return [convert(item) for item in node]
    if node is None or isinstance(node, (str, float, bool)):
        return node
    if isinstance(node, int):
        if node.bit_length() > 53:
            raise ValueError('integer-too-large')
        return node
    if isinstance(node, bytes):
        return {'kind': 'Bytes'}
    if isinstance(node, complex):
        return {'kind': 'Complex'}
    return {'kind': 'Unknown', 'detail': type(node).__name__}


def main():
    source = sys.stdin.read()
    if len(source.encode('utf-8')) > MAX_BYTES:
        emit({'ok': False, 'error': 'syntax-error', 'line': 1, 'col': 0, 'detail': 'Source exceeds 256KB.'})
        return
    try:
        tree = ast.parse(source, mode='exec')
        emit({'ok': True, 'ast': convert(tree)})
    except SyntaxError as error:
        emit({
            'ok': False,
            'error': 'syntax-error',
            'line': error.lineno or 1,
            'col': error.offset or 0,
            'detail': error.msg or 'syntax-error',
        })
    except ValueError as error:
        emit({'ok': False, 'error': 'syntax-error', 'line': 1, 'col': 0, 'detail': str(error)})


if __name__ == '__main__':
    main()
