/**
 * The shapes. Deliberately small, and deliberately free of meaning.
 *
 * Nothing here knows what `@owner` is for. That is the package's entire reason
 * to exist as a package: syntax ownership separated from vocabulary ownership,
 * enforced by dependency direction rather than by discipline.
 */

export interface TextAnnotation {
    /**
     * Normalised for lookup and comparison. Lowercased.
     *
     * A consumer matching `@owner` should not have to think about `@Owner`.
     */
    name: string;

    /**
     * Exactly as authored, without the `@`.
     *
     * Kept because a document that renders annotations back to a reader wants
     * what the author typed, and the normalised form cannot recover it.
     */
    rawName: string;

    /**
     * The value after the delimiter, with surrounding whitespace trimmed and
     * the interior untouched.
     */
    value: string;

    /**
     * 1-based line number.
     *
     * IT REFERS TO `AnnotatedText.raw`, not to whatever the caller passed in.
     * Those differ when the input had leading blank lines — see `raw` — and a
     * line number that silently means one of two things is worse than none.
     */
    line: number;

    /** The whole source line, exactly as it appears in `raw`. */
    raw: string;
}

/**
 * A line that tried to be an annotation and failed.
 *
 * DELIBERATELY NARROW. `@mention` is ordinary prose in most writing, and a
 * parser that flagged every line starting with `@` would be policing natural
 * text rather than reporting a mistake. Only an unmistakable attempt counts:
 * a well-formed name followed by a colon and nothing usable after it.
 *
 * This is NOT the diagnostic type of any consumer. Importing one would invert the
 * dependency this package exists to keep clean — a text parser has no business
 * knowing about its consumers. Consumers translate this into whatever diagnostic
 * system they already have.
 */
export interface AnnotationIssue {
    code: AnnotationIssueCode;
    /** 1-based, in `AnnotatedText.raw`. 0 when the issue is about the whole input. */
    line: number;
    /** The offending line, verbatim. Empty for whole-input issues. */
    raw: string;
}

/**
 * `MALFORMED_ANNOTATION` is the authoring mistake. The other two are LIMITS,
 * and they exist because this parses text from repositories nobody here wrote:
 * a cloned project, a shared library, an artefact from a build. Input that
 * large is either a bug or an attempt, and neither deserves unbounded work.
 *
 * They are reported rather than thrown. A description that trips a limit is
 * still a description, and refusing to show any of it would hand an attacker a
 * denial of the panel rather than of the parser.
 */
export type AnnotationIssueCode =
    | 'MALFORMED_ANNOTATION'
    | 'INPUT_TRUNCATED'
    | 'TOO_MANY_ANNOTATIONS';

export interface ParseOptions {
    /**
     * Characters. Beyond this the input is cut and `INPUT_TRUNCATED` reported.
     *
     * A description is a sentence or two; a megabyte of it is not a
     * description. The default is generous enough that no honest text reaches
     * it and small enough that a hostile one cannot cost anything.
     */
    maxInput?: number;
    /** Lines examined. Beyond this the rest is prose, untouched and unparsed. */
    maxLines?: number;
    /** Annotations collected. Beyond this, `TOO_MANY_ANNOTATIONS`. */
    maxAnnotations?: number;
}

export interface AnnotatedText {
    /**
     * The text this result describes, and the authority for it.
     *
     * `prose` and `annotations` are VIEWS over this string, not a
     * representation you can round-trip through. A reader that wants the
     * original writes `raw` back; it must not reassemble prose and annotations
     * and hope, because that cannot know whether the author wrote
     * `@owner Finance` or `@owner: Finance`, nor where the line sat.
     *
     * ONE DELIBERATE DEVIATION FROM THE INPUT: it is trimmed. Descriptions
     * arrive from stores that pad them, and leading blank lines would shift
     * every line number for no gain. So `raw` is the input with surrounding
     * whitespace removed, and a round-trip through this package normalises that
     * whitespace and nothing else. If a caller needs the untouched original, it
     * already has it — it passed it in.
     */
    raw: string;

    /**
     * The human text, with recognised annotation lines removed.
     *
     * Interior blank lines are preserved, because paragraph structure is
     * meaning. Blank lines left stranded at the very start or end by removing
     * an annotation are not.
     */
    prose: string;

    /** In source order. Repeated names are kept, in the order they appeared. */
    annotations: TextAnnotation[];

    /** See `AnnotationIssue`. Empty in the overwhelmingly common case. */
    issues: AnnotationIssue[];
}
