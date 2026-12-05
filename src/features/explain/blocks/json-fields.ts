import { type CodeRef, parseCodeRef } from "../source/code-ref";

const TRAILING_PERCENT = /%$/;

export function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function json(source: string): object | null {
  try {
    const value: unknown = JSON.parse(source);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export function text(input: object, key: string): string | null {
  const value: unknown = Reflect.get(input, key);
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

export function flag(input: object, key: string): boolean {
  return Reflect.get(input, key) === true;
}

export function records(input: object, key: string): object[] {
  const value: unknown = Reflect.get(input, key);
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

export function oneOf<T extends string>(
  value: string | null,
  options: readonly T[]
): T | null {
  return options.find((option) => option === value?.toLowerCase()) ?? null;
}

export function ref(input: object, key: string): CodeRef | null {
  const value = text(input, key);
  return value === null ? null : parseCodeRef(value);
}

export function number(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") {
    return null;
  }
  const cleaned = value
    .trim()
    .replaceAll(",", "")
    .replace(TRAILING_PERCENT, "");
  if (cleaned === "") {
    return null;
  }
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}
