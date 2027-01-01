import { describe, expect, it } from 'vitest';
import { FilterError, compile, tokenize, tryCompile, type FieldSpec } from './index.js';

interface Node {
    kind: string;
    name: string;
    note?: string;
    exprs: string[];
    line: number;
    annotations: { name: string; value: string }[];
}

const spec: FieldSpec<Node> = {
    fields: {
        kind: (n) => [n.kind],
        name: (n) => [n.name],
        note: (n) => (n.note ? [n.note] : []),
        expr: (n) => n.exprs,
        line: (n) => [String(n.line)],
    },
    predicateFields: {
        annotation: {
            get: (n) => n.annotations,
            subfields: new Set(['name', 'value']),
        },
    },
    numeric: new Set(['line']),
    anyText: (n) => [n.kind, n.name, n.note ?? '', ...n.exprs].join(' '),
};

const node = (o: Partial<Node> = {}): Node => ({
    kind: 'Click', name: 'Click SAP button', exprs: [], line: 10, annotations: [], ...o,
});

const match = (text: string, n: Node) => compile(text, spec)(n, undefined as never);

describe('tokenize', () => {
    it('keeps quoted strings intact', () => {
        expect(tokenize('name == "two words"').map((t) => t.v)).toEqual(['name', '==', 'two words']);
    });
    it('splits operators even when unspaced', () => {
        expect(tokenize('line>=100').map((t) => t.v)).toEqual(['line', '>=', '100']);
    });
});

describe('comparison', () => {
    it('matches equality and substring', () => {
        expect(match('kind == Click', node())).toBe(true);
        expect(match('kind == If', node())).toBe(false);
        expect(match('name ~ sap', node())).toBe(true);
    });

    it('is case-insensitive on both sides', () => {
        expect(match('KIND == click', node())).toBe(true);
    });

    it('compares numeric fields as numbers, not strings', () => {
        // As strings, '9' > '100'. This is why `numeric` exists.
        expect(match('line > 100', node({ line: 9 }))).toBe(false);
        expect(match('line > 5', node({ line: 9 }))).toBe(true);
    });
});

describe('names and empty values', () => {
    interface Item { productName: string; size: string; parts: { partNo: string }[] }
    const items: FieldSpec<Item> = {
        fields: { productName: (n) => [n.productName], sizeKb: (n) => [n.size] },
        predicateFields: { usedPart: { get: (n) => n.parts, subfields: new Set(['partNo']), numeric: new Set(['partNo']) } },
        numeric: new Set(['sizeKb']),
        anyText: (n) => n.productName,
    };
    const item = (o: Partial<Item> = {}): Item => ({ productName: 'Lamp', size: '9', parts: [{ partNo: '12' }], ...o });
    const found = (text: string, n: Item) => compile(text, items)(n, undefined);

    it('finds a field whose name has capital letters, written in any case', () => {
        for (const name of ['productName', 'productname', 'PRODUCTNAME']) expect(found(`${name} == lamp`, item())).toBe(true);
        expect(found('sizeKb < 100', item())).toBe(true);
        expect(found('usedPart[partNo > 9]', item())).toBe(true);
        expect(found('usedpart[partno == 12.0]', item())).toBe(true);
    });

    it('refuses a vocabulary with two names that differ in case only', () => {
        const twice = { ...items, fields: { ...items.fields, productname: () => [] } };
        expect(() => compile('lamp', twice)).toThrow(/differ in case only/);
    });

    it('an empty value is no number, and so not 0', () => {
        const empty = item({ size: '' });
        for (const text of ['sizeKb == 0', 'sizeKb < 5', 'sizeKb >= 0', 'sizeKb <= 0']) expect(found(text, empty), text).toBe(false);
        expect(found('sizeKb != 0', empty)).toBe(true);
        expect(found('sizeKb == 0', item({ size: '0' }))).toBe(true);
        expect(() => compile('sizeKb == ""', items)).toThrow(/is a number/);
    });

    it('a word that every object knows is a plain word', () => {
        for (const word of ['constructor', 'toString', 'hasOwnProperty']) expect(found(word, item())).toBe(false);
        expect(found('constructor', item({ productName: 'The Constructor' }))).toBe(true);
    });
});

