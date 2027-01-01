/**
 * Reads quiz questions in the text format GIFT into plain data.
 *
 * A learning platform imports the same file, so both have to understand it the
 * same way. What this reader does not support, or what a platform would read
 * differently from how it looks, is therefore an error with a line number. A
 * question is never dropped or changed silently.
 */

export interface ChoiceAnswer { text: string; right: boolean; feedback: string }
export interface TextAnswer { text: string; feedback: string }

interface Common {
    /** Empty when the file gives none. */
    title: string;
    text: string;
    /** The category in force at this place of the file, or empty. */
    category: string;
    /** Shown after every answer, right or wrong. */
    explanation: string;
    /** Line of the file where the question begins, counted from 1. */
    line: number;
}

/** One right answer among several. */
export interface ChoiceQuestion extends Common { kind: 'choice'; answers: ChoiceAnswer[] }
export interface TrueFalseQuestion extends Common {
    kind: 'true-false';
    right: boolean;
    feedbackRight: string;
    feedbackWrong: string;
}
/** Right from `min` to `max`, both included. */
export interface NumberQuestion extends Common { kind: 'number'; min: number; max: number; feedback: string }
/** Every answer listed is right. `*` in an answer stands for any text, `\*` for the star itself. */
export interface TextQuestion extends Common { kind: 'text'; answers: TextAnswer[] }

export type Question = ChoiceQuestion | TrueFalseQuestion | NumberQuestion | TextQuestion;

export interface GiftError { line: number; message: string }

export interface GiftFile {
    schema: 'questions/1';
    questions: Question[];
    /** One entry for each question that could not be read. Show them: those questions are missing above. */
    errors: GiftError[];
}

export interface Verdict { right: boolean; feedback: string }

// An escaped sign becomes one private character while the text is taken apart,
// so that it can never be mistaken for a sign of the format.
const SIGNS = '~=#{}:\n\\';
const PRIVATE = 0xe000;
const ESCAPED: Record<string, string> = { '~': '~', '=': '=', '#': '#', '{': '{', '}': '}', ':': ':', n: '\n', '\\': '\\' };

