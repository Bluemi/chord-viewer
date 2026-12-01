import { error, json } from '@sveltejs/kit';
import fs from 'node:fs';
import path from 'node:path';
import { audioDir } from '#lib/server/config.ts';
import { deleteSong, getSong, getSongRow, updateSong } from '#lib/server/db.ts';
import type { Line, TextFormat } from '#lib/song.ts';

export const GET = ({ params }) => {
	const song = getSong(params.id);
	if (!song) error(404, 'Song not found');
	return json(song);
};

function isLines(v: unknown): v is Line[] {
	return (
		Array.isArray(v) &&
		v.every(
			(l) =>
				l &&
				typeof l.chords === 'string' &&
				typeof l.text === 'string' &&
				(l.section === undefined || typeof l.section === 'string') &&
				(l.format === undefined || Array.isArray(l.format))
		)
	);
}

const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Keep only safe, in-bounds formatting ranges. */
function sanitizeFormat(v: unknown, textLength: number): TextFormat[] | undefined {
	if (!Array.isArray(v)) return undefined;
	const out: TextFormat[] = [];
	for (const raw of v) {
		if (!raw || typeof raw !== 'object') continue;
		const f = raw as Record<string, unknown>;
		const start = Math.max(0, Math.floor(Number(f.start)));
		const end = Math.min(textLength, Math.ceil(Number(f.end)));
		if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
		const format: TextFormat = { start, end };
		if (f.bold === true) format.bold = true;
		if (f.underline === true) format.underline = true;
		if (f.strike === true) format.strike = true;
		if (typeof f.color === 'string' && COLOR.test(f.color)) format.color = f.color;
		if (typeof f.background === 'string' && COLOR.test(f.background))
			format.background = f.background;
		out.push(format);
	}
	return out.length ? out : undefined;
}

export const PUT = async ({ params, request }) => {
	const body = await request.json();
	const patch: { title?: string; lines?: Line[]; sync?: number[]; status?: string | null } = {};
	if (typeof body.title === 'string') patch.title = body.title;
	if (body.lines !== undefined) {
		if (!isLines(body.lines)) error(400, 'Invalid lines');
		patch.lines = body.lines.map((l: Line) => {
			const line: Line = { chords: l.chords, text: l.text };
			if (typeof l.section === 'string') line.section = l.section.slice(0, 100);
			const format = sanitizeFormat(l.format, l.text.length);
			if (format) line.format = format;
			return line;
		});
	}
	if (body.sync !== undefined) {
		if (!Array.isArray(body.sync) || !body.sync.every((t: unknown) => typeof t === 'number'))
			error(400, 'Invalid sync');
		patch.sync = body.sync;
	}
	if (body.status !== undefined) {
		if (body.status !== null && typeof body.status !== 'string') error(400, 'Invalid status');
		patch.status = body.status?.trim().slice(0, 50) || null;
	}
	const song = updateSong(params.id, patch);
	if (!song) error(404, 'Song not found');
	return json(song);
};

export const DELETE = ({ params }) => {
	const row = getSongRow(params.id);
	if (!row) error(404, 'Song not found');
	if (row.audio_file) fs.rmSync(path.join(audioDir, row.audio_file), { force: true });
	deleteSong(params.id);
	return json({ ok: true });
};
