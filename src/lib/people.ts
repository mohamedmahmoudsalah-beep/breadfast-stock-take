/** Several people can count on ONE login: each has a name + PIN set by the admin. The PIN is stored as
 *  sha256("<login id>:<pin>") (same formula as public.person_pin_hash in the DB), so a device can check it offline. */
export interface Person {
  id: string;
  name: string;
}
export interface StoredPerson extends Person {
  pin_hash: string;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function pinHash(userId: string, pin: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${userId}:${pin}`)));
}

export const validPin = (pin: string) => /^[0-9]{4,8}$/.test(pin);

/** Latin digits only, even if the keyboard types Arabic-Indic digits (٠١٢٣…). */
export const normalizePin = (raw: string) =>
  raw.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/\D/g, '');

export async function matchPerson(people: StoredPerson[], userId: string, rawPin: string): Promise<Person | null> {
  const pin = normalizePin(rawPin);
  if (!validPin(pin)) return null;
  const h = await pinHash(userId, pin);
  const hit = people.find((p) => p.pin_hash === h);
  return hit ? { id: hit.id, name: hit.name } : null;
}
