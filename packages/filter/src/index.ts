/**
 * A display-filter style language, generic over what it filters.
 *
 *     kind == Click              name ~ transaction
 *     line > 100 and name ~ init not kind == LogMessage
 *     state == unknown or version ~ 22.4
 *
 * The split that makes sharing possible: **the parser is generic and the
 * vocabulary is domain-specific**. A caller supplies a `FieldSpec` mapping field
 * names to values; everything else — tokenising, precedence, negation, numeric
 * comparison — lives here and is tested once.
 *
 * ── COLLECTION SEMANTICS ─────────────────────────────────────────────────────
 *
 * A field yields a LIST of values (a node has many properties, a page many
 * links). Positive and negative operators must quantify over that list
 * differently. Using `some` for both would be wrong:
 *
 *     vals.some(v => op === '==' ? v === x : v !== x)
 *
 * On a node with two expressions, `expr == "a"` and `expr != "a"` would then BOTH
 * be true — "some value equals a" and "some value differs from a" are not
 * opposites. And `note != "TODO"` would be FALSE for a node with no note,
 * because `[].some(...)` is false, so absent fields could never satisfy a
 * negative test.
 *
 * The rule here:
 *
 *     positive ops (== ~ > < >= <=)   EXISTENTIAL — at least one value matches
 *     negative ops (!= !~)            UNIVERSAL   — NO value matches
 *
 * so `!=` is the exact negation of `==`, and an empty list satisfies every
 * negative test vacuously, which is what "this node has no note equal to TODO"
 * should mean.
 */

/** Thrown for a filter that cannot be parsed. Message is shown to the user. */
export class FilterError extends Error {}

export interface FieldSpec<T, C = undefined> {
    /**
     * Field name -> the values it yields for one item. Returning `[]` means the
     * item has no such field, which satisfies negative tests and fails positive
     * ones. Names may be written in any case; a filter finds them in any case,
     * so two names may not differ in case only.
     */
    readonly fields: Readonly<Record<string, (item: T, ctx: C) => string[]>>;
    /**
     * Array-of-object fields, addressable only through the bracket form
     * `name[sub op val && ...]`. Deliberately a separate namespace from
     * `fields`: flattening an object array into `fields`' `string[]` contract
     * would let unrelated properties of DIFFERENT array elements each satisfy
     * one half of a conjunction — the same defect the collection semantics
     * above exist to prevent, one level down. A bracket predicate correlates
     * every conjunct against the SAME element instead. See `compile`.
     */
    readonly predicateFields?: Readonly<Record<string, PredicateFieldSpec<T, C>>>;
    /** Fields compared numerically rather than as text. */
    readonly numeric?: ReadonlySet<string>;
    /** Haystack for a bare word with no field, e.g. `SAP`. */
    readonly anyText: (item: T, ctx: C) => string;
}

export interface PredicateFieldSpec<T, C = undefined> {
    /** Item -> one record per correlated object (e.g. one per annotation). */
    readonly get: (item: T, ctx: C) => ReadonlyArray<Readonly<Record<string, string>>>;
    /** Subfield names valid inside `[...]` for this field. */
    readonly subfields: ReadonlySet<string>;
    /** Subfields compared numerically rather than as text. */
    readonly numeric?: ReadonlySet<string>;
}

export type Predicate<T, C = undefined> = (item: T, ctx: C) => boolean;

const OPS = ['>=', '<=', '!=', '==', '!~', '~', '>', '<'] as const;
type Op = (typeof OPS)[number];
const NEGATIVE = new Set<Op>(['!=', '!~']);
const CONTAINS = new Set<Op>(['~', '!~']);
const ORDER = new Set<Op>(['>', '<', '>=', '<=']);
/** What has a meaning of its own, and is a value or a search word only in quotes. */
const SIGNS = new Set<string>([...OPS, '=', '(', ')', '[', ']', '!', '&&', '||', 'and', 'or', 'not']);

