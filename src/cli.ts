#!/usr/bin/env node

// node's built in sqlite still prints an experimental notice. drop that one
// warning, and only that one, before the code that loads it is imported
process.removeAllListeners('warning');
process.on('warning', (warning) => {
  if (warning.name === 'ExperimentalWarning' && /sqlite/i.test(warning.message)) return;
  console.error(`${warning.name}: ${warning.message}`);
});

const { run } = await import('./main.js');
process.exitCode = await run(process.argv);
