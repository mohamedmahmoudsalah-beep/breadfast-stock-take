/** Last known data of a screen, kept in memory while the app is open. Going back to a page shows it straight away and the
 *  page then refreshes it, instead of a "loading" screen on every visit. */
const store = new Map<string, unknown>();
export const memoGet = <T,>(key: string): T | undefined => store.get(key) as T | undefined;
export const memoSet = (key: string, value: unknown): void => {
  store.set(key, value);
};
