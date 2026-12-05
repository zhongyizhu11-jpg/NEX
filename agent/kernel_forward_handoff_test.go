package main

import (
	"net/netip"
	"slices"
	"testing"
)

func TestKernelForwardHandoffResetsOnlyUDPOnBackendBoundary(t *testing.T) {
	old := &localActionRuntimeSnapshot{valid: true, ruleID: 1, forwardType: "gost", protocol: "both", hasProtocol: true}
	a := action{RuleID: 1, SourcePort: 16492, Protocol: "both", ForwardType: "nftables"}
	if !kernelForwardHandoffNeedsUDPReset(a, old) {
		t.Fatal("GOST to nftables must reset the old local UDP flow")
	}
	old.forwardType, a.ForwardType = "iptables", "realm"
	if !kernelForwardHandoffNeedsUDPReset(a, old) {
		t.Fatal("iptables to Realm must reset the old NAT flow")
	}
	a.ForwardType = "nftables"
	if kernelForwardHandoffNeedsUDPReset(a, old) {
		t.Fatal("a kernel-to-kernel rebuild with the same target retains live flows")
	}
	a.ForwardType, a.Protocol = "gost", "tcp"
	if kernelForwardHandoffNeedsUDPReset(a, old) {
		t.Fatal("TCP-only handoff must leave UDP flows untouched")
	}
	a.Protocol, old.protocol = "udp", "tcp"
	if kernelForwardHandoffNeedsUDPReset(a, old) {
		t.Fatal("the previous owner must cover UDP")
	}
}

func TestUDPConntrackCleanupIsScopedToAddressAndPort(t *testing.T) {
	for _, tc := range []struct{ ip, family string }{{"192.0.2.10", "ipv4"}, {"2001:db8::10", "ipv6"}} {
		args := kernelForwardUDPConntrackArgs(netip.MustParseAddr(tc.ip), 16492)
		want := []string{"-D", "-f", tc.family, "-p", "udp", "--orig-dst", tc.ip, "--orig-port-dst", "16492"}
		if !slices.Equal(args, want) {
			t.Fatalf("got %v, want %v", args, want)
		}
	}
}
