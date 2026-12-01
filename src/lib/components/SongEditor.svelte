<script lang="ts">
	import { tick } from 'svelte';
	import {
		applyFormat,
		breakColumn,
		breakFormats,
		offsetFormats,
		sectionHues,
		textRuns,
		transformFormats,
		type FormatPatch,
		type Line,
		type TextRun
	} from '#lib/song.ts';

	type Row = 'chords' | 'text';
	type Selection = { i: number; row: Row; start: number; end: number };

	let {
		lines = $bindable(),
		cols,
		onchange
	}: { lines: Line[]; cols: number; onchange: () => void } = $props();

	const els: Record<Row, HTMLInputElement[]> = $state({ chords: [], text: [] });
	const sectionEls: HTMLInputElement[] = $state([]);
	const hues = $derived(sectionHues(lines));

	let selection: Selection | null = $state(null);
	let lastColor = $state('#d32f2f');
	let lastBackground = $state('#fde68a');

	const withFormat = (format: ReturnType<typeof applyFormat>) =>
		format.length ? { format } : { format: undefined };

	const sec = (s: string | undefined) => (s === undefined ? {} : { section: s });

	async function addSection(i: number) {
		lines[i] = { ...lines[i], section: '' };
		onchange();
		await tick();
		sectionEls[i]?.focus();
	}

	function removeSection(i: number) {
		const l = { ...lines[i] };
		delete l.section;
		lines[i] = l;
		onchange();
	}

	async function focusAt(i: number, row: Row, col: number, end = col) {
		await tick();
		const el = els[row][i];
		if (!el) return;
		el.focus();
		el.setSelectionRange(col, end);
		trackSelection(i, row, el);
	}

	function trackSelection(i: number, row: Row, el: HTMLInputElement) {
		selection = { i, row, start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 };
	}

	function update(i: number, row: Row, value: string, caret: number) {
		const old = lines[i];
		if (row === 'text') {
			const format = transformFormats(old.format, old.text, value);
			lines[i] = { ...old, text: value, ...withFormat(format) };
		} else {
			lines[i] = { ...old, chords: value.trimEnd().padEnd(Math.min(caret, value.length)) };
		}
		// Auto-wrap: if the line no longer fits, move the overflow into a new line pair.
		const b = breakColumn(lines[i], cols);
		if (b !== null) {
			const l = lines[i];
			const { left, right } = breakFormats(l.format, b);
			lines.splice(
				i,
				1,
				{
					chords: l.chords.slice(0, b).trimEnd(),
					text: l.text.slice(0, b),
					...withFormat(left),
					...sec(l.section)
				},
				{
					chords: l.chords.slice(b),
					text: l.text.slice(b),
					...withFormat(right)
				}
			);
			if (caret >= b) focusAt(i + 1, row, caret - b);
			else focusAt(i, row, caret);
		} else {
			focusAt(i, row, caret);
		}
		onchange();
	}

	function oninput(i: number, row: Row, e: Event) {
		const el = e.currentTarget as HTMLInputElement;
		trackSelection(i, row, el);
		update(i, row, el.value, el.selectionStart ?? el.value.length);
	}

	// ---- lyric formatting ----

	/** Whether the user has selected some lyric text (not just whitespace). */
	function hasTextSelection() {
		if (!selection || selection.row !== 'text') return false;
		const line = lines[selection.i];
		if (!line || selection.start === selection.end) return false;
		return line.text.slice(selection.start, selection.end).trim().length > 0;
	}

	/** Selection as a character range, falling back to the word around the caret. */
	function formatRange(): { i: number; start: number; end: number } | null {
		if (!selection || selection.row !== 'text') return null;
		const line = lines[selection.i];
		if (!line) return null;
		let { start, end } = selection;
		if (start === end) {
			const word = wordAt(line.text, start);
			if (!word) return null;
			start = word.start;
			end = word.end;
		}
		return start < end ? { i: selection.i, start, end } : null;
	}

	function wordAt(text: string, pos: number) {
		const isWord = (c: string | undefined) => !!c && !/\s/.test(c);
		if (!isWord(text[pos]) && isWord(text[pos - 1])) pos--;
		if (!isWord(text[pos])) return null;
		let start = pos;
		let end = pos + 1;
		while (start > 0 && isWord(text[start - 1])) start--;
		while (end < text.length && isWord(text[end])) end++;
		return { start, end };
	}

	/** True when every character of the current range has `key` applied. */
	function rangeHasStyle(key: 'bold' | 'underline' | 'strike') {
		const r = formatRange();
		if (!r) return false;
		let pos = 0;
		let found = false;
		const line = lines[r.i];
		for (const run of textRuns(line.text, line.format)) {
			const start = pos;
			pos += run.s.length;
			if (pos <= r.start || start >= r.end) continue;
			found = true;
			if (!run[key]) return false;
		}
		return found;
	}

	function setFormat(patch: FormatPatch) {
		const r = formatRange();
		if (!r) return;
		const line = lines[r.i];
		const format = applyFormat(line.format, r.start, r.end, patch);
		lines[r.i] = { ...line, ...withFormat(format) };
		onchange();
		focusAt(r.i, 'text', r.start, r.end);
	}

	function toggleFormat(key: 'bold' | 'underline' | 'strike') {
		const enabled = !rangeHasStyle(key);
		setFormat(
			key === 'bold'
				? { bold: enabled }
				: key === 'underline'
					? { underline: enabled }
					: { strike: enabled }
		);
	}

	function setColor(kind: 'color' | 'background', value: string) {
		if (kind === 'color') {
			lastColor = value;
			setFormat({ color: value });
		} else {
			lastBackground = value;
			setFormat({ background: value });
		}
	}

	function decoration(run: TextRun) {
		const parts: string[] = [];
		if (run.underline) parts.push('underline');
		if (run.strike) parts.push('line-through');
		return parts.length ? parts.join(' ') : undefined;
	}

	function onkeydown(i: number, row: Row, e: KeyboardEvent) {
		const el = e.currentTarget as HTMLInputElement;
		const c = el.selectionStart ?? 0;
		const noSel = el.selectionStart === el.selectionEnd;
		const v = el.value;
		const mod = e.ctrlKey || e.metaKey || e.altKey;

		if (row === 'text' && (e.ctrlKey || e.metaKey) && !e.altKey) {
			const key = e.key.toLowerCase();
			const toggle = key === 'b' ? 'bold' : key === 'u' ? 'underline' : null;
			if (toggle || (e.shiftKey && key === 'x')) {
				e.preventDefault();
				trackSelection(i, row, el);
				toggleFormat(toggle ?? 'strike');
				return;
			}
		}

		if (e.key === 'Enter') {
			e.preventDefault();
			const l = lines[i];
			const { left, right } = breakFormats(l.format, c);
			lines.splice(
				i,
				1,
				{
					chords: l.chords.slice(0, c).trimEnd(),
					text: l.text.slice(0, c),
					...withFormat(left),
					...sec(l.section)
				},
				{
					chords: l.chords.slice(c),
					text: l.text.slice(c),
					...withFormat(right)
				}
			);
			focusAt(i + 1, row, 0);
			onchange();
		} else if (e.key === 'Backspace' && noSel && c === 0 && i > 0) {
			e.preventDefault();
			const prev = lines[i - 1];
			const cur = lines[i];
			const m = Math.max(prev.chords.length, prev.text.length);
			const prefix = prev.text.padEnd(cur.text ? m : prev.text.length);
			const format = [...(prev.format ?? []), ...offsetFormats(cur.format, prefix.length)];
			lines.splice(i - 1, 2, {
				chords: (prev.chords.padEnd(m) + cur.chords).trimEnd(),
				text: prefix + cur.text,
				...withFormat(format),
				...sec(prev.section)
			});
			focusAt(i - 1, row, m);
			onchange();
		} else if (e.key === 'Delete' && noSel && c >= v.length && i < lines.length - 1) {
			e.preventDefault();
			const cur = lines[i];
			const nxt = lines[i + 1];
			const m = Math.max(cur.chords.length, cur.text.length);
			const prefix = cur.text.padEnd(nxt.text ? m : cur.text.length);
			const format = [...(cur.format ?? []), ...offsetFormats(nxt.format, prefix.length)];
			lines.splice(i, 2, {
				chords: (cur.chords.padEnd(m) + nxt.chords).trimEnd(),
				text: prefix + nxt.text,
				...withFormat(format),
				...sec(cur.section)
			});
			focusAt(i, row, c);
			onchange();
		} else if (row === 'chords' && e.key === 'Backspace' && noSel && c > 0 && !mod) {
			// Remove the character before the cursor and shift following chords left
			e.preventDefault();
			update(i, row, v.slice(0, c - 1) + v.slice(c), c - 1);
		} else if (row === 'chords' && e.key === ' ' && noSel && !mod) {
			// Insert space and shift following chords right
			e.preventDefault();
			update(i, row, v.slice(0, c) + ' ' + v.slice(c), c + 1);
		} else if (row === 'chords' && e.key.length === 1 && noSel && !mod) {
			// Overwrite mode for chords: typing replaces spaces instead of shifting chords right.
			e.preventDefault();
			const padded = v.padEnd(c);
			const rest = padded[c] === ' ' ? padded.slice(c + 1) : padded.slice(c);
			update(i, row, padded.slice(0, c) + e.key + rest, c + 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (row === 'text') focusAt(i, 'chords', c);
			else if (i > 0) focusAt(i - 1, 'text', c);
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (row === 'chords') focusAt(i, 'text', c);
			else if (i < lines.length - 1) focusAt(i + 1, 'chords', c);
		}
	}
</script>

<div class="editor">
	{#if hasTextSelection()}
		<div class="format-bar" role="toolbar" aria-label="Lyric formatting">
			<span class="format-label">Format lyrics</span>
			<button
				type="button"
				class="format-button bold"
				class:active={rangeHasStyle('bold')}
				disabled={!formatRange()}
				title="Bold (Ctrl+B)"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => toggleFormat('bold')}>B</button
			>
			<button
				type="button"
				class="format-button underline"
				class:active={rangeHasStyle('underline')}
				disabled={!formatRange()}
				title="Underline (Ctrl+U)"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => toggleFormat('underline')}>U</button
			>
			<button
				type="button"
				class="format-button strike"
				class:active={rangeHasStyle('strike')}
				disabled={!formatRange()}
				title="Strikethrough (Ctrl+Shift+X)"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => toggleFormat('strike')}>S</button
			>
			<label class="color-pick text-color" title="Font color" class:disabled={!formatRange()}>
				<span style:color={lastColor}>A</span>
				<input
					type="color"
					value={lastColor}
					disabled={!formatRange()}
					onchange={(e) => setColor('color', e.currentTarget.value)}
				/>
			</label>
			<label
				class="color-pick background-color"
				title="Background color"
				class:disabled={!formatRange()}
			>
				<span style:background-color={lastBackground}>A</span>
				<input
					type="color"
					value={lastBackground}
					disabled={!formatRange()}
					onchange={(e) => setColor('background', e.currentTarget.value)}
				/>
			</label>
			<button
				type="button"
				class="format-button clear-format"
				disabled={!formatRange()}
				title="Clear formatting"
				onmousedown={(e) => e.preventDefault()}
				onclick={() =>
					setFormat({
						bold: false,
						underline: false,
						strike: false,
						color: null,
						background: null
					})}
			>
				Clear
			</button>
		</div>
	{/if}
	{#each lines as line, i (i)}
		<div
			class="line"
			class:in-section={hues[i] !== null}
			class:section-start={line.section !== undefined}
			style:--hue={hues[i]}
		>
			{#if line.section !== undefined}
				<div class="section-row">
					<input
						class="section-name"
						bind:this={sectionEls[i]}
						value={line.section}
						placeholder="Verse, Chorus…"
						autocomplete="off"
						oninput={(e) => {
							lines[i] = { ...lines[i], section: e.currentTarget.value };
							onchange();
						}}
						onblur={() =>
							!lines[i]?.section?.trim() && lines[i]?.section !== undefined && removeSection(i)}
						onkeydown={(e) => {
							if (e.key === 'Enter' || e.key === 'ArrowDown') {
								e.preventDefault();
								focusAt(i, 'chords', 0);
							}
						}}
					/>
					<button class="mini" title="Remove section" onclick={() => removeSection(i)}>×</button>
				</div>
			{:else}
				<button class="mini add-section" title="Start a section here" onclick={() => addSection(i)}
					>+ Section</button
				>
			{/if}
			<div class="pair">
				<div class="num">{i + 1}</div>
				<div class="rows" style:width="{cols + 1}ch">
					<input
						class="chords"
						bind:this={els.chords[i]}
						value={line.chords}
						placeholder={i === 0 && !line.chords ? 'chords…' : ''}
						spellcheck="false"
						autocomplete="off"
						oninput={(e) => oninput(i, 'chords', e)}
						onkeydown={(e) => onkeydown(i, 'chords', e)}
					/>
					<div class="text-field">
						<div class="text-overlay" aria-hidden="true">
							{#each textRuns(line.text, line.format) as run, k (k)}
								<span
									style:font-weight={run.bold ? 700 : undefined}
									style:text-decoration={decoration(run)}
									style:color={run.color}
									style:background-color={run.background}>{run.s}</span
								>
							{/each}
						</div>
						<input
							class="text"
							bind:this={els.text[i]}
							value={line.text}
							placeholder={i === 0 && !line.text ? 'lyrics…' : ''}
							autocomplete="off"
							onfocus={(e) => trackSelection(i, 'text', e.currentTarget)}
							onselect={(e) => trackSelection(i, 'text', e.currentTarget)}
							onkeyup={(e) => trackSelection(i, 'text', e.currentTarget)}
							onmouseup={(e) => trackSelection(i, 'text', e.currentTarget)}
							oninput={(e) => oninput(i, 'text', e)}
							onkeydown={(e) => onkeydown(i, 'text', e)}
						/>
					</div>
				</div>
			</div>
		</div>
	{/each}
</div>

<style>
	.editor {
		font-family: var(--mono);
	}
	.format-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem;
		margin: 0.4rem 0 0.6rem;
		padding: 0.4rem 0.5rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--panel);
		font-family: system-ui, sans-serif;
	}
	.format-label {
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--muted);
		margin-right: 0.2rem;
	}
	.format-button {
		min-width: 1.9rem;
		height: 1.9rem;
		padding: 0 0.45rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: var(--input-focus);
		color: var(--fg);
		cursor: pointer;
		font: inherit;
	}
	.format-button:hover:not(:disabled) {
		border-color: var(--accent);
	}
	.format-button.active {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-fg);
	}
	.format-button.bold {
		font-weight: 700;
	}
	.format-button.underline {
		text-decoration: underline;
	}
	.format-button.strike {
		text-decoration: line-through;
	}
	.format-button.clear-format {
		font-size: 0.8rem;
	}
	.format-button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.color-pick {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.9rem;
		height: 1.9rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: var(--input-focus);
		cursor: pointer;
		overflow: hidden;
	}
	.color-pick.text-color span {
		font-weight: 700;
	}
	.color-pick.background-color span {
		padding: 0 0.12em;
		border-radius: 2px;
	}
	.color-pick:hover:not(.disabled) {
		border-color: var(--accent);
	}
	.color-pick.disabled {
		opacity: 0.4;
		cursor: default;
	}
	.color-pick input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		padding: 0;
		margin: 0;
		border: none;
		opacity: 0;
		cursor: pointer;
	}
	.color-pick.disabled input {
		cursor: default;
	}
	.line {
		position: relative;
		display: flow-root;
		border-left: 4px solid transparent;
		padding: 0 0.6rem 0.3rem;
	}
	.line.in-section {
		border-left-color: hsl(var(--hue) 65% 52%);
		background: hsl(var(--hue) 70% 50% / 0.07);
	}
	.line.section-start {
		margin-top: 1rem;
		border-top-right-radius: 6px;
	}
	.section-row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding-top: 0.5rem;
	}
	input.section-name {
		font:
			600 0.8rem system-ui,
			sans-serif;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: hsl(var(--hue) 60% 45%);
		width: 20ch;
	}
	.mini {
		font:
			0.75rem system-ui,
			sans-serif;
		padding: 0.05rem 0.4rem;
		color: var(--muted);
	}
	.add-section {
		position: absolute;
		right: 0.3rem;
		top: 0.4rem;
		opacity: 0;
		transition: opacity 0.1s;
	}
	.line:hover > .add-section,
	.add-section:focus-visible {
		opacity: 1;
	}
	.pair {
		display: flex;
		margin-top: 0.6rem;
	}
	.num {
		width: 4ch;
		flex: none;
		color: var(--muted);
		font-size: 0.8em;
		padding-top: 0.15em;
	}
	.rows {
		display: flex;
		flex-direction: column;
		max-width: 100%;
	}
	input {
		font: inherit;
		line-height: 1.45;
		padding: 0;
		margin: 0;
		border: none;
		background: transparent;
		color: inherit;
		width: 100%;
		outline: none;
		border-bottom: 1px dashed transparent;
	}
	input:hover {
		border-bottom-color: var(--border);
	}
	input:focus {
		background: var(--input-focus);
		border-bottom-color: var(--accent);
	}
	.chords {
		color: var(--chord);
		font-weight: bold;
	}
	.text-field {
		position: relative;
		line-height: 1.45;
		border-bottom: 1px dashed transparent;
	}
	.text-field:hover {
		border-bottom-color: var(--border);
	}
	.text-field:focus-within {
		background: var(--input-focus);
		border-bottom-color: var(--accent);
	}
	.text-overlay {
		position: absolute;
		inset: 0;
		line-height: 1.45;
		white-space: pre;
		overflow: hidden;
		pointer-events: none;
	}
	.text-field input.text {
		position: relative;
		z-index: 1;
		color: transparent;
		caret-color: var(--fg);
		background: transparent;
		border-bottom: none;
	}
	.text-field input.text::placeholder {
		color: var(--muted);
	}
	.text-field input.text:hover,
	.text-field input.text:focus {
		background: transparent;
		border-bottom: none;
	}
</style>
