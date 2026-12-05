package main

import (
	"context"
	"net"
	"net/netip"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"
)

// A UDP flow that already reached a process listener keeps its non-NAT
// conntrack entry even after DNAT is installed. Each packet can renew that
// entry, so a client using the same source port can time out indefinitely.
func kernelForwardHandoffNeedsUDPReset(a action, old *localActionRuntimeSnapshot) bool {
	if old == nil || !old.valid || old.tunnel || old.tunnelID > 0 || a.RuleID <= 0 || a.TunnelID > 0 ||
		a.StatusType == "tunnel" || !validActionPort(a.SourcePort) ||
		a.SourcePortEnd > a.SourcePort || !slices.Contains(runtimeProtocols(a.Protocol), "udp") {
		return false
	}
	oldType := strings.TrimSpace(old.forwardType)
	if oldType == "" || (old.hasProtocol && !slices.Contains(runtimeProtocols(old.protocol), "udp")) {
		return false
	}
	return isKernelForwardType(oldType) != isKernelForwardType(a.ForwardType)
}

func kernelForwardUDPConntrackArgs(addr netip.Addr, port int) []string {
	family := "ipv6"
	if addr.Is4() {
		family = "ipv4"
	}
	return []string{"-D", "-f", family, "-p", "udp", "--orig-dst", addr.String(), "--orig-port-dst", strconv.Itoa(port)}
}

func resetKernelForwardUDPConntrack(port int) {
	binary, err := exec.LookPath("conntrack")
	if err != nil {
		logf("UDP forward handoff: conntrack unavailable for port=%d", port)
		return
	}
	addresses, err := net.InterfaceAddrs()
	if err != nil {
		logf("UDP forward handoff: read local addresses for port=%d: %v", port, err)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	for _, address := range addresses {
		if ctx.Err() != nil {
			logf("UDP forward handoff: conntrack cleanup deadline exceeded for port=%d", port)
			break
		}
		prefix, err := netip.ParsePrefix(address.String())
		if err != nil {
			continue
		}
		ip := prefix.Addr().Unmap()
		// An unrelated transit or outbound flow can use the same destination
		// port. Delete only entries originally addressed to this host.
		out, err := exec.CommandContext(ctx, binary, kernelForwardUDPConntrackArgs(ip, port)...).CombinedOutput()
		if err != nil && !strings.Contains(string(out), "0 flow entries") {
			logf("UDP forward handoff: conntrack cleanup failed addr=%s port=%d: %v", ip, port, err)
		}
	}
}
