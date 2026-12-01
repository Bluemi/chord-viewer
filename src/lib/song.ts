/** Formatting applied to a range of a line's lyric text. Offsets are in characters. */
export interface TextFormat {
	/** Inclusive character offset within Line.text. */
	start: number;
	/** Exclusive character offset within Line.text. */
	end: number;
	bold?: boolean;
	underline?: boolean;
	strike?: boolean;
	/** CSS color for the text. */
	color?: string;
	/** CSS background color behind the text. */
	background?: string;
}

export type TextStyle = Omit<TextFormat, 'start' | 'end'>;

/** Partial style change; null/undefined removes a color or turns a flag off. */
export type FormatPatch = {
	bold?: boolean;
	underline?: boolean;
	strike?: boolean;
	color?: string | null;
	background?: string | null;
};

export interface TextRun extends TextStyle {
	s: string;
	/** True for the part highlighted while its chord is playing. */
	highlight?: boolean;
}

export interface Line {
	chords: string;
	text: string;
	/** Section name (e.g. "Verse 1") starting at this line; runs until the next section. */
	section?: string;
	/** Formatting ranges within `text`. Ranges do not overlap. */
	format?: TextFormat[];
}

export interface Song {
	id: string;
	title: string;
	lines: Line[];
	/** sync[i] = timestamp (seconds) of the i-th chord token in reading order */
	sync: number[];
	hasAudio: boolean;
	/** Changes whenever new audio is uploaded; null if there is no audio. */
	audioId: string | null;
	status: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface SongSummary {
	id: string;
	title: string;
	updatedAt: number;
	hasAudio: boolean;
	audioId: string | null;
	status: string | null;
}

export interface ChordToken {
	index: number;
	line: number;
	col: number;
	name: string;
}

export function chordTokens(lines: Line[]): ChordToken[] {
	const out: ChordToken[] = [];
	lines.forEach((l, line) => {
		for (const m of l.chords.matchAll(/\S+/g)) {
			out.push({ index: out.length, line, col: m.index!, name: m[0] });
		}
	});
	return out;
}

/** Index of the chord active at `time` (last chord in reading order whose timestamp <= time), or -1. */
export function activeChordIndex(sync: number[], time: number): number {
	let idx = -1;
	for (let i = 0; i < sync.length; i++) {
		if (sync[i] <= time) idx = i;
	}
	return idx;
}

/**
 * Column at which to break a line pair so it fits into `width` characters.
 * Prefers breaking after a space in the text without splitting a chord.
 * Returns null if no break is needed.
 */
export function breakColumn(line: Line, width: number): number | null {
	const len = Math.max(line.chords.length, line.text.length);
	if (width <= 0 || len <= width) return null;
	const chordOk = (b: number) =>
		b >= line.chords.length || line.chords[b] === ' ' || line.chords[b - 1] === ' ';
	for (let b = width; b > width / 3; b--) {
		const textOk = b >= line.text.length || line.text[b - 1] === ' ';
		if (textOk && chordOk(b)) return b;
	}
	for (let b = width; b > width / 3; b--) if (chordOk(b)) return b;
	return width;
}

export interface Segment {
	start: number;
	chords: string;
	text: string;
}

/** Split a line visually into segments of at most `width` columns. */
export function wrapLine(line: Line, width: number): Segment[] {
	const segs: Segment[] = [];
	let rest = line;
	let start = 0;
	for (let guard = 0; guard < 1000; guard++) {
		const b = breakColumn(rest, width);
		if (b === null) {
			segs.push({ start, ...rest });
			break;
		}
		segs.push({ start, chords: rest.chords.slice(0, b), text: rest.text.slice(0, b) });
		rest = { chords: rest.chords.slice(b), text: rest.text.slice(b) };
		start += b;
	}
	return segs;
}

export function newLine(): Line {
	return { chords: '', text: '' };
}

// ---- lyric formatting ----

function styleOf(f: TextStyle): TextStyle {
	const s: TextStyle = {};
	if (f.bold) s.bold = true;
	if (f.underline) s.underline = true;
	if (f.strike) s.strike = true;
	if (f.color) s.color = f.color;
	if (f.background) s.background = f.background;
	return s;
}

function hasStyle(s: TextStyle): boolean {
	return !!(s.bold || s.underline || s.strike || s.color || s.background);
}

function sameStyle(a: TextStyle, b: TextStyle): boolean {
	return (
		!!a.bold === !!b.bold &&
		!!a.underline === !!b.underline &&
		!!a.strike === !!b.strike &&
		a.color === b.color &&
		a.background === b.background
	);
}

function mergeStyle(base: TextStyle, patch: FormatPatch): TextStyle {
	const s = { ...base };
	if (patch.bold !== undefined) {
		if (patch.bold) s.bold = true;
		else delete s.bold;
	}
	if (patch.underline !== undefined) {
		if (patch.underline) s.underline = true;
		else delete s.underline;
	}
	if (patch.strike !== undefined) {
		if (patch.strike) s.strike = true;
		else delete s.strike;
	}
	if (patch.color !== undefined) {
		if (patch.color === null) delete s.color;
		else s.color = patch.color;
	}
	if (patch.background !== undefined) {
		if (patch.background === null) delete s.background;
		else s.background = patch.background;
	}
	return s;
}

function pushRange(out: TextFormat[], start: number, end: number, style: TextStyle) {
	if (start >= end || !hasStyle(style)) return;
	const prev = out.at(-1);
	if (prev && prev.end === start && sameStyle(prev, style)) prev.end = end;
	else out.push({ start, end, ...style });
}

/**
 * Resolve a possibly overlapping format list into flat, non-overlapping ranges.
 * Later ranges override colors/backgrounds of earlier ones.
 */
export function flattenFormats(format: TextFormat[] | undefined): TextFormat[] {
	if (!format?.length) return [];
	const valid = format
		.filter((f) => Number.isFinite(f.start) && Number.isFinite(f.end) && f.end > f.start)
		.map((f) => ({
			start: Math.max(0, Math.floor(f.start)),
			end: Math.max(0, Math.ceil(f.end)),
			...styleOf(f)
		}))
		.filter((f) => f.end > f.start);
	if (!valid.length) return [];
	const points = [...new Set(valid.flatMap((f) => [f.start, f.end]))].sort((a, b) => a - b);
	const out: TextFormat[] = [];
	for (let i = 0; i < points.length - 1; i++) {
		const start = points[i];
		const end = points[i + 1];
		let style: TextStyle = {};
		for (const f of valid) {
			if (f.start <= start && f.end >= end) style = { ...style, ...styleOf(f) };
		}
		pushRange(out, start, end, style);
	}
	return out;
}

/** Apply a style change to the character range [start, end). */
export function applyFormat(
	format: TextFormat[] | undefined,
	start: number,
	end: number,
	patch: FormatPatch
): TextFormat[] {
	const base = flattenFormats(format);
	const a = Math.max(0, Math.floor(start));
	const b = Math.max(a, Math.ceil(end));
	if (a >= b) return base;
	const points = new Set<number>([a, b]);
	for (const f of base) {
		points.add(f.start);
		points.add(f.end);
	}
	const sorted = [...points].sort((x, y) => x - y);
	const out: TextFormat[] = [];
	for (let i = 0; i < sorted.length - 1; i++) {
		const x = sorted[i];
		const y = sorted[i + 1];
		const cur = base.find((f) => f.start <= x && f.end >= y);
		let style = cur ? styleOf(cur) : {};
		if (x >= a && y <= b) style = mergeStyle(style, patch);
		pushRange(out, x, y, style);
	}
	return out;
}

/** Clip formatting ranges to [start, end), shifting offsets to begin at 0. */
export function sliceFormats(
	format: TextFormat[] | undefined,
	start: number,
	end: number
): TextFormat[] {
	const a = Math.max(0, Math.floor(start));
	const b = Math.max(a, Math.ceil(end));
	const out: TextFormat[] = [];
	for (const f of flattenFormats(format)) {
		const s = Math.max(f.start, a);
		const e = Math.min(f.end, b);
		if (s < e) pushRange(out, s - a, e - a, styleOf(f));
	}
	return out;
}

/** Shift formatting ranges by `delta` characters. */
export function offsetFormats(format: TextFormat[] | undefined, delta: number): TextFormat[] {
	return flattenFormats(format)
		.map((f) => ({ ...f, start: f.start + delta, end: f.end + delta }))
		.filter((f) => f.end > f.start);
}

/**
 * Keep formatting attached to its text when a line is edited.
 * The inserted/replaced region inherits formatting from the surrounding range.
 */
export function transformFormats(
	format: TextFormat[] | undefined,
	oldText: string,
	newText: string
): TextFormat[] {
	const base = flattenFormats(format);
	if (!base.length || oldText === newText) return base;
	const minLen = Math.min(oldText.length, newText.length);
	let prefix = 0;
	while (prefix < minLen && oldText[prefix] === newText[prefix]) prefix++;
	let suffix = 0;
	while (
		suffix < minLen - prefix &&
		oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
	)
		suffix++;
	const oldEnd = oldText.length - suffix;
	const delta = newText.length - oldText.length;
	const map = (pos: number) => (pos <= prefix ? pos : pos >= oldEnd ? pos + delta : prefix);
	const out: TextFormat[] = [];
	for (const f of base) {
		const a = Math.max(0, Math.min(newText.length, map(f.start)));
		const b = Math.max(0, Math.min(newText.length, map(f.end)));
		if (a < b) pushRange(out, a, b, styleOf(f));
	}
	return out;
}

/**
 * Split a line's formatting at a character offset, returning the left and right parts.
 * Offsets are relative to each side.
 */
export function breakFormats(
	format: TextFormat[] | undefined,
	at: number
): { left: TextFormat[]; right: TextFormat[] } {
	return {
		left: sliceFormats(format, 0, at),
		right: sliceFormats(format, at, Infinity)
	};
}

/**
 * Formatting runs for `text`, which starts at character `offset` of the line.
 * `highlight` marks the text range of the playing chord (in line coordinates).
 */
export function textRuns(
	text: string,
	format: TextFormat[] | undefined,
	offset = 0,
	highlight: { start: number; end: number } | null = null
): TextRun[] {
	if (!text) return [];
	const base = offset;
	const end = base + text.length;
	const flat = flattenFormats(format);
	const points = new Set<number>([base, end]);
	for (const f of flat) {
		if (f.end <= base || f.start >= end) continue;
		points.add(Math.max(base, f.start));
		points.add(Math.min(end, f.end));
	}
	const hStart = highlight ? Math.max(base, highlight.start) : 0;
	const hEnd = highlight ? Math.min(end, highlight.end) : 0;
	if (highlight && hStart < hEnd) {
		points.add(hStart);
		points.add(hEnd);
	}
	const sorted = [...points].sort((a, b) => a - b);
	const out: TextRun[] = [];
	for (let i = 0; i < sorted.length - 1; i++) {
		const a = sorted[i];
		const b = sorted[i + 1];
		const cur = flat.find((f) => f.start <= a && f.end >= b);
		const style = cur ? styleOf(cur) : {};
		const hl = !!highlight && a >= hStart && b <= hEnd;
		const prev = out.at(-1);
		if (prev && sameStyle(prev, style) && !!prev.highlight === hl) {
			prev.s += text.slice(a - base, b - base);
		} else {
			out.push({
				s: text.slice(a - base, b - base),
				...style,
				...(hl ? { highlight: true } : {})
			});
		}
	}
	return out;
}

/**
 * Keep sync timestamps attached to their chords when chords are added or removed.
 * Inserted chords get `time` (the current play position) if given, otherwise the
 * previous chord's timestamp so following chords keep theirs.
 */
export function adjustSync(
	before: ChordToken[],
	after: ChordToken[],
	sync: number[],
	time: number | null
): number[] {
	const delta = after.length - before.length;
	if (delta === 0) return sync;
	let k = 0;
	while (
		k < before.length &&
		k < after.length &&
		before[k].line === after[k].line &&
		before[k].col === after[k].col
	)
		k++;
	const out = [...sync];
	if (delta < 0) {
		out.splice(k, -delta);
		return out;
	}
	if (time === null && k >= out.length) return out;
	while (out.length < k) out.push(out.at(-1) ?? 0);
	const t = time ?? out[k - 1] ?? 0;
	out.splice(k, 0, ...Array<number>(delta).fill(t));
	return out;
}

/** Hue for a section name. Trailing numbers are ignored so "Verse 1" and "Verse 2" match. */
export function sectionHue(name: string): number {
	const key = name
		.trim()
		.toLowerCase()
		.replace(/[\s\d]+$/, '');
	let h = 0;
	for (const ch of key) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
	return (h * 137) % 360;
}

/** For each line, the hue of the section it belongs to (null before the first section). */
export function sectionHues(lines: Line[]): (number | null)[] {
	let cur: number | null = null;
	return lines.map((l) => {
		if (l.section !== undefined) cur = sectionHue(l.section);
		return cur;
	});
}

export interface Setlist {
	id: string;
	name: string;
	songIds: string[];
	createdAt: number;
	updatedAt: number;
}