describe('collection semantics', () => {
    const twoExprs = node({ exprs: ['Config("timeout")', 'io_TransactionItem'] });

    it('== is existential: any value matches', () => {
        expect(match('expr == io_transactionitem', twoExprs)).toBe(true);
    });

    it('!= is universal: NO value matches — not "some value differs"', () => {
        // Asking "is there a value that differs from x" would be true whenever
        // a node has two different values; `==` and `!=` would both be true.
        expect(match('expr != io_transactionitem', twoExprs)).toBe(false);
    });

    it('!= is the exact negation of == on multi-valued fields', () => {
        // Single-quoted, because these values contain double quotes and the
        // tokenizer has no escape sequence — see the quoting test below.
        for (const q of ['io_transactionitem', 'nothing', 'config("timeout")']) {
            expect(match(`expr != '${q}'`, twoExprs))
                .toBe(!match(`expr == '${q}'`, twoExprs));
        }
    });

    it('single quotes carry a value containing double quotes', () => {
        // Not a corner case: expressions are full of quoted literals,
        // e.g. Config("timeout"). There is no escape sequence, so the other
        // quote character is the only way to express such a value.
        expect(match(`expr == 'Config("timeout")'`, twoExprs)).toBe(true);
        expect(match(`expr ~ '("timeout")'`, twoExprs)).toBe(true);
    });

    it('!~ is universal too', () => {
        expect(match('expr ~ config', twoExprs)).toBe(true);
        expect(match('expr !~ config', twoExprs)).toBe(false);
        expect(match('expr !~ zzz', twoExprs)).toBe(true);
    });

    it('an ABSENT field satisfies a negative test vacuously', () => {
        // A node with no annotation genuinely has no annotation equal to TODO.
        // Plain [].some(...) would say false.
        expect(match('note != TODO', node())).toBe(true);
        expect(match('note !~ TODO', node())).toBe(true);
    });

    it('an absent field fails a positive test', () => {
        expect(match('note == TODO', node())).toBe(false);
        expect(match('note ~ TODO', node())).toBe(false);
    });

    it('a bare field name tests presence', () => {
        expect(match('note', node())).toBe(false);
        expect(match('note', node({ note: 'TODO check this' }))).toBe(true);
    });
});

describe('correlated predicates', () => {
    const two = node({ annotations: [{ name: 'a', value: 'x' }, { name: 'b', value: 'y' }] });

    it('correlates conjuncts against the SAME element', () => {
        expect(match('annotation[name==a && value==y]', two)).toBe(false);
        expect(match('annotation[name==a && value==x]', two)).toBe(true);
        expect(match('annotation[name==b && value==y]', two)).toBe(true);
    });

    it('accepts a single clause with no &&', () => {
        expect(match('annotation[name==a]', two)).toBe(true);
        expect(match('annotation[name==z]', two)).toBe(false);
    });

    it('accepts 3+ conjuncts', () => {
        const n = node({ annotations: [{ name: 'a', value: 'x' }] });
        expect(match('annotation[name==a && value==x && name==a]', n)).toBe(true);
        expect(match('annotation[name==a && value==x && name==z]', n)).toBe(false);
    });

    it('an empty array fails every predicate — existential over nothing', () => {
        expect(match('annotation[name==a]', node())).toBe(false);
    });

    it('handles repeated annotation names as separate records, not a map', () => {
        const dp = node({ annotations: [
            { name: 'dataprotection', value: 'PII' },
            { name: 'dataprotection', value: 'financial' },
        ] });
        expect(match('annotation[name==dataprotection && value==financial]', dp)).toBe(true);
        expect(match('annotation[name==dataprotection && value==PII]', dp)).toBe(true);
        expect(match('annotation[name==dataprotection && value==health]', dp)).toBe(false);
    });

    it('negates with ! at the expression level', () => {
        expect(match('!annotation[name==a && value==x]', two)).toBe(false);
        expect(match('!annotation[name==z]', two)).toBe(true);
    });

    it('is case-insensitive for subfield name and value', () => {
        expect(match('ANNOTATION[NAME==A && VALUE==X]', two)).toBe(true);
    });

    it('rejects empty brackets', () => {
        expect(() => compile('annotation[]', spec)).toThrow(/empty predicate/);
    });

    it('rejects the bare form — no unambiguous meaning without brackets', () => {
        expect(() => compile('annotation', spec)).toThrow(/needs a predicate/);
        expect(() => compile('annotation == x', spec)).toThrow(/needs a predicate/);
    });

    it('rejects an unknown predicate field', () => {
        expect(() => compile('nope[name==x]', spec)).toThrow(FilterError);
    });

    it('rejects an unknown subfield', () => {
        expect(() => compile('annotation[bogus==x]', spec)).toThrow(/unknown subfield/);
    });

    it('rejects a missing operator', () => {
        expect(() => compile('annotation[name]', spec)).toThrow(/expected operator/);
    });

    it('rejects unbalanced brackets', () => {
        expect(() => compile('annotation[name==a', spec)).toThrow(/missing \]/);
    });
});

