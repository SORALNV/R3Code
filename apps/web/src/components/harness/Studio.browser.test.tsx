import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { render } from "../../../test/render";
import { Studio } from "./Studio";

it("keeps per-environment Studio settings, restores auto and disables the URL", async () => {
  const origin = "https://studio-a.example.ts.net:8454";
  localStorage.setItem("r3code.studio.origins", JSON.stringify({ "env-a": origin }));
  try {
    const thread = {
      environmentId: EnvironmentId.make("env-a"),
      threadId: "thread-1",
    } as ScopedThreadRef;
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <Studio thread={thread} />
      </RegistryContext.Provider>,
      { router: false },
    );

    const input = page.getByRole("textbox", { name: "R3Code Studio" });
    await expect.element(input).toHaveValue(origin);

    await page.getByRole("button", { name: "Auto" }).click();
    await expect.element(screen.getByText("Unavailable for this host")).toBeVisible();
    expect(JSON.parse(localStorage.getItem("r3code.studio.origins")!)).toEqual({ "env-a": "auto" });

    await page.getByRole("button", { name: "Disable" }).click();
    await expect.element(screen.getByText("Off")).toBeVisible();
    expect(JSON.parse(localStorage.getItem("r3code.studio.origins")!)).toEqual({ "env-a": "" });

    await userEvent.fill(input, "http://studio.example.com:8454");
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Use an HTTPS .ts.net address on port 8454.");
  } finally {
    localStorage.removeItem("r3code.studio.origin");
    localStorage.removeItem("r3code.studio.origins");
  }
});
