import type {
  AclConfig,
  DhcpDiscoverResult,
  DhcpLease,
  DhcpPoolConfig,
  DynamicRouteEntry,
  EvaluatedSandboxLink,
  EvaluatedStpPort,
  SandboxDevice,
  SandboxEvalResult,
  SandboxLink,
  SandboxPingResult,
} from '../types/sandbox';

export function ipToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return 0;
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3]) >>> 0;
}

export function intToIp(num: number): string {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}

export function prefixToMaskInt(prefix: number): number {
  if (prefix <= 0) return 0;
  if (prefix >= 32) return 0xffffffff;
  return (~0 << (32 - prefix)) >>> 0;
}

export function prefixToMaskStr(prefix: number): string {
  return intToIp(prefixToMaskInt(prefix));
}

export function networkOf(ip: string, prefix: number): string {
  return intToIp((ipToInt(ip) & prefixToMaskInt(prefix)) >>> 0);
}

export function sameSubnet(ipA: string, prefixA: number, ipB: string, prefixB?: number): boolean {
  const p = prefixB !== undefined ? Math.min(prefixA, prefixB) : prefixA;
  const mask = prefixToMaskInt(p);
  return ((ipToInt(ipA) & mask) >>> 0) === ((ipToInt(ipB) & mask) >>> 0);
}

export function wildcardMatches(ip: string, net: string, wildcard: string): boolean {
  const mask = (~ipToInt(wildcard)) >>> 0;
  return ((ipToInt(ip) & mask) >>> 0) === ((ipToInt(net) & mask) >>> 0);
}

export function isSwitchKind(kind: SandboxDevice['kind']): boolean {
  return kind === 'core-switch' || kind === 'access-switch';
}

export interface L3InterfaceInfo {
  deviceId: string;
  deviceName: string;
  ifLabel: string;
  ip: string;
  mask: string;
  prefixLen: number;
  vlanId?: number;
  physPort?: string;
  isLoopback?: boolean;
  isVrrpVirtual?: boolean;
  vrrpPriority?: number;
  trafficFilterIn?: number;
  trafficFilterOut?: number;
}

export function collectL3Interfaces(devices: SandboxDevice[]): L3InterfaceInfo[] {
  const list: L3InterfaceInfo[] = [];
  for (const d of devices) {
    if (!d.poweredOn) continue;

    // Vlanif interfaces + VRRP virtual IPs
    for (const vf of Object.values(d.vlanifs || {})) {
      if (vf.shutdown) continue;
      if (!d.vlans.includes(vf.vlanId)) continue;
      list.push({
        deviceId: d.id,
        deviceName: d.name,
        ifLabel: `Vlanif${vf.vlanId}`,
        ip: vf.ip,
        mask: vf.mask,
        prefixLen: vf.prefixLen,
        vlanId: vf.vlanId,
        trafficFilterIn: vf.trafficFilterIn,
        trafficFilterOut: vf.trafficFilterOut,
      });
      for (const vg of Object.values(vf.vrrpGroups || {})) {
        list.push({
          deviceId: d.id,
          deviceName: d.name,
          ifLabel: `Vlanif${vf.vlanId}(VRRP${vg.vrid})`,
          ip: vg.virtualIp,
          mask: vf.mask,
          prefixLen: vf.prefixLen,
          vlanId: vf.vlanId,
          isVrrpVirtual: true,
          vrrpPriority: vg.priority ?? 100,
        });
      }
    }

    // Physical routed interfaces, Sub-interfaces (G0/0/0.10), and LoopBack interfaces
    for (const iface of Object.values(d.interfaces || {})) {
      if (iface.shutdown || !iface.ip || !iface.prefixLen || !iface.mask) continue;
      const isLo = iface.shortName.toLowerCase().startsWith('lo');
      const isSub = iface.shortName.includes('.');
      const parentPort = isSub ? iface.shortName.split('.')[0] : iface.shortName;
      if (isSub && d.interfaces[parentPort]?.shutdown) continue;

      list.push({
        deviceId: d.id,
        deviceName: d.name,
        ifLabel: iface.shortName,
        ip: iface.ip,
        mask: iface.mask,
        prefixLen: iface.prefixLen,
        vlanId: iface.dot1qVid,
        physPort: isLo ? undefined : parentPort,
        isLoopback: isLo,
        trafficFilterIn: iface.trafficFilterIn,
        trafficFilterOut: iface.trafficFilterOut,
      });

      for (const vg of Object.values(iface.vrrpGroups || {})) {
        list.push({
          deviceId: d.id,
          deviceName: d.name,
          ifLabel: `${iface.shortName}(VRRP${vg.vrid})`,
          ip: vg.virtualIp,
          mask: iface.mask,
          prefixLen: iface.prefixLen,
          vlanId: iface.dot1qVid,
          physPort: parentPort,
          isVrrpVirtual: true,
          vrrpPriority: vg.priority ?? 100,
        });
      }
    }
  }
  return list;
}

/**
 * Evaluate ACL rules against a source/destination IP packet.
 */
function checkAclPermits(acl: AclConfig | undefined, srcIp: string, dstIp: string): boolean {
  if (!acl || acl.rules.length === 0) return true;
  const sorted = [...acl.rules].sort((a, b) => a.id - b.id);
  for (const r of sorted) {
    const srcMatch =
      !r.sourceIp ||
      r.sourceIp === 'any' ||
      wildcardMatches(srcIp, r.sourceIp, r.sourceWildcard || '0.0.0.0');
    const dstMatch =
      !r.destIp ||
      r.destIp === 'any' ||
      wildcardMatches(dstIp, r.destIp, r.destWildcard || '0.0.0.0');
    if (srcMatch && dstMatch) {
      return r.action === 'permit';
    }
  }
  return true; // Huawei VRP default permit if unmatched
}

/**
 * Evaluate arbitrary topology:
 * - Physical UP/DOWN, Eth-Trunk LACP, STP/MSTP loop prevention
 * - Dynamic routing (OSPF & RIP) neighbor & route exchange across all connected L3 routers/switches
 */