interface Token { v: string; quoted?: boolean }

/**
 * Quoted strings stay intact; operators split even when unspaced.
 *
 * The bare-word class excludes operator characters, so `line>=100` tokenizes as
 * three tokens rather than one. Without that exclusion the greedy `[^\s()]+`
 * alternative swallows the operator and the whole expression becomes a single
 * bare word — a silent full-text search instead of the comparison the user
 * asked for.
 *
 * The cost is that an UNQUOTED value cannot contain `< > = ! ~`. Quote such
 * values; note there is no escape sequence, so a value containing double quotes
 * must be written in single quotes and vice versa.
 */
export function tokenize(text: string): Token[] {
    // `!` must come AFTER `!=` and `!~` so the longest operator wins, and must be
    // listed at all: excluding it from the bare-word class without adding it here
    // made the `!` spelling of NOT unmatchable. `[` and `]` are excluded from the
    // bare-word class the same way `(` and `)` already are, for the bracket
    // predicate form `name[sub op val]`. A single `=` is no operator, but it has
    // to come out as a token: what is skipped here can never be reported.
    const re = /\s*("([^"]*)"|'([^']*)'|>=|<=|!=|==|!~|~|>|<|!|=|\(|\)|\[|\]|[^\s()[\]<>=!~]+)/g;
    const out: Token[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        if (m[2] !== undefined) out.push({ v: m[2], quoted: true });
        else if (m[3] !== undefined) out.push({ v: m[3], quoted: true });
        else out.push({ v: m[1] });
    }
    return out;
}

/** An empty text is no number. `Number('')` is 0, which would make it equal to 0. */
const asNumber = (text: string): number => (text.trim() === '' ? NaN : Number(text));

/** Lower-case name -> the name as the vocabulary writes it. */
function namesOf(names: Iterable<string>, what: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const name of names) {
        const other = out.get(name.toLowerCase());
        if (other !== undefined) throw new Error(`${what} ${other} and ${name} differ in case only`);
        out.set(name.toLowerCase(), name);
    }
    return out;
}

const isNumeric = (numeric: ReadonlySet<string> | undefined, name: string): boolean =>
    !!numeric && [...numeric].some((one) => one.toLowerCase() === name.toLowerCase());

/**
 * The POSITIVE comparison for one op, against one scalar. Shared by the flat
 * `field op value` path (which quantifies this over a list — see the
 * collection-semantics doc above) and the bracket-predicate path (which
 * applies it, with its own negation, to a single correlated object).
 */
function applyOp(op: Op, raw: string, value: string, numeric: boolean): boolean {
    const v = String(raw).toLowerCase();
    switch (op) {
        case '==': case '!=':
            return numeric ? asNumber(v) === asNumber(value) : v === value;
        case '~': case '!~':
            return v.includes(value);
        case '>': return asNumber(v) > asNumber(value);
        case '<': return asNumber(v) < asNumber(value);
        case '>=': return asNumber(v) >= asNumber(value);
        case '<=': return asNumber(v) <= asNumber(value);
    }
}

/**
 * Compile filter text into a predicate. Throws `FilterError` on bad input.
 *
 * Returns a closure rather than a syntax tree so it can be applied per item with
 * no re-interpretation, which is what makes filtering on every keystroke cheap.
 */
