import { expect, it } from "vite-plus/test";
import { requestSession } from "./session";

const relayUrl = "https://relay.example.test";

it("binds lazy token renewals to the restored account", async () => {
  const requests: string[] = [];
  const session = await requestSession(
    {
      relayUrl,
      async connect(request) {
        requests.push(request);
        return request === "restore" ? "user_A" : String(requests.length);
      },
    },
    "restore",
  );
  expect(requests).toEqual(["restore"]);
  if (session.status !== "active") throw new Error("expected an active account");
  expect(session.account).toBe("user_A");
  expect(await session.readToken()).toBe("2");
  expect(await session.readToken()).toBe("3");
  expect(requests).toEqual(["restore", "token:user_A", "token:user_A"]);
});

it("distinguishes a cancelled native prompt from a signed-out session", async () => {
  const client = { relayUrl, connect: async () => "" };
  expect((await requestSession(client, "login")).status).toBe("cancelled");
  expect((await requestSession(client, "logout")).status).toBe("signed-out");
  expect((await requestSession(client, "restore")).status).toBe("signed-out");
});

it("never signals route removal after a transient restore failure", async () => {
  const offline = async () => {
    throw new Error("offline");
  };
  await expect(requestSession({ relayUrl, connect: offline }, "restore")).rejects.toThrow(
    "offline",
  );
});
