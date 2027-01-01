# @cpmf/annotations

Finds `@name value` lines in free text and keeps the text as it is. It gives no meaning to any name: there is no list of
known names and no way to register one. The caller decides what `@owner` means.

```
Checks the invoice against the order.
@owner Finance
@tag: month-end
```

| Line | Read as |
|---|---|
| `@name value`, `@name: value`, `@name:value` | an annotation |
| `@name` without a value | text |
| `@name:` with nothing behind it | text, and reported in `issues` |
| an annotation that is indented | text |

## Use

```ts
import { annotationValue, annotationValues, annotationMap, parseAnnotatedText } from '@cpmf/annotations';

const read = parseAnnotatedText(text);
read.prose;                        // the text without the annotation lines
read.annotations;                  // in the order of the text, repeated names kept: { name, rawName, value, line, raw }
annotationValue(read, 'owner');    // the first value, or undefined
annotationValues(read, 'tag');     // all values
annotationMap(read);               // a Map from name to values
```

Names are compared in lower case. `raw` is the authority: to write the text back, write `raw`.

Values are returned exactly as written. **They are not made safe for HTML; whoever shows them has to do that.** The size
of the text, the number of lines and the number of annotations are limited, and a limit that was reached is in `issues`.

In a page without a module loader, load the plain script `@cpmf/annotations/global`; it defines `CpmfAnnotations`.
