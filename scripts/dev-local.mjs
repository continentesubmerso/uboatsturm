import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function printHelp() {
    console.log(`Usage: npm run dev:local -- [options]

Options:
  --room <name>     Room name for the headless dedicated host (default: "Local Test")
  --private         Make the headless room private
  --token <token>   Dedicated host token (defaults to RELAY_DEDICATED_TOKEN env)
  --no-headless     Start only relay + Vite client (useful for Player Host testing)
  --no-client       Start only relay + headless dedicated host
  -h, --help        Show this help message

Environment:
  RELAY_PORT             Override relay port (default: 8080, or 8081 if Vite uses 8080)
  RELAY_DEDICATED_TOKEN  Shared token for relay and headless dedicated host`);
}

function parseArgs(argv) {
    let roomName = 'Local Test';
    let isPrivate = false;
    let token = process.env.RELAY_DEDICATED_TOKEN ?? '';
    let noHeadless = false;
    let noClient = false;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '-h' || arg === '--help') {
            printHelp();
            process.exit(0);
        } else if (arg === '--room' && i + 1 < argv.length) {
            roomName = argv[++i];
        } else if (arg === '--private') {
            isPrivate = true;
        } else if (arg === '--token' && i + 1 < argv.length) {
            token = argv[++i];
        } else if (arg === '--no-headless') {
            noHeadless = true;
        } else if (arg === '--no-client') {
            noClient = true;
        }
    }

    return { roomName, isPrivate, token, noHeadless, noClient };
}

function detectVitePort() {
    const configPath = path.join(repoRoot, 'vite', 'config.dev.mjs');
    try {
        const content = fs.readFileSync(configPath, 'utf8');
        const match = content.match(/port:\s*(\d+)/);
        if (match) return Number(match[1]);
    } catch {
        // Fallback to default Vite port
    }
    return 5173;
}

function pipePrefixed(stream, prefix, target) {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, idx).replace(/\r$/, '');
            buffer = buffer.slice(idx + 1);
            target.write(`${prefix} ${line}\n`);
        }
    });
    stream.on('end', () => {
        if (buffer.length > 0) {
            target.write(`${prefix} ${buffer.replace(/\r$/, '')}\n`);
            buffer = '';
        }
    });
}

function waitForRelay(healthUrl, relayProc, isShuttingDown, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;

    return new Promise((resolve, reject) => {
        const attempt = () => {
            if (isShuttingDown()) {
                reject(new Error('Shutdown requested before relay became ready'));
                return;
            }
            if (relayProc.exitCode !== null) {
                reject(new Error(`Relay exited early with code ${relayProc.exitCode}`));
                return;
            }

            const req = http.get(healthUrl, (res) => {
                res.resume();
                if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                    resolve();
                } else if (Date.now() >= deadline) {
                    reject(new Error(`Relay health check returned HTTP ${res.statusCode}`));
                } else {
                    setTimeout(attempt, 150);
                }
            });

            req.on('error', () => {
                if (Date.now() >= deadline) {
                    reject(new Error(`Timed out waiting for relay at ${healthUrl}`));
                } else {
                    setTimeout(attempt, 150);
                }
            });

            req.setTimeout(1000, () => {
                req.destroy();
            });
        };

        attempt();
    });
}

