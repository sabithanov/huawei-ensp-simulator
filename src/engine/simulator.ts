import {
  PC_IDS,
  PC_SPECS,
  REQUIRED_LINKS,
  SWITCH_IDS,
  TARGET_VLANIFS,
} from '../data/labSpec';
import type {
  EthTrunkConfig,
  InterfaceConfig,
  LabTaskStatus,
  LinkEvalStatus,
  PcId,
  PingResultRecord,
  SimulationResult,
  SwitchConfig,
  SwitchId,
} from '../types/lab';

const REQUIRED_VLANS = [10, 20, 100];

export function hasAllVlans(sw: SwitchConfig, vlans: number[] = REQUIRED_VLANS): boolean {
  return vlans.every((v) => sw.vlans.includes(v));
}

export function isAccessPortForVlan(iface: InterfaceConfig | undefined, vlan: number): boolean {
  if (!iface || iface.shutdown || iface.ethTrunkId !== null) return false;
  return iface.linkType === 'access' && iface.defaultVlan === vlan;
}

export function isTrunkAllowing(
  iface: InterfaceConfig | undefined,
  vlans: number[] = REQUIRED_VLANS
): boolean {
  if (!iface || iface.shutdown || iface.ethTrunkId !== null) return false;
  return (
    iface.linkType === 'trunk' &&
    vlans.every((v) => iface.trunkAllowedVlans.includes(v))
  );
}

export function findValidCoreEthTrunk(sw: SwitchConfig): {
  trunk: EthTrunkConfig | null;
  hasMembers: boolean;
  hasLacp: boolean;
  hasTrunkVlans: boolean;
  reason: string;
} {
  const trunks = Object.values(sw.ethTrunks);
  if (trunks.length === 0) {
    return {
      trunk: null,
      hasMembers: false,
      hasLacp: false,
      hasTrunkVlans: false,
      reason: `${sw.id} has no Eth-Trunk configured`,
    };
  }

  // Prefer the trunk containing G0/0/22 or G0/0/23
  const candidate =
    trunks.find((t) => t.members.includes('G0/0/22') || t.members.includes('G0/0/23')) ||
    trunks[0];

  const g22 = sw.interfaces['G0/0/22'];
  const g23 = sw.interfaces['G0/0/23'];
  const hasMembers =
    !candidate.shutdown &&
    candidate.members.includes('G0/0/22') &&
    candidate.members.includes('G0/0/23') &&
    !g22?.shutdown &&
    !g23?.shutdown;

  const hasLacp = candidate.mode === 'lacp-static';
  const hasTrunkVlans =
    candidate.linkType === 'trunk' &&
    REQUIRED_VLANS.every((v) => candidate.trunkAllowedVlans.includes(v));

  let reason = 'Ready';
  if (!hasLacp) reason = `${sw.id} Eth-Trunk${candidate.id} is not in LACP mode (use mode lacp-static)`;
  else if (!hasMembers) reason = `${sw.id} Eth-Trunk${candidate.id} missing G0/0/22 or G0/0/23`;
  else if (!hasTrunkVlans) reason = `${sw.id} Eth-Trunk${candidate.id} must allow VLANs 10, 20, 100 as trunk`;

  return {
    trunk: candidate,
    hasMembers,
    hasLacp,
    hasTrunkVlans,
    reason,
  };
}

export function isSwitchMstpRegionValid(sw: SwitchConfig): boolean {
  const m = sw.mstp;
  if (!m.enabled || m.mode !== 'mstp' || !m.regionActivated) return false;
  if (!m.activeRegionName.trim()) return false;
  const inst1 = m.activeInstanceVlanMap[1] || [];
  const inst2 = m.activeInstanceVlanMap[2] || [];
  return inst1.includes(10) && !inst1.includes(20) && inst2.includes(20) && !inst2.includes(10);
}

export function isPrimaryRoot(sw: SwitchConfig, instanceId: number): boolean {
  return (
    sw.mstp.instanceRootRoles[instanceId] === 'primary' ||
    sw.mstp.instancePriorities[instanceId] === 0
  );
}

export function isSecondaryRoot(sw: SwitchConfig, instanceId: number): boolean {
  return (
    sw.mstp.instanceRootRoles[instanceId] === 'secondary' ||
    sw.mstp.instancePriorities[instanceId] === 4096
  );
}

export function isVlanifConfigured(
  sw: SwitchConfig,
  vlanId: number,
  expectedIp: string,
  expectedPrefix = 24
): boolean {
  const vf = sw.vlanifs[vlanId];
  return (
    sw.vlans.includes(vlanId) &&
    !!vf &&
    vf.ip === expectedIp &&
    vf.prefixLen === expectedPrefix
  );
}

/**
 * Check if a specific VLAN can pass across a physical uplink between two switches.
 */
function canUplinkCarryVlan(
  switches: Record<SwitchId, SwitchConfig>,
  swA: SwitchId,
  portA: string,
  swB: SwitchId,
  portB: string,
  vlan: number
): boolean {
  const a = switches[swA];
  const b = switches[swB];
  if (!a.vlans.includes(vlan) || !b.vlans.includes(vlan)) return false;
  const ifA = a.interfaces[portA];
  const ifB = b.interfaces[portB];
  if (!ifA || !ifB || ifA.shutdown || ifB.shutdown) return false;
  if (ifA.ethTrunkId !== null || ifB.ethTrunkId !== null) return false;
  return (
    ifA.linkType === 'trunk' &&
    ifB.linkType === 'trunk' &&
    ifA.trunkAllowedVlans.includes(vlan) &&
    ifB.trunkAllowedVlans.includes(vlan)
  );
}

export interface StpPortBriefRow {
  mstId: number;
  port: string;
  role: 'ROOT' | 'DESI' | 'ALTE' | 'BACK';
  state: 'FORWARDING' | 'DISCARDING';
  protection: 'NONE' | 'ROOT' | 'LOOP';
}

/**
 * Generates realistic `display stp brief` rows for a given switch based on live simulation state.
 */
