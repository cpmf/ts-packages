import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as api from './index.js';

/**
 * "No vocabulary, no dependencies" is the entire reason this is a package
 * rather than a helper inside whichever consumer needed it first. A comment
 * decays the moment someone needs `@ignore` in a hurry; a failing test does
 * not.
 */

const SRC = import.meta.dirname;
const sources = readdirSync(SRC).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

function importsOf(text: string): string[] {
    const out: string[] = [];
    const re = /^\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) out.push(m[1]);
    return out;
}

describe('the vocabulary-free boundary', () => {
    it('has sources to check, so this suite cannot pass by finding nothing', () => {
        expect(sources.length).toBeGreaterThanOrEqual(2);
    });

    it('imports nothing outside this package', () => {
        for (const f of sources) {
            for (const spec of importsOf(read(f))) {
                expect(spec.startsWith('./') || spec.startsWith('../'), `${f} imports ${spec}`).toBe(true);
            }
        }
    });

    it('does no I/O', () => {
        // A parser that reads a file has a filesystem in its semantics, and
        // every consumer inherits it. This takes a string and returns a value.
        for (const f of sources) {
            const text = read(f);
            for (const banned of ['node:fs', 'node:path', 'node:http', 'fs', 'path', 'http', 'https']) {
                expect(importsOf(text), f).not.toContain(banned);
            }
        }
    });

    it('names no vendor and no framework in code', () => {
        // Prose may explain WHY a decision was taken — a named example
        // in a comment is evidence, not a leak. Code may not: no branch, no
        // constant, no identifier may be specific to a consumer's vocabulary.
        for (const f of sources) {
            const code = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
            for (const vendor of [/\buipath/i, /\bstudio\b/i, /\bui-model\b/i, /\bworkflow\b/i]) {
                expect(vendor.test(code), `${f} names ${vendor}`).toBe(false);
            }
        }
    });

    it('declares no runtime dependencies', () => {
        const pkg = JSON.parse(readFileSync(join(SRC, '..', 'package.json'), 'utf8'));
        expect(pkg.dependencies ?? {}).toEqual({});
    });

    it('the public API has no vocabulary parameter', () => {
        // The structural version of "no registry": parseAnnotatedText takes
        // only the text (and size limits, which are not vocabulary) — never a
        // list of known names, never a registration function. If a second
        // parameter naming annotations ever appears here, the boundary already
        // broke before this test could catch it; it exists to make that change
        // visible in a diff review, not to detect it after the fact.
        const src = sources.map(read).join('\n');
        expect(src).not.toMatch(/registerAnnotation/);
        expect(src).not.toMatch(/knownAnnotations/);
        expect(src).not.toMatch(/allowedNames/);
        expect(src).not.toMatch(/KNOWN_ANNOTATIONS/);
    });

    it('exports exactly the declared surface', () => {
        expect(Object.keys(api).sort()).toEqual([
            'annotationMap', 'annotationValue', 'annotationValues', 'parseAnnotatedText',
        ]);
    });
});
