/**
 * Constantes puras compartilhadas entre cliente WebGL, relays (Node e Cloudflare Worker)
 * e host dedicado headless. Zero dependências de Phaser ou DOM.
 */

export const PROTO_VERSION = 1;
export const SLOT_DEDICATED = 0xff;
export const SLOT_RELAY = 0xfe;

export const MAX_CALLSIGN_LEN = 15;
export const MAX_ROOM_NAME_LEN = 20;
export const ROOM_CODE_LEN = 6;
export const MAX_OPEN_ROOMS = 32;
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CALLSIGN_RE = /^[A-Za-z0-9]{1,15}$/;

export const MSG_HELLO = 0x01;
export const MSG_ROOM_LIST_SUBSCRIBE = 0x02;
export const MSG_ROOM_LIST = 0x03;
export const MSG_CREATE_ROOM = 0x04;
export const MSG_JOIN = 0x05;
export const MSG_JOIN_ACK = 0x06;
export const MSG_PLAYER_META = 0x07;
export const MSG_LEAVE = 0x08;
export const MSG_SUB_STATE = 0x10;
export const MSG_WORLD_SNAPSHOT = 0x11;
export const MSG_WORLD_KEYFRAME = 0x12;
export const MSG_FIRE = 0x20;
export const MSG_HIT = 0x21;
export const MSG_STATE_EVENT = 0x22;
export const MSG_HOST_TRANSFER = 0x30;
export const MSG_PING = 0x31;
export const MSG_ERROR = 0x32;

// Tipos de arma para MSG_FIRE (balística determinística por proximidade)
export const FIRE_WEAPON_TORPEDO = 0;
export const FIRE_WEAPON_GUN88 = 1;
export const FIRE_WEAPON_FLAK_START = 2;
export const FIRE_WEAPON_FLAK_STOP = 3;
export const FIRE_WEAPON_CORVETTE_SHELL = 4;
export const FIRE_WEAPON_CATALINA_BOMB = 5;
export const FIRE_WEAPON_CATALINA_STRAFE = 6;
export const FIRE_PROXIMITY_RADIUS_M = 2200;
export const FIRE_PROXIMITY_RADIUS_SQ = FIRE_PROXIMITY_RADIUS_M * FIRE_PROXIMITY_RADIUS_M;

// Bits compactos de `crewMask` em MSG_SUB_STATE (6 bits de vivos + 2 bits de animação)
export const CREW_MASK_ALIVE_BITS = 0x3f;
export const CREW_ANIM_SHIFT = 6;
export const CREW_ANIM_MANNED = 0;
export const CREW_ANIM_RETRACTING = 1;
export const CREW_ANIM_MANNING = 2;
export const CREW_ANIM_SUBMERGED = 3;

export const HIT_KIND_FREIGHTER = 0;
export const HIT_KIND_CORVETTE = 1;
export const HIT_KIND_SUB = 2;
export const HIT_KIND_CATALINA = 3;

export const EVT_SHIP_SUNK = 1;
export const EVT_CORVETTE_SUNK = 2;
export const EVT_CATALINA_DOWN = 3;
export const EVT_FF_WARNING = 4;
export const EVT_RENEGADE_ON = 5;
export const EVT_HUNT_ON = 7;
export const EVT_SUB_DAMAGE = 8;
export const EVT_PLAYER_RESPAWN = 9;

export const DMG_WEAPON_CORVETTE_SHELL = 3;
export const DMG_WEAPON_CATALINA_BOMB = 4;
export const DMG_WEAPON_CATALINA_STRAFE = 5;

export const SUB_FLAG_RENEGADE = 1 << 0;
export const SUB_FLAG_HUNTED = 1 << 1;
export const SUB_FLAG_SPAWN_PROTECTED = 1 << 7;

export const MULTIPLAYER_MAX_PLAYERS = 5;
export const MAX_ROOMS = 25;
export const MAX_FRAME_BYTES = 1024;
export const MAX_CLIENT_FRAME_BYTES = 128;
export const RATE_LIMIT_MSG_PER_SEC = 60;
export const RATE_LIMIT_MAX_STRIKES = 3;
export const HOST_STALE_MS = 5000;
export const MEMBER_TIMEOUT_MS = 20000;

export const MAX_FREIGHTERS = 16;
export const MAX_CORVETTES = 8;
export const MAX_CATALINAS = 3;

