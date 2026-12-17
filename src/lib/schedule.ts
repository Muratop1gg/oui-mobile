/**
 * Schedules of automations. The server stores an RFC 5545 rule and reads it in the
 * user's timezone; the app edits the common shapes with fields and the rest as text.
 * Uses the same rule shapes as the Open WebUI web client.
 */

export type ScheduleKind = 'manual' | 'once' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'custom';

export interface Schedule {
	kind: ScheduleKind;
	/** YYYY-MM-DD, for "once". */
	date: string;
	/** HH:MM; "hourly" uses only the minutes. */
	time: string;
	/** RRULE weekday codes, for "weekly". */
	days: string[];
	/** 1-31, for "monthly". */
	monthDay: number;
	/** Rule text, for "custom". */
	rrule: string;
}

export const scheduleLabels: Record<ScheduleKind, string> = {
	manual: 'Только вручную',
	once: 'Один раз',
	hourly: 'Каждый час',
	daily: 'Каждый день',
	weekly: 'Каждую неделю',
	monthly: 'Каждый месяц',
	custom: 'Своё правило (RRULE)'
};

export const weekdays: { code: string; label: string }[] = [
	{ code: 'MO', label: 'Пн' },
	{ code: 'TU', label: 'Вт' },
	{ code: 'WE', label: 'Ср' },
	{ code: 'TH', label: 'Чт' },
	{ code: 'FR', label: 'Пт' },
	{ code: 'SA', label: 'Сб' },
	{ code: 'SU', label: 'Вс' }
];

const pad = (n: number) => String(n).padStart(2, '0');

function localDate(d: Date) {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function defaultSchedule(now = new Date()): Schedule {
	const tomorrow = new Date(now);
	tomorrow.setDate(now.getDate() + 1);
	return {
		kind: 'daily',
		date: localDate(tomorrow),
		time: '09:00',
		days: ['MO'],
		monthDay: 1,
		rrule: ''
	};
}

/** The rule to send, or null for "manual". */
export function buildRrule(s: Schedule): string | null {
	const [hour, minute] = s.time.split(':').map(Number);
	const at = `BYHOUR=${hour};BYMINUTE=${minute}`;
	switch (s.kind) {
		case 'manual':
			return null;
		case 'once':
			return `DTSTART:${s.date.replaceAll('-', '')}T${pad(hour)}${pad(minute)}00\nRRULE:FREQ=DAILY;COUNT=1`;
		case 'hourly':
			return `RRULE:FREQ=HOURLY;BYMINUTE=${minute}`;
		case 'daily':
			return `RRULE:FREQ=DAILY;${at}`;
		case 'weekly': {
			const days = weekdays.map((d) => d.code).filter((code) => s.days.includes(code));
			return `RRULE:FREQ=WEEKLY;BYDAY=${days.join(',')};${at}`;
		}
		case 'monthly':
			return `RRULE:FREQ=MONTHLY;BYMONTHDAY=${s.monthDay};${at}`;
		case 'custom':
			return s.rrule.trim();
	}
}

/** What is missing in the form, or null when the schedule can be sent. */
export function scheduleError(s: Schedule, now = new Date()): string | null {
	if (s.kind === 'manual') return null;
	if (s.kind === 'custom') return s.rrule.trim() ? null : 'Введите правило RRULE';
	if (!/^\d{2}:\d{2}$/.test(s.time)) return 'Укажите время';
	if (s.kind === 'once') {
		if (!s.date) return 'Укажите дату';
		if (new Date(`${s.date}T${s.time}`) <= now) return 'Это время уже прошло';
	}
	if (s.kind === 'weekly' && s.days.length === 0) return 'Выберите хотя бы один день';
	if (s.kind === 'monthly' && !(s.monthDay >= 1 && s.monthDay <= 31))
		return 'День месяца должен быть от 1 до 31';
	return null;
}

/** Reads a stored rule. Anything the fields cannot show exactly becomes "custom". */
export function parseRrule(rrule: string | null | undefined): Schedule {
	const s = defaultSchedule();
	if (!rrule) return { ...s, kind: 'manual' };
	const custom: Schedule = { ...s, kind: 'custom', rrule };

	const lines = rrule.trim().split(/\s+/);
	const rules = lines.filter((l) => !/^DTSTART/i.test(l));
	if (rules.length !== 1) return custom;
	const start = lines
		.find((l) => /^DTSTART/i.test(l))
		?.match(/:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
	const p: Record<string, string> = {};
	for (const part of rules[0].replace(/^RRULE:/i, '').split(';')) {
		const [key, value] = part.split('=');
		if (key && value) p[key.toUpperCase()] = value.toUpperCase();
	}

	if (p.COUNT === '1' && start)
		return {
			...s,
			kind: 'once',
			date: `${start[1]}-${start[2]}-${start[3]}`,
			time: `${start[4]}:${start[5]}`
		};

	const known = ['FREQ', 'INTERVAL', 'BYDAY', 'BYMONTHDAY', 'BYHOUR', 'BYMINUTE', 'BYSECOND'];
	if (Object.keys(p).some((key) => !known.includes(key))) return custom;
	if ((p.INTERVAL ?? '1') !== '1' || (p.BYSECOND ?? '0') !== '0') return custom;

	const hour = p.BYHOUR ?? start?.[4];
	const minute = p.BYMINUTE ?? start?.[5] ?? (p.FREQ === 'HOURLY' ? '0' : undefined);
	if (!minute || !/^\d+$/.test(minute)) return custom;
	if (p.FREQ === 'HOURLY')
		return p.BYDAY || p.BYMONTHDAY || p.BYHOUR
			? custom
			: { ...s, kind: 'hourly', time: `00:${pad(Number(minute))}` };
	if (!hour || !/^\d+$/.test(hour)) return custom;
	const time = `${pad(Number(hour))}:${pad(Number(minute))}`;

	if (p.FREQ === 'DAILY' && !p.BYDAY && !p.BYMONTHDAY) return { ...s, kind: 'daily', time };
	if (p.FREQ === 'WEEKLY' && p.BYDAY && !p.BYMONTHDAY) {
		const days = p.BYDAY.split(',');
		if (days.every((d) => weekdays.some((w) => w.code === d)))
			return { ...s, kind: 'weekly', time, days };
	}
	if (p.FREQ === 'MONTHLY' && !p.BYDAY && /^\d+$/.test(p.BYMONTHDAY ?? ''))
		return { ...s, kind: 'monthly', time, monthDay: Number(p.BYMONTHDAY) };
	return custom;
}

/** One-line summary for lists. */
export function describeRrule(rrule: string | null | undefined): string {
	const s = parseRrule(rrule);
	switch (s.kind) {
		case 'manual':
			return 'Только вручную';
		case 'once': {
			const date = new Date(`${s.date}T${s.time}`);
			return `Один раз, ${date.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`;
		}
		case 'hourly':
			return `Каждый час в :${s.time.slice(3)}`;
		case 'daily':
			return `Каждый день в ${s.time}`;
		case 'weekly':
			return `${weekdays
				.filter((d) => s.days.includes(d.code))
				.map((d) => d.label)
				.join(', ')} в ${s.time}`;
		case 'monthly':
			return `${s.monthDay}-го числа в ${s.time}`;
		case 'custom':
			return s.rrule.replace(/\s+/g, ' ');
	}
}

/** Formats the epoch nanoseconds used by automations. */
export function formatNs(ns: number | null | undefined): string {
	if (!ns) return '';
	return new Date(ns / 1e6).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
}
