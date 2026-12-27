import { describe, expect, it } from "vitest";
import {
  AssistantTextReader,
  getAssistantMessageCount,
  getCapabilities,
  isChatGPTLoggedIn,
  parseConversationId,
  selectModel,
  selectReasoningEffort,
  streamAssistantText,
  submitPrompt,
  cancelGeneration,
  uploadImages,
  waitForGeneratedImage,
  type ImagePayload
} from "../src/extension/lib/chatgpt-adapter";

function createPage(markup: string): void {
  document.body.innerHTML = markup;
}

describe("ChatGPT adapter", (): void => {
  it("detects a logged-out ChatGPT page", (): void => {
    createPage('<button data-testid="login-button">Log in</button>');
    expect(isChatGPTLoggedIn(document)).toBe(false);
    createPage('<div id="prompt-textarea" contenteditable="true"></div>');
    expect(isChatGPTLoggedIn(document)).toBe(true);
  });

  it("reads a conversation id from a ChatGPT URL", (): void => {
    expect(parseConversationId("https://chatgpt.com/c/conv-123")) .toBe("conv-123");
    expect(parseConversationId("https://chatgpt.com/c/WEB%3Atemporary-id")) .toBeUndefined();
    expect(parseConversationId("https://chatgpt.com/")) .toBeUndefined();
  });

  it("emits only assistant text appended to the previous DOM text", (): void => {
    const node: HTMLElement = document.createElement("div");
    const reader: AssistantTextReader = new AssistantTextReader(node);
    node.textContent = "Hel";
    expect(reader.readDelta()).toBe("Hel");
    node.textContent = "Hello";
    expect(reader.readDelta()).toBe("lo");
    node.textContent = "He";
    expect(reader.readDelta()).toBe("");
    node.textContent = "Hello!";
    expect(reader.readDelta()).toBe("!");
  });

  it("uploads image files in request order", async (): Promise<void> => {
    createPage('<input data-testid="upload-photos-input" type="file" multiple />');
    const first: ImagePayload = { bytes: new Uint8Array([1, 2]), mediaType: "image/png", name: "first.png" };
    const second: ImagePayload = { bytes: new Uint8Array([3, 4]), mediaType: "image/jpeg", name: "second.jpg" };
    const input: HTMLInputElement = document.querySelector("[data-testid=upload-photos-input]") as HTMLInputElement;
    await uploadImages(document, [first, second]);
    expect(input.files).toHaveLength(2);
    expect(input.files?.[0]?.name).toBe("first.png");
    expect(input.files?.[1]?.name).toBe("second.jpg");
  });

  it("uploads images through the new hidden file input controls", async (): Promise<void> => {
    createPage(`
      <div data-composer-input-layout="multiline">
        <input id="camera" type="file" class="hidden" accept="image/*" capture="environment" aria-label="Take a photo" />
        <input id="media" type="file" class="hidden" accept="image/*,video/*" multiple aria-label="Attach photos or videos" />
        <input id="photos" type="file" class="hidden" accept="image/*" multiple aria-label="Attach photos" />
        <input id="files" type="file" class="hidden" accept=".pdf" multiple aria-label="Attach files" />
      </div>
      <button data-composer-navigation-target="add-context" aria-label="Add files and more"></button>
    `);
    const image: ImagePayload = { bytes: new Uint8Array([1, 2]), mediaType: "image/png", name: "photo.png" };
    await uploadImages(document, [image]);
    const photos: HTMLInputElement = document.querySelector("#photos") as HTMLInputElement;
    expect(photos.files).toHaveLength(1);
    expect(photos.files?.[0]?.name).toBe("photo.png");
    expect((document.querySelector("#camera") as HTMLInputElement).files).toHaveLength(0);
    expect((document.querySelector("#media") as HTMLInputElement).files).toHaveLength(0);
    expect((document.querySelector("#files") as HTMLInputElement).files).toHaveLength(0);
  });

  it("opens the new add-context menu when no file input is mounted yet", async (): Promise<void> => {
    createPage('<button data-composer-navigation-target="add-context" aria-label="Add files and more"></button>');
    const button: HTMLButtonElement = document.querySelector("[data-composer-navigation-target=add-context]") as HTMLButtonElement;
    button.addEventListener("click", (): void => {
      const input: HTMLInputElement = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.accept = "image/*";
      input.id = "late-photos";
      document.body.append(input);
    });
    const image: ImagePayload = { bytes: new Uint8Array([1, 2]), mediaType: "image/png", name: "late.png" };
    await uploadImages(document, [image]);
    expect((document.querySelector("#late-photos") as HTMLInputElement).files?.[0]?.name).toBe("late.png");
  });

  it("scans and selects models from the real ChatGPT menu structure", async (): Promise<void> => {
    createPage(`
      <button data-testid="model-switcher-dropdown-button">ChatGPT</button>
      <div role="menu">
        <div role="menuitemradio"><span>GPT-5.2 Instant</span><div>Fast responses</div></div>
        <div role="menuitemradio"><span>GPT-5.2 Thinking</span><div>Deeper reasoning</div></div>
      </div>
      <button data-testid="reasoning-selector">
        <span data-effort="low">Low</span>
        <span data-effort="high">High</span>
      </button>
    `);
    expect(await getCapabilities(document)).toEqual({ models: ["gpt-5.2-instant", "gpt-5.2-thinking"], reasoningEfforts: ["low", "high"] });
    await selectModel(document, "gpt-5.2-thinking");
    expect(document.querySelector('[role=menuitemradio]:nth-child(2)')?.getAttribute("data-selected")).toBe("true");
    await selectReasoningEffort(document, "high");
    expect(document.querySelector("[data-testid=reasoning-selector]")?.getAttribute("data-selected-effort")).toBe("high");
    await expect(selectModel(document, "unknown")).rejects.toThrowError("model_not_available");
    await expect(selectReasoningEffort(document, "max")).rejects.toThrowError("unsupported_reasoning_effort");
  });

  it("scans and selects the composer intelligence picker", async (): Promise<void> => {
    createPage(`
      <div role="menu" id="unrelated-menu"></div>
      <button id="intelligence-picker"><span data-animated-slider-trigger></span></button>
      <div data-testid="composer-intelligence-picker-content">
        <div id="advanced-toggle" role="menuitem" aria-expanded="false"></div>
        <div id="model-submenu" role="menuitem" data-has-submenu></div>
        <div id="effort-submenu" role="menuitem" data-has-submenu></div>
      </div>
      <div id="picker-options"></div>
    `);
    const options: HTMLElement = document.querySelector("#picker-options") as HTMLElement;
    const picker: HTMLElement = document.querySelector('[data-testid="composer-intelligence-picker-content"]') as HTMLElement;
    const pickerButton: HTMLElement = document.querySelector("#intelligence-picker") as HTMLElement;
    const advancedToggle: HTMLElement = document.querySelector("#advanced-toggle") as HTMLElement;
    const modelSubmenu: HTMLElement = document.querySelector("#model-submenu") as HTMLElement;
    const effortSubmenu: HTMLElement = document.querySelector("#effort-submenu") as HTMLElement;
    let pointerDowns: number = 0;
    let advanced: boolean = false;
    let selectedModel: string | undefined;
    let selectedEffort: string | undefined;
    picker.remove();
    pickerButton.addEventListener("pointerdown", (): void => {
      pointerDowns += 1;
    });
    setTimeout((): void => {
      pickerButton.addEventListener("click", (): void => {
        document.body.append(picker);
      });
    }, 80);
    advancedToggle.addEventListener("click", (): void => {
      advanced = true;
      advancedToggle.setAttribute("aria-expanded", "true");
    });
    modelSubmenu.addEventListener("click", (): void => {
      if (!advanced) {
        return;
      }
      options.innerHTML = '<div role="menuitemradio">GPT-5.6 Sol</div><div role="menuitemradio">o3</div>';
      for (const option of options.querySelectorAll<HTMLElement>('[role="menuitemradio"]')) {
        option.addEventListener("click", (): void => {
          selectedModel = option.textContent ?? undefined;
        });
      }
    });
    effortSubmenu.addEventListener("click", (): void => {
      if (!advanced) {
        return;
      }
      options.innerHTML = '<div role="menuitemradio">Fast</div><div role="menuitemradio">High</div><div role="menuitemradio">Pro</div>';
      for (const option of options.querySelectorAll<HTMLElement>('[role="menuitemradio"]')) {
        option.addEventListener("click", (): void => {
          selectedEffort = option.textContent ?? undefined;
        });
      }
    });

    expect(await getCapabilities(document)).toEqual({ models: ["gpt-5.6-sol", "o3"], reasoningEfforts: ["fast", "high", "pro"] });
    expect(pointerDowns).toBeGreaterThan(0);
    await selectModel(document, "o3");
    expect(selectedModel).toBe("o3");
    await selectReasoningEffort(document, "high");
    expect(selectedEffort).toBe("High");
  });

  it("opens and closes the new composer model trigger while scanning capabilities", async (): Promise<void> => {
    createPage('<button aria-label="Select ChatGPT model" data-composer-navigation-target="reasoning"></button>');
    const button: HTMLElement = document.querySelector("[data-composer-navigation-target=reasoning]") as HTMLElement;
    button.addEventListener("click", (): void => {
      if (document.querySelector('[role="menu"]') !== null) {
        document.querySelector('[role="menu"]')?.remove();
        return;
      }
      const menu: HTMLElement = document.createElement("div");
      menu.setAttribute("role", "menu");
      menu.innerHTML = '<div role="menuitemradio"><span>GPT-5.6 Sol</span></div>';
      document.body.append(menu);
    });
    expect(await getCapabilities(document)).toEqual({ models: ["gpt-5.6-sol"], reasoningEfforts: [] });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("re-inserts the prompt when the composer loses it before enabling send", async (): Promise<void> => {
    createPage(`<div data-composer-input><div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Ask ChatGPT"></div></div><button data-composer-primary-action aria-label="Start Voice" data-composer-voice-start="true"></button>`);
    const composer: HTMLElement = document.querySelector(".ProseMirror") as HTMLElement;
    const button: HTMLButtonElement = document.querySelector("[data-composer-primary-action]") as HTMLButtonElement;
    let inputs: number = 0;
    let clicks: number = 0;
    button.addEventListener("click", (): void => {
      clicks += 1;
    });
    composer.addEventListener("input", (): void => {
      inputs += 1;
      if (inputs === 1) {
        composer.textContent = "";
        return;
      }
      button.removeAttribute("data-composer-voice-start");
      button.setAttribute("aria-label", "Send");
    });
    await submitPrompt(document, "hello");
    expect(composer.textContent).toBe("hello");
    expect(inputs).toBe(2);
    expect(clicks).toBe(1);
  });

  it("re-inserts the prompt when send stays disabled after the first insert", async (): Promise<void> => {
    createPage(`<div data-composer-input><div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Ask ChatGPT"></div></div><button data-composer-primary-action aria-label="Start Voice" data-composer-voice-start="true"></button>`);
    const composer: HTMLElement = document.querySelector(".ProseMirror") as HTMLElement;
    const button: HTMLButtonElement = document.querySelector("[data-composer-primary-action]") as HTMLButtonElement;
    let inputs: number = 0;
    let clicks: number = 0;
    button.addEventListener("click", (): void => {
      clicks += 1;
    });
    composer.addEventListener("input", (): void => {
      inputs += 1;
      if (inputs < 2) {
        return;
      }
      button.removeAttribute("data-composer-voice-start");
      button.setAttribute("aria-label", "Send");
    });
    await submitPrompt(document, "hello");
    expect(composer.textContent).toBe("hello");
    expect(clicks).toBe(1);
  });

  it("waits for the new composer to mount before submitting", async (): Promise<void> => {
    createPage('<button data-composer-primary-action aria-label="Start Voice" data-composer-voice-start="true"></button>');
    const button: HTMLButtonElement = document.querySelector("[data-composer-primary-action]") as HTMLButtonElement;
    let clicks: number = 0;
    button.addEventListener("click", (): void => {
      clicks += 1;
    });
    setTimeout((): void => {
      const wrapper: HTMLElement = document.createElement("div");
      wrapper.setAttribute("data-composer-input", "");
      wrapper.innerHTML = '<div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Ask ChatGPT"></div>';
      document.body.append(wrapper);
      const composer: HTMLElement = wrapper.querySelector(".ProseMirror") as HTMLElement;
      composer.addEventListener("input", (): void => {
        button.removeAttribute("data-composer-voice-start");
        button.setAttribute("aria-label", "Send");
      });
    }, 80);
    await submitPrompt(document, "hello");
    expect(document.querySelector(".ProseMirror")?.textContent).toBe("hello");
    expect(clicks).toBe(1);
  });

  it("submits prompt through the legacy page composer", async (): Promise<void> => {
    createPage('<div id="prompt-textarea" contenteditable="true"></div><button data-testid="send-button"></button>');
    const button: HTMLButtonElement = document.querySelector("[data-testid=send-button]") as HTMLButtonElement;
    const composer: HTMLElement = document.querySelector("#prompt-textarea") as HTMLElement;
    let inputEvents: number = 0;
    let clicks: number = 0;
    composer.addEventListener("input", (): void => {
      inputEvents += 1;
    });
    button.addEventListener("click", (): void => {
      clicks += 1;
    });
    await submitPrompt(document, "hello");
    expect(composer.textContent).toBe("hello");
    expect(inputEvents).toBe(1);
    expect(clicks).toBe(1);
  });

  it("submits prompt through the new ProseMirror composer and primary action", async (): Promise<void> => {
    createPage(`
      <div data-composer-input-layout="multiline">
        <div data-composer-input>
          <div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Ask ChatGPT" data-composer-markdown="true"></div>
        </div>
      </div>
      <button data-composer-primary-action aria-label="Start Voice" data-composer-voice-start="true"></button>
    `);
    const composer: HTMLElement = document.querySelector(".ProseMirror") as HTMLElement;
    const button: HTMLButtonElement = document.querySelector("[data-composer-primary-action]") as HTMLButtonElement;
    let inputEvents: number = 0;
    let clicks: number = 0;
    composer.addEventListener("input", (): void => {
      inputEvents += 1;
      button.removeAttribute("data-composer-voice-start");
      button.setAttribute("aria-label", "Send");
    });
    button.addEventListener("click", (): void => {
      clicks += 1;
    });
    await submitPrompt(document, "hello");
    expect(composer.textContent).toBe("hello");
    expect(inputEvents).toBe(1);
    expect(button.getAttribute("aria-label")).toBe("Send");
    expect(clicks).toBe(1);
  });

  it("uses execCommand to insert text into a ProseMirror composer when available", async (): Promise<void> => {
    createPage(`
      <div data-composer-input>
        <div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Ask ChatGPT"></div>
      </div>
      <button data-composer-primary-action aria-label="Stop"></button>
    `);
    const composer: HTMLElement = document.querySelector(".ProseMirror") as HTMLElement;
    const button: HTMLButtonElement = document.querySelector("[data-composer-primary-action]") as HTMLButtonElement;
    let commands: string[] = [];
    let inputEvents: number = 0;
    composer.addEventListener("input", (): void => {
      inputEvents += 1;
      button.setAttribute("aria-label", "Send");
    });
    const originalExecCommand: typeof document.execCommand | undefined = document.execCommand;
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: (command: string, _showUi: boolean, value: string): boolean => {
        commands.push(`${command}:${value}`);
        composer.textContent = value;
        composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
        return true;
      }
    });
    try {
      await submitPrompt(document, "hello");
    } finally {
      if (originalExecCommand === undefined) {
        Reflect.deleteProperty(document, "execCommand");
      } else {
        Object.defineProperty(document, "execCommand", { configurable: true, value: originalExecCommand });
      }
    }
    expect(commands).toEqual(["insertText:hello"]);
    expect(composer.textContent).toBe("hello");
    expect(inputEvents).toBe(1);
  });

  it("waits for a disabled primary action to become an enabled send button", async (): Promise<void> => {
    createPage(`
      <div data-composer-input>
        <div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Ask ChatGPT"></div>
      </div>
      <button data-composer-primary-action aria-label="Send" disabled></button>
    `);
    const button: HTMLButtonElement = document.querySelector("[data-composer-primary-action]") as HTMLButtonElement;
    let clicks: number = 0;
    button.addEventListener("click", (): void => {
      clicks += 1;
    });
    setTimeout((): void => {
      button.disabled = false;
    }, 60);
    await submitPrompt(document, "hello");
    expect(clicks).toBe(1);
  });

  it("clicks the legacy page stop button when generation is cancelled", (): void => {
    createPage('<button data-testid="stop-button"></button>');
    const button: HTMLButtonElement = document.querySelector("[data-testid=stop-button]") as HTMLButtonElement;
    let clicks: number = 0;
    button.addEventListener("click", (): void => {
      clicks += 1;
    });
    cancelGeneration(document);
    expect(clicks).toBe(1);
  });

  it("clicks the new primary stop action when generation is cancelled", (): void => {
    createPage('<button data-composer-primary-action aria-label="Stop"></button>');
    const button: HTMLButtonElement = document.querySelector("[data-composer-primary-action]") as HTMLButtonElement;
    let clicks: number = 0;
    button.addEventListener("click", (): void => {
      clicks += 1;
    });
    cancelGeneration(document);
    expect(clicks).toBe(1);
  });

  it("streams only the assistant message created after submission", async (): Promise<void> => {
    createPage('<div data-message-author-role="assistant">old answer</div>');
    const deltas: string[] = [];
    setTimeout((): void => {
      const answer: HTMLDivElement = document.createElement("div");
      answer.dataset.messageAuthorRole = "assistant";
      answer.textContent = "Hel";
      document.body.append(answer);
    }, 10);
    setTimeout((): void => {
      const answers: HTMLElement[] = Array.from(document.querySelectorAll<HTMLElement>("[data-message-author-role=assistant]"));
      const answer: HTMLElement = answers.at(-1) as HTMLElement;
      answer.textContent = "Hello";
    }, 80);
    const text: string = await streamAssistantText(document, 1, (delta: string): void => {
      deltas.push(delta);
    });
    expect(text).toBe("Hello");
    expect(deltas.join("")).toBe("Hello");
  });

  it("streams assistant text from the new virtualized turn structure", async (): Promise<void> => {
    createPage('<button data-composer-primary-action aria-label="Stop"></button>');
    const deltas: string[] = [];
    setTimeout((): void => {
      const turn: HTMLElement = document.createElement("div");
      turn.dataset.turnKey = "turn-1";
      turn.innerHTML = '<div data-transcript-key="assistant-message-0" data-turn-response="answer"><div data-markdown-text-style="assistant-message"><p>Hel</p></div></div>';
      document.body.append(turn);
    }, 10);
    setTimeout((): void => {
      const paragraph: HTMLElement = document.querySelector('[data-transcript-key="assistant-message-0"] p') as HTMLElement;
      paragraph.textContent = "Hello";
      const stopButton: HTMLElement = document.querySelector("[data-composer-primary-action]") as HTMLElement;
      stopButton.setAttribute("data-composer-voice-start", "true");
      stopButton.setAttribute("aria-label", "Start Voice");
    }, 150);
    expect(getAssistantMessageCount(document)).toBe(0);
    const text: string = await streamAssistantText(document, 0, (delta: string): void => {
      deltas.push(delta);
    });
    expect(text).toBe("Hello");
    expect(deltas.join("")).toBe("Hello");
  });

  it("streams assistant text from the new markdown text-style root", async (): Promise<void> => {
    createPage('<button data-composer-primary-action aria-label="Stop"></button>');
    const deltas: string[] = [];
    setTimeout((): void => {
      const answer: HTMLElement = document.createElement("section");
      answer.dataset.turn = "assistant";
      answer.innerHTML = '<div data-markdown-text-style="assistant-message"><p>Hel</p></div>';
      document.body.append(answer);
    }, 10);
    setTimeout((): void => {
      const paragraph: HTMLElement = document.querySelector('[data-markdown-text-style="assistant-message"] p') as HTMLElement;
      paragraph.textContent = "Hello";
      const stopButton: HTMLElement = document.querySelector("[data-composer-primary-action]") as HTMLElement;
      stopButton.setAttribute("data-composer-voice-start", "true");
      stopButton.setAttribute("aria-label", "Start Voice");
    }, 150);
    const text: string = await streamAssistantText(document, 0, (delta: string): void => {
      deltas.push(delta);
    });
    expect(text).toBe("Hello");
    expect(deltas.join("")).toBe("Hello");
  });

  it("ignores transient status text outside the assistant markdown and new primary stop action", async (): Promise<void> => {
    createPage('<button data-composer-primary-action aria-label="Stop"></button>');
    const deltas: string[] = [];
    setTimeout((): void => {
      const answer: HTMLElement = document.createElement("section");
      answer.dataset.turn = "assistant";
      answer.innerHTML = '<div class="status">Thinking</div>';
      document.body.append(answer);
    }, 10);
    setTimeout((): void => {
      const answer: HTMLElement = document.querySelector("section[data-turn=assistant]") as HTMLElement;
      answer.innerHTML = '<div class="markdown"><p>Final answer</p></div>';
      const stopButton: HTMLElement = document.querySelector("[data-composer-primary-action]") as HTMLElement;
      stopButton.removeAttribute("aria-label");
      stopButton.setAttribute("data-composer-voice-start", "true");
      stopButton.setAttribute("aria-label", "Start Voice");
    }, 150);
    const text: string = await streamAssistantText(document, 0, (delta: string): void => {
      deltas.push(delta);
    });
    expect(text).toBe("Final answer");
    expect(deltas.join("")).toBe("Final answer");
  });

  it("waits for an image-only assistant response created after submission", async (): Promise<void> => {
    createPage('<div data-message-author-role="assistant"><img src="data:image/png;base64,AQID" /></div>');
    setTimeout((): void => {
      const answer: HTMLDivElement = document.createElement("div");
      answer.dataset.messageAuthorRole = "assistant";
      answer.innerHTML = '<img src="data:image/png;base64,BAUG" />';
      document.body.append(answer);
    }, 10);
    await expect(waitForGeneratedImage(document, 1)).resolves.toEqual(new Uint8Array([4, 5, 6]));
  });
});