export function computeStpBriefForSwitch(
  swId: SwitchId,
  switches: Record<SwitchId, SwitchConfig>,
  sim: SimulationResult
): StpPortBriefRow[] {
  const sw = switches[swId];
  if (!sw.mstp.enabled) return [];

  const rows: StpPortBriefRow[] = [];
  const instances = sw.mstp.regionActivated
    ? [0, ...Object.keys(sw.mstp.activeInstanceVlanMap).map(Number).filter((n) => n > 0).sort((a, b) => a - b)]
    : [0];

  const ethTrunk = Object.values(sw.ethTrunks).find(
    (t) => t.members.includes('G0/0/22') || t.members.includes('G0/0/23')
  );

  for (const mstId of instances) {
    if (swId === 'Ad01' || swId === 'Ad02') {
      // Eth-Trunk or physical G0/0/22, G0/0/23
      const corePortName = ethTrunk ? `Eth-Trunk${ethTrunk.id}` : null;
      if (corePortName) {
        let role: 'ROOT' | 'DESI' = 'DESI';
        if (sim.mstpConverged) {
          if (mstId === 1) role = swId === 'Ad01' ? 'DESI' : 'ROOT';
          else if (mstId === 2) role = swId === 'Ad02' ? 'DESI' : 'ROOT';
          else role = swId === 'Ad01' ? 'DESI' : 'ROOT';
        } else {
          role = swId === 'Ad01' ? 'DESI' : 'ROOT';
        }
        rows.push({
          mstId,
          port: corePortName,
          role,
          state: 'FORWARDING',
          protection: 'NONE',
        });
      } else {
        for (const p of ['G0/0/22', 'G0/0/23']) {
          const isBackup = swId === 'Ad02' && p === 'G0/0/23';
          rows.push({
            mstId,
            port: `GigabitEthernet0/0/${p.split('/').pop()}`,
            role: swId === 'Ad01' ? 'DESI' : isBackup ? 'ALTE' : 'ROOT',
            state: isBackup ? 'DISCARDING' : 'FORWARDING',
            protection: 'NONE',
          });
        }
      }

      // Downlinks G0/0/20, G0/0/21
      for (const p of ['G0/0/20', 'G0/0/21']) {
        rows.push({
          mstId,
          port: `GigabitEthernet0/0/${p.split('/').pop()}`,
          role: 'DESI',
          state: 'FORWARDING',
          protection: 'NONE',
        });
      }
    } else {
      // Access switches Ae01, Ae02
      // Ae01: G0/0/24 -> Ad01, G0/0/23 -> Ad02
      // Ae02: G0/0/23 -> Ad01, G0/0/24 -> Ad02
      const toAd01 = swId === 'Ae01' ? 'GigabitEthernet0/0/24' : 'GigabitEthernet0/0/23';
      const toAd02 = swId === 'Ae01' ? 'GigabitEthernet0/0/23' : 'GigabitEthernet0/0/24';

      // Access ports G0/0/1, G0/0/2
      for (const p of ['G0/0/1', 'G0/0/2']) {
        const iface = sw.interfaces[p];
        const portVlan = iface.linkType === 'access' ? iface.defaultVlan : 1;
        const belongsToMst =
          mstId === 0 ||
          (mstId === 1 && portVlan === 10) ||
          (mstId === 2 && portVlan === 20);
        if (belongsToMst) {
          rows.push({
            mstId,
            port: iface.name,
            role: 'DESI',
            state: 'FORWARDING',
            protection: 'NONE',
          });
        }
      }

      if (sim.mstpConverged) {
        if (mstId === 1) {
          rows.push({ mstId, port: toAd01, role: 'ROOT', state: 'FORWARDING', protection: 'NONE' });
          rows.push({ mstId, port: toAd02, role: 'ALTE', state: 'DISCARDING', protection: 'NONE' });
        } else if (mstId === 2) {
          rows.push({ mstId, port: toAd02, role: 'ROOT', state: 'FORWARDING', protection: 'NONE' });
          rows.push({ mstId, port: toAd01, role: 'ALTE', state: 'DISCARDING', protection: 'NONE' });
        } else {
          rows.push({ mstId, port: toAd01, role: 'ROOT', state: 'FORWARDING', protection: 'NONE' });
          rows.push({ mstId, port: toAd02, role: 'ALTE', state: 'DISCARDING', protection: 'NONE' });
        }
      } else {
        // Default STP before MSTP root tuning: Ad01 wins by lower MAC
        rows.push({ mstId, port: toAd01, role: 'ROOT', state: 'FORWARDING', protection: 'NONE' });
        rows.push({ mstId, port: toAd02, role: 'ALTE', state: 'DISCARDING', protection: 'NONE' });
      }
    }
  }

  return rows;
}

/**
 * Deterministic network evaluation engine recalculated after every CLI command or state change.
 */
