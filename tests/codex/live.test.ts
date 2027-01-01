import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCodexHost } from "../../scripts/dev/codex-host";
import { runTurn } from "../../src/codex/client";

describe.skipIf(process.env.BOOKLOOM_LIVE !== "1")("Codex CLI", () => {
  const host = createCodexHost();
  let model: string;

  beforeAll(async () => {
    const connection = await host.connect(null);
    const selected = connection.models.find((row) => row.isDefault);
    if (!selected) throw new Error("Missing default model");
    model = selected.id;
  }, 90_000);
  afterAll(() => host.close());

  it("returns a secret obtained from a tool with text and PNG content", async () => {
    const secret = String(randomInt(10000000, 100000000));
    let called = false;
    const reply = await runTurn(
      {
        model,
        effort: "low",
        minutes: 2,
        instructions:
          "Use lookup once. In code mode print the returned text with text(await tools.lookup({})). Read the secret number from the tool response and report it as a string.",
        schema: {
          type: "object",
          properties: { number: { type: "string" } },
          required: ["number"],
          additionalProperties: false,
        },
        input: [
          {
            type: "text",
            text: "Call lookup now and report the secret number.",
          },
        ],
        tools: [
          {
            name: "lookup",
            description: "Returns a secret number and a small PNG.",
            parameters: {
              type: "object",
              properties: {},
              additionalProperties: false,
            },
            run() {
              called = true;
              return {
                text: "The secret number is " + secret,
                images: [
                  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
                ],
              };
            },
          },
        ],
      },
      host,
    );
    expect(called).toBe(true);
    expect(JSON.parse(reply.text).number === secret).toBe(true);
  }, 140_000);

  it("receives a generated picture", async () => {
    const images: Uint8Array[] = [];
    const reply = await runTurn(
      {
        model,
        effort: "low",
        minutes: 5,
        images: true,
        instructions:
          "Use the image generation tool exactly once. After generation reply Done.",
        input: [
          {
            type: "text",
            text: "Generate one small simple picture of a plain red circle on white. Use the smallest available size.",
          },
        ],
        onImage: (image) => images.push(image),
      },
      host,
    );
    expect(images).toHaveLength(1);
    expect(images[0].length).toBeGreaterThan(100);
    expect([0x89, 0xff]).toContain(images[0][0]);
    expect(reply.images[0]).toBe(images[0]);
  }, 330_000);
});
