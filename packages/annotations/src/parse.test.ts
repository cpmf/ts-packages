import { describe, expect, it } from 'vitest';
import { annotationMap, annotationValue, annotationValues, parseAnnotatedText } from './parse.js';

const parse = parseAnnotatedText;

describe('the grammar, and only the grammar', () => {
    it('accepts both delimiters, with or without a space', () => {
        const r = parse([
            '@owner Finance',
            '@owner2  Finance',
            '@owner3: Finance',
            '@owner4:Finance',
        ].join('\n'));
        expect(r.annotations.map((a) => a.value)).toEqual(['Finance', 'Finance', 'Finance', 'Finance']);
    });

    it('leaves a name with no value as prose', () => {
        // The rule that keeps this out of ordinary writing: "@someone" is a
        // person in a sentence far more often than it is an annotation.
        const r = parse('@owner\n@mention\nplain text');
        expect(r.annotations).toEqual([]);
        expect(r.prose).toBe('@owner\n@mention\nplain text');
    });

    it('leaves a colon with nothing after it as prose, and reports it', () => {
        const r = parse('@owner:');
        expect(r.annotations).toEqual([]);
        expect(r.issues).toEqual([{ code: 'MALFORMED_ANNOTATION', line: 1, raw: '@owner:' }]);
        // Reported, NOT consumed. A line that vanished would lose the author's
        // words to a syntax rule they did not know they were breaking.
        expect(r.prose).toBe('@owner:');
    });

    it('treats a whitespace-only value as no value', () => {
        const r = parse('@owner:   ');
        expect(r.annotations).toEqual([]);
        expect(r.issues[0].code).toBe('MALFORMED_ANNOTATION');
    });

    it('does not recognise an indented annotation', () => {
        // Indented text is quoted material, a code sample or a continuation far
        // more often than an annotation. Widening later is compatible;
        // narrowing later would break documents that already parse.
        //
        // The indented line must sit AWAY from the document's edges: the outer
        // trim() only strips the whole input's leading and trailing whitespace,
        // so an indented line that is also the first or last line would have
        // its indentation trimmed away before the per-line check ever runs —
        // testing the wrong thing.
        const r = parse('Intro.\n  @owner Finance\nOutro.');
        expect(r.annotations).toEqual([]);
        expect(r.prose).toContain('@owner Finance');
    });

    it('requires the name to start with a letter', () => {
        const r = parse('@1owner Finance\n@_owner Finance\n@-owner Finance');
        expect(r.annotations).toEqual([]);
    });
});

describe('names carry no meaning here', () => {
    it('accepts names it has never heard of', () => {
        // The package's whole reason to exist: no registry, no allow-list, and
        // no parameter through which a caller could supply one.
        const r = parse([
            'Hello.',
            '',
            '@foo one',
            '@Acme-Policy: two',
            '@x_custom three',
        ].join('\n'));
        expect(r.annotations).toMatchObject([
            { name: 'foo', rawName: 'foo', value: 'one' },
            { name: 'acme-policy', rawName: 'Acme-Policy', value: 'two' },
            { name: 'x_custom', rawName: 'x_custom', value: 'three' },
        ]);
    });

    it('normalises the name for lookup and keeps what was typed', () => {
        const r = parse('@Owner Finance');
        expect(r.annotations[0]).toMatchObject({ name: 'owner', rawName: 'Owner' });
        expect(annotationValue(r, 'OWNER')).toBe('Finance');
    });

    it('keeps repeats, in source order', () => {
        const r = parse('@tag b\n@tag a\n@tag c');
        expect(annotationValues(r, 'tag')).toEqual(['b', 'a', 'c']);
        // First, not last, and not "the only one" — two owners is not an error
        // this package is entitled to judge.
        expect(annotationValue(r, 'tag')).toBe('b');
    });
});

describe('raw is authoritative', () => {
    it('preserves the source line for each annotation', () => {
        const r = parse('@owner: Finance');
        expect(r.annotations[0].raw).toBe('@owner: Finance');
        // Which delimiter was used is recoverable ONLY from raw — the parsed
        // fields are identical for both spellings.
        expect(parse('@owner Finance').annotations[0].value)
            .toBe(parse('@owner: Finance').annotations[0].value);
    });

    it('numbers lines from raw, not from the caller input', () => {
        const r = parse('\n\n\nHello.\n@owner Finance');
        expect(r.raw.startsWith('Hello.')).toBe(true);
        expect(r.annotations[0].line).toBe(2);
        expect(r.raw.split('\n')[r.annotations[0].line - 1]).toBe('@owner Finance');
    });

    it('trims the input, and that is the one deviation from byte-for-byte', () => {
        const r = parse('   \n  Hello.  \n  ');
        expect(r.raw).toBe('Hello.');
    });

    it('keeps interior blank lines in prose and tidies only the edges', () => {
        const r = parse('@owner Finance\n\nOne.\n\nTwo.\n');
        expect(r.prose).toBe('One.\n\nTwo.');
    });
});

