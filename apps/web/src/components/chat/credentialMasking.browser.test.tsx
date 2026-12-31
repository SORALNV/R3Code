import { expect, it } from "vite-plus/test";
import "~/index.css";
import { render } from "../../../test/render";
import { FileReadResult } from "./FileReadResult";
import { FileSearchResults } from "./FileSearchResults";
import { ShellCommandBlock } from "./ShellCommandBlock";

it("masks credentials in command, file read and search result displays", async () => {
  const secret = "sk-abcdefghijklmnopqrstu";
  await using screen = await render(
    <div>
      <ShellCommandBlock
        command={'curl -H "Authorization: Bearer abcdefghijklmnop123" https://api.example'}
      >
        <span>ok</span>
      </ShellCommandBlock>
      <FileReadResult
        excerpt={{
          path: ".env",
          startLine: 1,
          lines: [`OPENAI_API_KEY=${secret}`, "PATH=/usr/bin"],
        }}
        workspaceRoot={undefined}
      />
      <FileSearchResults
        pattern="API_KEY"
        results={[{ fileName: "config.ts", line: 1, column: 1, preview: `apiKey: "${secret}"` }]}
        workspaceRoot={undefined}
      />
    </div>,
    { router: false },
  );

  expect(screen.container.textContent).not.toContain(secret);
  expect(screen.container.textContent).not.toContain("abcdefghijklmnop123");
  expect(screen.container.textContent).toContain("[redacted]");
  expect(screen.container.textContent).toContain("PATH=/usr/bin");
});