export function evaluateSandboxTopology(
  devices: SandboxDevice[],
  links: SandboxLink[]
): SandboxEvalResult {
  const devMap = new Map<string, SandboxDevice>(devices.map((d) => [d.id, d]));
  const copperLinks = links.filter((l) => l.cableType === 'copper');

  const evaluatedLinks: Record<string, EvaluatedSandboxLink> = {};
  const stpByDevice: Record<string, EvaluatedStpPort[]> = {};
  const dynamicRoutesByDevice: Record<string, DynamicRouteEntry[]> = {};
  const ospfNeighborsByDevice: SandboxEvalResult['ospfNeighborsByDevice'] = {};
  for (const d of devices) {
    stpByDevice[d.id] = [];
    dynamicRoutesByDevice[d.id] = [];
    ospfNeighborsByDevice[d.id] = [];
  }

  // 1. Physical UP & Eth-Trunk pairing
  const ethTrunkStateByLink = new Map<string, { isTrunk: boolean; up: boolean; label: string }>();

  for (const link of copperLinks) {
    const dA = devMap.get(link.from.deviceId);
    const dB = devMap.get(link.to.deviceId);
    if (!dA || !dB) continue;

    const ifA = dA.interfaces[link.from.port];
    const ifB = dB.interfaces[link.to.port];
    const physUp = dA.poweredOn && dB.poweredOn && !ifA?.shutdown && !ifB?.shutdown;

    let isTrunk = false;
    let trunkUp = false;
    let trunkLabel = '';

    if (ifA?.ethTrunkId !== null && ifA?.ethTrunkId !== undefined) {
      isTrunk = true;
      const tA = dA.ethTrunks[ifA.ethTrunkId];
      const tB =
        ifB?.ethTrunkId !== null && ifB?.ethTrunkId !== undefined
          ? dB.ethTrunks[ifB.ethTrunkId]
          : undefined;
      if (physUp && tA && tB && !tA.shutdown && !tB.shutdown && tA.mode === tB.mode) {
        trunkUp = true;
        trunkLabel = `Eth-Trunk${tA.id} (${tA.mode === 'lacp-static' ? 'LACP' : 'Manual'})`;
      } else if (tA) {
        trunkLabel = `Eth-Trunk${tA.id} (Mismatch/Down)`;
      }
    } else if (ifB?.ethTrunkId !== null && ifB?.ethTrunkId !== undefined) {
      isTrunk = true;
      const tB = dB.ethTrunks[ifB.ethTrunkId];
      if (tB) trunkLabel = `Eth-Trunk${tB.id} (One-sided)`;
    }

    ethTrunkStateByLink.set(link.id, { isTrunk, up: trunkUp, label: trunkLabel });
  }

  // 2. STP / MSTP calculation
  const switches = devices.filter((d) => isSwitchKind(d.kind) && d.poweredOn && d.mstp.enabled);

  interface LogicalEdge {
    edgeKey: string;
    aId: string;
    bId: string;
    aPortLabel: string;
    bPortLabel: string;
    linkIds: string[];
    cost: number;
  }

  const edgeMap = new Map<string, LogicalEdge>();
  for (const link of copperLinks) {
    const dA = devMap.get(link.from.deviceId);
    const dB = devMap.get(link.to.deviceId);
    if (!dA || !dB || !isSwitchKind(dA.kind) || !isSwitchKind(dB.kind)) continue;
    if (!dA.poweredOn || !dB.poweredOn || !dA.mstp.enabled || !dB.mstp.enabled) continue;
    const ifA = dA.interfaces[link.from.port];
    const ifB = dB.interfaces[link.to.port];
    if (ifA?.shutdown || ifB?.shutdown) continue;

    const trunkInfo = ethTrunkStateByLink.get(link.id);
    if (trunkInfo?.isTrunk && !trunkInfo.up) continue;

    if (trunkInfo?.isTrunk && trunkInfo.up && ifA && ifB) {
      const sortedPair = [
        `${dA.id}:Eth-Trunk${ifA.ethTrunkId}`,
        `${dB.id}:Eth-Trunk${ifB.ethTrunkId}`,
      ].sort();
      const key = `trunk:${sortedPair[0]}<->${sortedPair[1]}`;
      const existing = edgeMap.get(key);
      if (existing) {
        existing.linkIds.push(link.id);
        existing.cost = Math.max(1000, Math.floor(20000 / existing.linkIds.length));
      } else {
        edgeMap.set(key, {
          edgeKey: key,
          aId: dA.id,
          bId: dB.id,
          aPortLabel: `Eth-Trunk${ifA.ethTrunkId}`,
          bPortLabel: `Eth-Trunk${ifB.ethTrunkId}`,
          linkIds: [link.id],
          cost: 20000,
        });
      }
    } else {
      edgeMap.set(`link:${link.id}`, {
        edgeKey: `link:${link.id}`,
        aId: dA.id,
        bId: dB.id,
        aPortLabel: ifA?.name ?? link.from.port,
        bPortLabel: ifB?.name ?? link.to.port,
        linkIds: [link.id],
        cost: 20000,
      });
    }
  }

  const logicalEdges = Array.from(edgeMap.values());
  const rootBridgeByInstance: Record<number, string | null> = { 0: null };
  const activeInstances = new Set<number>([0]);

  for (const sw of switches) {
    if (sw.mstp.regionActivated) {
      for (const instStr of Object.keys(sw.mstp.activeInstanceVlanMap)) {
        const inst = Number(instStr);
        if (inst > 0 && sw.mstp.activeInstanceVlanMap[inst].length > 0) activeInstances.add(inst);
      }
    }
  }

  const blockedLinkIdsCist = new Set<string>();
  const blockedByInstance = new Map<number, Set<string>>();

  for (const inst of Array.from(activeInstances).sort((a, b) => a - b)) {
    const blockedLinks = new Set<string>();
    blockedByInstance.set(inst, blockedLinks);
    const eligible =
      inst === 0
        ? switches
        : switches.filter(
            (s) =>
              s.mstp.regionActivated &&
              s.mstp.activeRegionName &&
              (s.mstp.activeInstanceVlanMap[inst]?.length ?? 0) > 0
          );
    if (eligible.length === 0) continue;

    const compareBridge = (a: SandboxDevice, b: SandboxDevice) => {
      const pa = a.mstp.instancePriorities[inst] ?? 32768;
      const pb = b.mstp.instancePriorities[inst] ?? 32768;
      return pa !== pb ? pa - pb : a.mac.localeCompare(b.mac);
    };

    const rootSw = [...eligible].sort(compareBridge)[0];
    rootBridgeByInstance[inst] = rootSw.id;

    const dist = new Map<string, number>();
    const parentEdge = new Map<string, LogicalEdge>();
    const visited = new Set<string>();
    const eligibleIds = new Set(eligible.map((s) => s.id));
    for (const sw of eligible) dist.set(sw.id, Infinity);
    dist.set(rootSw.id, 0);

    while (visited.size < eligible.length) {
      let bestId: string | null = null;
      let bestDist = Infinity;
      for (const sw of eligible) {
        if (visited.has(sw.id)) continue;
        const d = dist.get(sw.id) ?? Infinity;
        if (d < bestDist || (d === bestDist && bestId && compareBridge(sw, devMap.get(bestId)!) < 0)) {
          bestDist = d;
          bestId = sw.id;
        }
      }
      if (!bestId || bestDist === Infinity) break;
      visited.add(bestId);

      for (const edge of logicalEdges) {
        if (!eligibleIds.has(edge.aId) || !eligibleIds.has(edge.bId)) continue;
        if (inst > 0 && devMap.get(edge.aId)!.mstp.activeRegionName !== devMap.get(edge.bId)!.mstp.activeRegionName) {
          continue;
        }
        const neighborId = edge.aId === bestId ? edge.bId : edge.bId === bestId ? edge.aId : null;
        if (!neighborId || visited.has(neighborId)) continue;
        const alt = bestDist + edge.cost;
        if (alt < (dist.get(neighborId) ?? Infinity)) {
          dist.set(neighborId, alt);
          parentEdge.set(neighborId, edge);
        }
      }
    }

    const treeEdgeKeys = new Set(Array.from(parentEdge.values()).map((e) => e.edgeKey));
    for (const edge of logicalEdges) {
      if (!eligibleIds.has(edge.aId) || !eligibleIds.has(edge.bId)) continue;
      if (inst > 0 && devMap.get(edge.aId)!.mstp.activeRegionName !== devMap.get(edge.bId)!.mstp.activeRegionName) {
        continue;
      }
      const dA = dist.get(edge.aId) ?? Infinity;
      const dB = dist.get(edge.bId) ?? Infinity;
      if (treeEdgeKeys.has(edge.edgeKey)) {
        const aIsChild = parentEdge.get(edge.aId)?.edgeKey === edge.edgeKey;
        stpByDevice[edge.aId].push({ mstId: inst, port: edge.aPortLabel, role: aIsChild ? 'ROOT' : 'DESI', state: 'FORWARDING' });
        stpByDevice[edge.bId].push({ mstId: inst, port: edge.bPortLabel, role: aIsChild ? 'DESI' : 'ROOT', state: 'FORWARDING' });
      } else if (dA < Infinity && dB < Infinity) {
        const aWins = dA < dB || (dA === dB && compareBridge(devMap.get(edge.aId)!, devMap.get(edge.bId)!) < 0);
        stpByDevice[edge.aId].push({ mstId: inst, port: edge.aPortLabel, role: aWins ? 'DESI' : 'ALTE', state: aWins ? 'FORWARDING' : 'DISCARDING' });
        stpByDevice[edge.bId].push({ mstId: inst, port: edge.bPortLabel, role: aWins ? 'ALTE' : 'DESI', state: aWins ? 'DISCARDING' : 'FORWARDING' });
        for (const lid of edge.linkIds) {
          blockedLinks.add(lid);
          if (inst === 0) blockedLinkIdsCist.add(lid);
        }
      }
    }

    for (const link of copperLinks) {
      const dA = devMap.get(link.from.deviceId);
      const dB = devMap.get(link.to.deviceId);
      if (!dA || !dB || !dA.poweredOn || !dB.poweredOn) continue;
      if (isSwitchKind(dA.kind) && !isSwitchKind(dB.kind) && eligibleIds.has(dA.id)) {
        const ifA = dA.interfaces[link.from.port];
        if (ifA && !ifA.shutdown) stpByDevice[dA.id].push({ mstId: inst, port: ifA.name, role: 'DESI', state: 'FORWARDING' });
      } else if (isSwitchKind(dB.kind) && !isSwitchKind(dA.kind) && eligibleIds.has(dB.id)) {
        const ifB = dB.interfaces[link.to.port];
        if (ifB && !ifB.shutdown) stpByDevice[dB.id].push({ mstId: inst, port: ifB.name, role: 'DESI', state: 'FORWARDING' });
      }
    }
  }

  // 3. Build link visual summaries
  for (const link of copperLinks) {
    const dA = devMap.get(link.from.deviceId);
    const dB = devMap.get(link.to.deviceId);
    if (!dA || !dB) continue;
    const ifA = dA.interfaces[link.from.port];
    const ifB = dB.interfaces[link.to.port];
    const physUp = dA.poweredOn && dB.poweredOn && !ifA?.shutdown && !ifB?.shutdown;
    const trunkInfo = ethTrunkStateByLink.get(link.id);

    if (!dA.poweredOn || !dB.poweredOn) {
      evaluatedLinks[link.id] = { linkId: link.id, physicalUp: false, isEthTrunk: false, ethTrunkUp: false, stpState: 'n/a', badgeText: 'Power Off', badgeTone: 'slate', detail: 'Device powered off.' };
      continue;
    }
    if (!physUp) {
      evaluatedLinks[link.id] = { linkId: link.id, physicalUp: false, isEthTrunk: false, ethTrunkUp: false, stpState: 'n/a', badgeText: 'Admin Down', badgeTone: 'rose', detail: 'Interface shutdown.' };
      continue;
    }
    if (trunkInfo?.isTrunk) {
      if (trunkInfo.up) {
        const blk = blockedLinkIdsCist.has(link.id);
        evaluatedLinks[link.id] = { linkId: link.id, physicalUp: true, isEthTrunk: true, ethTrunkUp: true, ethTrunkLabel: trunkInfo.label, stpState: blk ? 'blocking' : 'forwarding', badgeText: blk ? `${trunkInfo.label} BLK` : `${trunkInfo.label} UP`, badgeTone: blk ? 'amber' : 'emerald', detail: `${trunkInfo.label} active.` };
      } else {
        evaluatedLinks[link.id] = { linkId: link.id, physicalUp: true, isEthTrunk: true, ethTrunkUp: false, ethTrunkLabel: trunkInfo.label, stpState: 'blocking', badgeText: trunkInfo.label || 'Eth-Trunk Down', badgeTone: 'amber', detail: 'Configure matching Eth-Trunk on both ends.' };
      }
      continue;
    }

    const blk1 = blockedByInstance.get(1)?.has(link.id) ?? false;
    const blk2 = blockedByInstance.get(2)?.has(link.id) ?? false;
    if (activeInstances.has(1) && activeInstances.has(2) && blk1 !== blk2) {
      evaluatedLinks[link.id] = { linkId: link.id, physicalUp: true, isEthTrunk: false, ethTrunkUp: false, stpState: 'forwarding', badgeText: blk1 ? 'I1 BLK · I2 FWD' : 'I1 FWD · I2 BLK', badgeTone: 'sky', detail: 'MSTP dual-instance load sharing active.' };
    } else if (blockedLinkIdsCist.has(link.id)) {
      evaluatedLinks[link.id] = { linkId: link.id, physicalUp: true, isEthTrunk: false, ethTrunkUp: false, stpState: 'blocking', badgeText: 'STP Blocking', badgeTone: 'amber', detail: 'Blocked by STP.' };
    } else {
      evaluatedLinks[link.id] = { linkId: link.id, physicalUp: true, isEthTrunk: false, ethTrunkUp: false, stpState: 'forwarding', badgeText: 'UP', badgeTone: 'emerald', detail: `${dA.name} ${link.from.port} ↔ ${dB.name} ${link.to.port} UP.` };
    }
  }

  const partialResult: SandboxEvalResult = {
    links: evaluatedLinks,
    stpByDevice,
    rootBridgeByInstance,
    dynamicRoutesByDevice,
    ospfNeighborsByDevice,
  };

  // 4. Compute OSPF & RIP Neighbors and Dynamic Routes!
  computeDynamicRouting(devices, links, partialResult);

  return partialResult;
}

