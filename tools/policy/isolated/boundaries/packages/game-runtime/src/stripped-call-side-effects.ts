let counter = 0;

export async function run(load: () => Promise<number>): Promise<number> {
  console.debug('loaded', await load());
  console.log('count', (counter += 1));
  console.trace(counter++);
  // Not reported: a plain nested call, and a call that is not stripped.
  console.debug('value', counter, String(counter));
  console.info('kept', counter++);
  return counter;
}
