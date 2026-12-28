// The page around the game: loading, the first tap, music, the name field, and what phones need.
// The game's side of this is web/browser.gd.
'use strict';

window.zf = (() => {
	const $ = (id) => document.getElementById(id);
	const phone = matchMedia('(pointer: coarse)').matches;
	const iphone = /iPhone/.test(navigator.userAgent);
	const apple = iphone || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));      // iPads say they are Macs
	const self = { phone, onLeave: null, onName: null, onCode: null, onPutIn: null };
	let started = false;

	// iPhones only give videos the full screen. A page gets it by being put on the Home Screen, where it runs as an app of its own,
	// with storage of its own. That does not work from inside another page, such as itch.io's.
	// The address of the game's own page, for those who play inside another one. They see the link only while that page is there.
	const OWN_PAGE = 'https://frank-rook.github.io/zennas-fate-web/';
	const app = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
	const inside = window.top !== window.self;

	// Phones have three screen dots for each point of the page. Drawing all of them makes the game slow and hot,
	// and with pixel art nobody sees the difference from two.
	const dots = window.devicePixelRatio;
	if (phone && dots > 2) Object.defineProperty(window, 'devicePixelRatio', { get: () => 2 });

	// --- loading ---------------------------------------------------------------

	function fail(error) {
		console.error(error);
		$('bar').hidden = true;
		$('play').hidden = true;
		$('cover').hidden = false;
		$('note').textContent = 'The game could not start: ' + (error && error.message || error) + '. Reload the page to try again.';
	}

	self.load = (config) => {
		const missing = Engine.getMissingFeatures({ threads: false });
		if (missing.length) return fail('this browser lacks ' + missing.join(', '));
		config.onProgress = (now, all) => { if (all) $('bar').firstElementChild.style.width = Math.min(100, now / all * 100) + '%'; };
		const engine = new Engine(config);
		const pack = config.executable + '.pck';
		Promise.all([engine.init(config.executable), engine.preloadFile(pack, pack)]).then(() => {
			$('bar').hidden = true;
			$('play').hidden = false;
			$('home').hidden = !iphone || app || inside;
			if (iphone && inside && OWN_PAGE) {
				const there = new Image();
				there.onload = () => { $('own').hidden = $('play').hidden; };
				there.src = OWN_PAGE + 'icon-192.png';
				$('own').firstElementChild.href = OWN_PAGE;
			}
			$('note').textContent = apple && app ? 'Turn the sound on for the music. Heroes you made in the browser come over with "Save file".' + (cut() ? ' If a strip of the screen stays empty, hold the phone upright and then sideways again.' : '')
				: apple ? 'Turn the sound on for the music. iPhones and iPads sometimes forget saves, so keep a file now and then with "Save file".'
				: phone ? 'Turn the sound on for the music.' : 'WASD to move, J to attack or talk, Esc for the menu.';
			$('play').onclick = () => {
				$('play').hidden = true;
				$('note').textContent = 'Starting…';
				$('home').hidden = $('own').hidden = true;
				wake();
				fill();
				// Asks the browser not to clear this page's data when it needs room. Not every browser agrees.
				try { navigator.storage.persist().catch(() => {}); } catch (e) { /* older browsers */ }
				// Two frames, so that the word is on the screen before the game starts and keeps the browser busy.
				requestAnimationFrame(() => requestAnimationFrame(() => {
					engine.start({ args: ['--main-pack', pack].concat(config.args) }).catch(fail);
				}));
			};
		}, fail);
	};

	// Called by the game once it runs.
	self.running = () => {
		started = true;
		requestAnimationFrame(() => requestAnimationFrame(() => { $('cover').hidden = true; turned(); }));
	};

	// Some versions of iOS leave a strip as high as the status bar empty when an app from the Home Screen is started sideways,
	// until the phone was turned once: https://bugs.webkit.org/show_bug.cgi?id=336512
	function cut() {
		return iphone && window.innerWidth > window.innerHeight && window.innerHeight < Math.min(screen.width, screen.height) - 30;
	}

	// The whole screen, held sideways, where the browser can do that. iPhones can't.
	function fill() {
		const root = document.documentElement;
		if (!phone || !root.requestFullscreen) return;
		root.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation.lock('landscape')).catch(() => {});
	}

	// --- sound -----------------------------------------------------------------

	// Browsers keep a page silent until it is touched, and iPhones silence it again after a call or a locked screen.
	let sound = null, out = null;
	function wake() {
		if (!sound) {
			// Without this, an iPhone's silent switch turns off the game's sound too.
			try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* older phones */ }
			sound = new (window.AudioContext || window.webkitAudioContext)();
			out = sound.createGain();
			out.gain.value = level[0];
			out.connect(sound.destination);
			start();
		}
		if (sound.state !== 'running' && !document.hidden) sound.resume().catch(() => {});
	}
	for (const kind of ['pointerup', 'touchend', 'keydown']) window.addEventListener(kind, () => { if (started || sound) wake(); }, true);

	const PAD = 0.25;                       // see web/make_music.py
	const level = [0, 0];                   // of the music, and of its battle layer
	const kept = new Map();                 // the last two tracks, so that a boss fight doesn't load the place's music again
	let wanted = '', playing = null, lengths = null;

	async function read(track) {
		lengths = lengths || await (await fetch('music/lengths.json')).json();
		const names = [track, track + '_battle'].filter((name) => name in lengths);
		return Promise.all(names.map(async (name) => {
			const file = await fetch('music/' + name + '.mp3');
			if (!file.ok) throw new Error('no music called ' + name);
			const data = await file.arrayBuffer();
			return new Promise((done, failed) => sound.decodeAudioData(data, done, failed));
		}));
	}

	async function start() {
		if (!sound) return;
		const track = wanted;
		if (playing) {
			const old = playing;
			old.fade.gain.setTargetAtTime(0, sound.currentTime, 0.12);
			setTimeout(() => { old.sources.forEach((s) => s.stop()); old.fade.disconnect(); }, 800);
			playing = null;
		}
		if (!track) return;
		try {
			if (!kept.has(track)) {
				if (kept.size > 1) kept.delete(kept.keys().next().value);
				kept.set(track, read(track));
			}
			const buffers = await kept.get(track);
			if (track !== wanted || playing) return;
			const fade = sound.createGain();
			fade.connect(out);
			const at = sound.currentTime + 0.05;
			const layers = [];
			const sources = buffers.map((buffer, i) => {
				const source = sound.createBufferSource(), layer = sound.createGain();
				source.buffer = buffer;
				source.loop = true;
				source.loopStart = PAD;
				source.loopEnd = PAD + lengths[track];
				layer.gain.value = i ? level[1] : 1;
				source.connect(layer).connect(fade);
				source.start(at, PAD);
				layers.push(layer);
				return source;
			});
			playing = { track, sources, fade, layers };
		} catch (error) {                   // the game goes on without music
			kept.delete(track);
			console.warn(error);
		}
	}

	self.play = (track) => {
		if (track === wanted) return;
		wanted = track;
		start();
	};
	self.volumes = (music, battle) => {
		level[0] = music;
		level[1] = battle;
		if (!sound) return;
		out.gain.setTargetAtTime(music, sound.currentTime, 0.03);
		if (playing && playing.layers[1]) playing.layers[1].gain.setTargetAtTime(battle, sound.currentTime, 0.03);
	};
	// For tests.
	self.state = () => ({ sound: sound && sound.state, playing: playing && playing.track, layers: playing ? playing.layers.length : 0, level: level.slice(), dots });

	// --- leaving and coming back -------------------------------------------------

	function leave() { if (started && self.onLeave) self.onLeave(); }
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) { leave(); if (sound) sound.suspend(); } else if (sound) wake();
	});
	window.addEventListener('pagehide', leave);

	let upright = false;
	function turned() {
		// The keyboard makes a phone's page flat, never tall, so this only sees a phone that is really held upright.
		const now = phone && window.innerHeight > window.innerWidth;
		if (now !== upright) {
			upright = now;
			document.body.classList.toggle('upright', now);
			if (now) leave();
		}
	}
	window.addEventListener('resize', turned);
	turned();

	// --- the screen ----------------------------------------------------------------

	const probe = document.createElement('div');
	probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
	document.body.appendChild(probe);

	self.width = () => window.innerWidth;
	// left, top, right, bottom, in points of the page
	self.margin = (side) => {
		const style = getComputedStyle(probe);
		const sizes = [style.paddingLeft, style.paddingTop, style.paddingRight, style.paddingBottom].map(parseFloat);
		// Inside another page, as on itch.io, an iPhone says there is no notch. If the game is as wide as the whole
		// screen of a phone that has one, it must be under it.
		const long = Math.max(screen.width, screen.height), short = Math.min(screen.width, screen.height);
		if (iphone && long / short > 2 && !sizes[0] && !sizes[2] && window.innerWidth > long - 20) {
			sizes[0] = sizes[2] = 50;
			sizes[3] = Math.max(sizes[3], 12);
		}
		// The phone can be turned around while playing, so both ends keep the same distance.
		sizes[0] = sizes[2] = Math.max(sizes[0], sizes[2]);
		return sizes[side];
	};

	// --- the name --------------------------------------------------------------------

	self.askName = () => {
		$('name-error').textContent = '';
		$('name').hidden = false;
		$('name-text').focus();             // opens the keyboard on some phones, the others wait for a tap on the field
	};
	self.nameChecked = (problem) => {
		$('name-error').textContent = problem;
		if (!problem) closeName();
	};
	function closeName() {
		$('name-text').blur();
		$('name').hidden = true;
		window.scrollTo(0, 0);              // iPhones leave the page pushed up after typing
		$('canvas').focus();
	}
	$('name').addEventListener('submit', (event) => { event.preventDefault(); self.onName($('name-text').value); });
	$('name-back').addEventListener('click', closeName);

	// --- saves -----------------------------------------------------------------------
	// The game makes one text of all heroes, see web/backup.gd. What happens to it out here needs real buttons of the page:
	// browsers only open files, share or copy right after a tap on one.

	const SPOT = 'zennas-fate-heroes';
	self.keep = (code) => {
		try { if (code) localStorage.setItem(SPOT, code); else localStorage.removeItem(SPOT); } catch (e) { /* not allowed, or full */ }
	};
	self.kept = () => { try { return localStorage.getItem(SPOT) || ''; } catch (e) { return ''; } };

	function tell(text, bad) {
		$('saves-note').textContent = text;
		$('saves-note').classList.toggle('bad', !!bad);
	}
	function show(loading) {
		$('keep-page').hidden = loading;
		$('load-page').hidden = !loading;
		$('saves-keep').setAttribute('aria-pressed', !loading);
		$('saves-load').setAttribute('aria-pressed', loading);
		$('load-put').hidden = true;
		$('load-code').value = '';
		tell('');
	}
	function closeSaves() {
		document.activeElement.blur();
		$('saves').hidden = true;
		window.scrollTo(0, 0);
		$('canvas').focus();
	}
	self.openSaves = (code) => {
		$('keep-code').value = code;
		$('saves-keep').disabled = !code;
		show(!code);
		$('saves').hidden = false;
		$('saves-close').focus({ preventScroll: true });
	};
	self.savesFound = (text, fits) => {
		tell(text, !fits);
		$('load-put').hidden = !fits;
	};

	async function saveFile() {
		const now = new Date(), two = (n) => String(n).padStart(2, '0');
		const name = `zennas-fate-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.txt`;
		const file = new File([$('keep-code').value], name, { type: 'text/plain' });
		if (apple && navigator.canShare && navigator.canShare({ files: [file] })) {
			try {
				await navigator.share({ files: [file] });
				return tell('Done. If you chose "Save to Files", it is in the Files app.');
			} catch (error) {
				if (error.name === 'AbortError') return;       // the player closed the list. Anything else: not allowed in here
			}
		}
		const link = document.createElement('a');
		link.href = URL.createObjectURL(file);
		link.download = name;
		document.body.appendChild(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(link.href), 60000);
		tell(`Look for ${name} in your downloads. If it is not there, copy the code and keep it in your notes.`);
	}

	async function copyCode() {
		const field = $('keep-code');
		let done = false;
		try {
			await navigator.clipboard.writeText(field.value);
			done = true;
		} catch (error) {                   // pages inside other pages often may not, but this older way works there
			field.focus();
			field.select();
			field.setSelectionRange(0, field.value.length);
			done = document.execCommand('copy');
		}
		tell(done ? 'Copied. Paste it into your notes or a mail to yourself, all of it.' : 'Hold the code, choose "Select all" and then "Copy".', !done);
	}

	$('saves-keep').addEventListener('click', () => show(false));
	$('saves-load').addEventListener('click', () => show(true));
	$('saves-close').addEventListener('click', closeSaves);
	$('keep-file').addEventListener('click', saveFile);
	$('keep-copy').addEventListener('click', copyCode);
	$('load-file').addEventListener('click', () => $('load-input').click());
	$('load-input').addEventListener('change', async () => {
		const file = $('load-input').files[0];
		$('load-input').value = '';
		if (!file) return;
		if (file.size > 8e6) return self.savesFound("This is not a saved game of Zenna's Fate.", false);
		self.onCode(await file.text());
	});
	$('load-code').addEventListener('input', () => {
		$('load-put').hidden = true;
		if ($('load-code').value.trim()) self.onCode($('load-code').value); else tell('');
	});
	$('load-put').addEventListener('click', () => { closeSaves(); self.onPutIn(); });

	return self;
})();
