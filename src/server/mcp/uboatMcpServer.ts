/**
 * Servidor MCP (Model Context Protocol) mínimo via `stdio` (JSON-RPC 2.0)
 * sem dependências extras além de `ws` (já em devDependencies).
 *
 * Uso:
 *   npm run build:server && npm run mcp:uboat
 */
import { BotClient } from './BotClient.js';

declare const process: {
    env: Record<string, string | undefined>;
    argv: string[];
    stdin: { setEncoding(enc: string): void; on(event: string, cb: (chunk: string) => void): void };
    stdout: { write(data: string): void };
};

function parseArg(name: string, fallback: string): string {
    const idx = process.argv.indexOf(name);
    if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
    return fallback;
}

const relayUrl = parseArg('--relay', process.env.UBOAT_RELAY_URL ?? 'ws://localhost:8080/ws');
const bot = new BotClient(relayUrl);

const TOOLS = [
    {
        name: 'list_rooms',
        description: 'List open multiplayer rooms on the UBOAT Sturm relay.',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'create_room',
        description: 'Create a new multiplayer room as a headless player bot.',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string' },
                visibility: { type: 'string', enum: ['public', 'private'] },
                callsign: { type: 'string' },
                emblemId: { type: 'number' }
            }
        }
    },
    {
        name: 'join_room',
        description: 'Join an existing multiplayer room by 6-char code.',
        inputSchema: {
            type: 'object',
            properties: {
                code: { type: 'string' },
                callsign: { type: 'string' },
                emblemId: { type: 'number' }
            },
            required: ['code']
        }
    },
    {
        name: 'leave_room',
        description: 'Leave the current room and close the WebSocket.',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'get_tactical_state',
        description: 'Return a compact JSON snapshot of self, remote subs, AI pools, and recent events.',
        inputSchema: {
            type: 'object',
            properties: {
                verbose: { type: 'boolean', default: false }
            }
        }
    },
    {
        name: 'set_helm',
        description: 'Update throttleStage (0..4), rudderDeg (-35..35), and depthState (0=0m, 1=15m, 2=50m).',
        inputSchema: {
            type: 'object',
            properties: {
                throttleStage: { type: 'number' },
                rudderDeg: { type: 'number' },
                depthState: { type: 'number' }
            }
        }
    },
    {
        name: 'fire_weapon',
        description: 'Fire TORPEDO, GUN88, FLAK_START, or FLAK_STOP, optionally sending an MSG_HIT claim.',
        inputSchema: {
            type: 'object',
            properties: {
                weapon: { type: 'string', enum: ['TORPEDO', 'GUN88', 'FLAK_START', 'FLAK_STOP'] },
                targetKind: { type: 'string', enum: ['AI_SHIP', 'CORVETTE', 'CATALINA', 'SUB'] },
                targetIdx: { type: 'number' },
                azDeg: { type: 'number' },
                elevDeg: { type: 'number' }
            },
            required: ['weapon']
        }
    },
    {
        name: 'wait_ticks',
        description: 'Wait 1..30 seconds while the 10 Hz bot loop runs and return compact tactical state.',
        inputSchema: {
            type: 'object',
            properties: { seconds: { type: 'number', minimum: 1, maximum: 30 } },
            required: ['seconds']
        }
    },
    {
        name: 'run_auto_patrol',
        description: 'Run autonomous patrol/combat locally in Node.js (10 Hz) and return a compact summary.',
        inputSchema: {
            type: 'object',
            properties: {
                durationSec: { type: 'number', minimum: 15, maximum: 180, default: 60 },
                mode: {
                    type: 'string',
                    enum: ['hunt_convoy', 'patrol_lorient', 'attack_corvette', 'friendly_fire_test']
                },
                targetIdx: { type: 'number' }
            }
        }
    }
];

function sendJsonRpc(msg: Record<string, unknown>): void {
    process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleRequest(req: { id?: number | string; method: string; params?: Record<string, unknown> }): Promise<void> {
    if (req.method === 'initialize') {
        sendJsonRpc({
            jsonrpc: '2.0',
            id: req.id,
            result: {
                protocolVersion: '2024-11-05',
                capabilities: { tools: {} },
                serverInfo: { name: 'uboat-mcp', version: '1.0.0' }
            }
        });
        return;
    }
    if (req.method === 'notifications/initialized' || req.method.startsWith('notifications/') || req.id === undefined) {
        return;
    }
    if (req.method === 'ping') {
        sendJsonRpc({ jsonrpc: '2.0', id: req.id, result: {} });
        return;
    }
    if (req.method === 'resources/list') {
        sendJsonRpc({ jsonrpc: '2.0', id: req.id, result: { resources: [] } });
        return;
    }
    if (req.method === 'resources/templates/list') {
        sendJsonRpc({ jsonrpc: '2.0', id: req.id, result: { resourceTemplates: [] } });
        return;
    }
    if (req.method === 'prompts/list') {
        sendJsonRpc({ jsonrpc: '2.0', id: req.id, result: { prompts: [] } });
        return;
    }
    if (req.method === 'tools/list') {
        sendJsonRpc({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
        return;
    }
    if (req.method === 'tools/call') {
        const name = String(req.params?.name ?? '');
        const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
        try {
            let result: unknown;
            switch (name) {
                case 'list_rooms':
                    result = await bot.listRooms();
                    break;
                case 'create_room':
                    result = await bot.createRoom(args as Parameters<BotClient['createRoom']>[0]);
                    break;
                case 'join_room':
                    result = await bot.joinRoom(args as Parameters<BotClient['joinRoom']>[0]);
                    break;
                case 'leave_room':
                    result = bot.leaveRoom();
                    break;
                case 'get_tactical_state':
                    result = bot.getTacticalState(Boolean(args.verbose));
                    break;
                case 'set_helm':
                    result = bot.setHelm(args as Parameters<BotClient['setHelm']>[0]);
                    break;
                case 'fire_weapon':
                    result = bot.fireWeapon(args as Parameters<BotClient['fireWeapon']>[0]);
                    break;
                case 'wait_ticks':
                    result = await bot.waitTicks(Number(args.seconds ?? 1));
                    break;
                case 'run_auto_patrol':
                    result = await bot.runAutoPatrol(args as Parameters<BotClient['runAutoPatrol']>[0]);
                    break;
                default:
                    throw new Error(`Unknown tool: ${name}`);
            }
            sendJsonRpc({
                jsonrpc: '2.0',
                id: req.id,
                result: { content: [{ type: 'text', text: JSON.stringify(result) }] }
            });
        } catch (err) {
            sendJsonRpc({
                jsonrpc: '2.0',
                id: req.id,
                result: {
                    isError: true,
                    content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }]
                }
            });
        }
        return;
    }
    sendJsonRpc({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` }
    });
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
    buffer += chunk;
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line.length > 0) {
            try {
                const req = JSON.parse(line) as { id?: number | string; method: string; params?: Record<string, unknown> };
                void handleRequest(req);
            } catch {
                // Ignore malformed JSON lines
            }
        }
        nl = buffer.indexOf('\n');
    }
});
