// OUI Mobile bridge: injected into every page of the app's webview.
//
// It does nothing on the bundled start page. On the user's Open WebUI server it adds what
// the web interface can't do by itself inside an Android app:
//   - push: registers this phone with the `oui-push` service and points an Open WebUI
//     notification target (webhook) at it, once the user is signed in;
//   - opens the chat of a tapped notification;
//   - attaches files shared to the app (and screenshots) to the message being written;
//   - `window.ouiMobile.captureScreen()` and a screen-capture fallback for getDisplayMedia;
//   - `speechSynthesis` on top of Android text-to-speech (the WebView has none), for
//     "Read aloud" and voice mode;
//   - remembers the page for the next start and shows a small "connecting" mark while the
//     server is not reachable yet; colors the system bars like the page.
// Only pages of the configured server may call the native plugin (see set_config in the
// oui-native plugin), so on any other page every call here just fails and nothing happens.
(function () {
	'use strict';
	if (window.__ouiMobileBridge) return;
	window.__ouiMobileBridge = true;

	var APP_HOSTS = ['tauri.localhost', 'localhost', '127.0.0.1'];
	if (location.protocol === 'tauri:' || APP_HOSTS.indexOf(location.hostname) !== -1) return;
	if (location.protocol !== 'https:' && location.protocol !== 'http:') return;

	var PLUGIN = 'plugin:oui-native|';
	var TARGET_ID = 'oui-mobile';
	var REGISTERED_KEY = 'oui-mobile:push-registered';
	var REGISTER_EVERY_MS = 12 * 60 * 60 * 1000;

	function invoke(cmd, args) {
		var internals = window.__TAURI_INTERNALS__;
		if (!internals) return Promise.reject(new Error('no tauri'));
		return internals.invoke(PLUGIN + cmd, args || {});
	}

	function log() {
		var args = Array.prototype.slice.call(arguments);
		args.unshift('[oui-mobile]');
		console.log.apply(console, args);
	}

	var config = null;

	// Installed right away: Open WebUI reads speechSynthesis before the page is ready.
	if (/Android/.test(navigator.userAgent)) installSpeech();

	function start() {
		invoke('get_config')
			.then(function (c) {
				if (!c || !c.server) return;
				if (new URL(c.server).origin !== location.origin) return;
				config = c;
				invoke('page_ready').catch(log);
				exposeApi();
				watchConnection();
				rememberPage();
				followTheme();
				mobileSettings();
				takePending();
				document.addEventListener('visibilitychange', function () {
					if (document.visibilityState !== 'visible') return;
					takePending();
					// onNewIntent may land a moment after the page becomes visible.
					setTimeout(takePending, 600);
				});
				waitForSignIn(registerPush);
			})
			.catch(function () {
				// Not the configured server (or not in the app): stay out of the way.
			});
	}

	// ---- Last page, theme, connection mark ---------------------------------------------

	function rememberPage() {
		var timer = null;
		function save() {
			clearTimeout(timer);
			timer = setTimeout(function () {
				var path = location.pathname + location.search;
				// Sign-in pages are not a place to come back to.
				if (/^\/(auth|oauth|error)\b/.test(location.pathname)) return;
				invoke('set_last_path', { path: path }).catch(log);
			}, 500);
		}
		['pushState', 'replaceState'].forEach(function (name) {
			var original = history[name];
			history[name] = function () {
				var result = original.apply(this, arguments);
				save();
				return result;
			};
		});
		window.addEventListener('popstate', save);
		save();
	}

	function followTheme() {
		var last = '';
		function update() {
			var bg = getComputedStyle(document.body || document.documentElement).backgroundColor;
			var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(bg || '');
			if (!m || m[4] === '0') {
				// Transparent body: Open WebUI paints the html element (class "dark" or not).
				var dark = document.documentElement.classList.contains('dark');
				m = dark ? [0, 23, 23, 23] : [0, 255, 255, 255];
			}
			var r = +m[1],
				g = +m[2],
				b = +m[3];
			var hex =
				'#' +
				[r, g, b]
					.map(function (v) {
						return ('0' + v.toString(16)).slice(-2);
					})
					.join('');
			if (hex === last) return;
			last = hex;
			invoke('set_bars', { color: hex, dark: 0.299 * r + 0.587 * g + 0.114 * b < 128 }).catch(log);
		}
		update();
		new MutationObserver(update).observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['class', 'style']
		});
		setTimeout(update, 1500);
	}

	// A small spinning mark in the top corner while the server isn't answering: on start,
	// after the app comes back from the background, and when the network drops.
	function watchConnection() {
		var mark = document.createElement('div');
		mark.setAttribute('aria-hidden', 'true');
		mark.style.cssText =
			'position:fixed;top:8px;right:8px;z-index:2147483647;width:22px;height:22px;' +
			'border-radius:50%;display:none;align-items:center;justify-content:center;' +
			'background:rgba(127,127,127,.18);backdrop-filter:blur(6px);pointer-events:none;' +
			'transition:opacity .25s;opacity:0';
		mark.innerHTML =
			'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
			'stroke-width="3" stroke-linecap="round" style="opacity:.75"><path d="M21 12a9 9 0 1 1-6.2-8.56">' +
			'<animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" ' +
			'dur="0.9s" repeatCount="indefinite"/></path></svg>';
		var attached = false;
		function show(on) {
			if (!attached && document.body) {
				document.body.appendChild(mark);
				attached = true;
			}
			mark.style.color = document.documentElement.classList.contains('dark') ? '#fff' : '#111';
			if (on) {
				mark.style.display = 'flex';
				requestAnimationFrame(function () {
					mark.style.opacity = '1';
				});
			} else {
				mark.style.opacity = '0';
				setTimeout(function () {
					if (mark.style.opacity === '0') mark.style.display = 'none';
				}, 300);
			}
		}
		var checking = false;
		function check() {
			if (checking) return;
			checking = true;
			show(true);
			(function ping(delay) {
				fetch('/health', { cache: 'no-store' })
					.then(function (r) {
						if (!r.ok) throw new Error(r.status);
						checking = false;
						// Give Open WebUI a moment to reconnect its socket and load the chat.
						setTimeout(function () {
							show(false);
						}, 400);
					})
					.catch(function () {
						setTimeout(function () {
							ping(Math.min(delay * 2, 8000));
						}, delay);
					});
			})(1000);
		}
		var hiddenAt = 0;
		document.addEventListener('visibilitychange', function () {
			if (document.visibilityState === 'hidden') hiddenAt = Date.now();
			else if (hiddenAt && Date.now() - hiddenAt > 15000) check();
		});
		window.addEventListener('offline', function () {
			show(true);
		});
		window.addEventListener('online', check);
		check();
	}

	// ---- Settings on a phone --------------------------------------------------------
	//
	// Open WebUI's settings (personal and admin) are one dialog with ~30 sections in a
	// strip of tabs that scrolls sideways on a phone. Here they work like phone settings:
	// a list of sections first, a section on the whole screen, "Back" (and the Android back
	// gesture) returns to the list.

	var SETTINGS_CSS = [
		'.oui-set-list>div{min-height:0!important}',
		'.oui-set-list #settings-tabs-container{flex:1 1 auto;min-height:0;overflow:hidden}',
		'.oui-set-list #settings-tabs-container>div{min-height:0}',
		'.oui-set-list #settings-tabs-container + div{display:none!important}',
		'.oui-set-list #settings-tabs-container .tabs{flex-direction:column!important;flex-wrap:nowrap!important;' +
			'overflow-x:hidden!important;overflow-y:auto!important;max-height:none!important;padding:4px 12px 24px!important;gap:2px!important}',
		'.oui-set-list #settings-tabs-container .tabs [role=tablist]>span{display:none!important}',
		'.oui-set-list #settings-tabs-container .tabs [role=tablist]:not([aria-label])::before,' +
			'.oui-set-list #settings-tabs-container .tabs [role=tablist][aria-label=""]::before{content:"";display:block;' +
			'margin:10px 12px;border-top:1px solid rgba(127,127,127,.25)}',
		'.oui-set-list #settings-tabs-container .tabs [role=tablist][aria-label]::before{content:attr(aria-label);display:block;' +
			'font-size:12px;opacity:.55;padding:16px 12px 6px;font-weight:500}',
		'.oui-set-list #settings-tabs-container .tabs [role=tab]{width:100%!important;height:48px!important;font-size:15px!important;' +
			'gap:14px!important;padding:0 12px!important;border-radius:12px!important;background:transparent!important}',
		'.oui-set-list #settings-tabs-container .tabs [role=tab] svg{width:20px!important;height:20px!important;opacity:.8}',
		'.oui-set-list #settings-tabs-container .tabs [role=tab]::after{content:"";margin-left:auto;width:8px;height:8px;' +
			'border-right:2px solid currentColor;border-top:2px solid currentColor;transform:rotate(45deg);opacity:.35}',
		'.oui-set-list #settings-tabs-container .tabs [role=tab]:active{background:rgba(127,127,127,.15)!important}',
		'.oui-set-section #settings-tabs-container .tabs{display:none!important}',
		'.oui-set-section #settings-tabs-container{border-bottom-width:0!important}'
	].join('\n');

	function mobileSettings() {
		var phone = window.matchMedia('(max-width: 767px)');
		var style = document.createElement('style');
		style.textContent = SETTINGS_CSS;
		document.head.appendChild(style);

		var dialog = null;
		var mode = null;

		function nav() {
			return dialog && dialog.querySelector('#settings-tabs-container');
		}
		function setMode(next) {
			mode = next;
			if (!dialog) return;
			dialog.classList.toggle('oui-set-list', phone.matches && next === 'list');
			dialog.classList.toggle('oui-set-section', phone.matches && next === 'section');
			if (next === 'list') {
				var tabs = dialog.querySelector('#settings-tabs-container .tabs');
				if (tabs) tabs.scrollTop = 0;
			}
		}
		function attach(found) {
			dialog = found;
			// Opened on a section (link, last place) or on the settings root.
			var root =
				/^\/(admin\/)?settings\/?$/.test(location.pathname) ||
				/\/preferences$/.test(location.pathname);
			setMode(root ? 'list' : 'section');
		}

		new MutationObserver(function () {
			var found = document.querySelector('[role=dialog] #settings-tabs-container');
			found = found && found.closest('[role=dialog]');
			if (found && found !== dialog) attach(found);
			else if (!found && dialog) {
				dialog = null;
				mode = null;
			}
		}).observe(document.body, { childList: true, subtree: true });

		phone.addEventListener('change', function () {
			setMode(mode);
		});

		document.addEventListener(
			'click',
			function (e) {
				if (!dialog || !phone.matches) return;
				var n = nav();
				if (!n || !n.contains(e.target)) return;
				var tab = e.target.closest('[role=tab]');
				if (tab && mode === 'list') {
					// Open WebUI switches the section (replacing the URL); then the section
					// gets its own history entry so the back gesture returns to the list.
					setTimeout(function () {
						history.pushState(history.state, '', location.href);
						setMode('section');
					}, 0);
					return;
				}
				var back = n.firstElementChild && n.firstElementChild.querySelector('button');
				if (mode === 'section' && back && back.contains(e.target)) {
					e.preventDefault();
					e.stopImmediatePropagation();
					history.back();
				}
			},
			true
		);

		window.addEventListener(
			'popstate',
			function (e) {
				if (dialog && phone.matches && mode === 'section') {
					// Our own entry: back from a section to the list, the page stays.
					e.stopImmediatePropagation();
					setMode('list');
				}
			},
			true
		);
	}

	// ---- Speech: speechSynthesis on Android text-to-speech -----------------------------

	function installSpeech() {
		var voices = [];
		var queue = []; // utterances waiting or speaking, in order
		var byId = {};
		var nextId = 1;
		var polling = null;
		var listeners = {};

		function fire(target, type, extra) {
			var event = { type: type, target: target, utterance: target, charIndex: 0, elapsedTime: 0 };
			if (extra) for (var k in extra) event[k] = extra[k];
			var handler = target['on' + type];
			if (typeof handler === 'function') {
				try {
					handler.call(target, event);
				} catch (e) {
					log(e);
				}
			}
			(target.__listeners && target.__listeners[type]
				? target.__listeners[type].slice()
				: []
			).forEach(function (fn) {
				try {
					fn.call(target, event);
				} catch (e) {
					log(e);
				}
			});
		}

		function addListener(type, fn) {
			this.__listeners = this.__listeners || {};
			(this.__listeners[type] = this.__listeners[type] || []).push(fn);
		}
		function removeListener(type, fn) {
			var list = this.__listeners && this.__listeners[type];
			if (list)
				this.__listeners[type] = list.filter(function (f) {
					return f !== fn;
				});
		}

		function Utterance(text) {
			this.text = text == null ? '' : String(text);
			this.lang = '';
			this.voice = null;
			this.rate = 1;
			this.pitch = 1;
			this.volume = 1;
			this.onstart = this.onend = this.onerror = this.onpause = this.onresume = null;
			this.onboundary = this.onmark = null;
		}
		Utterance.prototype.addEventListener = addListener;
		Utterance.prototype.removeEventListener = removeListener;

		function finish(u, error) {
			var i = queue.indexOf(u);
			if (i !== -1) queue.splice(i, 1);
			delete byId[u.__id];
			synth.speaking = queue.length > 0;
			synth.pending = queue.length > 1;
			if (error) fire(u, 'error', { error: error });
			else fire(u, 'end');
			if (!queue.length && polling) {
				clearInterval(polling);
				polling = null;
			}
		}

		function poll() {
			invoke('tts_poll')
				.then(function (r) {
					(r.started || []).forEach(function (id) {
						if (byId[id]) fire(byId[id], 'start');
					});
					(r.done || []).forEach(function (id) {
						if (byId[id]) finish(byId[id]);
					});
				})
				.catch(log);
		}

		var synth = {
			speaking: false,
			pending: false,
			paused: false,
			onvoiceschanged: null,
			getVoices: function () {
				return voices.slice();
			},
			speak: function (u) {
				if (!u) return;
				var id = 'u' + nextId++;
				u.__id = id;
				byId[id] = u;
				queue.push(u);
				synth.speaking = true;
				synth.pending = queue.length > 1;
				invoke('tts_speak', {
					id: id,
					text: u.text,
					voice: u.voice ? u.voice.voiceURI || u.voice.name : null,
					lang: u.lang || null,
					rate: +u.rate || 1,
					pitch: +u.pitch || 1,
					volume: u.volume == null ? 1 : +u.volume
				}).catch(function (e) {
					finish(u, String(e));
				});
				if (!polling) polling = setInterval(poll, 150);
			},
			cancel: function () {
				var waiting = queue.slice();
				queue = [];
				byId = {};
				synth.speaking = synth.pending = false;
				invoke('tts_stop').catch(log);
				waiting.forEach(function (u) {
					fire(u, 'end');
				});
			},
			pause: function () {
				// Android TTS can't pause; stop instead (the page treats it as the end).
				synth.cancel();
			},
			resume: function () {},
			addEventListener: function (type, fn) {
				(listeners[type] = listeners[type] || []).push(fn);
			},
			removeEventListener: function (type, fn) {
				listeners[type] = (listeners[type] || []).filter(function (f) {
					return f !== fn;
				});
			},
			dispatchEvent: function () {
				return true;
			}
		};

		function loadVoices(attempt) {
			invoke('tts_voices')
				.then(function (r) {
					voices = (r.voices || []).map(function (v) {
						return {
							name: v.name,
							voiceURI: v.voiceURI,
							lang: v.lang,
							localService: true,
							default: !!v.default
						};
					});
					var event = { type: 'voiceschanged', target: synth };
					if (typeof synth.onvoiceschanged === 'function') synth.onvoiceschanged(event);
					(listeners.voiceschanged || []).forEach(function (fn) {
						fn(event);
					});
				})
				.catch(function () {
					// Not the server's page (no access) or the IPC isn't up yet.
					if (attempt < 3)
						setTimeout(function () {
							loadVoices(attempt + 1);
						}, 1000);
				});
		}

		try {
			Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
			Object.defineProperty(window, 'SpeechSynthesisUtterance', {
				value: Utterance,
				configurable: true,
				writable: true
			});
		} catch (e) {
			log('speech shim failed', e);
			return;
		}
		loadVoices(0);
	}

	// ---- Notification taps and shared files -------------------------------------------

	function takePending() {
		invoke('take_opened_notification')
			.then(function (r) {
				if (r && r.url) openUrl(r.url);
			})
			.catch(log);
		invoke('take_shared_files')
			.then(function (r) {
				if (!r) return;
				var files = (r.files || []).map(function (f) {
					var bin = atob(f.data);
					var bytes = new Uint8Array(bin.length);
					for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
					return new File([bytes], f.name, { type: f.mime });
				});
				if (files.length || r.text) attachWhenReady(files, r.text || '');
			})
			.catch(log);
	}

	function openUrl(url) {
		if (url === 'oui:change-server') {
			location.href = 'http://tauri.localhost/?change=1';
			return;
		}
		var target;
		try {
			target = new URL(url, location.origin);
		} catch (e) {
			return;
		}
		// Only pages of this server; Open WebUI may send its configured public URL.
		var path = target.pathname + target.search + target.hash;
		if (
			target.origin !== location.origin &&
			!/^\/(c|channels|calendar|automations)\b/.test(target.pathname)
		)
			return;
		if (location.pathname + location.search + location.hash !== path) location.href = path;
	}

	function chatPane() {
		return document.getElementById('chat-pane');
	}

	// Waits for the chat composer (the user may land on another page first).
	function attachWhenReady(files, text) {
		var tries = 0;
		(function attempt() {
			var pane = chatPane();
			if (!pane) {
				if (tries++ === 0 && location.pathname !== '/') location.href = '/';
				if (tries < 40) setTimeout(attempt, 250);
				return;
			}
			if (files.length) attachFiles(pane, files);
			if (text) insertText(text);
		})();
	}

	function attachFiles(pane, files) {
		var dt = new DataTransfer();
		files.forEach(function (f) {
			dt.items.add(f);
		});
		// The chat pane accepts dropped files like a drag and drop from the desktop.
		var drop;
		try {
			drop = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
		} catch (e) {
			drop = null;
		}
		if (drop && drop.dataTransfer && drop.dataTransfer.files.length === files.length) {
			pane.dispatchEvent(drop);
			return;
		}
		// Fallback: the composer's hidden file input.
		var input = pane.querySelector('input[type="file"][multiple]');
		if (!input) return;
		input.files = dt.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
	}

	function insertText(text) {
		var input = document.getElementById('chat-input');
		if (!input) return;
		input.focus();
		var dt = new DataTransfer();
		dt.setData('text/plain', text);
		input.dispatchEvent(
			new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
		);
	}

	// ---- Screen capture ----------------------------------------------------------------

	function exposeApi() {
		window.ouiMobile = {
			captureScreen: function () {
				return invoke('capture_screen');
			}
		};
		// The desktop "Capture" item asks for a screen stream; on Android it starts the
		// native flow instead and the screenshot comes back as a shared file.
		var md = navigator.mediaDevices;
		if (md && !md.getDisplayMedia) {
			md.getDisplayMedia = function (constraints) {
				if (constraints && constraints.audio) {
					return Promise.reject(new DOMException('Not supported in the app', 'NotSupportedError'));
				}
				invoke('capture_screen').catch(log);
				return new Promise(function () {});
			};
		}
	}

	// ---- Push --------------------------------------------------------------------------

	function waitForSignIn(cb) {
		var tries = 0;
		(function check() {
			if (localStorage.token) return cb(localStorage.token);
			if (tries++ < 600) setTimeout(check, 2000);
		})();
	}

	function api(path, opts) {
		opts = opts || {};
		var headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
		return fetch(path, Object.assign({}, opts, { headers: headers })).then(function (res) {
			return res.text().then(function (text) {
				var body = null;
				try {
					body = text ? JSON.parse(text) : null;
				} catch (e) {
					body = text;
				}
				if (!res.ok) {
					var detail = body && body.detail ? body.detail : res.status + ' ' + res.statusText;
					var err = new Error(path + ': ' + detail);
					err.status = res.status;
					throw err;
				}
				return body;
			});
		});
	}

	function registerPush(token) {
		var pushUrl = (config.pushUrl || '').replace(/\/+$/, '');
		if (!pushUrl) return;
		var auth = { Authorization: 'Bearer ' + token };

		var fcmToken;
		var firebase;
		api(pushUrl + '/config')
			.then(function (c) {
				firebase = c.firebase;
				return invoke('request_permissions', { permissions: ['notifications'] }).catch(
					function () {}
				);
			})
			.then(function () {
				return invoke('init_push', { firebase: firebase });
			})
			.then(function (r) {
				fcmToken = r.token;
				var mark = token.slice(-16) + ':' + fcmToken;
				var saved = JSON.parse(localStorage.getItem(REGISTERED_KEY) || 'null');
				if (saved && saved.mark === mark && Date.now() - saved.at < REGISTER_EVERY_MS) return null;
				return api(pushUrl + '/register', {
					method: 'POST',
					headers: auth,
					body: JSON.stringify({ token: fcmToken, platform: 'android' })
				}).then(function (reg) {
					var hook = new URL(reg.hookUrl || reg.hookPath, pushUrl + '/').toString();
					return ensureTarget(auth, hook).then(function () {
						localStorage.setItem(REGISTERED_KEY, JSON.stringify({ mark: mark, at: Date.now() }));
						log('push ready');
					});
				});
			})
			.catch(function (e) {
				log('push not set up:', e && e.message ? e.message : e);
			});
	}

	// One webhook target "oui-mobile" with all events, always sent: the app itself hides
	// notifications while it is on screen (Open WebUI's "away" means 3 minutes idle).
	function ensureTarget(auth, hook) {
		return api('/api/v1/notifications/events', { headers: auth }).then(function (r) {
			var events = (r.events || []).map(function (e) {
				return e.event || e.id || e.name;
			});
			var body = {
				type: 'webhook',
				enabled: true,
				events: events.filter(Boolean),
				delivery: 'always',
				config: { url: hook }
			};
			return api('/api/v1/notifications/targets', { headers: auth }).then(function (list) {
				var exists = (list.targets || []).some(function (t) {
					return t.id === TARGET_ID;
				});
				if (exists) {
					return api('/api/v1/notifications/targets/' + TARGET_ID, {
						method: 'PUT',
						headers: auth,
						body: JSON.stringify(body)
					});
				}
				body.id = TARGET_ID;
				return api('/api/v1/notifications/targets', {
					method: 'POST',
					headers: auth,
					body: JSON.stringify(body)
				});
			});
		});
	}

	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
	else start();
})();
