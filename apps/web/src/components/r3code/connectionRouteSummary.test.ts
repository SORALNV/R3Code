import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
  SshConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import { activeConnectionRoute, summarizeConnectionRoute } from "./connectionRouteSummary";

const environmentId = EnvironmentId.make("environment-1");
const bearer = new BearerConnectionTarget({
  environmentId,
  label: "Mac Studio",
  connectionId: "route-1",
});
const primary = new PrimaryConnectionTarget({
  environmentId,
  label: "Mac Studio",
  httpBaseUrl: "http://127.0.0.1:3773",
  wsBaseUrl: "ws://127.0.0.1:3773",
});
const relay = new RelayConnectionTarget({ environmentId, label: "Mac Studio" });
const ssh = new SshConnectionTarget({
  environmentId,
  label: "Mac Studio",
  connectionId: "ssh-1",
});

it("identifies a T3 Connect relay without exposing a host", () => {
  expect(
    summarizeConnectionRoute({
      target: relay,
      httpBaseUrl: "https://relay.example.test/secret?token=abc",
    }),
  ).toEqual({ kind: "t3-connect", host: null, insecureRemote: false });
});

it("identifies direct TLS and keeps only the hostname", () => {
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "https://user:password@studio.example.test:8443/private?token=secret#frag",
    }),
  ).toEqual({ kind: "direct-tls", host: "studio.example.test", insecureRemote: false });
});

it("flags a plain HTTP public route as unencrypted and insecure", () => {
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "http://studio.example.test:3773/?pairing=secret",
    }),
  ).toEqual({ kind: "unencrypted", host: "studio.example.test", insecureRemote: true });
});

it("recognizes tailnet hostnames and Tailscale-marked addresses", () => {
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "https://studio.tail1234.ts.net/",
    }),
  ).toEqual({ kind: "tailnet-hostname", host: "studio.tail1234.ts.net", insecureRemote: false });
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "http://studio.tail1234.ts.net/",
    }),
  ).toEqual({ kind: "tailnet-hostname", host: "studio.tail1234.ts.net", insecureRemote: true });
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "https://100.101.102.103:3773/",
      tailscaleNetwork: true,
    }),
  ).toEqual({ kind: "tailnet-hostname", host: "100.101.102.103", insecureRemote: false });
});

it("recognizes loopback routes as local without a remote warning", () => {
  for (const httpBaseUrl of [
    "http://localhost:3773",
    "http://127.0.0.1:3773",
    "http://[::1]:3773",
    "https://127.0.0.1:3773",
  ]) {
    expect(summarizeConnectionRoute({ target: primary, httpBaseUrl })).toMatchObject({
      kind: "local",
      insecureRemote: false,
    });
  }
});

it("recognizes LAN routes and warns only for plain HTTP", () => {
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "http://192.168.1.20:3773/",
    }),
  ).toEqual({ kind: "lan", host: "192.168.1.20", insecureRemote: true });
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "https://studio.lan:3773/",
    }),
  ).toEqual({ kind: "lan", host: "studio.lan", insecureRemote: false });
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "http://mac-studio:3773/",
    }),
  ).toEqual({ kind: "lan", host: "mac-studio", insecureRemote: true });
});

it("does not guess at shared address space or SSH tunnels", () => {
  expect(
    summarizeConnectionRoute({
      target: bearer,
      httpBaseUrl: "http://100.101.102.103:3773/",
    }),
  ).toEqual({ kind: "unknown", host: "100.101.102.103", insecureRemote: true });
  expect(
    summarizeConnectionRoute({
      target: ssh,
      httpBaseUrl: "http://127.0.0.1:50000/",
    }),
  ).toEqual({ kind: "unknown", host: null, insecureRemote: false });
});

it("returns unknown for a missing or invalid route URL", () => {
  expect(summarizeConnectionRoute({ target: null, httpBaseUrl: null })).toEqual({
    kind: "unknown",
    host: null,
    insecureRemote: false,
  });
  expect(summarizeConnectionRoute({ target: bearer, httpBaseUrl: "not a url" })).toEqual({
    kind: "unknown",
    host: null,
    insecureRemote: false,
  });
  expect(
    summarizeConnectionRoute({ target: bearer, httpBaseUrl: "ftp://studio.example.test/" }),
  ).toEqual({ kind: "unknown", host: null, insecureRemote: false });
});

function bearerRoute(id: string, httpBaseUrl: string, network?: "tailscale"): ConnectionRoute {
  return {
    target: new BearerConnectionTarget({
      environmentId,
      label: "Mac Studio",
      connectionId: id,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: id,
        environmentId,
        label: "Mac Studio",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
        ...(network ? { network } : {}),
      }),
    ),
  };
}

it("uses the live prepared route over the saved route", () => {
  const saved = bearerRoute("saved", "http://192.168.1.10:3773/");
  const entry: ConnectionCatalogEntry = {
    target: saved.target,
    profile: saved.profile,
    enabled: true,
  };
  const live = bearerRoute("live", "https://studio.tail1234.ts.net/");
  const selected = activeConnectionRoute({
    entry,
    prepared: { target: live.target, httpBaseUrl: "https://studio.tail1234.ts.net/" },
  });
  expect(summarizeConnectionRoute(selected)).toEqual({
    kind: "tailnet-hostname",
    host: "studio.tail1234.ts.net",
    insecureRemote: false,
  });
});

it("falls back to the saved route and carries its Tailscale marker", () => {
  const saved = bearerRoute("saved", "http://100.101.102.103:3773/", "tailscale");
  const entry: ConnectionCatalogEntry = {
    target: saved.target,
    profile: saved.profile,
    enabled: true,
  };
  const selected = activeConnectionRoute({ entry, prepared: null });
  expect(selected.tailscaleNetwork).toBe(true);
  expect(summarizeConnectionRoute(selected)).toEqual({
    kind: "tailnet-hostname",
    host: "100.101.102.103",
    insecureRemote: true,
  });
});

it("uses a live route even when it is not in the saved route list", () => {
  const saved = bearerRoute("saved", "http://192.168.1.10:3773/");
  const entry: ConnectionCatalogEntry = {
    target: saved.target,
    profile: saved.profile,
    enabled: true,
  };
  const live = bearerRoute("live", "https://studio.example.test/");
  const selected = activeConnectionRoute({
    entry,
    prepared: { target: live.target, httpBaseUrl: "https://studio.example.test/" },
  });
  expect(selected.tailscaleNetwork).toBe(false);
  expect(summarizeConnectionRoute(selected)).toEqual({
    kind: "direct-tls",
    host: "studio.example.test",
    insecureRemote: false,
  });
});