export function evaluateNetwork(
  switches: Record<SwitchId, SwitchConfig>,
  pingRecords: PingResultRecord[]
): SimulationResult {
  const ad01 = switches.Ad01;
  const ad02 = switches.Ad02;
  const ae01 = switches.Ae01;
  const ae02 = switches.Ae02;

  // 1. VLANs on all 4 switches
  const task1Done = SWITCH_IDS.every((id) => hasAllVlans(switches[id], REQUIRED_VLANS));

  // 2. Access ports on Ae01 & Ae02
  const ae01P1Ok = isAccessPortForVlan(ae01.interfaces['G0/0/1'], 10) && ae01.vlans.includes(10);
  const ae01P2Ok = isAccessPortForVlan(ae01.interfaces['G0/0/2'], 20) && ae01.vlans.includes(20);
  const ae02P1Ok = isAccessPortForVlan(ae02.interfaces['G0/0/1'], 10) && ae02.vlans.includes(10);
  const ae02P2Ok = isAccessPortForVlan(ae02.interfaces['G0/0/2'], 20) && ae02.vlans.includes(20);
  const task2Done = ae01P1Ok && ae01P2Ok && ae02P1Ok && ae02P2Ok;

  // 3. Uplink trunks between Access and Core
  const l3TrunkOk =
    isTrunkAllowing(ad01.interfaces['G0/0/20']) && isTrunkAllowing(ae01.interfaces['G0/0/24']);
  const l4TrunkOk =
    isTrunkAllowing(ad01.interfaces['G0/0/21']) && isTrunkAllowing(ae02.interfaces['G0/0/23']);
  const l5TrunkOk =
    isTrunkAllowing(ad02.interfaces['G0/0/21']) && isTrunkAllowing(ae01.interfaces['G0/0/23']);
  const l6TrunkOk =
    isTrunkAllowing(ad02.interfaces['G0/0/20']) && isTrunkAllowing(ae02.interfaces['G0/0/24']);
  const task3Done = l3TrunkOk && l4TrunkOk && l5TrunkOk && l6TrunkOk;

  // 4 & 5. Core Eth-Trunk (LACP) on Ad01 and Ad02
  const ad01Trunk = findValidCoreEthTrunk(ad01);
  const ad02Trunk = findValidCoreEthTrunk(ad02);
  const task4Done = Boolean(
    ad01Trunk.trunk && ad01Trunk.hasLacp && ad01Trunk.hasMembers && ad01Trunk.hasTrunkVlans
  );
  const task5Done = Boolean(
    ad02Trunk.trunk && ad02Trunk.hasLacp && ad02Trunk.hasMembers && ad02Trunk.hasTrunkVlans
  );

  const ethTrunkUp = task4Done && task5Done;
  const ethTrunkId = ethTrunkUp && ad01Trunk.trunk ? ad01Trunk.trunk.id : null;
  const ethTrunkReason = ethTrunkUp
    ? `Eth-Trunk${ad01Trunk.trunk!.id} (LACP) Up with G0/0/22 + G0/0/23`
    : !task4Done
      ? ad01Trunk.reason
      : ad02Trunk.reason;

  // 6 & 7. MSTP Region Unified across cores and access switches
  const ad01MstOk = isSwitchMstpRegionValid(ad01);
  const ad02MstOk = isSwitchMstpRegionValid(ad02);
  const coresRegionMatch =
    ad01MstOk && ad02MstOk && ad01.mstp.activeRegionName === ad02.mstp.activeRegionName;
  const task6Done = coresRegionMatch;

  const ae01MstOk = isSwitchMstpRegionValid(ae01);
  const ae02MstOk = isSwitchMstpRegionValid(ae02);
  const targetRegionName = ad01.mstp.activeRegionName || ae01.mstp.activeRegionName;
  const mstpRegionUnified =
    coresRegionMatch &&
    ae01MstOk &&
    ae02MstOk &&
    ae01.mstp.activeRegionName === ad01.mstp.activeRegionName &&
    ae02.mstp.activeRegionName === ad01.mstp.activeRegionName;
  const task7Done = mstpRegionUnified;

  // 8. MSTP Root Bridge Roles (Ad01: I1 Primary / I2 Secondary; Ad02: I2 Primary / I1 Secondary)
  const ad01RootOk = isPrimaryRoot(ad01, 1) && isSecondaryRoot(ad01, 2);
  const ad02RootOk = isPrimaryRoot(ad02, 2) && isSecondaryRoot(ad02, 1);
  const mstpRootsValid = ad01RootOk && ad02RootOk;
  const task8Done = mstpRootsValid;

  const mstpConverged = mstpRegionUnified && mstpRootsValid;

  // 9. Core Vlanif Gateways & Management IPs
  const ad01VlanifsOk = TARGET_VLANIFS.Ad01.every((spec) =>
    isVlanifConfigured(ad01, spec.vlanId, spec.ip, spec.prefixLen)
  );
  const ad02VlanifsOk = TARGET_VLANIFS.Ad02.every((spec) =>
    isVlanifConfigured(ad02, spec.vlanId, spec.ip, spec.prefixLen)
  );
  const task9Done = ad01VlanifsOk && ad02VlanifsOk;

  // 10. Access Management Vlanif IPs
  const ae01VlanifOk = TARGET_VLANIFS.Ae01.every((spec) =>
    isVlanifConfigured(ae01, spec.vlanId, spec.ip, spec.prefixLen)
  );
  const ae02VlanifOk = TARGET_VLANIFS.Ae02.every((spec) =>
    isVlanifConfigured(ae02, spec.vlanId, spec.ip, spec.prefixLen)
  );
  const task10Done = ae01VlanifOk && ae02VlanifOk;

  // Evaluate link-by-link states (L1..L10)
  const links: Record<string, LinkEvalStatus> = {};

  for (const spec of REQUIRED_LINKS) {
    if (spec.id === 'L1' || spec.id === 'L2') {
      const partial = task4Done || task5Done || Object.keys(ad01.ethTrunks).length > 0 || Object.keys(ad02.ethTrunks).length > 0;
      links[spec.id] = {
        linkId: spec.id,
        from: spec.from,
        to: spec.to,
        state: ethTrunkUp ? 'eth-trunk-up' : partial ? 'partial' : 'unconfigured',
        badgeLabel: ethTrunkUp
          ? 'Eth-Trunk Up'
          : partial
            ? 'LACP Partial'
            : 'Unconfigured',
        msti1State: ethTrunkUp ? 'forwarding' : 'unconfigured',
        msti2State: ethTrunkUp ? 'forwarding' : 'unconfigured',
        msti1Role: ethTrunkUp ? 'Ad01 DESI ↔ Ad02 ROOT' : undefined,
        msti2Role: ethTrunkUp ? 'Ad02 DESI ↔ Ad01 ROOT' : undefined,
        detail: ethTrunkReason,
      };
    } else if (spec.id === 'L3' || spec.id === 'L4') {
      // Ad01 uplinks: Instance 1 Forwarding, Instance 2 Blocking (when MSTP converged)
      const trunkReady = spec.id === 'L3' ? l3TrunkOk : l4TrunkOk;
      const fromSw = switches[spec.from.device as SwitchId];
      const toSw = switches[spec.to.device as SwitchId];
      const partial =
        !trunkReady &&
        (fromSw.interfaces[spec.from.port]?.linkType === 'trunk' ||
          toSw.interfaces[spec.to.port]?.linkType === 'trunk');

      if (!trunkReady) {
        links[spec.id] = {
          linkId: spec.id,
          from: spec.from,
          to: spec.to,
          state: partial ? 'partial' : 'unconfigured',
          badgeLabel: partial ? 'Trunk Partial' : 'Unconfigured',
          msti1State: 'unconfigured',
          msti2State: 'unconfigured',
          detail: 'Configure trunk allowing VLAN 10, 20, 100 on both ends.',
        };
      } else if (mstpConverged) {
        links[spec.id] = {
          linkId: spec.id,
          from: spec.from,
          to: spec.to,
          state: 'dual-mstp',
          badgeLabel: 'I1 FWD · I2 BLK',
          msti1State: 'forwarding',
          msti2State: 'blocking',
          msti1Role: 'Instance 1 Forwarding (Root Port)',
          msti2Role: 'Instance 2 Blocking (Alternate Port)',
          detail: 'MSTP load sharing active: forwards VLAN 10 (Instance 1), blocks VLAN 20 (Instance 2).',
        };
      } else {
        links[spec.id] = {
          linkId: spec.id,
          from: spec.from,
          to: spec.to,
          state: 'forwarding',
          badgeLabel: 'Forwarding',
          msti1State: 'forwarding',
          msti2State: 'forwarding',
          detail: 'Trunk Up (CIST Forwarding). Complete MSTP dual-instance config for load sharing.',
        };
      }
    } else if (spec.id === 'L5' || spec.id === 'L6') {
      // Ad02 uplinks: Instance 1 Blocking, Instance 2 Forwarding (when MSTP converged)
      const trunkReady = spec.id === 'L5' ? l5TrunkOk : l6TrunkOk;
      const fromSw = switches[spec.from.device as SwitchId];
      const toSw = switches[spec.to.device as SwitchId];
      const partial =
        !trunkReady &&
        (fromSw.interfaces[spec.from.port]?.linkType === 'trunk' ||
          toSw.interfaces[spec.to.port]?.linkType === 'trunk');

      if (!trunkReady) {
        links[spec.id] = {
          linkId: spec.id,
          from: spec.from,
          to: spec.to,
          state: partial ? 'partial' : 'unconfigured',
          badgeLabel: partial ? 'Trunk Partial' : 'Unconfigured',
          msti1State: 'unconfigured',
          msti2State: 'unconfigured',
          detail: 'Configure trunk allowing VLAN 10, 20, 100 on both ends.',
        };
      } else if (mstpConverged) {
        links[spec.id] = {
          linkId: spec.id,
          from: spec.from,
          to: spec.to,
          state: 'dual-mstp',
          badgeLabel: 'I1 BLK · I2 FWD',
          msti1State: 'blocking',
          msti2State: 'forwarding',
          msti1Role: 'Instance 1 Blocking (Alternate Port)',
          msti2Role: 'Instance 2 Forwarding (Root Port)',
          detail: 'MSTP load sharing active: forwards VLAN 20 (Instance 2), blocks VLAN 10 (Instance 1).',
        };
      } else {
        // Without dual-instance MSTP, single-instance STP blocks secondary path to prevent loops
        const loopExists = (spec.id === 'L5' ? l3TrunkOk : l4TrunkOk) && ethTrunkUp;
        links[spec.id] = {
          linkId: spec.id,
          from: spec.from,
          to: spec.to,
          state: loopExists ? 'blocking' : 'forwarding',
          badgeLabel: loopExists ? 'Blocking' : 'Forwarding',
          msti1State: loopExists ? 'blocking' : 'forwarding',
          msti2State: loopExists ? 'blocking' : 'forwarding',
          detail: loopExists
            ? 'Blocked by single-instance STP loop prevention. Configure MSTP Instance 2 root on Ad02.'
            : 'Trunk Up (Forwarding).',
        };
      }
    } else {
      // Access links L7..L10
      const pcId = spec.to.device as PcId;
      const pc = PC_SPECS[pcId];
      const sw = switches[pc.connectedSwitch];
      const ok = isAccessPortForVlan(sw.interfaces[pc.connectedPort], pc.vlan) && sw.vlans.includes(pc.vlan);
      links[spec.id] = {
        linkId: spec.id,
        from: spec.from,
        to: spec.to,
        state: ok ? 'forwarding' : 'unconfigured',
        badgeLabel: ok ? `VLAN ${pc.vlan} FWD` : 'Unconfigured',
        msti1State: ok && pc.vlan === 10 ? 'forwarding' : 'unconfigured',
        msti2State: ok && pc.vlan === 20 ? 'forwarding' : 'unconfigured',
        detail: ok
          ? `${pc.connectedSwitch} ${pc.connectedPort} forwarding in Access VLAN ${pc.vlan}.`
          : `Configure ${pc.connectedSwitch} ${pc.connectedPort} as access VLAN ${pc.vlan}.`,
      };
    }
  }

  // Connectivity checks
  const pcConnected: Record<PcId, boolean> = {
    PC1: ae01P1Ok,
    PC2: ae01P2Ok,
    PC3: ae02P1Ok,
    PC4: ae02P2Ok,
  };

  // Finance communication (PC1 <-> PC3 over VLAN 10)
  const vlan10ViaAd01 =
    canUplinkCarryVlan(switches, 'Ad01', 'G0/0/20', 'Ae01', 'G0/0/24', 10) &&
    canUplinkCarryVlan(switches, 'Ad01', 'G0/0/21', 'Ae02', 'G0/0/23', 10);
  const vlan10ViaAd02 =
    canUplinkCarryVlan(switches, 'Ad02', 'G0/0/21', 'Ae01', 'G0/0/23', 10) &&
    canUplinkCarryVlan(switches, 'Ad02', 'G0/0/20', 'Ae02', 'G0/0/24', 10);
  const financeComm = ae01P1Ok && ae02P1Ok && (vlan10ViaAd01 || vlan10ViaAd02);

  // Marketing communication (PC2 <-> PC4 over VLAN 20)
  const vlan20ViaAd02 =
    canUplinkCarryVlan(switches, 'Ad02', 'G0/0/21', 'Ae01', 'G0/0/23', 20) &&
    canUplinkCarryVlan(switches, 'Ad02', 'G0/0/20', 'Ae02', 'G0/0/24', 20);
  const vlan20ViaAd01 =
    canUplinkCarryVlan(switches, 'Ad01', 'G0/0/20', 'Ae01', 'G0/0/24', 20) &&
    canUplinkCarryVlan(switches, 'Ad01', 'G0/0/21', 'Ae02', 'G0/0/23', 20);
  const marketingComm = ae01P2Ok && ae02P2Ok && (vlan20ViaAd02 || vlan20ViaAd01);

  // Department L2 isolation: Finance ports strictly in VLAN 10, Marketing ports strictly in VLAN 20
  const l2Isolation =
    ae01P1Ok &&
    ae01P2Ok &&
    ae02P1Ok &&
    ae02P2Ok &&
    ae01.interfaces['G0/0/1'].defaultVlan !== ae01.interfaces['G0/0/2'].defaultVlan &&
    ae02.interfaces['G0/0/1'].defaultVlan !== ae02.interfaces['G0/0/2'].defaultVlan;

  // Task 11: Verified PC Ping for both Finance (PC1 <-> PC3) and Marketing (PC2 <-> PC4)
  const hasFinancePing = pingRecords.some(
    (r) =>
      r.success &&
      ((r.source === 'PC1' && r.targetIp === '172.17.10.2') ||
        (r.source === 'PC3' && r.targetIp === '172.17.10.1'))
  );
  const hasMarketingPing = pingRecords.some(
    (r) =>
      r.success &&
      ((r.source === 'PC2' && r.targetIp === '172.17.20.2') ||
        (r.source === 'PC4' && r.targetIp === '172.17.20.1'))
  );
  const task11Done = financeComm && marketingComm && hasFinancePing && hasMarketingPing;

  const tasks: LabTaskStatus[] = [
    {
      id: 1,
      title: 'Create VLANs 10, 20, 100 on all 4 switches',
      shortTitle: 'Create VLANs 10/20/100',
      description: 'Create Finance (VLAN 10), Marketing (VLAN 20), and Management (VLAN 100) on Ad01, Ad02, Ae01, and Ae02.',
      targetDevices: ['Ad01', 'Ad02', 'Ae01', 'Ae02'],
      completed: task1Done,
      details: SWITCH_IDS.map((id) => `${id}: ${hasAllVlans(switches[id]) ? 'OK' : 'Pending'}`).join(' · '),
      hints: ['system-view', 'vlan batch 10 20 100'],
    },
    {
      id: 2,
      title: 'Configure Access ports on Ae01 & Ae02',
      shortTitle: 'Configure Access Ports',
      description: 'Assign G0/0/1 to Access VLAN 10 (Finance) and G0/0/2 to Access VLAN 20 (Marketing) on both Ae01 and Ae02.',
      targetDevices: ['Ae01', 'Ae02'],
      completed: task2Done,
      details: `Ae01 G1/G2: ${ae01P1Ok && ae01P2Ok ? 'OK' : 'Pending'} · Ae02 G1/G2: ${ae02P1Ok && ae02P2Ok ? 'OK' : 'Pending'}`,
      hints: [
        'interface GigabitEthernet 0/0/1',
        'port link-type access',
        'port default vlan 10',
        'stp edged-port enable',
        'interface GigabitEthernet 0/0/2',
        'port link-type access',
        'port default vlan 20',
      ],
    },
    {
      id: 3,
      title: 'Configure Access-to-Core Uplink Trunks',
      shortTitle: 'Configure Uplink Trunks',
      description: 'Configure trunk ports allowing VLAN 10, 20, 100 on Ad01/Ad02 (G0/0/20–21) and Ae01/Ae02 (G0/0/23–24).',
      targetDevices: ['Ad01', 'Ad02', 'Ae01', 'Ae02'],
      completed: task3Done,
      details: `L3:${l3TrunkOk ? 'OK' : '—'} L4:${l4TrunkOk ? 'OK' : '—'} L5:${l5TrunkOk ? 'OK' : '—'} L6:${l6TrunkOk ? 'OK' : '—'}`,
      hints: [
        'interface GigabitEthernet 0/0/20  (G0/0/23 on Ae)',
        'port link-type trunk',
        'port trunk allow-pass vlan 10 20 100',
      ],
    },
    {
      id: 4,
      title: 'Configure Core Eth-Trunk (LACP) on Ad01',
      shortTitle: 'Ad01 Eth-Trunk (LACP)',
      description: 'Create Eth-Trunk 1 on Ad01 in lacp-static mode, add G0/0/22–G0/0/23, and allow VLANs 10, 20, 100.',
      targetDevices: ['Ad01'],
      completed: task4Done,
      details: ad01Trunk.reason,
      hints: [
        'interface Eth-Trunk 1',
        'mode lacp-static',
        'trunkport GigabitEthernet 0/0/22 to 0/0/23',
        'port link-type trunk',
        'port trunk allow-pass vlan 10 20 100',
      ],
    },
    {
      id: 5,
      title: 'Configure Core Eth-Trunk (LACP) on Ad02',
      shortTitle: 'Ad02 Eth-Trunk (LACP)',
      description: 'Create matching Eth-Trunk 1 on Ad02 in lacp-static mode with G0/0/22–G0/0/23 and allow VLANs 10, 20, 100.',
      targetDevices: ['Ad02'],
      completed: task5Done,
      details: ad02Trunk.reason,
      hints: [
        'interface Eth-Trunk 1',
        'mode lacp-static',
        'trunkport GigabitEthernet 0/0/22 to 0/0/23',
        'port link-type trunk',
        'port trunk allow-pass vlan 10 20 100',
      ],
    },
    {
      id: 6,
      title: 'Configure MSTP Region on Core Switches (Ad01 & Ad02)',
      shortTitle: 'Core MSTP Region',
      description: 'Enable MSTP, set identical region-name, map instance 1 → vlan 10 and instance 2 → vlan 20, and activate region on Ad01 & Ad02.',
      targetDevices: ['Ad01', 'Ad02'],
      completed: task6Done,
      details: coresRegionMatch
        ? `Unified core region: "${ad01.mstp.activeRegionName}"`
        : 'Configure matching region-name, instance 1/2 mappings, and active region-configuration on Ad01 & Ad02.',
      hints: [
        'stp mode mstp',
        'stp region-configuration',
        'region-name RG1',
        'instance 1 vlan 10',
        'instance 2 vlan 20',
        'active region-configuration',
      ],
    },
    {
      id: 7,
      title: 'Unify MSTP Region on Access Switches (Ae01 & Ae02)',
      shortTitle: 'Access MSTP Region',
      description: 'Apply the exact same MST region-name and instance-to-VLAN mappings on Ae01 and Ae02, then activate.',
      targetDevices: ['Ae01', 'Ae02'],
      completed: task7Done,
      details: mstpRegionUnified
        ? `All 4 switches unified in region "${ad01.mstp.activeRegionName}"`
        : targetRegionName
          ? `Match core region "${targetRegionName}" on Ae01 & Ae02`
          : 'Configure & activate matching MST region on Ae01 & Ae02.',
      hints: [
        'stp mode mstp',
        'stp region-configuration',
        `region-name ${targetRegionName || 'RG1'}`,
        'instance 1 vlan 10',
        'instance 2 vlan 20',
        'active region-configuration',
      ],
    },
    {
      id: 8,
      title: 'Set MSTP Primary & Secondary Root Bridges',
      shortTitle: 'MSTP Root Bridge Roles',
      description: 'Configure Ad01 as Instance 1 primary / Instance 2 secondary root, and Ad02 as Instance 2 primary / Instance 1 secondary root.',
      targetDevices: ['Ad01', 'Ad02'],
      completed: task8Done,
      details: `Ad01: ${ad01RootOk ? 'I1 Pri / I2 Sec' : 'Pending'} · Ad02: ${ad02RootOk ? 'I2 Pri / I1 Sec' : 'Pending'}`,
      hints: [
        'Ad01: stp instance 1 root primary',
        'Ad01: stp instance 2 root secondary',
        'Ad02: stp instance 2 root primary',
        'Ad02: stp instance 1 root secondary',
      ],
    },
    {
      id: 9,
      title: 'Configure Core Vlanif Gateways & Management IPs',
      shortTitle: 'Core Vlanif Interfaces',
      description: 'Configure Vlanif 10, 20, and 100 IP addresses on Ad01 (.253/24) and Ad02 (.252/24).',
      targetDevices: ['Ad01', 'Ad02'],
      completed: task9Done,
      details: `Ad01: ${ad01VlanifsOk ? 'OK' : 'Pending'} · Ad02: ${ad02VlanifsOk ? 'OK' : 'Pending'}`,
      hints: [
        'interface Vlanif 10 -> ip address 172.17.10.253 24 (Ad01) / .252 (Ad02)',
        'interface Vlanif 20 -> ip address 172.17.20.253 24 (Ad01) / .252 (Ad02)',
        'interface Vlanif 100 -> ip address 10.10.100.253 24 (Ad01) / .252 (Ad02)',
      ],
    },
    {
      id: 10,
      title: 'Configure Access Switch Management Vlanif100',
      shortTitle: 'Access Management IPs',
      description: 'Configure Vlanif100 on Ae01 (10.10.100.1/24) and Ae02 (10.10.100.2/24).',
      targetDevices: ['Ae01', 'Ae02'],
      completed: task10Done,
      details: `Ae01: ${ae01VlanifOk ? 'OK' : 'Pending'} · Ae02: ${ae02VlanifOk ? 'OK' : 'Pending'}`,
      hints: [
        'Ae01: interface Vlanif 100 -> ip address 10.10.100.1 24',
        'Ae02: interface Vlanif 100 -> ip address 10.10.100.2 24',
      ],
    },
    {
      id: 11,
      title: 'Verify Connectivity via PC Ping Tool',
      shortTitle: 'PC Ping Verification',
      description: 'Click PCs in the topology diagram and run successful pings across Finance (PC1 ↔ PC3) and Marketing (PC2 ↔ PC4).',
      targetDevices: ['Ae01', 'Ae02'],
      completed: task11Done,
      details: `Finance ping: ${hasFinancePing ? 'Verified' : 'Pending'} · Marketing ping: ${hasMarketingPing ? 'Verified' : 'Pending'}`,
      hints: [
        'Click PC1 in topology → Ping 172.17.10.2 (PC3)',
        'Click PC2 in topology → Ping 172.17.20.2 (PC4)',
      ],
    },
  ];

  const completedCount = tasks.filter((t) => t.completed).length;
  const totalTasks = tasks.length;
  const progressPercent = Math.round((completedCount / totalTasks) * 100);
  const firstIncomplete = tasks.findIndex((t) => !t.completed);
  const activeTaskIndex = firstIncomplete === -1 ? totalTasks - 1 : firstIncomplete;

  return {
    ethTrunkUp,
    ethTrunkId,
    ethTrunkReason,
    mstpRegionUnified,
    mstpRegionName: mstpRegionUnified ? ad01.mstp.activeRegionName : null,
    mstpRootsValid,
    mstpConverged,
    links,
    pcConnected,
    connectivity: {
      mstpDualInstance: mstpConverged,
      ethTrunk: ethTrunkUp,
      financeComm,
      marketingComm,
      l2Isolation,
    },
    tasks,
    completedCount,
    totalTasks,
    progressPercent,
    activeTaskIndex,
  };
}

