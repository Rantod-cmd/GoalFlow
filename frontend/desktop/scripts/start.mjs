// Starts Electron. With --built it shows the built web app (frontend/web/dist); otherwise it shows
// the Vite dev server, which must already be running.
import { spawn } from 'node:child_process';
import electron from 'electron';

const env = { ...process.env };
// Set by some tools; it would make Electron run as plain Node.js and break the app (spike S1).
delete env.ELECTRON_RUN_AS_NODE;
if (!process.argv.includes('--built')) env.GOALFLOW_DEV_SERVER = 'http://127.0.0.1:5173';

const child = spawn(electron, ['.'], { stdio: 'inherit', env });
child.on('exit', (code) => process.exit(code ?? 0));
