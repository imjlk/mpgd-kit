/** Where a provider keeps the player's collection choice between launches. */
export interface CollectionPreferenceStore {
  read(): boolean | undefined;
  write(enabled: boolean): void;
}

/** A store under `key` in the WebView's `localStorage`, ignored when it is unavailable. */
export function createLocalCollectionPreferenceStore(key: string): CollectionPreferenceStore {
  const storage = (): Pick<Storage, 'getItem' | 'setItem'> | undefined => {
    try {
      return (globalThis as { readonly localStorage?: Storage }).localStorage;
    } catch {
      return undefined;
    }
  };
  return {
    read() {
      try {
        const value = storage()?.getItem(key);
        return value === 'true' ? true : value === 'false' ? false : undefined;
      } catch {
        return undefined;
      }
    },
    write(enabled) {
      try {
        storage()?.setItem(key, String(enabled));
      } catch {
        // The SDK keeps the native choice; only the JavaScript gate forgets it.
      }
    },
  };
}