describe('line endings', () => {
    it('handles CRLF without leaving a carriage return on the value', () => {
        // Not a portability nicety: text is often written on Windows, this
        // repository holds files in both endings, and a splitter that only knew
        // \n would leave \r before the $ and make every annotation invisible.
        const r = parse('Hello.\r\n@owner Finance\r\n@tag x\r\n');
        expect(r.annotations.map((a) => a.value)).toEqual(['Finance', 'x']);
        expect(r.annotations[0].line).toBe(2);
    });

    it('handles a lone CR', () => {
        expect(parse('a\r@owner Finance').annotations[0].value).toBe('Finance');
    });
});

describe('input nobody here wrote', () => {
    it('does not throw on a value that is not a string', () => {
        // A caller reading a field out of somebody else's JSON gets null, a
        // number or an object. One malformed node must not break a whole read.
        for (const bad of [null, undefined, 42, {}, [], true]) {
            const r = parse(bad as unknown as string);
            expect(r.raw).toBe('');
            expect(r.annotations).toEqual([]);
        }
    });

    it('truncates oversized input and says so', () => {
        const r = parse('x'.repeat(300_000));
        expect(r.issues.map((i) => i.code)).toContain('INPUT_TRUNCATED');
        expect(r.raw.length).toBeLessThanOrEqual(256 * 1024);
    });

    it('stops collecting annotations at the limit, and still returns the text', () => {
        const many = Array.from({ length: 1_500 }, (_, i) => `@tag${i} v`).join('\n');
        const r = parse(many);
        expect(r.annotations.length).toBe(1_000);
        expect(r.issues.map((i) => i.code)).toContain('TOO_MANY_ANNOTATIONS');
        // Refusing to show any of it would be a denial of the panel rather than
        // of the parser.
        expect(r.prose.length).toBeGreaterThan(0);
    });

    it('stops PARSING past the line limit but keeps the text as prose', () => {
        const lines = Array.from({ length: 20 }, () => 'text').concat('@owner Finance');
        const r = parse(lines.join('\n'), { maxLines: 5 });
        expect(r.annotations).toEqual([]);
        expect(r.prose).toContain('@owner Finance');
    });

    it('finishes promptly on input built to make a regex backtrack', () => {
        // The patterns are believed linear; believed is not measured. Each of
        // these targets a different part: a long name, a long whitespace run
        // before $, a long value, and many near-misses.
        const hostile = [
            '@' + 'a'.repeat(50_000),
            '@a:' + ' '.repeat(50_000),
            '@a ' + 'b'.repeat(50_000),
            ('@a:' + ' '.repeat(200) + '\n').repeat(200),
            '@' + 'a-'.repeat(25_000) + ':',
        ];
        for (const text of hostile) {
            const started = Date.now();
            parse(text);
            expect(Date.now() - started).toBeLessThan(1_000);
        }
    });

    it('values are returned VERBATIM and are not sanitised', () => {
        // Stated as a test so no consumer assumes otherwise: this is untrusted
        // text, and escaping belongs to whoever renders it.
        const r = parse('@doc <img src=x onerror=alert(1)>');
        expect(r.annotations[0].value).toBe('<img src=x onerror=alert(1)>');
    });
});

describe('grouping is a Map, deliberately', () => {
    it('groups values by normalised name', () => {
        const m = annotationMap(parse('@tag a\n@Tag b\n@other c'));
        expect(m.get('tag')).toEqual(['a', 'b']);
        expect(m.get('other')).toEqual(['c']);
    });

    it('survives names that collide with Object.prototype', () => {
        // The grammar rules out __proto__ (it must start with a letter) but not
        // these. A consumer writing bag[name] on a plain object would be
        // assigning over prototype members with text from a foreign repository.
        const m = annotationMap(parse('@constructor x\n@toString y\n@valueOf z'));
        expect(m.get('constructor')).toEqual(['x']);
        expect(m.get('tostring')).toEqual(['y']);
        expect(m.size).toBe(3);
    });
});
