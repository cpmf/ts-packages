/**
 * @cpmf/annotations — `@name value` in free text.
 *
 * TWO INVARIANTS, and they matter more than the forty lines that implement
 * them:
 *
 *   1. This package RECOGNISES AND PRESERVES annotation syntax. It assigns no
 *      meaning to annotation names. There is no registry, no allow-list, and no
 *      parameter through which a caller could supply one — because a parser
 *      that knew `@owner` was special would have to be edited by every consumer
 *      that invented a name, and the vocabulary would end up here instead of
 *      with the people who understand it.
 *
 *   2. THE ORIGINAL TEXT IS AUTHORITATIVE. `prose` and `annotations` are views
 *      over `raw`, not a representation to rebuild from. A reader that wants
 *      the text back writes `raw`.
 *
 * The second invariant is what keeps this a PARSER. Reassembling text from
 * parsed parts is an editing feature, and it would arrive by accident the first
 * time someone tried it and it nearly worked. If annotations ever need
 * modifying, that is an explicit serialisation API with its own decisions about
 * delimiters and placement — not a side effect of reading.
 *
 *     description field ───────┐
 *     note beside a step ──────┼──► @cpmf/annotations ──► syntax only
 *     future textual metadata ─┘                          @name value
 *                                                         @name: value
 *
 * Consumers interpret the result. A documentation tool decides what `@owner`
 * means for its pages; an analyser decides what `@ignore` means
 * for a rule; a Markdown projection decides where `@doc` renders. None of them
 * teach this package anything.
 */

export type { AnnotatedText, AnnotationIssue, TextAnnotation } from './types.js';
export { annotationMap, annotationValue, annotationValues, parseAnnotatedText } from './parse.js';