function isInterfaceAdvertisedInOspf(dev: SandboxDevice, iface: L3InterfaceInfo): { areaId: string } | null {
  for (const proc of Object.values(dev.ospfProcesses || {})) {
    for (const area of Object.values(proc.areas || {})) {
      for (const net of area.networks) {
        if (wildcardMatches(iface.ip, net.network, net.wildcard)) {
          return { areaId: area.areaId };
        }
      }
    }
  }
  return null;
}

function isInterfaceAdvertisedInRip(dev: SandboxDevice, iface: L3InterfaceInfo): boolean {
  for (const proc of Object.values(dev.ripProcesses || {})) {
    for (const net of proc.networks) {
      // Match classful or /24 prefix
      const netParts = net.split('.');
      const ipParts = iface.ip.split('.');
      if (net === '0.0.0.0') return true;
      if (netParts[0] === ipParts[0] && (netParts[1] === '0' || netParts[1] === ipParts[1])) {
        return true;
      }
    }
  }
  return false;
}

function resolveInterfaceEffectiveVlan(
  iface: L3InterfaceInfo,
  devMap: Map<string, SandboxDevice>,
  links: SandboxLink[]
): number {
  if (iface.vlanId !== undefined) return iface.vlanId;
  if (!iface.physPort) return 1;
  const link = links.find(
    (l) =>
      l.cableType === 'copper' &&
      ((l.from.deviceId === iface.deviceId && l.from.port === iface.physPort) ||
        (l.to.deviceId === iface.deviceId && l.to.port === iface.physPort))
  );
  if (!link) return 1;
  const peerRef = link.from.deviceId === iface.deviceId ? link.to : link.from;
  const peerDev = devMap.get(peerRef.deviceId);
  if (!peerDev || !isSwitchKind(peerDev.kind)) return 1;
  const peerIf = peerDev.interfaces[peerRef.port];
  if (!peerIf) return 1;
  if (peerIf.linkType === 'access') return peerIf.defaultVlan || 1;
  if (peerIf.linkType === 'hybrid') return peerIf.defaultVlan || 1;
  return 1;
}

