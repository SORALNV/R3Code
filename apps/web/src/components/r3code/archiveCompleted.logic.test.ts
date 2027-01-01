import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { archiveAll, archiveFailureMessage, archiveQuestion } from "./archiveCompleted.logic";

describe("archiveAll", () => {
  it("archives each thread, in order", async () => {
    const seen: string[] = [];
    const failures = await archiveAll(["a", "b", "c"], async (thread) => {
      seen.push(thread);
      return true;
    });
    expect(seen).toEqual(["a", "b", "c"]);
    expect(failures).toBe(0);
  });

  it("continues after a refusal or an error and counts them", async () => {
    const seen: string[] = [];
    const failures = await archiveAll(["a", "b", "c"], async (thread) => {
      seen.push(thread);
      if (thread === "a") return false;
      if (thread === "b") throw new Error("cut");
      return true;
    });
    expect(seen).toEqual(["a", "b", "c"]);
    expect(failures).toBe(2);
  });
});

it("pluralizes the messages", () => {
  expect(archiveQuestion(1, mSource)).toContain("the settled thread?");
  expect(archiveQuestion(4, mSource)).toContain("4 settled threads?");
  expect(archiveFailureMessage(1, mSource)).toBe("1 thread could not be archived");
  expect(archiveFailureMessage(2, mSource)).toBe("2 threads could not be archived");
});