async function main() {
    const { roomName, isPrivate, token, noHeadless, noClient } = parseArgs(process.argv.slice(2));

    const sharedConstantsPath = path.join(repoRoot, 'dist', 'server', 'game', 'net', 'sharedConstants.js');
    if (!fs.existsSync(sharedConstantsPath)) {
        console.error('Missing dist/server/game/net/sharedConstants.js. Run "npm run build:server" first.');
        process.exit(1);
    }

    const vitePort = detectVitePort();
    const relayPort = Number(process.env.RELAY_PORT) || (vitePort === 8080 ? 8081 : 8080);
    const relayWsUrl = `ws://localhost:${relayPort}/ws`;
    const relayHealthUrl = `http://localhost:${relayPort}/rooms`;
    const clientUrl = `http://localhost:${vitePort}/`;

    console.log('=== UBOAT Sturm Local Multiplayer ===');
    console.log(`Client: ${noClient ? 'disabled' : clientUrl}`);
    console.log(`Relay:  ${relayWsUrl}`);
    console.log(`Room:   ${noHeadless ? 'disabled' : `${roomName}${isPrivate ? ' (private)' : ''}`}`);
    console.log('=====================================');

    const children = new Set();
    let shuttingDown = false;
    let forceKillTimer = null;

    const killAllSync = () => {
        for (const child of children) {
            if (child.exitCode === null && !child.killed) {
                try {
                    child.kill('SIGTERM');
                } catch {
                    // ignore
                }
            }
        }
    };

    const shutdown = (exitCode = 0) => {
        if (shuttingDown) return;
        shuttingDown = true;
        killAllSync();

        if (children.size === 0) {
            process.exit(exitCode);
            return;
        }

        forceKillTimer = setTimeout(() => {
            for (const child of children) {
                if (child.exitCode === null && !child.killed) {
                    try {
                        child.kill('SIGKILL');
                    } catch {
                        // ignore
                    }
                }
            }
            process.exit(exitCode);
        }, 2000);
        forceKillTimer.unref();

        const checkDone = () => {
            if (children.size === 0) {
                if (forceKillTimer) clearTimeout(forceKillTimer);
                process.exit(exitCode);
            }
        };
        for (const child of children) {
            child.once('close', checkDone);
        }
    };

    process.on('SIGINT', () => shutdown(0));
    process.on('SIGTERM', () => shutdown(0));
    process.on('exit', () => killAllSync());

    const spawnManaged = (label, command, args, envOverrides = {}) => {
        const child = spawn(command, args, {
            cwd: repoRoot,
            env: { ...process.env, ...envOverrides },
            stdio: ['ignore', 'pipe', 'pipe']
        });
        children.add(child);
        pipePrefixed(child.stdout, `[${label}]`, process.stdout);
        pipePrefixed(child.stderr, `[${label}]`, process.stderr);

        child.on('exit', (code, signal) => {
            children.delete(child);
            if (!shuttingDown) {
                const reason = signal ? `signal ${signal}` : `code ${code}`;
                console.error(`[${label}] exited unexpectedly (${reason}). Stopping all processes.`);
                shutdown(code && code !== 0 ? code : 1);
            }
        });

        child.on('error', (err) => {
            children.delete(child);
            if (!shuttingDown) {
                console.error(`[${label}] failed to start: ${err.message}`);
                shutdown(1);
            }
        });

        return child;
    };

    const relayEnv = { PORT: String(relayPort) };
    if (token) relayEnv.RELAY_DEDICATED_TOKEN = token;
    const relayProc = spawnManaged('relay', process.execPath, ['server/relayServer.mjs'], relayEnv);

    try {
        await waitForRelay(relayHealthUrl, relayProc, () => shuttingDown);
    } catch (err) {
        if (!shuttingDown) {
            console.error(`[dev-local] ${err.message}`);
            shutdown(1);
        }
        return;
    }

    if (!noHeadless && !shuttingDown) {
        const headlessArgs = ['server/headlessHost.mjs', '--relay', relayWsUrl, '--room', roomName];
        if (isPrivate) headlessArgs.push('--private');
        if (token) headlessArgs.push('--token', token);
        const headlessEnv = token ? { RELAY_DEDICATED_TOKEN: token } : {};
        spawnManaged('headless', process.execPath, headlessArgs, headlessEnv);
    }

    if (!noClient && !shuttingDown) {
        const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        spawnManaged('vite', npmCmd, ['run', 'dev-nolog'], { VITE_RELAY_URL: relayWsUrl });
    }
}

main();