function computeDynamicRouting(
  devices: SandboxDevice[],
  links: SandboxLink[],
  evalRes: SandboxEvalResult
) {
  const allL3 = collectL3Interfaces(devices).filter((i) => !i.isVrrpVirtual);
  const devMap = new Map(devices.map((d) => [d.id, d]));

  interface Adjacency {
    fromId: string;
    toId: string;
    proto: 'OSPF' | 'RIP';
    nextHopIp: string;
    outInterface: string;
    areaId?: string;
  }

  const adjacencies: Adjacency[] = [];

  // Pair up L3 devices sharing an L2 reachable subnet
  for (let i = 0; i < allL3.length; i++) {
    const a = allL3[i];
    if (a.isLoopback) continue;
    const dA = devMap.get(a.deviceId)!;
    const vlanA = resolveInterfaceEffectiveVlan(a, devMap, links);
    const reachA = findL2Reachability(a.deviceId, vlanA, devices, links, evalRes);

    for (let j = i + 1; j < allL3.length; j++) {
      const b = allL3[j];
      if (b.isLoopback || b.deviceId === a.deviceId) continue;
      if (!sameSubnet(a.ip, a.prefixLen, b.ip, b.prefixLen)) continue;
      if (!reachA.has(b.deviceId)) continue;
      const vlanB = resolveInterfaceEffectiveVlan(b, devMap, links);
      if (vlanB !== vlanA) continue;

      const dB = devMap.get(b.deviceId)!;

      // Check OSPF adjacency
      const ospfA = isInterfaceAdvertisedInOspf(dA, a);
      const ospfB = isInterfaceAdvertisedInOspf(dB, b);
      if (ospfA && ospfB && ospfA.areaId === ospfB.areaId) {
        adjacencies.push({ fromId: dA.id, toId: dB.id, proto: 'OSPF', nextHopIp: b.ip, outInterface: a.ifLabel, areaId: ospfA.areaId });
        adjacencies.push({ fromId: dB.id, toId: dA.id, proto: 'OSPF', nextHopIp: a.ip, outInterface: b.ifLabel, areaId: ospfB.areaId });

        const ridA = Object.values(dA.ospfProcesses)[0]?.routerId || a.ip;
        const ridB = Object.values(dB.ospfProcesses)[0]?.routerId || b.ip;
        evalRes.ospfNeighborsByDevice[dA.id].push({ peerId: dB.id, peerName: dB.name, peerRouterId: ridB, peerIp: b.ip, areaId: ospfA.areaId, state: 'Full' });
        evalRes.ospfNeighborsByDevice[dB.id].push({ peerId: dA.id, peerName: dA.name, peerRouterId: ridA, peerIp: a.ip, areaId: ospfB.areaId, state: 'Full' });
      }

      // Check RIP adjacency
      if (isInterfaceAdvertisedInRip(dA, a) && isInterfaceAdvertisedInRip(dB, b)) {
        adjacencies.push({ fromId: dA.id, toId: dB.id, proto: 'RIP', nextHopIp: b.ip, outInterface: a.ifLabel });
        adjacencies.push({ fromId: dB.id, toId: dA.id, proto: 'RIP', nextHopIp: a.ip, outInterface: b.ifLabel });
      }
    }
  }

  // BFS shortest routes per protocol for every participating device
  for (const proto of ['OSPF', 'RIP'] as const) {
    const protoAdj = adjacencies.filter((x) => x.proto === proto);
    if (protoAdj.length === 0) continue;

    for (const dev of devices) {
      if (!dev.poweredOn) continue;
      const myDirectNets = new Set(
        allL3
          .filter((x) => x.deviceId === dev.id)
          .map((x) => `${networkOf(x.ip, x.prefixLen)}/${x.prefixLen}`)
      );

      // BFS from dev
      const dist = new Map<string, { hops: number; firstNextHop: string; firstNextDevId: string; outIf: string }>();
      const queue: string[] = [dev.id];
      dist.set(dev.id, { hops: 0, firstNextHop: '', firstNextDevId: dev.id, outIf: '' });

      while (queue.length > 0) {
        const cur = queue.shift()!;
        const curInfo = dist.get(cur)!;
        for (const edge of protoAdj.filter((e) => e.fromId === cur)) {
          if (dist.has(edge.toId)) continue;
          dist.set(edge.toId, {
            hops: curInfo.hops + 1,
            firstNextHop: curInfo.hops === 0 ? edge.nextHopIp : curInfo.firstNextHop,
            firstNextDevId: curInfo.hops === 0 ? edge.toId : curInfo.firstNextDevId,
            outIf: curInfo.hops === 0 ? edge.outInterface : curInfo.outIf,
          });
          queue.push(edge.toId);
        }
      }

      const added = new Set<string>();
      for (const [remoteId, info] of dist.entries()) {
        if (remoteId === dev.id) continue;
        const remoteDev = devMap.get(remoteId)!;
        // Also advertise OSPF default route 0.0.0.0/0 if remote router has `default-route-advertise` and a default static route!
        const advertisesDefault =
          proto === 'OSPF' &&
          Object.values(remoteDev.ospfProcesses || {}).some((p) => p.defaultRouteAdvertise) &&
          remoteDev.staticRoutes.some((sr) => sr.destination === '0.0.0.0' && sr.prefixLen === 0);
        if (advertisesDefault && !added.has('0.0.0.0/0')) {
          added.add('0.0.0.0/0');
          evalRes.dynamicRoutesByDevice[dev.id].push({
            destination: '0.0.0.0',
            prefixLen: 0,
            mask: '0.0.0.0',
            proto: 'OSPF',
            cost: info.hops,
            nextHop: info.firstNextHop,
            nextHopDeviceId: info.firstNextDevId,
            outInterface: info.outIf,
          });
        }

        const remoteIfaces = allL3.filter((x) => x.deviceId === remoteId);
        for (const rif of remoteIfaces) {
          const advertised =
            proto === 'OSPF'
              ? Boolean(isInterfaceAdvertisedInOspf(remoteDev, rif))
              : isInterfaceAdvertisedInRip(remoteDev, rif);
          if (!advertised) continue;
          const destNet = networkOf(rif.ip, rif.prefixLen);
          const key = `${destNet}/${rif.prefixLen}`;
          if (myDirectNets.has(key) || added.has(key)) continue;
          added.add(key);
          evalRes.dynamicRoutesByDevice[dev.id].push({
            destination: destNet,
            prefixLen: rif.prefixLen,
            mask: rif.mask,
            proto,
            cost: info.hops,
            nextHop: info.firstNextHop,
            nextHopDeviceId: info.firstNextDevId,
            outInterface: info.outIf,
          });
        }
      }
    }
  }
}

