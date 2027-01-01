import { describe, expect, it } from 'vitest';
import { judge, parseGift, type Question } from './index.js';

const one = (source: string): Question => {
    const file = parseGift(source);
    expect(file.errors, source).toEqual([]);
    expect(file.questions, source).toHaveLength(1);
    return file.questions[0];
};
const refusal = (source: string): string => {
    const file = parseGift(source);
    expect(file.questions, source).toEqual([]);
    expect(file.errors, source).toHaveLength(1);
    return file.errors[0].message;
};

describe('the four kinds', () => {
    it('reads a choice with title, feedback and explanation', () => {
        expect(one('::Settings:: Which file?{\n  =Config.xlsx #Correct.\n  ~Main.xaml #The workflow.\n  ~project.json\n  ####Read at the start.\n}')).toEqual({
            kind: 'choice', title: 'Settings', text: 'Which file?', category: '', explanation: 'Read at the start.', line: 1,
            answers: [
                { text: 'Config.xlsx', right: true, feedback: 'Correct.' },
                { text: 'Main.xaml', right: false, feedback: 'The workflow.' },
                { text: 'project.json', right: false, feedback: '' },
            ],
        });
    });

    it('reads true and false, with the text for a wrong answer first', () => {
        expect(one('It starts. {T}')).toMatchObject({ kind: 'true-false', right: true, feedbackRight: '', feedbackWrong: '' });
        const q = one('It stops. {FALSE#No, look again.#Yes.}');
        expect(q).toMatchObject({ right: false, feedbackWrong: 'No, look again.', feedbackRight: 'Yes.' });
        expect(judge(q, false)).toEqual({ right: true, feedback: 'Yes.' });
        expect(judge(q, true)).toEqual({ right: false, feedback: 'No, look again.' });
    });

    it('reads a number, with tolerance, as a range, with feedback', () => {
        expect(one('How many? {#3}')).toMatchObject({ kind: 'number', min: 3, max: 3 });
        expect(one('How many? {#3:0.5#Good.}')).toMatchObject({ min: 2.5, max: 3.5, feedback: 'Good.' });
        expect(one('How many? {#-1..5}')).toMatchObject({ min: -1, max: 5 });
    });

    it('reads a short text with several right answers', () => {
        expect(one('Name it. {=Init =Initialization #The long name.}')).toMatchObject({
            kind: 'text', answers: [{ text: 'Init', feedback: '' }, { text: 'Initialization', feedback: 'The long name.' }],
        });
    });
});

describe('the file', () => {
    it('separates questions by empty lines, skips comments, keeps categories and line numbers', () => {
        const file = parseGift('\ufeff// start\r\n\r\n$CATEGORY: Basics/First\r\n\r\nA? {T}\r\n\r\n\r\n// note\r\nB? {\r\n// inside\r\n=x\r\n~y\r\n}\r\n');
        expect(file.errors).toEqual([]);
        expect(file.questions.map((q) => [q.text, q.category, q.line])).toEqual([['A?', 'Basics/First', 5], ['B?', 'Basics/First', 9]]);
    });

    it('a mistake costs its own question only, and is reported with its line', () => {
        const file = parseGift('A? {T}\n\nB? {~x ~y}\n\nC? {F}');
        expect(file.questions.map((q) => q.text)).toEqual(['A?', 'C?']);
        expect(file.errors).toEqual([{ line: 3, message: 'no answer is marked as right with =' }]);
    });

    it('an empty file is no mistake', () => {
        for (const source of ['', ' \n\n', '// only a comment']) expect(parseGift(source)).toEqual({ schema: 'questions/1', questions: [], errors: [] });
    });

    it('takes signs with a backslash as text', () => {
        const q = one('::a\\:b:: Is \\{x \\= 1\\} \\# ok\\nor not? {=a\\=b \\~ c#1 \\# 2 ~C\\\\net}');
        expect(q).toMatchObject({ title: 'a:b', text: 'Is {x = 1} # ok\nor not?', answers: [{ text: 'a=b ~ c', feedback: '1 # 2' }, { text: 'C\\net' }] });
    });

    it('returns markup as text, and only when a platform would show it as text too', () => {
        expect(refusal('What is <b>this</b>? {T}')).toMatch(/\[plain\]/);
        expect(refusal('Which type? {=List<String> ~x}')).toMatch(/\[plain\]/);
        expect(one('[plain]Which type? {=List<String> ~x}')).toMatchObject({ text: 'Which type?', answers: [{ text: 'List<String>' }, { text: 'x' }] });
        expect(one('Is 1 < 2? {T}')).toMatchObject({ text: 'Is 1 < 2?' });
    });
});

describe('what is not supported is said, not guessed', () => {
    it.each([
        ['Only a text.', /no answers/],
        ['Write an essay. {}', /free texts/],
        ['Match. {=a -> 1 =b -> 2}', /matching pairs/],
        ['Two \\{sides\\} {~%50%a ~%50%b ~c}', /part of the points/],
        ['Name. {=%100%a =%50%b}', /part of the points/],
        ['The sun {=rises ~sleeps} in the east.', /gap inside/],
        ['How many? {#=3:0 =%50%4:0}', /several answers/],
        ['How many? {#three}', /"three" is not a number/],
        ['How many? {#3,5}', /is not a number/],
        ['How many? {#5..1}', /larger number/],
        ['How many? {#}', /is not a number/],
        ['[html]<p>A?</p> {T}', /\[html\]/],
        ['Two right? {=a =b ~c}', /more than one/],
        ['None right? {~a ~b}', /no answer is marked/],
        ['Small letters? {true}', /capital letters/],
        ['No sign? {Paris}', /begin a right answer with =/],
        ['Empty? {=a ~ ~c}', /an answer is empty/],
        ['{T}', /no text/],
        ['::Open A? {T}', /title is not closed/],
        ['A? {T', /} is missing/],
        ['A? T}', /{ is missing/],
        ['A? {=a {b} ~c}', /second { or }/],
        ['A? {T}\nB? {F}', /second { or }/],
        ['$CATEGORY: x\nA? {T}', /empty line after \$CATEGORY/],
    ])('%s', (source, message) => {
        expect(refusal(source)).toMatch(message);
    });
});

describe('judging an answer', () => {
    it('a choice by its position', () => {
        const q = one('A? {=x#Yes. ~y#No.}');
        expect(judge(q, 0)).toEqual({ right: true, feedback: 'Yes.' });
        expect(judge(q, 1)).toEqual({ right: false, feedback: 'No.' });
        expect(() => judge(q, 2)).toThrow(TypeError);
        expect(() => judge(q, 'x')).toThrow(TypeError);
    });

    it('a number within its limits, whatever the computer makes of decimals', () => {
        const q = one('A? {#0.2:0.1#Good.}');
        for (const given of ['0.3', ' 0.1 ', '.2', '2e-1']) expect(judge(q, given), given).toEqual({ right: true, feedback: 'Good.' });
        for (const given of ['0.31', '0.09', '', ' ', 'abc', '0x0', '0,2']) expect(judge(q, given), given).toEqual({ right: false, feedback: '' });
        expect(judge(one('A? {#0}'), '').right).toBe(false);
    });

    it('a text in any case, with * for any text', () => {
        const q = one('A? {=Init* =a.c =5\\*3}');
        for (const given of ['init', ' INITIALIZATION ', 'A.C', '5*3']) expect(judge(q, given).right, given).toBe(true);
        for (const given of ['', 'an init', 'abc', '5x3', '5\\*3']) expect(judge(q, given).right, given).toBe(false);
    });
});
