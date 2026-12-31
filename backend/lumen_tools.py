"""Small, dependency-free offline utilities shared by Lumen AI surfaces."""
import ast
import math
import operator


_BINARY = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
_UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}


def safe_calculate(expression: str):
    """Evaluate basic arithmetic without eval, names, calls, or attribute access."""
    expression = str(expression).strip()
    if not expression or len(expression) > 160:
        raise ValueError('Enter an arithmetic expression under 160 characters.')
    try:
        tree = ast.parse(expression, mode='eval')
    except (SyntaxError, ValueError) as exc:
        raise ValueError('Use numbers, parentheses, and + - * / // % ** operators.') from exc
    if sum(1 for _ in ast.walk(tree)) > 64:
        raise ValueError('Expression is too complex.')

    def visit(node, depth=0):
        if depth > 24:
            raise ValueError('Expression is too deeply nested.')
        if isinstance(node, ast.Expression):
            return visit(node.body, depth + 1)
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            return node.value
        if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY:
            return _UNARY[type(node.op)](visit(node.operand, depth + 1))
        if isinstance(node, ast.BinOp) and type(node.op) in _BINARY:
            left, right = visit(node.left, depth + 1), visit(node.right, depth + 1)
            if isinstance(node.op, ast.Pow) and (abs(right) > 100 or abs(left) > 1e20):
                raise ValueError('Power is too large.')
            result = _BINARY[type(node.op)](left, right)
            if isinstance(result, (int, float)) and (not math.isfinite(result) or abs(result) > 1e100):
                raise ValueError('Result is too large.')
            return result
        raise ValueError('Only basic arithmetic is allowed.')

    try:
        return visit(tree)
    except ZeroDivisionError as exc:
        raise ValueError('Cannot divide by zero.') from exc
    except OverflowError as exc:
        raise ValueError('Result is too large.') from exc