function canLinkCarryVlan(
  link: SandboxLink,
  devMap: Map<string, SandboxDevice>,
  evalRes: SandboxEvalResult,
  vlan: number
): boolean {
  const ev = evalRes.links[link.id];
  if (!ev || !ev.physicalUp) return false;
  if (ev.isEthTrunk && !ev.ethTrunkUp) return false;
  if (ev.stpState === 'blocking') return false;

  const dA = devMap.get(link.from.deviceId);
  const dB = devMap.get(link.to.deviceId);
  if (!dA || !dB) return false;

  const checkSide = (dev: SandboxDevice, port: string, peerDev: SandboxDevice, peerPort: string): boolean => {
    if (dev.kind === 'pc') return true;
    if (!isSwitchKind(dev.kind)) {
      // Router: allow VLAN 1 on main port, specific dot1qVid sub-interface,
      // OR untagged connection into a peer Switch Access/Hybrid port whose PVID/untagged VLAN matches!
      if (vlan === 1) return true;
      const subExists = Object.values(dev.interfaces).some(
        (i) => i.shortName.startsWith(`${port}.`) && i.dot1qVid === vlan && !i.shutdown
      );
      if (subExists) return true;
      if (isSwitchKind(peerDev.kind)) {
        const peerIf = peerDev.interfaces[peerPort];
        if (peerIf) {
          if (peerIf.linkType === 'access' && peerIf.defaultVlan === vlan) return true;
          if (peerIf.linkType === 'hybrid' && (peerIf.defaultVlan === vlan || peerIf.hybridUntaggedVlans?.includes(vlan))) return true;
        }
      }
      return false;
    }
    if (!dev.vlans.includes(vlan)) return false;
    const iface = dev.interfaces[port];
    if (!iface) return false;
    if (iface.ethTrunkId !== null) {
      const trunk = dev.ethTrunks[iface.ethTrunkId];
      if (!trunk) return false;
      if (trunk.linkType === 'trunk') return trunk.trunkAllowedVlans.includes(vlan);
      if (trunk.linkType === 'access') return trunk.defaultVlan === vlan;
      return vlan === 1;
    }
    if (iface.linkType === 'trunk') return iface.trunkAllowedVlans.includes(vlan);
    if (iface.linkType === 'access') return iface.defaultVlan === vlan;
    // Hybrid mode
    if (iface.hybridTaggedVlans?.includes(vlan) || iface.hybridUntaggedVlans?.includes(vlan)) return true;
    return vlan === (iface.defaultVlan || 1);
  };

  return checkSide(dA, link.from.port, dB, link.to.port) && checkSide(dB, link.to.port, dA, link.from.port);
}

export function findL2Reachability(
  startDeviceId: string,
  startVlan: number,
  devices: SandboxDevice[],
  links: SandboxLink[],
  evalRes: SandboxEvalResult
): Map<string, string[]> {
  const devMap = new Map(devices.map((d) => [d.id, d]));
  const copperLinks = links.filter((l) => l.cableType === 'copper');
  const reached = new Map<string, string[]>();
  const startDev = devMap.get(startDeviceId);
  if (!startDev || !startDev.poweredOn) return reached;

  const queue: { devId: string; path: string[] }[] = [{ devId: startDeviceId, path: [startDev.name] }];
  reached.set(startDeviceId, [startDev.name]);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curDev = devMap.get(cur.devId)!;
    if (cur.devId !== startDeviceId && !isSwitchKind(curDev.kind)) continue;

    for (const link of copperLinks) {
      let nextDevId: string | null = null;
      if (link.from.deviceId === cur.devId) nextDevId = link.to.deviceId;
      else if (link.to.deviceId === cur.devId) nextDevId = link.from.deviceId;
      if (!nextDevId || reached.has(nextDevId)) continue;
      if (!canLinkCarryVlan(link, devMap, evalRes, startVlan)) continue;

      const nextDev = devMap.get(nextDevId)!;
      const nextPath = [...cur.path, nextDev.name];
      reached.set(nextDevId, nextPath);
      queue.push({ devId: nextDevId, path: nextPath });
    }
  }
  return reached;
}

function getAccessVlanForHost(
  hostId: string,
  devices: SandboxDevice[],
  links: SandboxLink[],
  evalRes: SandboxEvalResult
): { vlan: number; peerDeviceId: string } | null {
  const devMap = new Map(devices.map((d) => [d.id, d]));
  const link = links.find(
    (l) => l.cableType === 'copper' && (l.from.deviceId === hostId || l.to.deviceId === hostId)
  );
  if (!link) return null;
  const ev = evalRes.links[link.id];
  if (!ev || !ev.physicalUp) return null;

  const peerRef = link.from.deviceId === hostId ? link.to : link.from;
  const peerDev = devMap.get(peerRef.deviceId);
  if (!peerDev) return null;
  if (!isSwitchKind(peerDev.kind)) return { vlan: 1, peerDeviceId: peerDev.id };

  const iface = peerDev.interfaces[peerRef.port];
  if (!iface) return null;
  const vlan = iface.linkType === 'access' ? iface.defaultVlan : iface.defaultVlan || 1;
  if (!peerDev.vlans.includes(vlan)) return null;
  return { vlan, peerDeviceId: peerDev.id };
}

/**
 * Simulates real DHCP Discover -> Offer -> Request -> ACK for a PC client!
 * Supports `dhcp select global` (ip pool), `dhcp select interface`, and `dhcp select relay`.
 */
