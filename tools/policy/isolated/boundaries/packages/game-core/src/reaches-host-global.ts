type Fetch = (url: string) => Promise<unknown>;
let sent = 0;

export const send = (globalThis as unknown as { readonly fetch: Fetch }).fetch;
export const count = (): void => console.debug('sent', (sent += 1));
