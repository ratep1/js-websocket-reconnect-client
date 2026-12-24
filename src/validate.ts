import { WebSocketClientError } from "./errors.ts";

/** The longest delay timers support; anything above fires immediately. */
export const MAX_DELAY = 2 ** 31 - 1;

function show(value: unknown): string {
	if (typeof value === "string") return JSON.stringify(value);
	return Object(value) === value ? typeof value : String(value);
}

export function check(name: string, value: unknown, valid: boolean, expected: string): void {
	if (!valid) {
		throw new WebSocketClientError("INVALID_OPTIONS", `${name} must be ${expected}, got ${show(value)}`);
	}
}

/** A number from 0 to `max`, so neither `NaN` nor a numeric string. */
export function checkNumber(name: string, value: unknown, max: number = Number.POSITIVE_INFINITY): void {
	const expected = max === Number.POSITIVE_INFINITY ? "a number >= 0" : `a number from 0 to ${max}`;
	check(name, value, typeof value === "number" && value >= 0 && value <= max, expected);
}

/** A whole number >= 0, or `Infinity` for "no limit". */
export function checkCount(name: string, value: unknown): void {
	const valid = value === Number.POSITIVE_INFINITY || (Number.isInteger(value) && (value as number) >= 0);
	check(name, value, valid, "a whole number >= 0 or Infinity");
}