export function compile<T, C = undefined>(
    text: string,
    spec: FieldSpec<T, C>,
): Predicate<T, C> {
    const fieldNames = namesOf(Object.keys(spec.fields), 'the fields');
    const predicateNames = namesOf(Object.keys(spec.predicateFields ?? {}), 'the fields');
    const tokens = tokenize(text);
    let i = 0;
    const peek = (): Token | null => (i < tokens.length ? tokens[i] : null);
    const eat = (): Token | undefined => tokens[i++];
    const isWord = (t: Token | null, w: string): boolean =>
        !!t && !t.quoted && t.v.toLowerCase() === w;
    const isSign = (t: Token): boolean => !t.quoted && SIGNS.has(t.v.toLowerCase());

    // A closed quote never leaves its quote character at the start of a word.
    const open = tokens.find((t) => !t.quoted && /^["']/.test(t.v));
    if (open) throw new FilterError(`missing closing quote: ${open.v}`);

    /**
     * The value after an operator, in lower case. Everything that could never
     * match is an error here: an empty result would look like an answer.
     */
    function eatValue(op: Op, name: string, numeric: boolean): string {
        const t = eat();
        if (!t) throw new FilterError(`missing value after ${op}`);
        if (isSign(t)) throw new FilterError(`missing value after ${op}; to look for ${t.v} itself, write "${t.v}"`);
        if (ORDER.has(op) && !numeric) throw new FilterError(`${name} is text, and ${op} compares numbers`);
        if (numeric && !CONTAINS.has(op) && Number.isNaN(asNumber(t.v))) {
            throw new FilterError(`${name} is a number, and "${t.v}" is not`);
        }
        return t.v.toLowerCase();
    }

    function parseOr(): Predicate<T, C> {
        let left = parseAnd();
        while (isWord(peek(), 'or') || isWord(peek(), '||')) {
            eat();
            const right = parseAnd();
            const l = left;
            left = (n, d) => l(n, d) || right(n, d);
        }
        return left;
    }

    function parseAnd(): Predicate<T, C> {
        let left = parseNot();
        while (isWord(peek(), 'and') || isWord(peek(), '&&')) {
            eat();
            const right = parseNot();
            const l = left;
            left = (n, d) => l(n, d) && right(n, d);
        }
        return left;
    }

    function parseNot(): Predicate<T, C> {
        if (isWord(peek(), 'not') || isWord(peek(), '!')) {
            eat();
            const inner = parseNot();
            return (n, d) => !inner(n, d);
        }
        return parsePrimary();
    }

    function parsePrimary(): Predicate<T, C> {
        const t = eat();
        if (!t) throw new FilterError('unexpected end of filter');

        if (!t.quoted && t.v === '(') {
            const inner = parseOr();
            const close = eat();
            if (!close || close.quoted || close.v !== ')') throw new FilterError('missing )');
            return inner;
        }
        if (isSign(t)) throw new FilterError(`unexpected: ${t.v}; to look for it, write "${t.v}"`);
        if (isWord(peek(), '=')) throw new FilterError(`write == to compare, e.g. ${t.v} == x`);

        // Looked up among the vocabulary's own names only, so that a word such
        // as `constructor` stays a word.
        const field = t.quoted ? undefined : fieldNames.get(t.v.toLowerCase());
        const predicateName = t.quoted ? undefined : predicateNames.get(t.v.toLowerCase());
        const predicateSpec = predicateName === undefined ? undefined : spec.predicateFields?.[predicateName];
        const next = peek();

        // Bracket predicate: `name[sub op val && ...]`, correlated against one
        // element of the array `predicateSpec.get` returns — never independent
        // existential tests over each subfield, which would let two DIFFERENT
        // elements each satisfy one half of the conjunction.
        if (predicateSpec && next && !next.quoted && next.v === '[') {
            eat();
            return parsePredicate(t.v, predicateSpec);
        }
        // A predicate field used without brackets has no unambiguous meaning
        // (which subfield would `annotation == x` even mean?) so it is always
        // an error, whether or not an operator follows — never silently
        // falls back to a free-text search on the field name.
        if (predicateSpec) {
            throw new FilterError(`${t.v} needs a predicate, e.g. ${t.v}[name==x]`);
        }

        const op: Op | null =
            next && !next.quoted && (OPS as readonly string[]).includes(next.v)
                ? (eat()!.v as Op)
                : null;

        // Bare field name: "does it have one".
        if (field !== undefined && !op) {
            return (n, d) => spec.fields[field](n, d).some((v) => v !== '');
        }

        if (op) {
            if (field === undefined) throw new FilterError(`unknown field: ${t.v}`);
            const numeric = isNumeric(spec.numeric, field);
            const value = eatValue(op, field, numeric);
            const negative = NEGATIVE.has(op);
            const matches = (raw: string): boolean => applyOp(op, raw, value, numeric);

            return (n, d) => {
                const vals = spec.fields[field](n, d);
                // Existential for positives; universal for negatives, which
                // makes an absent field satisfy a negative test vacuously.
                return negative ? !vals.some(matches) : vals.some(matches);
            };
        }

        // A bare word with no field: search the item's text.
        const needle = t.v.toLowerCase();
        return (n, d) => spec.anyText(n, d).toLowerCase().includes(needle);
    }

    // One `sub op val` clause inside `[...]`, tested against one correlated
    // object. `!=`/`!~` negate directly here — there is no existential/
    // universal split to make, because there is only one object in play.
    function parseSubComparison(
        fieldLabel: string,
        ps: PredicateFieldSpec<T, C>,
    ): (obj: Readonly<Record<string, string>>) => boolean {
        const subTok = eat();
        if (!subTok || subTok.quoted) throw new FilterError(`expected subfield name in ${fieldLabel}[...]`);
        const subfield = namesOf(ps.subfields, 'the subfields').get(subTok.v.toLowerCase());
        if (subfield === undefined) throw new FilterError(`unknown subfield: ${subTok.v}`);
        const opTok = peek();
        if (isWord(opTok, '=')) throw new FilterError(`write == to compare, e.g. ${subTok.v} == x`);
        if (!opTok || opTok.quoted || !(OPS as readonly string[]).includes(opTok.v)) {
            throw new FilterError(`expected operator after ${subTok.v}`);
        }
        const op = eat()!.v as Op;
        const numeric = isNumeric(ps.numeric, subfield);
        const value = eatValue(op, subfield, numeric);
        const negative = NEGATIVE.has(op);
        return (obj) => {
            const positive = applyOp(op, obj[subfield] ?? '', value, numeric);
            return negative ? !positive : positive;
        };
    }

    // `[` already consumed. Every conjunct must hold for the SAME element —
    // that correlation is the entire reason this syntax exists.
    function parsePredicate(fieldLabel: string, ps: PredicateFieldSpec<T, C>): Predicate<T, C> {
        const closeNext = peek();
        if (closeNext && !closeNext.quoted && closeNext.v === ']') {
            throw new FilterError(`empty predicate: ${fieldLabel}[]`);
        }
        const tests = [parseSubComparison(fieldLabel, ps)];
        while (isWord(peek(), 'and') || isWord(peek(), '&&')) {
            eat();
            tests.push(parseSubComparison(fieldLabel, ps));
        }
        const close = eat();
        if (!close || close.quoted || close.v !== ']') {
            throw new FilterError(`missing ] in ${fieldLabel}[...]`);
        }
        return (n, d) => ps.get(n, d).some((obj) => tests.every((test) => test(obj)));
    }

    const pred = parseOr();
    if (i < tokens.length) throw new FilterError(`unexpected: ${tokens[i].v}`);
    return pred;
}

/**
 * Compile, or return null with the error message.
 *
 * A filter box is typed into character by character, so most intermediate states
 * are invalid; throwing on each keystroke would be noise. Callers show `error`
 * and keep the previous results.
 */
export function tryCompile<T, C = undefined>(
    text: string,
    spec: FieldSpec<T, C>,
): { pred: Predicate<T, C> | null; error: string } {
    if (!text.trim()) return { pred: null, error: '' };
    try {
        return { pred: compile(text, spec), error: '' };
    } catch (err) {
        return { pred: null, error: err instanceof Error ? err.message : String(err) };
    }
}
