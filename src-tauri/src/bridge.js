// OUI Mobile bridge: injected into every page of the app's webview.
//
// It does nothing on the bundled start page. On the user's Open WebUI server it adds what
// the web interface can't do by itself inside an Android app:
//   - push: registers this phone with the `oui-push` service and points an Open WebUI
//     notification target (webhook) at it, once the user is signed in;
//   - opens the chat of a tapped notification;
//   - attaches files shared to the app (and screenshots) to the message being written;
//   - `window.ouiMobile.captureScreen()` and a screen-capture fallback for getDisplayMedia.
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

	function start() {
		invoke('get_config')
			.then(function (c) {
				if (!c || !c.server) return;
				if (new URL(c.server).origin !== location.origin) return;
				config = c;
				exposeApi();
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
