import type { EnvironmentConnectionPresentation } from "@t3tools/client-runtime/connection";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ConnectionRouteBadgeView } from "./ConnectionBadge";
import type { ConnectionBadgeDetailsInput } from "./connectionBadgeDetails";
import type { ConnectionRouteSummary } from "./connectionRouteSummary";

const connected: EnvironmentConnectionPresentation = {
  phase: "connected",
  error: null,
  traceId: null,
};

function badge(
  summary: ConnectionRouteSummary,
  connection = connected,
  details?: ConnectionBadgeDetailsInput,
) {
  return <ConnectionRouteBadgeView summary={summary} connection={connection} details={details} />;
}

it("shows an insecure remote route and opens an accessible warning popover", async () => {
  await using screen = await render(
    badge({ kind: "lan", host: "192.168.1.10", insecureRemote: true }),
  );

  const trigger = screen.getByRole("button", {
    name: "Connection details: LAN, Connected, insecure remote connection",
  });
  await expect.element(trigger).toBeVisible();
  expect(trigger.element().textContent).toBe("LAN");
  await userEvent.click(trigger);

  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  const dialogText = dialog.element().textContent ?? "";
  expect(dialogText).toContain("Connection");
  expect(dialogText).toContain("State");
  expect(dialogText).toContain("Connected");
  expect(dialogText).toContain("Route");
  expect(dialogText).toContain("LAN");
  expect(dialogText).toContain("Host");
  expect(dialogText).toContain("192.168.1.10");
  expect(dialogText).toContain("This remote connection uses plain HTTP and is not encrypted.");
  await expect.element(page.getByRole("note")).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(trigger).toHaveFocus();
});

it("shows the connection state and hostname for a secure tailnet route", async () => {
  await using screen = await render(
    badge(
      { kind: "tailnet-hostname", host: "studio.tail1234.ts.net", insecureRemote: false },
      { phase: "reconnecting", error: null, traceId: null },
    ),
  );

  const trigger = screen.getByRole("button", {
    name: "Connection details: Tailnet hostname, Reconnecting...",
  });
  await expect.element(trigger).toBeVisible();
  expect(trigger.element().textContent).toBe("Tailnet hostname");
  await userEvent.click(trigger);

  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  const dialogText = dialog.element().textContent ?? "";
  expect(dialogText).toContain("Reconnecting...");
  expect(dialogText).toContain("Tailnet hostname");
  expect(dialogText).toContain("studio.tail1234.ts.net");
  expect(dialogText).not.toContain("not encrypted");
});

it("shows T3 Connect without a host or an encryption warning", async () => {
  await using screen = await render(
    badge({ kind: "t3-connect", host: null, insecureRemote: false }),
  );

  const trigger = screen.getByRole("button", {
    name: "Connection details: T3 Connect, Connected",
  });
  expect(trigger.element().textContent).toBe("T3 Connect");
  await userEvent.click(trigger);

  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  const dialogText = dialog.element().textContent ?? "";
  expect(dialogText).toContain("T3 Connect");
  expect(dialogText).toContain("Connected");
  expect(dialogText).not.toContain("Host");
  expect(dialogText).not.toContain("not encrypted");
});

it("shows disconnected state and version, compatibility, latency and last sync evidence", async () => {
  await using screen = await render(
    badge(
      { kind: "lan", host: "192.168.1.10", insecureRemote: false },
      { phase: "offline", error: null, traceId: null },
      {
        serverVersion: "0.1.16",
        compatibility: "compatible",
        latencyMs: 42.4,
        lastSyncAt: "2026-01-02T03:04:05.000Z",
      },
    ),
  );

  const trigger = screen.getByRole("button", {
    name: "Connection details: LAN, Disconnected",
  });
  await userEvent.click(trigger);

  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  const dialogText = dialog.element().textContent ?? "";
  expect(dialogText).toContain("Disconnected");
  expect(dialogText).toContain("Version");
  expect(dialogText).toContain("0.1.16");
  expect(dialogText).toContain("Compatibility");
  expect(dialogText).toContain("Compatible");
  expect(dialogText).toContain("Latency");
  expect(dialogText).toContain("42 ms");
  expect(dialogText).toContain("Last sync");
});

it("omits latency and last sync when no evidence exists", async () => {
  await using screen = await render(
    badge({ kind: "t3-connect", host: null, insecureRemote: false }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Connection details: T3 Connect, Connected" }),
  );

  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  const dialogText = dialog.element().textContent ?? "";
  expect(dialogText).toContain("Compatibility");
  expect(dialogText).toContain("Unknown");
  expect(dialogText).not.toContain("Latency");
  expect(dialogText).not.toContain("Last sync");
});
