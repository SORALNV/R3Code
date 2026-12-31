import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
} from "~/providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const now = Date.parse("2026-01-01T00:00:00.000Z");

function claude(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

it.each([
  ["default account resets first", "2026-01-03T00:00:00.000Z", "2026-01-07T00:00:00.000Z"],
  ["second account resets first", "2026-01-07T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
])("popover badges match the model picker when the %s", async (_, defaultReset, secondReset) => {
  const providers = [
    claude("claudeAgent", 88, defaultReset),
    claude("claudeAgent_2", 0, secondReset),
  ];
  const entries = deriveProviderInstanceEntries(providers);
  const [defaultBadge, secondBadge] = entries.map((entry) =>
    resolveProviderInstanceInitials(entry, entries),
  );
  expect(defaultBadge).not.toBe(secondBadge);

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );

  const popoverBadge = async (segment: RegExp, left: string) => {
    await screen.getByRole("button", { name: segment }).first().hover();
    // The outgoing segment's panel stays mounted while the shared popover moves.
    const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
    await expect.poll(() => panel()?.textContent).toContain(left);
    return panel()?.querySelector("[aria-hidden]:not(svg)")?.textContent;
  };
  expect({
    default: await popoverBadge(/12% left/, "12%"),
    second: await popoverBadge(/100% left/, "100%"),
  }).toEqual({ default: defaultBadge, second: secondBadge });
});

it("renders HTTP quota sources as limit bars and keeps their popover details", async () => {
  const source = (id: string, label: string, account: string, windows: unknown[]) => ({
    id,
    kind: "http" as const,
    label,
    checkedAt: "2026-01-01T00:00:00.000Z",
    accounts: [],
    quotaAccounts: [{ id: account, label: "Pro", windows }],
  });
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              {
                entry: { target: { label: "Mac Studio" } },
                serverConfig: {
                  providers: [],
                  usageLimitSources: [
                    source("r3code-fireworks-nexus", "Fireworks Nexus", "fireworks-nexus", [
                      {
                        id: "nexus-session",
                        kind: "session",
                        label: "5-hour",
                        usedPercent: 22,
                        resetsAt: "2026-01-01T05:00:00.000Z",
                      },
                      {
                        id: "nexus-monthly",
                        kind: "monthly",
                        label: "Monthly",
                        usedPercent: 5,
                        resetsAt: "2026-01-07T00:00:00.000Z",
                      },
                    ]),
                    source("r3code-mistral-vibe", "Mistral Vibe", "mistral-vibe", [
                      {
                        id: "vibe-monthly",
                        kind: "monthly",
                        label: "Monthly",
                        usedPercent: 100,
                        resetsAt: "2026-01-01T00:00:00.000Z",
                      },
                    ]),
                  ],
                } as never,
              },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );

  await expect.element(screen.getByRole("heading", { name: "Fireworks Nexus" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Mistral Vibe" })).toBeVisible();
  await expect.element(screen.getByText("5-hour")).toBeVisible();
  await expect.element(screen.getByText("Monthly").first()).toBeVisible();
  const session = screen.getByRole("button", { name: /78% left/ });
  await expect.element(session).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /95% left/ })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /0% left/ })).toBeVisible();

  await userEvent.hover(session);
  const panel = () => page.getByRole("dialog").query();
  await expect.poll(() => panel()?.textContent).toContain("Fireworks Nexus");
  expect(panel()?.textContent).toContain("Pro");
  expect(panel()?.textContent).toContain("Resets");
});