export function requestDhcpLease(
  clientPcId: string,
  devices: SandboxDevice[],
  links: SandboxLink[],
  evalRes: SandboxEvalResult
): { result: DhcpDiscoverResult; updatedDevices: SandboxDevice[] } {
  const devMap = new Map(devices.map((d) => [d.id, d]));
  const pc = devMap.get(clientPcId);
  if (!pc || pc.kind !== 'pc' || !pc.poweredOn) {
    return { result: { success: false, reason: 'PC is powered off or invalid.' }, updatedDevices: devices };
  }

  const access = getAccessVlanForHost(pc.id, devices, links, evalRes);
  if (!access) {
    return {
      result: { success: false, reason: `${pc.name} is not connected to an active switch/router port.` },
      updatedDevices: devices,
    };
  }

  const reached = findL2Reachability(pc.id, access.vlan, devices, links, evalRes);

  // Helper to allocate an IP from a pool or interface subnet on a given server device
  const allocateFromServer = (
    serverDev: SandboxDevice,
    gatewayIp: string,
    prefixLen: number,
    mask: string,
    mode: 'global' | 'interface',
    ifaceDns?: string[],
    ifaceExcluded?: { start: string; end: string }[]
  ): { ip: string; mask: string; prefixLen: number; gateway: string; dns?: string; poolName: string } | null => {
    if (!serverDev.dhcpEnabled) return null;

    let pool: DhcpPoolConfig | null = null;
    if (mode === 'global') {
      pool =
        Object.values(serverDev.dhcpPools || {}).find(
          (p) => p.network && p.prefixLen && sameSubnet(p.network, p.prefixLen, gatewayIp, prefixLen)
        ) ?? null;
      if (!pool || !pool.network || !pool.prefixLen) return null;
    }

    const netPrefix = pool?.prefixLen ?? prefixLen;
    const netMask = pool?.mask ?? mask;
    const netBaseInt = (ipToInt(pool?.network ?? gatewayIp) & prefixToMaskInt(netPrefix)) >>> 0;
    const hostBits = 32 - netPrefix;
    const maxHost = Math.min(254, (1 << Math.min(hostBits, 16)) - 2);
    const gw = pool?.gateway || gatewayIp;
    const dns = pool?.dnsList?.[0] || ifaceDns?.[0];
    const excluded = pool?.excludedRanges ?? ifaceExcluded ?? [];
    const poolName = pool?.name ?? `interface-${gatewayIp}`;

    // Check existing lease for this client MAC
    const existingLease = (serverDev.dhcpLeases || []).find(
      (l) => l.clientDeviceId === pc.id && sameSubnet(l.ip, netPrefix, gatewayIp, netPrefix)
    );
    if (existingLease) {
      return { ip: existingLease.ip, mask: netMask, prefixLen: netPrefix, gateway: gw, dns, poolName };
    }

    // Check static-bind
    if (pool?.staticBinds?.[pc.mac]) {
      return { ip: pool.staticBinds[pc.mac], mask: netMask, prefixLen: netPrefix, gateway: gw, dns, poolName };
    }

    // Collect already used IPs across network
    const usedIps = new Set<string>([gw, gatewayIp]);
    for (const d of devices) {
      if (d.pcConfig?.ip && d.id !== pc.id) usedIps.add(d.pcConfig.ip);
      for (const vf of Object.values(d.vlanifs || {})) usedIps.add(vf.ip);
      for (const inf of Object.values(d.interfaces || {})) if (inf.ip) usedIps.add(inf.ip);
    }
    for (const l of serverDev.dhcpLeases || []) usedIps.add(l.ip);

    const isExcluded = (ipInt: number) =>
      excluded.some((r) => ipInt >= ipToInt(r.start) && ipInt <= ipToInt(r.end));

    // Huawei DHCP allocates from highest available host IP downwards (or upward — let's allocate cleanly from .254/.253 down or .2 up; .2 up is super clear for learners!)
    for (let h = 1; h <= maxHost; h++) {
      const candidateInt = (netBaseInt + h) >>> 0;
      const candidateIp = intToIp(candidateInt);
      if (usedIps.has(candidateIp) || isExcluded(candidateInt)) continue;
      return { ip: candidateIp, mask: netMask, prefixLen: netPrefix, gateway: gw, dns, poolName };
    }
    return null;
  };

  // Search all L2-reachable switches/routers for a matching DHCP server or DHCP relay
  for (const devId of reached.keys()) {
    if (devId === pc.id) continue;
    const candidate = devMap.get(devId);
    if (!candidate || !candidate.poweredOn || !candidate.dhcpEnabled) continue;

    // 1. Check Vlanif matching access.vlan
    const vf = candidate.vlanifs?.[access.vlan];
    if (vf && !vf.shutdown && vf.dhcpSelect) {
      if (vf.dhcpSelect === 'relay' && vf.dhcpRelayServerIp) {
        const allL3 = collectL3Interfaces(devices);
        const srvIf = allL3.find((x) => x.ip === vf.dhcpRelayServerIp);
        const srvDev = srvIf ? devMap.get(srvIf.deviceId) : undefined;
        if (srvDev) {
          const alloc = allocateFromServer(srvDev, vf.ip, vf.prefixLen, vf.mask, 'global');
          if (alloc) {
            return commitDhcpLease(devices, pc, srvDev, srvIf!.ip, alloc);
          }
        }
      } else if (vf.dhcpSelect === 'global' || vf.dhcpSelect === 'interface') {
        const alloc = allocateFromServer(candidate, vf.ip, vf.prefixLen, vf.mask, vf.dhcpSelect, vf.dhcpDnsList);
        if (alloc) {
          return commitDhcpLease(devices, pc, candidate, vf.ip, alloc);
        }
      }
    }

    // 2. Check Router physical / sub-interface
    for (const inf of Object.values(candidate.interfaces || {})) {
      if (inf.shutdown || !inf.ip || !inf.prefixLen || !inf.mask || !inf.dhcpSelect) continue;
      const matchesVlan = inf.dot1qVid ? inf.dot1qVid === access.vlan : access.vlan === 1;
      if (!matchesVlan) continue;

      if (inf.dhcpSelect === 'relay' && inf.dhcpRelayServerIp) {
        const allL3 = collectL3Interfaces(devices);
        const srvIf = allL3.find((x) => x.ip === inf.dhcpRelayServerIp);
        const srvDev = srvIf ? devMap.get(srvIf.deviceId) : undefined;
        if (srvDev) {
          const alloc = allocateFromServer(srvDev, inf.ip, inf.prefixLen, inf.mask, 'global');
          if (alloc) return commitDhcpLease(devices, pc, srvDev, srvIf!.ip, alloc);
        }
      } else if (inf.dhcpSelect === 'global' || inf.dhcpSelect === 'interface') {
        const alloc = allocateFromServer(
          candidate,
          inf.ip,
          inf.prefixLen,
          inf.mask,
          inf.dhcpSelect,
          inf.dhcpDnsList,
          inf.dhcpExcludedRanges
        );
        if (alloc) return commitDhcpLease(devices, pc, candidate, inf.ip, alloc);
      }
    }
  }

  return {
    result: {
      success: false,
      reason: `No DHCP server replied on VLAN ${access.vlan}. Ensure a reachable Switch/Router has "dhcp enable", an interface IP on VLAN ${access.vlan}, "dhcp select global" (with "ip pool") or "dhcp select interface".`,
    },
    updatedDevices: devices,
  };
}