describe('boolean structure', () => {
    it('applies and/or/not with correct precedence', () => {
        const n = node({ line: 120 });
        expect(match('kind == Click and line > 100', n)).toBe(true);
        expect(match('kind == If or line > 100', n)).toBe(true);
        expect(match('not kind == If', n)).toBe(true);
        // and binds tighter than or
        expect(match('kind == If and line > 1000 or kind == Click', n)).toBe(true);
    });

    it('accepts the symbolic forms', () => {
        expect(match('kind == Click && line > 5', node())).toBe(true);
        expect(match('kind == If || kind == Click', node())).toBe(true);
        expect(match('! kind == If', node())).toBe(true);
    });

    it('honours parentheses', () => {
        const n = node({ line: 120 });
        expect(match('(kind == If or kind == Click) and line > 100', n)).toBe(true);
        expect(match('(kind == If or kind == While) and line > 100', n)).toBe(false);
    });
});

describe('bare words', () => {
    it('search the item text when no field is given', () => {
        expect(match('sap', node())).toBe(true);
        expect(match('nonesuch', node())).toBe(false);
    });
    it('a quoted bare word is a search, not a field', () => {
        expect(match('"Click SAP"', node())).toBe(true);
    });
});

describe('errors', () => {
    it('rejects an unknown field', () => {
        expect(() => compile('nope == 1', spec)).toThrow(FilterError);
        expect(() => compile('nope == 1', spec)).toThrow(/unknown field/);
    });
    it('rejects a dangling operator and unbalanced parens', () => {
        expect(() => compile('kind ==', spec)).toThrow(/missing value/);
        expect(() => compile('(kind == Click', spec)).toThrow(/missing \)/);
        expect(() => compile('kind == Click)', spec)).toThrow(/unexpected/);
    });

    // Each of these was once accepted and gave a wrong or an empty result.
    it('a single = is a mistake, not nothing', () => {
        for (const text of ['kind =', 'kind = Click', 'kind=Click', 'annotation[name = a]']) {
            expect(() => compile(text, spec), text).toThrow(/write == to compare/);
        }
        expect(() => compile('kind == a = b', spec)).toThrow(/unexpected: =/);
        expect(match('name ~ "a=b"', node({ name: 'a=b' }))).toBe(true);
    });

    it('reports a quote that is not closed', () => {
        for (const text of ['kind == "Click', "kind == 'Click", 'kind == "Click and line > 5', '"two words', 'kind == "']) {
            expect(() => compile(text, spec), text).toThrow(/missing closing quote/);
        }
        expect(match("don't", node({ name: "I don't" }))).toBe(true);
        expect(match('name ~ "it\'s"', node({ name: "it's" }))).toBe(true);
    });

    it('reports a comparison that can never match', () => {
        for (const op of ['>', '<', '>=', '<=']) {
            expect(() => compile(`kind ${op} 5`, spec)).toThrow(/kind is text/);
            expect(() => compile(`annotation[value ${op} 5]`, spec)).toThrow(/value is text/);
            expect(() => compile(`line ${op} abc`, spec)).toThrow(/line is a number, and "abc" is not/);
        }
        expect(() => compile('line == abc', spec)).toThrow(/is a number/);
        expect(match('line ~ 1', node({ line: 10 }))).toBe(true);
        expect(match('line >= -5.5', node({ line: 10 }))).toBe(true);
    });

    it('a sign or a word of the language is a value only in quotes', () => {
        for (const sign of [')', '(', ']', '==', '!', 'and', 'OR', 'not', '&&', '||']) {
            expect(() => compile(`kind == ${sign}`, spec), sign).toThrow(/missing value after ==/);
            expect(match(`kind == "${sign}"`, node({ kind: sign })), sign).toBe(true);
        }
        for (const text of ['and', '== Click', ')', 'kind == Click and or line > 5']) {
            expect(() => compile(text, spec), text).toThrow(/unexpected/);
        }
        expect(() => compile('(kind == Click ")"', spec)).toThrow(/missing \)/);
    });

    it('tryCompile reports instead of throwing, for a filter box', () => {
        // Every prefix of a real filter is typed at some point; most are invalid.
        const r = tryCompile('kind ==', spec);
        expect(r.pred).toBeNull();
        expect(r.error).toMatch(/missing value/);
    });

    it('tryCompile treats empty input as "no filter", not an error', () => {
        expect(tryCompile('   ', spec)).toEqual({ pred: null, error: '' });
    });
});
