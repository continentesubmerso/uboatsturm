import { angleWrap, clamp, linear, shortestAngleBetween } from '../core/MathUtil';
import { DepthState, SUB_FLAG_PERISCOPE_RAISED, SubmarineTelemetry3D } from '../GameTypes';
import {
    CREW_ANIM_MANNED,
    CREW_ANIM_MANNING,
    CREW_ANIM_RETRACTING,
    CREW_ANIM_SHIFT,
    CREW_ANIM_SUBMERGED,
    CREW_MASK_ALIVE_BITS,
    SubNetState
} from '../net/protocol';
import { THROTTLE_STAGES } from '../PropulsionMatrix';
import type { RemoteSubmarine3D } from './RemoteSubmarine3D';
import type { Submarine3D } from './Submarine3D';

function depthStateToU8(d: DepthState): number {
    return d === 'SURFACE' ? 0 : d === 'PERISCOPE' ? 1 : 2;
}

function u8ToDepthState(v: number): DepthState {
    return v === 0 ? 'SURFACE' : v === 1 ? 'PERISCOPE' : 'DEEP';
}

function crewStateToAnimCode(state: string): number {
    if (state === 'RETRACTING') return CREW_ANIM_RETRACTING;
    if (state === 'MANNING') return CREW_ANIM_MANNING;
    if (state === 'STOWED' || state === 'SUBMERGED') return CREW_ANIM_SUBMERGED;
    return CREW_ANIM_MANNED;
}

export function packLocalSubState(
    sub: Submarine3D,
    tel: SubmarineTelemetry3D,
    baseFlags: number,
    out: SubNetState
): void {
    const throttleIdx = Math.max(0, THROTTLE_STAGES.indexOf(tel.throttleStage));
    const periRaised = tel.depthState === 'PERISCOPE' && tel.periscopeExtension >= 0.65;
    out.x = sub.x;
    out.z = sub.z;
    out.yCm = Math.round(sub.y * 100);
    out.headingRad = sub.headingRad;
    out.speedCmS = Math.round(tel.speedKnots * 51.4444);
    out.rudderDeg = Math.round(tel.rudderAngleDeg);
    out.throttleIdx = throttleIdx;
    out.depthState = depthStateToU8(tel.depthState);
    out.flags = periRaised ? baseFlags | SUB_FLAG_PERISCOPE_RAISED : baseFlags;
    out.hullPct = Math.round(clamp(100 - tel.damage.floodingPct, 0, 100));
    const stations = sub.getCrewStations();
    let aliveMask = 0;
    for (let i = 0; i < stations.length && i < 6; i++) {
        if (stations[i].active) aliveMask |= 1 << i;
    }
    const animCode = crewStateToAnimCode(sub.getDeckGunStatus().crewState);
    out.crewMask = (aliveMask & CREW_MASK_ALIVE_BITS) | ((animCode & 0x03) << CREW_ANIM_SHIFT);
    out.flakAzRad = sub.flakMountGroup.rotationY;
    out.flakElDeg = Math.round(sub.getFlakStatus().actualElevationDeg);
    out.gunAzRad = sub.getDeckGunStatus().actualBearingDeg * (Math.PI / 180);
    out.periscopeExt = Math.round(clamp(tel.periscopeExtension, 0, 1) * 255);
}

/** Aplica interpolação suave (Zero-GC) em um `RemoteSubmarine3D`. */
export function applyRemoteSubState(
    remote: RemoteSubmarine3D,
    state: SubNetState,
    dt: number,
    snap = false
): void {
    const immediate = snap || !remote.active;
    const blend = clamp(dt * 8, 0, 1);
    const nx = immediate ? state.x : linear(remote.x, state.x, blend);
    const ny = immediate ? state.yCm * 0.01 : linear(remote.y, state.yCm * 0.01, blend);
    const nz = immediate ? state.z : linear(remote.z, state.z, blend);
    const diffH = shortestAngleBetween(remote.headingRad, state.headingRad);
    const nh = immediate ? state.headingRad : angleWrap(remote.headingRad + diffH * blend);
    const periExt = state.periscopeExt / 255;

    remote.flags = state.flags;
    remote.throttleStage =
        THROTTLE_STAGES[clamp(state.throttleIdx, 0, THROTTLE_STAGES.length - 1)];
    remote.speedMps = immediate
        ? state.speedCmS * 0.01
        : linear(remote.speedMps, state.speedCmS * 0.01, blend);
    remote.rudderDeg = state.rudderDeg;
    remote.hullPct = state.hullPct;
    remote.crewMask = state.crewMask & CREW_MASK_ALIVE_BITS;
    remote.crewAnimState = (state.crewMask >> CREW_ANIM_SHIFT) & 0x03;
    remote.applyPose(nx, ny, nz, nh, u8ToDepthState(state.depthState), periExt, dt);
    remote.applyWeaponAngles(state.gunAzRad, state.flakAzRad, state.flakElDeg, immediate ? 1 : blend);
}
