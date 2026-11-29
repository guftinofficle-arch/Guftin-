/**
 * Pure arithmetic helper for Karaboz's allowlisted calculator tool.
 * Deliberately has no React Native, storage, or network dependencies.
 */
export function calculate(source: string): number {
  if (!source.trim() || source.length > 160) throw new Error('Enter a short arithmetic expression.');
  const tokens = source.match(/\d+(?:\.\d+)?|[()+\-*/%]/g) ?? [];
  if (tokens.join('') !== source.replace(/\s+/g, '')) throw new Error('Only basic arithmetic is supported.');
  let index = 0;
  const primary = (): number => {
    const token = tokens[index++];
    if (token === '+' || token === '-') return (token === '-' ? -1 : 1) * primary();
    if (token === '(') {
      const value = sum();
      if (tokens[index++] !== ')') throw new Error('Missing closing parenthesis.');
      return value;
    }
    const value = Number(token);
    if (!Number.isFinite(value)) throw new Error('Invalid number.');
    return value;
  };
  const product = (): number => {
    let value = primary();
    while (['*', '/', '%'].includes(tokens[index])) {
      const operator = tokens[index++];
      const right = primary();
      if ((operator === '/' || operator === '%') && right === 0) throw new Error('Cannot divide by zero.');
      value = operator === '*' ? value * right : operator === '/' ? value / right : value % right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const operator = tokens[index++];
      const right = product();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  };
  const result = sum();
  if (index !== tokens.length || !Number.isFinite(result)) throw new Error('Invalid arithmetic expression.');
  return result;
}
