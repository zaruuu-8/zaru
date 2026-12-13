import { afterEach, describe, expect, it, vi } from "vitest";
import { buildResponsesInput, OPENAI_TRANSCRIPTION_MODEL, OpenAIProvider } from "../src";

afterEach(() => vi.unstubAllGlobals());

describe("OpenAI audio transcription", () => {
  it("uses output_text for assistant history in the Responses API", () => {
    const input = buildResponsesInput({
      conversationId: "c1",
      input: "new question",
      taskClass: "normalConversation",
      history: [
        { role: "user", content: "hello" },
        { role: "assistant", content: "hi" }
      ]
    });
    expect(input[1]?.content[0]?.type).toBe("input_text");
    expect(input[2]?.content[0]?.type).toBe("output_text");
  });

  it("sends a short multipart recording to the cost-controlled model", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: "Открой заметки" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAIProvider({ apiKey: "test-key" });
    const text = await provider.transcribeAudio({
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: "audio/webm"
    });

    expect(text).toBe("Открой заметки");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(request.method).toBe("POST");
    expect(request.body).toBeInstanceOf(FormData);
    expect((request.body as FormData).get("model")).toBe(OPENAI_TRANSCRIPTION_MODEL);
  });

  it("maps quota failures to a rate-limited error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "billing quota exceeded" } }), {
          status: 429,
          headers: { "Content-Type": "application/json" }
        })
      )
    );
    const provider = new OpenAIProvider({ apiKey: "test-key" });

    await expect(
      provider.transcribeAudio({ bytes: new Uint8Array([1]), mimeType: "audio/webm" })
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("sends an explicitly supplied screen preview as a low-detail image", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ output_text: "The Calculator window is visible." }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAIProvider({ apiKey: "test-key" });

    const text = await provider.analyzeImage({
      imageDataUrl: "data:image/png;base64,AQID",
      question: "What is visible?"
    });

    expect(text).toBe("The Calculator window is visible.");
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(String(request.body)) as {
      input: Array<{ content: Array<Record<string, string>> }>;
    };
    expect(payload.input[0]?.content).toContainEqual({
      type: "input_image",
      image_url: "data:image/png;base64,AQID",
      detail: "low"
    });
  });
});