function commitDhcpLease(
  devices: SandboxDevice[],
  pc: SandboxDevice,
  serverDev: SandboxDevice,
  serverIp: string,
  alloc: { ip: string; mask: string; prefixLen: number; gateway: string; dns?: string; poolName: string }
): { result: DhcpDiscoverResult; updatedDevices: SandboxDevice[] } {
  const newLease: DhcpLease = {
    ip: alloc.ip,
    mac: pc.mac,
    clientDeviceId: pc.id,
    clientName: pc.name,
    poolName: alloc.poolName,
    leasedAt: Date.now(),
  };

  const updatedDevices = devices.map((d) => {
    if (d.id === pc.id) {
      return {
        ...d,
        pcConfig: {
          mode: 'dhcp' as const,
          ip: alloc.ip,
          mask: alloc.mask,
          prefixLen: alloc.prefixLen,
          gateway: alloc.gateway,
          dns: alloc.dns,
          dhcpServerIp: serverIp,
        },
      };
    }
    if (d.id === serverDev.id) {
      const filtered = (d.dhcpLeases || []).filter((l) => l.clientDeviceId !== pc.id);
      return { ...d, dhcpLeases: [...filtered, newLease] };
    }
    return d;
  });

  return {
    result: {
      success: true,
      assignedIp: alloc.ip,
      mask: alloc.mask,
      prefixLen: alloc.prefixLen,
      gateway: alloc.gateway,
      dns: alloc.dns,
      serverDeviceId: serverDev.id,
      serverName: serverDev.name,
      serverIp,
      poolName: alloc.poolName,
      reason: `DHCP ACK from ${serverDev.name} (${serverIp}) via pool "${alloc.poolName}".`,
    },
    updatedDevices,
  };
}

/**
 * Simulates ICMP Ping across arbitrary L2/L3 topologies (Static, OSPF, RIP, VRRP, Router-on-a-Stick, ACL).
 */
export function simulateSandboxPing(
  sourceDeviceId: string,
  targetIp: string,
  devices: SandboxDevice[],
  links: SandboxLink[],
  evalRes: SandboxEvalResult
): SandboxPingResult {
  const devMap = new Map(devices.map((d) => [d.id, d]));
  const src = devMap.get(sourceDeviceId);
  if (!src || !src.poweredOn) {
    return { success: false, targetIp, hops: [], reason: 'Source device is powered off.', ttl: 0, rttMs: [] };
  }

  if (src.kind === 'pc' && src.pcConfig?.ip === targetIp) {
    return { success: true, targetIp, hops: [src.name], reason: 'Local host interface responded.', ttl: 128, rttMs: [0.3, 0.3, 0.2, 0.3] };
  }

  const allL3 = collectL3Interfaces(devices);

  if (src.kind !== 'pc') {
    const localMatch = allL3.find((i) => i.deviceId === src.id && i.ip === targetIp);
    if (localMatch) {
      return { success: true, targetIp, hops: [src.name], reason: `Local interface ${localMatch.ifLabel} responded.`, ttl: 255, rttMs: [0.4, 0.4, 0.3, 0.4] };
    }
  }

  // Support simulated public Internet IP 8.8.8.8 when an Internet Cloud host (192.168.137.1) exists
  const internetCloud = devices.find((d) => d.kind === 'pc' && d.pcConfig?.ip === '192.168.137.1');
  const isPublicDnsPing = targetIp === '8.8.8.8' && Boolean(internetCloud);
  const effectiveTargetIp = isPublicDnsPing ? '192.168.137.1' : targetIp;

  const targetPc = devices.find((d) => d.kind === 'pc' && d.poweredOn && d.pcConfig?.ip === effectiveTargetIp);
  const targetL3 = allL3.find((i) => i.ip === effectiveTargetIp);

  if (!targetPc && !targetL3) {
    return { success: false, targetIp, hops: [src.name], reason: `No powered-on host or interface owns IP ${targetIp}.`, ttl: 0, rttMs: [] };
  }

  // Check NAT Easy IP requirement when a private LAN PC pings public 8.8.8.8
  if (isPublicDnsPing && src.kind === 'pc' && src.pcConfig?.ip && !src.pcConfig.ip.startsWith('192.168.137.')) {
    const edgeWithNat = devices.find(
      (d) =>
        d.kind === 'router' &&
        Object.values(d.interfaces).some((i) => i.natOutboundAcl && i.ip?.startsWith('192.168.137.'))
    );
    if (!edgeWithNat) {
      return {
        success: false,
        targetIp,
        hops: [src.name],
        reason: 'Public 8.8.8.8 requires NAT Easy IP ("nat outbound 2000") on EdgeR1 G0/0/1.',
        ttl: 0,
        rttMs: [],
      };
    }
  }

  // CASE A: Source is PC
  if (src.kind === 'pc') {
    if (!src.pcConfig?.ip) {
      return { success: false, targetIp, hops: [src.name], reason: `${src.name} has no IP address (configure Static IP or request DHCP).`, ttl: 0, rttMs: [] };
    }
    const srcAccess = getAccessVlanForHost(src.id, devices, links, evalRes);
    if (!srcAccess) {
      return { success: false, targetIp, hops: [src.name], reason: `${src.name} NIC is not connected to an active port.`, ttl: 0, rttMs: [] };
    }
    const l2Map = findL2Reachability(src.id, srcAccess.vlan, devices, links, evalRes);

    // Same subnet L2
    if (sameSubnet(src.pcConfig.ip, src.pcConfig.prefixLen, targetIp)) {
      if (targetPc && l2Map.has(targetPc.id)) {
        return { success: true, targetIp, hops: l2Map.get(targetPc.id)!, reason: `Direct L2 reachability on VLAN ${srcAccess.vlan}.`, ttl: 128, rttMs: [1.3, 1.1, 1.2, 1.2] };
      }
      if (targetL3 && l2Map.has(targetL3.deviceId) && (!targetL3.vlanId || targetL3.vlanId === srcAccess.vlan)) {
        return { success: true, targetIp, hops: l2Map.get(targetL3.deviceId)!, reason: `Reached ${targetL3.deviceName} (${targetL3.ifLabel}) on VLAN ${srcAccess.vlan}.`, ttl: 255, rttMs: [1.4, 1.2, 1.2, 1.3] };
      }
      return { success: false, targetIp, hops: [src.name], reason: `L2 path failed on VLAN ${srcAccess.vlan}: check Access/Trunk VLANs or STP blocking.`, ttl: 0, rttMs: [] };
    }

    // Different subnet -> Route via Gateway (supports VRRP virtual IP too!)
    const gwIp = src.pcConfig.gateway;
    if (!gwIp) {
      return { success: false, targetIp, hops: [src.name], reason: `Target ${targetIp} is in another subnet and no Default Gateway is configured.`, ttl: 0, rttMs: [] };
    }

    // Pick highest-priority reachable VRRP master if multiple devices share the VRRP virtual IP
    const gwCandidates = allL3
      .filter((i) => i.ip === gwIp)
      .sort((a, b) => (b.vrrpPriority ?? 100) - (a.vrrpPriority ?? 100));
    if (gwCandidates.length === 0) {
      return { success: false, targetIp, hops: [src.name], reason: `Gateway ${gwIp} is not configured on any active Switch/Router.`, ttl: 0, rttMs: [] };
    }

    const gwL3 = gwCandidates.find((c) => l2Map.has(c.deviceId) && (!c.vlanId || c.vlanId === srcAccess.vlan)) ?? gwCandidates[0];
    const pathToGw = l2Map.get(gwL3.deviceId);
    if (!pathToGw || (gwL3.vlanId && gwL3.vlanId !== srcAccess.vlan)) {
      return { success: false, targetIp, hops: [src.name], reason: `${src.name} cannot reach Gateway ${gwIp} (${gwL3.deviceName}) on VLAN ${srcAccess.vlan}.`, ttl: 0, rttMs: [] };
    }

    // Check inbound ACL on gateway interface
    const gwDev = devMap.get(gwL3.deviceId)!;
    if (gwL3.trafficFilterIn && !checkAclPermits(gwDev.acls?.[gwL3.trafficFilterIn], src.pcConfig.ip, targetIp)) {
      return { success: false, targetIp, hops: pathToGw, reason: `Packet dropped by ACL ${gwL3.trafficFilterIn} inbound on ${gwDev.name} ${gwL3.ifLabel}.`, ttl: 0, rttMs: [] };
    }

    const l3HopPath = findL3RoutePath(gwL3.deviceId, src.pcConfig.ip, effectiveTargetIp, devices, links, evalRes, allL3);
    if (l3HopPath.path) {
      const combined = [...pathToGw, ...l3HopPath.path.slice(1)];
      return {
        success: true,
        targetIp,
        hops: isPublicDnsPing ? [...combined, '8.8.8.8'] : combined,
        reason: isPublicDnsPing
          ? `Routed via ${gwL3.deviceName} ${l3HopPath.protoNote} + NAT Easy IP → Internet (8.8.8.8).`
          : `Routed via ${gwL3.deviceName} (${gwL3.ifLabel}) ${l3HopPath.protoNote}.`,
        ttl: Math.max(60, 128 - (combined.length - 2)),
        rttMs: isPublicDnsPing ? [48.2, 46.5, 47.1, 46.8] : [2.5, 2.2, 2.3, 2.1],
      };
    }
    return { success: false, targetIp, hops: pathToGw, reason: l3HopPath.failReason || `No L3 route from ${gwL3.deviceName} to ${targetIp}.`, ttl: 0, rttMs: [] };
  }

  // CASE B: Source is Switch / Router
  const srcIp = allL3.find((i) => i.deviceId === src.id)?.ip ?? '0.0.0.0';
  const l3Res = findL3RoutePath(src.id, srcIp, effectiveTargetIp, devices, links, evalRes, allL3);
  if (l3Res.path) {
    return {
      success: true,
      targetIp,
      hops: isPublicDnsPing ? [...l3Res.path, '8.8.8.8'] : l3Res.path,
      reason: `ICMP reply from ${targetIp} ${l3Res.protoNote}.`,
      ttl: Math.max(60, 255 - (l3Res.path.length - 1)),
      rttMs: [1.8, 1.5, 1.6, 1.5],
    };
  }
  return { success: false, targetIp, hops: [src.name], reason: l3Res.failReason || `No route from ${src.name} to ${targetIp}.`, ttl: 0, rttMs: [] };
}

