import { expect, it, vi } from "vite-plus/test";
import dashboard from "../../../studio/index.html?raw";
import css from "../../../studio/style.css?raw";
import script from "../../../studio/app.js?raw";

it("hides Studio search until authorized and clears it when access is reduced", async () => {
  const frame = document.createElement("iframe");
  const loaded = new Promise<void>((resolve) =>
    frame.addEventListener("load", () => resolve(), { once: true }),
  );
  frame.srcdoc = dashboard
    .replace('<link rel="stylesheet" href="/style.css" />', () => "<style>" + css + "</style>")
    .replace('<script defer src="/app.js"></script>', "");
  document.body.append(frame);
  try {
    await loaded;
    const doc = frame.contentDocument!;
    const form = doc.querySelector("form")!;
    expect(form.getClientRects().length).toBe(0);
    let role = "search";
    frame.contentWindow!.fetch = async (url) => {
      if (url === "/security")
        return Response.json({ role, device: "local", recent: [[100, "/context", 200]] });
      return new Response(null, { status: 403 });
    };
    const entry = doc.createElement("script");
    entry.textContent = script;
    doc.body.append(entry);
    await vi.waitFor(() => expect(form.getClientRects().length).toBe(1));
    expect(doc.getElementById("recent")?.textContent).toContain("/context");
    const results = doc.getElementById("results")!;
    results.textContent = "previous result";
    role = "stats";
    doc.getElementById("audit")!.click();
    await vi.waitFor(() => expect(form.getClientRects().length).toBe(0));
    expect(results.textContent).not.toContain("previous result");
  } finally {
    frame.remove();
  }
});
