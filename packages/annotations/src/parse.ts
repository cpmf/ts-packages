/**
 * The whole grammar, and nothing else.
 *
 *     @name value
 *     @name: value
 *
 * Both become `{ name, value }`. A name with no value stays prose.
 */

import type { AnnotatedText, AnnotationIssue, ParseOptions, TextAnnotation } from './types.js';

/**
 * Limits, because this parses text from repositories nobody here wrote.
 *
 * Generous enough that no honest description approaches them: the longest in
 * the corpus is one sentence. Small enough that a hostile one costs nothing.
 */
const DEFAULTS: Required<ParseOptions> = {
    maxInput: 256 * 1024,
    maxLines: 10_000,
    maxAnnotations: 1_000,
};

/**
 * `@name` then either a colon (with optional space) or whitespace, then a value
 * that must START with a non-space character.
 *
 *     @owner Finance        ok
 *     @owner  Finance       ok
 *     @owner: Finance       ok
 *     @owner:Finance        ok
 *     @owner                no — no value, so it is prose
 *     @owner:               no
 *     @owner:               no, whitespace-only value
 *
 * `(\S.*)` is what enforces "only when there is an actual value", structurally,
 * rather than matching `.+` and discovering emptiness after a trim.
 *
 * NO LEADING WHITESPACE IS ALLOWED, deliberately. An indented `@something` is
 * far more often quoted text, a code sample or a continuation line than an
 * annotation. Widening this later is a compatible change; narrowing it would
 * break documents that already parse.
 */
const ANNOTATION = /^@([A-Za-z][A-Za-z0-9_-]*)(?::\s*|\s+)(\S.*)$/;

/**
 * An unmistakable attempt that produced nothing usable: a well-formed name, a
 * colon, and only whitespace after it.
 *
 * `@mention` is NOT this. Ordinary prose says `@someone` and means a person,
 * and a parser that flagged it would be correcting the author's English.
 */
const MALFORMED = /^@([A-Za-z][A-Za-z0-9_-]*):\s*$/;

/**
 * Split into lines without losing the caller's line endings in the count.
 *
 * CRLF matters here rather than being a portability nicety: this repository
 * holds files in both endings, many are written by tools on Windows, and
 * a splitter that only knew `\n` would leave a trailing `\r` on every line —
 * quietly defeating the `$` in both patterns above and making every annotation
 * in a CRLF description invisible.
 */
function splitLines(text: string): string[] {
    return text.split(/\r\n|\r|\n/);
}

export function parseAnnotatedText(text: string, options: ParseOptions = {}): AnnotatedText {
    const limits = { ...DEFAULTS, ...options };
    const issues: AnnotationIssue[] = [];

    // Not a string is not an error worth throwing over: a caller reading a
    // field out of somebody else's JSON gets null, a number or an object, and
    // a parser that threw would make one malformed node break a whole read.
    let input = typeof text === 'string' ? text : '';

    if (input.length > limits.maxInput) {
        issues.push({ code: 'INPUT_TRUNCATED', line: 0, raw: '' });
        input = input.slice(0, limits.maxInput);
    }

    // Trimmed, and `raw` is the trimmed string: see AnnotatedText.raw for why,
    // and for the one consequence — a round-trip normalises surrounding
    // whitespace.
    const raw = input.trim();

    const annotations: TextAnnotation[] = [];
    const proseLines: string[] = [];

    const lines = splitLines(raw);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const lineNumber = i + 1;

        // Past the line limit everything is prose, verbatim and unexamined.
        // Stopping the PARSE rather than the output is deliberate: the text is
        // still shown, it simply stops being interpreted.
        if (i >= limits.maxLines) {
            proseLines.push(line);
            continue;
        }

        const hit = annotations.length < limits.maxAnnotations ? ANNOTATION.exec(line) : null;
        if (hit) {
            const [, rawName, value] = hit;
            annotations.push({
                name: rawName.toLowerCase(),
                rawName,
                // Trailing whitespace only: the leading side is already
                // guaranteed non-space by the pattern, and trimStart() would be
                // a no-op that implied otherwise.
                value: value.trimEnd(),
                line: lineNumber,
                raw: line,
            });
            continue;
        }

        if (MALFORMED.test(line)) {
            issues.push({ code: 'MALFORMED_ANNOTATION', line: lineNumber, raw: line });
            // STILL PROSE. The line is reported, not consumed: a malformed
            // annotation that vanished from the text would lose the author's
            // words to a syntax rule they did not know they were breaking.
            proseLines.push(line);
            continue;
        }

        proseLines.push(line);
    }

    if (annotations.length >= limits.maxAnnotations) {
        issues.push({ code: 'TOO_MANY_ANNOTATIONS', line: 0, raw: '' });
    }

    return {
        raw,
        // Interior blank lines survive, because paragraph structure is meaning.
        // Only the edges are tidied, where removing an annotation can leave a
        // gap that was never the author's.
        prose: proseLines.join('\n').trim(),
        annotations,
        issues,
    };
}

/**
 * Values grouped by name, as a Map.
 *
 * A MAP, NOT AN OBJECT, and that is a safety decision rather than a taste one.
 * The grammar allows `@constructor`, `@toString` and `@valueOf` — the name must
 * start with a letter, which rules out `__proto__`, but not those. A consumer
 * writing `bag[a.name] = ...` on a plain object would be assigning over
 * Object.prototype members with text from a repository it did not write.
 *
 * Offering the grouped shape here means no consumer has to build it, and the
 * one that would have built it unsafely gets a Map instead.
 */
export function annotationMap(parsed: AnnotatedText): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const a of parsed.annotations) {
        const list = out.get(a.name);
        if (list) list.push(a.value);
        else out.set(a.name, [a.value]);
    }
    return out;
}

/**
 * Every value for one name, in source order.
 *
 * A convenience, and the one shape every consumer wanted immediately: names
 * repeat legitimately (two owners, three tags) so the primary result is a list
 * rather than a map, and this is the lookup that does not pretend otherwise.
 *
 * The name is matched normalised, so `get(text, 'Owner')` finds `@owner`.
 */
export function annotationValues(parsed: AnnotatedText, name: string): string[] {
    const wanted = name.toLowerCase();
    return parsed.annotations.filter((a) => a.name === wanted).map((a) => a.value);
}

/**
 * The first value for one name, or undefined.
 *
 * FIRST, not last, and not "the only one". A document with two `@owner` lines
 * is not an error this package can judge, so it reports the earlier and leaves
 * the policy to whoever knows what `@owner` means.
 */
export function annotationValue(parsed: AnnotatedText, name: string): string | undefined {
    return annotationValues(parsed, name)[0];
}