function findL3RoutePath(
  startRouterId: string,
  srcIp: string,
  targetIp: string,
  devices: SandboxDevice[],
  links: SandboxLink[],
  evalRes: SandboxEvalResult,
  allL3: L3InterfaceInfo[]
): { path: string[] | null; protoNote: string; failReason?: string } {
  const devMap = new Map(devices.map((d) => [d.id, d]));
  const visited = new Set<string>();
  let currentId = startRouterId;
  const fullPath: string[] = [devMap.get(startRouterId)?.name ?? startRouterId];
  let protoNote = '(Direct)';

  for (let hop = 0; hop < 10; hop++) {
    if (visited.has(currentId)) return { path: null, protoNote, failReason: 'Routing loop detected.' };
    visited.add(currentId);
    const curDev = devMap.get(currentId);
    if (!curDev || !curDev.poweredOn) return { path: null, protoNote, failReason: 'Intermediate device powered off.' };

    const myIfaces = allL3.filter((i) => i.deviceId === currentId);

    // 1. Directly connected subnets (including LoopBack, Vlanif, Router-on-a-Stick sub-interfaces)
    for (const iface of myIfaces) {
      if (iface.ip === targetIp) return { path: fullPath, protoNote };
      if (iface.isLoopback) continue;
      if (sameSubnet(iface.ip, iface.prefixLen, targetIp)) {
        if (iface.trafficFilterOut && !checkAclPermits(curDev.acls?.[iface.trafficFilterOut], srcIp, targetIp)) {
          return { path: null, protoNote, failReason: `Dropped by ACL ${iface.trafficFilterOut} outbound on ${curDev.name} ${iface.ifLabel}.` };
        }
        const vlan = resolveInterfaceEffectiveVlan(iface, devMap, links);
        const l2 = findL2Reachability(currentId, vlan, devices, links, evalRes);

        const targetPc = devices.find((d) => d.kind === 'pc' && d.poweredOn && d.pcConfig?.ip === targetIp);
        if (targetPc && l2.has(targetPc.id)) {
          return { path: [...fullPath, ...l2.get(targetPc.id)!.slice(1)], protoNote };
        }
        const peerL3 = allL3.find((i) => i.ip === targetIp);
        if (peerL3 && l2.has(peerL3.deviceId)) {
          return { path: [...fullPath, ...l2.get(peerL3.deviceId)!.slice(1)], protoNote };
        }
      }
    }

    // 2. Combine Static + OSPF + RIP routes and pick Longest Prefix Match (then best preference: OSPF 10 < Static 60 < RIP 100)
    const candidates: { prefixLen: number; pref: number; nextHop: string; proto: string }[] = [];

    for (const r of curDev.staticRoutes || []) {
      if (r.prefixLen === 0 || sameSubnet(r.destination, r.prefixLen, targetIp)) {
        candidates.push({ prefixLen: r.prefixLen, pref: r.preference ?? 60, nextHop: r.nextHop, proto: 'Static' });
      }
    }
    for (const dr of evalRes.dynamicRoutesByDevice[currentId] || []) {
      if (dr.prefixLen === 0 || sameSubnet(dr.destination, dr.prefixLen, targetIp)) {
        candidates.push({ prefixLen: dr.prefixLen, pref: dr.proto === 'OSPF' ? 10 : 100, nextHop: dr.nextHop, proto: dr.proto });
      }
    }

    if (candidates.length === 0) {
      return { path: null, protoNote, failReason: `${curDev.name} has no route to ${targetIp} in its routing table.` };
    }

    candidates.sort((a, b) => (b.prefixLen !== a.prefixLen ? b.prefixLen - a.prefixLen : a.pref - b.pref));
    const best = candidates[0];
    protoNote = `(${best.proto})`;

    const nextHopIf = allL3.find((i) => i.ip === best.nextHop);
    if (!nextHopIf) {
      return { path: null, protoNote, failReason: `Next-hop ${best.nextHop} is unreachable from ${curDev.name}.` };
    }

    const matchingLocal = myIfaces.find((i) => !i.isLoopback && sameSubnet(i.ip, i.prefixLen, best.nextHop));
    if (!matchingLocal) {
      return { path: null, protoNote, failReason: `${curDev.name} has no connected interface in subnet of next-hop ${best.nextHop}.` };
    }

    const l2ToNext = findL2Reachability(currentId, resolveInterfaceEffectiveVlan(matchingLocal, devMap, links), devices, links, evalRes);
    const seg = l2ToNext.get(nextHopIf.deviceId);
    if (!seg) {
      return { path: null, protoNote, failReason: `No L2 path from ${curDev.name} to next-hop ${best.nextHop}.` };
    }

    fullPath.push(...seg.slice(1));
    currentId = nextHopIf.deviceId;
  }

  return { path: null, protoNote, failReason: 'TTL expired in transit.' };
}