export const FREIGHTER_MAX_HP = 6;
export const CORVETTE_MAX_HP = 4;
export const CORVETTE_GUN_ENGAGE_RANGE_M = 500;
export const CORVETTE_ACCURACY_CLOSE_RANGE_M = 300;
export const CORVETTE_ACCURACY_CLOSE_HIT_CHANCE = 0.60;
export const CORVETTE_ACCURACY_FAR_HIT_CHANCE = 0.18;
export const CORVETTE_HIT_SCATTER_M = 3.2;
export const CORVETTE_MISS_MIN_OFFSET_M = 11.5;
export const CORVETTE_MISS_MAX_OFFSET_M = 24.0;
export const CORVETTE_PURSUIT_STANDOFF_M = 220;
export const CORVETTE_PURSUIT_TURN_RATE_RAD = 0.68;
export const CORVETTE_SALVO_COOLDOWN_MIN_SEC = 3.6;
export const CORVETTE_SALVO_COOLDOWN_MAX_SEC = 4.6;
export const CORVETTE_SHELL_HORIZ_SPEED = 106;
export const CORVETTE_LEAD_FACTOR = 0.65;
export const TORPEDO_DAMAGE = 3;
export const SHELL_88_DAMAGE = 1;
export const CATALINA_HITS_TO_SHOOT_DOWN = 12;
export const CATALINA_HITS_TO_SUPPRESS = 4;
export const CATALINA_ATTACK_ALTITUDE_Y = 24.6;
export const CATALINA_STRAFE_START_DIST_M = 340;
export const CATALINA_STRAFE_END_DIST_M = 75;
export const CATALINA_STRAFE_COOLDOWN_SEC = 0.65;
export const CATALINA_BOMB_OVERFLIGHT_RANGE_M = 75;
export const CATALINA_BOMB_DROP_RANGE_M = CATALINA_BOMB_OVERFLIGHT_RANGE_M;
export const CATALINA_BOMB_INHERIT_SPEED_MULT = 0.88;
export const CATALINA_BOMB_INIT_VY = -2.8;
export const CATALINA_BOMB_GRAVITY = -28;

export const FF_SUB_HIT_RADIUS_M = 45;
export const FF_HIT_TOLERANCE_EXTRA_M = 4;
export const FF_RENEGADE_THRESHOLD = 2;
export const FF_HUNTED_THRESHOLD = 6;
export const FF_RESET_INTERVAL_SEC = 180;
export const FF_REHABILITATED_POINTS = 0;
export const FF_PENALTY_GRT_PER_HIT = 500;
export const FF_TORPEDO_FLOOD_PCT = 75;
export const FF_TORPEDO_SUBSYSTEM_HITS = 2;
export const FF_GUN88_FLOOD_PCT = 22;
export const FF_GUN88_CREW_CASUALTY_CHANCE = 0.42;
export const FF_FLAK20_FLOOD_PCT = 2;
export const FF_FLAK20_CREW_CASUALTY_CHANCE = 0.55;

export const CATALINA_UNLOCK_CORVETTES_SUNK = 2;
export const CATALINA_INITIAL_SPAWN_DELAY_SEC = 30;
export const CATALINA_RESPAWN_MIN_SEC = 300;
export const CATALINA_RESPAWN_MAX_SEC = 540;

// Spawn inicial unificado (SP, Player Host e Host Dedicado) e regras de progressão
export const MIN_ENCOUNTER_SPAWN_DIST_M = 1350;
export const INITIAL_ENCOUNTER_DIST_M = 1360;
export const INITIAL_ENCOUNTER_BEARING_MIN_RAD = -Math.PI * 0.68;
export const INITIAL_ENCOUNTER_BEARING_MAX_RAD = -Math.PI * 0.32;
export const CONVOY_COURSE_HEADING_RAD = Math.PI * 0.5;
export const CONVOY_EAST_EXIT_X = 3850;
export const INITIAL_ENCOUNTER_COURSE_HEADING_RAD = CONVOY_COURSE_HEADING_RAD;
export const INITIAL_ENCOUNTER_COURSE_JITTER_RAD = 0.08;
export const INITIAL_ENCOUNTER_LONG_SPACING_M = 130;
export const CONVOY_LONG_SPACING_M = 293.26;
export const CONVOY_LAT_SPACING_M = 113.42;
export const OPENING_CONVOY_DELAY_SEC = 1.0;
export const PHASE_0_FALLBACK_SEC = 180;
export const RELIEF_WINDOW_MIN_SEC = 25;
export const RELIEF_WINDOW_MAX_SEC = 50;
export const HYDROPHONE_MAX_RANGE_M = 5000;
export const DIESEL_CAPACITY_LITERS = 342000;
export const DIESEL_CAPACITY_MULT = 3;
export const INITIAL_ENCOUNTER_SPEED_MIN_MPS = 6.2;
export const INITIAL_ENCOUNTER_SPEED_MAX_MPS = 7.8;
export const INITIAL_ENCOUNTER_SHIP_COUNT = 2;
export const INITIAL_ENCOUNTER_CORVETTE_COUNT = 0;
export const FIRST_CORVETTE_DELAY_SEC = 45;

