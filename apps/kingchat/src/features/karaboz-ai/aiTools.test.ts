import { calculate } from './calculator';
const checks: Array<[string, () => boolean]> = [
 ['precedence', () => calculate('2 + 3 * 4') === 14],
 ['parentheses', () => calculate('(2 + 3) * 4') === 20],
 ['decimals', () => calculate('2.5 * 4') === 10],
 ['unary', () => calculate('-5 + 8') === 3],
 ['reject code', () => { try { calculate('globalThis.process.exit()'); return false; } catch { return true; } }],
 ['reject divide zero', () => { try { calculate('5 / 0'); return false; } catch { return true; } }],
];
for (const [name, check] of checks) if (!check()) throw new Error('Failed: '+name);
console.log(`Karaboz tool tests passed (${checks.length} checks).`);
