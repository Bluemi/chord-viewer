/**
 * Playback clock. Uses an <audio> element when audio is available, otherwise a
 * virtual timeline driven by performance.now().
 */
export class Player {
	time = $state(0);
	playing = $state(false);
	audioDuration = $state(0);
	virtualDuration = $state(60);
	/** When true and no audio is present, the virtual timeline grows while playing. */
	extendable = false;
	onended: (() => void) | null = null;

	audio = $state.raw<HTMLAudioElement | null>(null);
	#raf = 0;
	#startedAt = 0;

	get duration() {
		if (!this.audio) return this.virtualDuration;
		if (this.audioDuration > 0) return this.audioDuration;
		const d = this.audio.duration;
		return Number.isFinite(d) && d > 0 ? d : 0;
	}

	#probeCleanup: (() => void) | null = null;

	attach(el: HTMLAudioElement | null) {
		this.pause();
		this.#probeCleanup?.();
		this.#probeCleanup = null;
		if (this.audio) {
			this.audio.onloadedmetadata = null;
			this.audio.ondurationchange = null;
			this.audio.onloadeddata = null;
			this.audio.oncanplay = null;
			this.audio.onplaying = null;
			this.audio.ontimeupdate = null;
			this.audio.onended = null;
		}
		this.audio = el;
		this.audioDuration = 0;
		if (el) {
			let probing = false;
			const readDuration = () => {
				const d = el.duration;
				if (Number.isFinite(d) && d > 0) {
					this.audioDuration = d;
					return true;
				}
				return false;
			};
			const setDuration = () => {
				if (readDuration()) return;
				const d = el.duration;
				if (d === Infinity && !probing && !this.playing && el.currentTime === 0) {
					probing = true;
					const prev = el.preload;
					const onSeeked = () => {
						el.removeEventListener('seeked', onSeeked);
						this.#probeCleanup = null;
						readDuration();
						try {
							el.currentTime = 0;
						} catch {}
						el.preload = prev;
						probing = false;
					};
					this.#probeCleanup = () => {
						el.removeEventListener('seeked', onSeeked);
						probing = false;
					};
					el.addEventListener('seeked', onSeeked);
					try {
						el.preload = 'auto';
						el.currentTime = 1e101;
					} catch {
						onSeeked();
					}
				}
			};
			el.onloadedmetadata = setDuration;
			el.ondurationchange = setDuration;
			el.onloadeddata = setDuration;
			el.oncanplay = setDuration;
			el.onplaying = setDuration;
			el.ontimeupdate = readDuration;
			el.onended = () => this.#ended();
			if (el.readyState >= 1) setDuration();
			else if (el.src) el.load();
		}
	}

	async play() {
		if (this.playing) return;
		if (this.audio) {
			if (this.duration > 0 && this.time >= this.duration - 0.05) this.seek(0);
			try {
				await this.audio.play();
			} catch (e) {
				console.error(e);
				return;
			}
		} else {
			if (!this.extendable && this.duration > 0 && this.time >= this.duration) this.time = 0;
			this.#startedAt = performance.now() - this.time * 1000;
		}
		this.playing = true;
		this.#tick();
	}

	pause() {
		this.playing = false;
		if (this.#raf) cancelAnimationFrame(this.#raf);
		this.audio?.pause();
	}

	toggle() {
		if (this.playing) this.pause();
		else this.play();
	}

	seek(t: number) {
		const max = this.extendable && !this.audio ? Infinity : this.duration;
		t = Math.max(0, max > 0 ? Math.min(t, max) : t);
		this.time = t;
		if (this.audio) this.audio.currentTime = t;
		else this.#startedAt = performance.now() - t * 1000;
	}

	#ended() {
		this.pause();
		this.onended?.();
	}

	#tick = () => {
		if (!this.playing) return;
		if (this.audio) {
			this.time = this.audio.currentTime;
		} else {
			this.time = (performance.now() - this.#startedAt) / 1000;
			if (this.extendable) {
				if (this.time > this.virtualDuration) this.virtualDuration = this.time;
			} else if (this.time >= this.virtualDuration) {
				this.time = this.virtualDuration;
				this.#ended();
				return;
			}
		}
		this.#raf = requestAnimationFrame(this.#tick);
	};

	destroy() {
		this.pause();
		this.#probeCleanup?.();
		this.#probeCleanup = null;
		if (this.audio) {
			this.audio.onloadedmetadata = null;
			this.audio.ondurationchange = null;
			this.audio.onloadeddata = null;
			this.audio.oncanplay = null;
			this.audio.onplaying = null;
			this.audio.ontimeupdate = null;
			this.audio.onended = null;
		}
	}
}

export function formatTime(t: number): string {
	if (!isFinite(t)) t = 0;
	const m = Math.floor(t / 60);
	const s = Math.floor(t % 60);
	return `${m}:${s.toString().padStart(2, '0')}`;
}
