import type { ITtscStripConfig } from '@ttsc/strip';

export default {
  calls: ['console.log', 'console.debug', 'console.trace'],
  statements: ['debugger'],
} satisfies ITtscStripConfig;
