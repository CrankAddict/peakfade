// zone-short-1 gives American zones their short name in the list of time zones: "New York, EST (UTC-5)", before "New York
// (UTC-5)". Tests that compare a page with an earlier version undo exactly those names. British English has none of them.
const NAMES='ADT|AKDT|AKST|AST|CDT|CST|EDT|EST|HADT|HAST|HST|MDT|MST|PDT|PST';
const named=new RegExp(`(<option value="[^"]+"(?: selected)?>[^<,]+), (?:${NAMES})( \\(UTC-\\d+\\)</option>)`,'g');
export const undoZoneNames=html=>html.replace(named,'$1$2');