// Alcances de sensores (Eixo 1)
export const LOOKOUT_360_RANGE_M = 850;
export const LOOKOUT_CORVETTE_RANGE_M = 750;
export const CATALINA_LOOKOUT_ALERT_M = 850;
export const CATALINA_PERISCOPE_ALERT_M = 350;

// Ciclo de vida e patrulha de cargueiros/corvetas (Eixo 2)
export const FREIGHTER_SINK_DURATION_SEC = 11.5;
export const CORVETTE_SINK_DURATION_SEC = 8.5;
export const FREIGHTER_DAMAGED_SPEED_MULT = 0.55;
export const CORVETTE_DAMAGED_SPEED_MULT = 0.65;
export const AI_PATROL_COAST_MARGIN_M = 262;

// Validação de acertos e raios de notificação de impacto da IA (Eixos 3 e 4)
export const AI_HIT_VALIDATE_SHIP_RADIUS_M = 120;
export const AI_HIT_VALIDATE_CATALINA_RADIUS_M = 140;
export const AI_IMPACT_NOTIFY_CORVETTE_M = 42;
export const AI_IMPACT_NOTIFY_BOMB_M = 42;
export const AI_IMPACT_NOTIFY_STRAFE_M = 28;

// Combate da IA e escalada (Eixo 4)
export const MAX_ESCALATION_TIER = 3;

export const CORVETTE_RELOAD_MULTS = [1.0, 0.92, 0.84, 0.74] as const;
export const CORVETTE_CHASE_RANGES_M = [550, 610, 680, 750] as const;

export function getCorvetteReloadMult(tier: number): number {
    const idx = Math.max(0, Math.min(MAX_ESCALATION_TIER, tier | 0));
    return CORVETTE_RELOAD_MULTS[idx];
}

export function getCorvetteChaseRangeM(tier: number): number {
    const idx = Math.max(0, Math.min(MAX_ESCALATION_TIER, tier | 0));
    return CORVETTE_CHASE_RANGES_M[idx];
}

export function computeCorvetteHitChance(distM: number): number {
    if (distM <= CORVETTE_ACCURACY_CLOSE_RANGE_M) return CORVETTE_ACCURACY_CLOSE_HIT_CHANCE;
    if (distM >= CORVETTE_GUN_ENGAGE_RANGE_M) return CORVETTE_ACCURACY_FAR_HIT_CHANCE;
    const t =
        (distM - CORVETTE_ACCURACY_CLOSE_RANGE_M) /
        (CORVETTE_GUN_ENGAGE_RANGE_M - CORVETTE_ACCURACY_CLOSE_RANGE_M);
    return (
        CORVETTE_ACCURACY_CLOSE_HIT_CHANCE +
        (CORVETTE_ACCURACY_FAR_HIT_CHANCE - CORVETTE_ACCURACY_CLOSE_HIT_CHANCE) * t
    );
}

export function computeEscalationTier(convoysSunk: number): number {
    return Math.min(MAX_ESCALATION_TIER, Math.max(0, convoysSunk | 0));
}

export const CORVETTE_MAX_SPEED_MPS = 6.72 * 1.15;

export function computeExponentialSpawnInterval(
    baseSec: number,
    minSec: number,
    decay: number,
    stage: number
): number {
    return Math.max(minSec, baseSec * Math.pow(decay, Math.max(0, stage)));
}

export function computeConvoySizeForStage(stage: number): number {
    return Math.min(4, 2 + Math.floor(Math.pow(1.28, Math.max(0, stage)) - 1));
}

export function computeEscortsForStage(stage: number): number {
    return Math.min(2, 1 + Math.floor(Math.max(0, stage) / 2));
}

export function computeMaxCorvettesForStage(stage: number): number {
    return Math.min(MAX_CORVETTES, Math.round(1 + Math.pow(1.45, Math.max(0, stage))));
}

export function computeMaxCatalinasForStage(stage: number): number {
    return Math.min(MAX_CATALINAS, 1 + Math.floor(Math.max(0, stage) / 3));
}