/**
 * Simulates a Ping from a PC to any IP (another PC, Gateway Vlanif, or Management IP).
 */
export function simulatePcPing(
  sourcePcId: PcId,
  targetIp: string,
  switches: Record<SwitchId, SwitchConfig>,
  sim: SimulationResult
): PingResultRecord {
  const srcPc = PC_SPECS[sourcePcId];
  const srcSwitch = switches[srcPc.connectedSwitch];
  const srcPortOk =
    isAccessPortForVlan(srcSwitch.interfaces[srcPc.connectedPort], srcPc.vlan) &&
    srcSwitch.vlans.includes(srcPc.vlan);

  const id = `ping-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  // Self ping
  if (targetIp === srcPc.ip) {
    return {
      id,
      source: sourcePcId,
      targetIp,
      targetLabel: `${sourcePcId} (Loopback)`,
      success: true,
      timestamp: Date.now(),
      reason: 'Local host interface responded.',
      pathSummary: `${sourcePcId} → Local NIC`,
      rttMs: [0.4, 0.3, 0.3, 0.3],
      isL2Direct: true,
    };
  }

  if (!srcPortOk) {
    return {
      id,
      source: sourcePcId,
      targetIp,
      targetLabel: resolveIpLabel(targetIp),
      success: false,
      timestamp: Date.now(),
      reason: `${srcPc.connectedSwitch} ${srcPc.connectedPort} is not configured as Access VLAN ${srcPc.vlan}.`,
      pathSummary: `${sourcePcId} ✕ ${srcPc.connectedSwitch} ${srcPc.connectedPort}`,
      rttMs: [],
      isL2Direct: false,
    };
  }

  // Check if target is another PC
  const targetPc = PC_IDS.map((pid) => PC_SPECS[pid]).find((p) => p.ip === targetIp);
  if (targetPc) {
    const dstSwitch = switches[targetPc.connectedSwitch];
    const dstPortOk =
      isAccessPortForVlan(dstSwitch.interfaces[targetPc.connectedPort], targetPc.vlan) &&
      dstSwitch.vlans.includes(targetPc.vlan);

    if (!dstPortOk) {
      return {
        id,
        source: sourcePcId,
        targetIp,
        targetLabel: `${targetPc.id} (${targetPc.department})`,
        success: false,
        timestamp: Date.now(),
        reason: `Destination port ${targetPc.connectedSwitch} ${targetPc.connectedPort} is not configured as Access VLAN ${targetPc.vlan}.`,
        pathSummary: `${sourcePcId} → … ✕ ${targetPc.connectedSwitch} ${targetPc.connectedPort}`,
        rttMs: [],
        isL2Direct: srcPc.vlan === targetPc.vlan,
      };
    }

    // Same VLAN (L2 communication)
    if (srcPc.vlan === targetPc.vlan) {
      const vlan = srcPc.vlan;
      const canViaAd01 =
        canUplinkCarryVlan(switches, 'Ad01', 'G0/0/20', 'Ae01', 'G0/0/24', vlan) &&
        canUplinkCarryVlan(switches, 'Ad01', 'G0/0/21', 'Ae02', 'G0/0/23', vlan);
      const canViaAd02 =
        canUplinkCarryVlan(switches, 'Ad02', 'G0/0/21', 'Ae01', 'G0/0/23', vlan) &&
        canUplinkCarryVlan(switches, 'Ad02', 'G0/0/20', 'Ae02', 'G0/0/24', vlan);

      if (vlan === 10) {
        if (canViaAd01) {
          const path = sim.mstpConverged
            ? `${sourcePcId} → ${srcPc.connectedSwitch} → Ad01 (MSTI 1 Root) → ${targetPc.connectedSwitch} → ${targetPc.id}`
            : `${sourcePcId} → ${srcPc.connectedSwitch} → Ad01 → ${targetPc.connectedSwitch} → ${targetPc.id}`;
          return {
            id,
            source: sourcePcId,
            targetIp,
            targetLabel: `${targetPc.id} (Finance · VLAN 10)`,
            success: true,
            timestamp: Date.now(),
            reason: sim.mstpConverged
              ? 'L2 Finance VLAN 10 traffic forwarded via MSTP Instance 1 Primary Root (Ad01).'
              : 'L2 VLAN 10 path reachable via Ad01.',
            pathSummary: path,
            rttMs: [1.8, 1.4, 1.5, 1.4],
            isL2Direct: true,
          };
        }
        if (canViaAd02) {
          return {
            id,
            source: sourcePcId,
            targetIp,
            targetLabel: `${targetPc.id} (Finance · VLAN 10)`,
            success: true,
            timestamp: Date.now(),
            reason: 'L2 VLAN 10 path reachable via backup core Ad02.',
            pathSummary: `${sourcePcId} → ${srcPc.connectedSwitch} → Ad02 → ${targetPc.connectedSwitch} → ${targetPc.id}`,
            rttMs: [2.1, 1.8, 1.9, 1.7],
            isL2Direct: true,
          };
        }
      } else {
        // VLAN 20 prefers Ad02 when MSTP converged
        if (canViaAd02) {
          const path = sim.mstpConverged
            ? `${sourcePcId} → ${srcPc.connectedSwitch} → Ad02 (MSTI 2 Root) → ${targetPc.connectedSwitch} → ${targetPc.id}`
            : `${sourcePcId} → ${srcPc.connectedSwitch} → Ad02 → ${targetPc.connectedSwitch} → ${targetPc.id}`;
          return {
            id,
            source: sourcePcId,
            targetIp,
            targetLabel: `${targetPc.id} (Marketing · VLAN 20)`,
            success: true,
            timestamp: Date.now(),
            reason: sim.mstpConverged
              ? 'L2 Marketing VLAN 20 traffic forwarded via MSTP Instance 2 Primary Root (Ad02).'
              : 'L2 VLAN 20 path reachable via Ad02.',
            pathSummary: path,
            rttMs: [1.9, 1.5, 1.4, 1.5],
            isL2Direct: true,
          };
        }
        if (canViaAd01) {
          return {
            id,
            source: sourcePcId,
            targetIp,
            targetLabel: `${targetPc.id} (Marketing · VLAN 20)`,
            success: true,
            timestamp: Date.now(),
            reason: 'L2 VLAN 20 path reachable via Ad01.',
            pathSummary: `${sourcePcId} → ${srcPc.connectedSwitch} → Ad01 → ${targetPc.connectedSwitch} → ${targetPc.id}`,
            rttMs: [2.0, 1.7, 1.8, 1.6],
            isL2Direct: true,
          };
        }
      }

      return {
        id,
        source: sourcePcId,
        targetIp,
        targetLabel: `${targetPc.id} (${targetPc.department})`,
        success: false,
        timestamp: Date.now(),
        reason: `No valid Trunk path carrying VLAN ${vlan} between ${srcPc.connectedSwitch} and ${targetPc.connectedSwitch}.`,
        pathSummary: `${sourcePcId} → ${srcPc.connectedSwitch} ✕ Trunk path incomplete`,
        rttMs: [],
        isL2Direct: true,
      };
    }

    // Cross-VLAN (Finance <-> Marketing): L2 isolated! Check if L3 Gateway on Ad01 can route.
    const ad01HasBothGws =
      isVlanifConfigured(switches.Ad01, 10, '172.17.10.253', 24) &&
      isVlanifConfigured(switches.Ad01, 20, '172.17.20.253', 24);
    const srcCanReachAd01 =
      (srcPc.connectedSwitch === 'Ae01' &&
        canUplinkCarryVlan(switches, 'Ad01', 'G0/0/20', 'Ae01', 'G0/0/24', srcPc.vlan)) ||
      (srcPc.connectedSwitch === 'Ae02' &&
        canUplinkCarryVlan(switches, 'Ad01', 'G0/0/21', 'Ae02', 'G0/0/23', srcPc.vlan)) ||
      (sim.ethTrunkUp &&
        ((srcPc.connectedSwitch === 'Ae01' &&
          canUplinkCarryVlan(switches, 'Ad02', 'G0/0/21', 'Ae01', 'G0/0/23', srcPc.vlan)) ||
          (srcPc.connectedSwitch === 'Ae02' &&
            canUplinkCarryVlan(switches, 'Ad02', 'G0/0/20', 'Ae02', 'G0/0/24', srcPc.vlan))));

    const dstCanReachAd01 =
      (targetPc.connectedSwitch === 'Ae01' &&
        canUplinkCarryVlan(switches, 'Ad01', 'G0/0/20', 'Ae01', 'G0/0/24', targetPc.vlan)) ||
      (targetPc.connectedSwitch === 'Ae02' &&
        canUplinkCarryVlan(switches, 'Ad01', 'G0/0/21', 'Ae02', 'G0/0/23', targetPc.vlan)) ||
      (sim.ethTrunkUp &&
        ((targetPc.connectedSwitch === 'Ae01' &&
          canUplinkCarryVlan(switches, 'Ad02', 'G0/0/21', 'Ae01', 'G0/0/23', targetPc.vlan)) ||
          (targetPc.connectedSwitch === 'Ae02' &&
            canUplinkCarryVlan(switches, 'Ad02', 'G0/0/20', 'Ae02', 'G0/0/24', targetPc.vlan))));

    if (ad01HasBothGws && srcCanReachAd01 && dstCanReachAd01) {
      return {
        id,
        source: sourcePcId,
        targetIp,
        targetLabel: `${targetPc.id} (${targetPc.department} · VLAN ${targetPc.vlan})`,
        success: true,
        timestamp: Date.now(),
        reason: `L2 domains isolated (VLAN ${srcPc.vlan} ≠ VLAN ${targetPc.vlan}); packet routed at L3 via Core Gateway Ad01 (${srcPc.gateway}).`,
        pathSummary: `${sourcePcId} (VLAN ${srcPc.vlan}) → Ad01 L3 GW → ${targetPc.id} (VLAN ${targetPc.vlan})`,
        rttMs: [3.2, 2.7, 2.8, 2.6],
        isL2Direct: false,
      };
    }

    return {
      id,
      source: sourcePcId,
      targetIp,
      targetLabel: `${targetPc.id} (${targetPc.department})`,
      success: false,
      timestamp: Date.now(),
      reason: `L2 isolated: ${sourcePcId} (VLAN ${srcPc.vlan}) and ${targetPc.id} (VLAN ${targetPc.vlan}) are in separate broadcast domains, and L3 Gateway Vlanif10/20 on Ad01 is not fully reachable.`,
      pathSummary: `${sourcePcId} (VLAN ${srcPc.vlan}) ✕ L2 Isolated from VLAN ${targetPc.vlan}`,
      rttMs: [],
      isL2Direct: false,
    };
  }

  // Check if target is a Switch Vlanif IP
  for (const swId of SWITCH_IDS) {
    const sw = switches[swId];
    for (const vf of Object.values(sw.vlanifs)) {
      if (vf.ip === targetIp && sw.vlans.includes(vf.vlanId)) {
        // Same subnet as source PC?
        const sameVlan = vf.vlanId === srcPc.vlan;
        const canReachTargetCore =
          swId === 'Ad01'
            ? (srcPc.connectedSwitch === 'Ae01' &&
                canUplinkCarryVlan(switches, 'Ad01', 'G0/0/20', 'Ae01', 'G0/0/24', srcPc.vlan)) ||
              (srcPc.connectedSwitch === 'Ae02' &&
                canUplinkCarryVlan(switches, 'Ad01', 'G0/0/21', 'Ae02', 'G0/0/23', srcPc.vlan)) ||
              (sim.ethTrunkUp &&
                ((srcPc.connectedSwitch === 'Ae01' &&
                  canUplinkCarryVlan(switches, 'Ad02', 'G0/0/21', 'Ae01', 'G0/0/23', srcPc.vlan)) ||
                  (srcPc.connectedSwitch === 'Ae02' &&
                    canUplinkCarryVlan(switches, 'Ad02', 'G0/0/20', 'Ae02', 'G0/0/24', srcPc.vlan))))
            : swId === 'Ad02'
              ? (srcPc.connectedSwitch === 'Ae01' &&
                  canUplinkCarryVlan(switches, 'Ad02', 'G0/0/21', 'Ae01', 'G0/0/23', srcPc.vlan)) ||
                (srcPc.connectedSwitch === 'Ae02' &&
                  canUplinkCarryVlan(switches, 'Ad02', 'G0/0/20', 'Ae02', 'G0/0/24', srcPc.vlan)) ||
                (sim.ethTrunkUp &&
                  ((srcPc.connectedSwitch === 'Ae01' &&
                    canUplinkCarryVlan(switches, 'Ad01', 'G0/0/20', 'Ae01', 'G0/0/24', srcPc.vlan)) ||
                    (srcPc.connectedSwitch === 'Ae02' &&
                      canUplinkCarryVlan(switches, 'Ad01', 'G0/0/21', 'Ae02', 'G0/0/23', srcPc.vlan))))
              : false;

        if (sameVlan && canReachTargetCore) {
          return {
            id,
            source: sourcePcId,
            targetIp,
            targetLabel: `${swId} Vlanif${vf.vlanId}`,
            success: true,
            timestamp: Date.now(),
            reason: `Gateway ${swId} Vlanif${vf.vlanId} (${targetIp}) reachable on VLAN ${srcPc.vlan}.`,
            pathSummary: `${sourcePcId} → ${srcPc.connectedSwitch} → ${swId} (Vlanif${vf.vlanId})`,
            rttMs: [1.6, 1.3, 1.2, 1.3],
            isL2Direct: true,
          };
        }

        // Cross-VLAN ping to another Vlanif on Ad01 if Ad01 is our gateway
        const ad01HasSrcGw = isVlanifConfigured(switches.Ad01, srcPc.vlan, srcPc.gateway, 24);
        if (!sameVlan && swId === 'Ad01' && ad01HasSrcGw && canReachTargetCore) {
          return {
            id,
            source: sourcePcId,
            targetIp,
            targetLabel: `${swId} Vlanif${vf.vlanId}`,
            success: true,
            timestamp: Date.now(),
            reason: `Reachable via L3 routing on Ad01 (${srcPc.gateway}).`,
            pathSummary: `${sourcePcId} → ${srcPc.connectedSwitch} → Ad01 (Vlanif${vf.vlanId})`,
            rttMs: [2.3, 1.9, 2.0, 1.8],
            isL2Direct: false,
          };
        }

        return {
          id,
          source: sourcePcId,
          targetIp,
          targetLabel: `${swId} Vlanif${vf.vlanId}`,
          success: false,
          timestamp: Date.now(),
          reason: sameVlan
            ? `Uplink trunk carrying VLAN ${srcPc.vlan} to ${swId} is incomplete.`
            : `No L3 route from ${sourcePcId} (VLAN ${srcPc.vlan}) to ${swId} Vlanif${vf.vlanId} (${targetIp}).`,
          pathSummary: `${sourcePcId} ✕ ${swId} Vlanif${vf.vlanId}`,
          rttMs: [],
          isL2Direct: false,
        };
      }
    }
  }

  return {
    id,
    source: sourcePcId,
    targetIp,
    targetLabel: resolveIpLabel(targetIp),
    success: false,
    timestamp: Date.now(),
    reason: `Target IP ${targetIp} is not configured on any reachable interface.`,
    pathSummary: `${sourcePcId} ✕ Destination host unreachable`,
    rttMs: [],
    isL2Direct: false,
  };
}

function resolveIpLabel(ip: string): string {
  const pc = PC_IDS.map((p) => PC_SPECS[p]).find((p) => p.ip === ip);
  if (pc) return `${pc.id} (${pc.department})`;
  for (const swId of SWITCH_IDS) {
    const vf = TARGET_VLANIFS[swId].find((t) => t.ip === ip);
    if (vf) return `${swId} Vlanif${vf.vlanId}`;
  }
  return ip;
}