const hide = (text: string): string =>
    text.replace(/\\([~=#{}:n\\])/g, (_, sign: string) => String.fromCharCode(PRIVATE + SIGNS.indexOf(ESCAPED[sign])));
const show = (text: string): string =>
    text.trim().replace(/[\ue000-\ue007]/g, (c) => SIGNS[c.charCodeAt(0) - PRIVATE]);

class Refused extends Error {}

const WEIGHT = /^%-?\d/;
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

function toNumber(text: string): number {
    const t = text.trim();
    if (!NUMBER.test(t)) throw new Refused(`"${show(t)}" is not a number; write a point for decimals`);
    return Number(t);
}

/** `answer#feedback` */
function withFeedback(text: string): { text: string; feedback: string } {
    const at = text.indexOf('#');
    return at < 0 ? { text: show(text), feedback: '' } : { text: show(text.slice(0, at)), feedback: show(text.slice(at + 1)) };
}

function readAnswers(source: string, common: Common): Question {
    const trueFalse = /^(TRUE|FALSE|T|F)\s*(?:#([^#]*)(?:#([^]*))?)?$/.exec(source);
    if (trueFalse) {
        return {
            ...common, kind: 'true-false', right: trueFalse[1][0] === 'T',
            // The format puts the text for a wrong answer first.
            feedbackWrong: show(trueFalse[2] ?? ''), feedbackRight: show(trueFalse[3] ?? ''),
        };
    }
    if (/^(true|false|t|f)\s*(#|$)/i.test(source)) throw new Refused('write TRUE, FALSE, T or F in capital letters');

    if (source.startsWith('#')) {
        if (/^#\s*=|[~=]/.test(source)) throw new Refused('several answers to a number question are not supported');
        const at = source.indexOf('#', 1);
        const value = at < 0 ? source.slice(1) : source.slice(1, at);
        const feedback = at < 0 ? '' : show(source.slice(at + 1));
        const range = value.split('..');
        if (range.length === 2) {
            const [min, max] = range.map(toNumber);
            if (min > max) throw new Refused('the range begins with the larger number');
            return { ...common, kind: 'number', min, max, feedback };
        }
        const [middle, tolerance = 0] = value.split(':').map(toNumber);
        if (value.split(':').length > 2 || tolerance < 0) throw new Refused('write a number as 3, 3:0.5 or 1..5');
        return { ...common, kind: 'number', min: middle - tolerance, max: middle + tolerance, feedback };
    }

    const parts = source.split(/(?=[~=])/).map((part) => part.trim()).filter((part) => part !== '');
    for (const part of parts) {
        if (!/^[~=]/.test(part)) throw new Refused(`begin a right answer with = and a wrong one with ~ before "${show(part)}"`);
        if (WEIGHT.test(part.slice(1).trim())) throw new Refused('answers that give a part of the points are not supported');
        if (withFeedback(part.slice(1)).text === '') throw new Refused('an answer is empty; put a \\ before ~ = # { } : inside a text');
    }
    const right = parts.filter((part) => part.startsWith('='));

    if (right.length < parts.length) {
        if (right.length === 0) throw new Refused('no answer is marked as right with =');
        if (right.length > 1) throw new Refused('more than one answer is marked as right with =');
        return {
            ...common, kind: 'choice',
            answers: parts.map((part) => {
                const { text, feedback } = withFeedback(part.slice(1));
                return { text, right: part.startsWith('='), feedback };
            }),
        };
    }
    if (right.some((part) => part.includes('->'))) throw new Refused('matching pairs are not supported');
    return { ...common, kind: 'text', answers: right.map((part) => withFeedback(part.slice(1))) };
}

function readQuestion(source: string, category: string, line: number): Question {
    let text = hide(source);
    let title = '';
    if (text.startsWith('::')) {
        const end = text.indexOf('::', 2);
        if (end < 0) throw new Refused('the title is not closed with ::');
        title = show(text.slice(2, end));
        text = text.slice(end + 2).trim();
    }

    const open = text.indexOf('{');
    const close = text.indexOf('}');
    if (open < 0 && close < 0) throw new Refused('there are no answers in { }; texts without a question are not supported');
    if (open < 0) throw new Refused('{ is missing before }');
    if (close < open) throw new Refused('} is missing; an empty line ends a question, also between { and }');
    if (/[{}]/.test(text.slice(close + 1)) || text.indexOf('{', open + 1) > 0 && text.indexOf('{', open + 1) < close) {
        throw new Refused('there is a second { or }; put an empty line between two questions, or a \\ before the sign');
    }
    if (text.slice(close + 1).trim() !== '') throw new Refused('text after the answers (a gap inside a sentence) is not supported');

    let question = text.slice(0, open).trim();
    let plain = false;
    const format = /^\[(\w+)\]/.exec(question);
    if (format) {
        if (format[1] !== 'plain' && format[1] !== 'moodle') throw new Refused(`texts in the format [${format[1]}] are not supported, only [plain]`);
        plain = format[1] === 'plain';
        question = question.slice(format[0].length).trim();
    }
    if (question === '') throw new Refused('the question has no text');
    // Without [plain] a platform takes <Name> for a tag and shows nothing there.
    if (!plain && /<[a-z/!]/i.test(text)) throw new Refused('a platform would read < as the start of a tag; begin the question with [plain]');

    let answers = text.slice(open + 1, close).trim();
    let explanation = '';
    const general = answers.lastIndexOf('####');
    if (general >= 0) {
        explanation = show(answers.slice(general + 4));
        answers = answers.slice(0, general).trim();
    }
    if (answers === '') throw new Refused('{ } is empty; free texts that a person has to mark are not supported');
    return readAnswers(answers, { title, text: show(question), category, explanation, line });
}

/** Reads a whole file. Never throws because of its content: what cannot be read is in `errors`. */
export function parseGift(source: string): GiftFile {
    const file: GiftFile = { schema: 'questions/1', questions: [], errors: [] };
    const lines = source.replace(/^\ufeff/, '').split(/\r\n|\r|\n/);
    let category = '';
    let block: string[] = [];
    let first = 0;

    const finish = (): void => {
        const text = block.join('\n').trim();
        block = [];
        if (text === '') return;
        try {
            if (!text.startsWith('$CATEGORY:')) file.questions.push(readQuestion(text, category, first));
            else if (text.includes('\n')) throw new Refused('put an empty line after $CATEGORY');
            else category = show(hide(text.slice(10)));
        } catch (error) {
            if (!(error instanceof Refused)) throw error;
            file.errors.push({ line: first, message: error.message });
        }
    };

    lines.forEach((raw, index) => {
        const line = raw.trim();
        if (line === '') return finish();
        if (line.startsWith('//')) return;
        if (block.length === 0) first = index + 1;
        block.push(line);
    });
    finish();
    return file;
}

/** `*` stands for any text; upper and lower case are the same. */
function matches(pattern: string, given: string): boolean {
    const source = pattern.replace(/\\\*|\*|[^]/g, (part) =>
        part === '\\*' ? '\\*' : part === '*' ? '[^]*' : part.replace(/[\\^$.*+?()[\]{}|/-]/, '\\$&'));
    return new RegExp(`^${source}$`, 'i').test(given.trim());
}

/**
 * Judges one answer: the position of the chosen answer for `choice`, true or
 * false for `true-false`, the typed text for `number` and `text`.
 */
export function judge(question: Question, given: number | boolean | string): Verdict {
    switch (question.kind) {
        case 'choice': {
            const chosen = typeof given === 'number' ? question.answers[given] : undefined;
            if (!chosen) throw new TypeError('a choice is answered with the position of an answer');
            return { right: chosen.right, feedback: chosen.feedback };
        }
        case 'true-false': {
            if (typeof given !== 'boolean') throw new TypeError('a true-false question is answered with true or false');
            const right = given === question.right;
            return { right, feedback: right ? question.feedbackRight : question.feedbackWrong };
        }
        case 'number': {
            const text = String(given).trim();
            const value = NUMBER.test(text) ? Number(text) : NaN;
            // 0.3 has to lie within 0.2:0.1 although the computer adds them to 0.30000000000000004.
            const slack = 1e-9 * Math.max(1, Math.abs(question.min), Math.abs(question.max));
            const right = value >= question.min - slack && value <= question.max + slack;
            return { right, feedback: right ? question.feedback : '' };
        }
        case 'text': {
            const found = question.answers.find((answer) => matches(answer.text, String(given)));
            return { right: found !== undefined, feedback: found?.feedback ?? '' };
        }
    }
}
