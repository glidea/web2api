export type ImagePayload = {
  bytes: Uint8Array;
  mediaType: string;
  name: string;
};

export type ChatGPTCapabilities = {
  models: string[];
  reasoningEfforts: string[];
};

export function parseConversationId(url: string): string | undefined {
  const parsedUrl: URL = new URL(url);
  const match: RegExpMatchArray | null = parsedUrl.pathname.match(/^\/c\/([^/]+)$/);
  if (match?.[1] === undefined) {
    return undefined;
  }
  const conversationId: string = decodeURIComponent(match[1]);
  return conversationId.startsWith("WEB:") ? undefined : conversationId;
}

export function isChatGPTLoggedIn(documentRoot: Document): boolean {
  return documentRoot.querySelector('[data-testid="login-button"]') === null;
}

export class AssistantTextReader {
  private readonly node: HTMLElement;
  private previousText: string = "";

  public constructor(node: HTMLElement) {
    this.node = node;
  }

  public readDelta(): string {
    const currentText: string = this.node.textContent ?? "";
    if (currentText.length < this.previousText.length) {
      return "";
    }
    if (!currentText.startsWith(this.previousText)) {
      throw new Error("assistant_text_rewritten");
    }
    const delta: string = currentText.slice(this.previousText.length);
    this.previousText = currentText;
    return delta;
  }
}

export function getAssistantMessageCount(documentRoot: Document): number {
  return getAssistantMessages(documentRoot).length;
}

export async function getCapabilities(documentRoot: Document): Promise<ChatGPTCapabilities> {
  const openedModelMenu: boolean = await openModelMenu(documentRoot);
  const legacyModels: string[] = Array.from(documentRoot.querySelectorAll<HTMLElement>("[data-testid=model-selector] [data-model-id]"))
    .map((element: HTMLElement): string => element.dataset.modelId as string);
  let menuModels: string[] = [];
  let pickerEfforts: string[] = [];
  if (documentRoot.querySelector("[data-testid=composer-intelligence-picker-content]") !== null) {
    await openAdvancedPickerOptions(documentRoot);
    const modelOptions: HTMLElement[] = await openPickerSubmenu(documentRoot, 0);
    menuModels = modelOptions.map(modelIdFromMenuItem).filter((model: string): boolean => model.length > 0 && model !== "chatgpt");
    const effortOptions: HTMLElement[] = await openPickerSubmenu(documentRoot, 1);
    pickerEfforts = effortOptions.map(reasoningEffortFromMenuItem).filter((effort: string): boolean => effort.length > 0);
  } else {
    menuModels = Array.from(documentRoot.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
      .map(modelIdFromMenuItem)
      .filter((model: string): boolean => model.length > 0 && model !== "chatgpt");
  }
  const legacyEfforts: string[] = Array.from(documentRoot.querySelectorAll<HTMLElement>("[data-testid=reasoning-selector] [data-effort]"))
    .map((element: HTMLElement): string => element.dataset.effort as string);
  if (openedModelMenu) {
    const menuButton: HTMLElement | null = findModelMenuButton(documentRoot);
    if (menuButton !== null) {
      clickElement(menuButton);
    }
  }
  return { models: menuModels.length > 0 ? menuModels : legacyModels, reasoningEfforts: pickerEfforts.length > 0 ? pickerEfforts : legacyEfforts };
}

export async function selectModel(documentRoot: Document, model: string): Promise<void> {
  const legacySelector: HTMLElement | null = documentRoot.querySelector("[data-testid=model-selector]");
  const legacyOption: HTMLElement | null = legacySelector?.querySelector(`[data-model-id="${CSS.escape(model)}"]`) ?? null;
  if (legacyOption !== null) {
    legacySelector?.setAttribute("data-selected-model", model);
    clickElement(legacyOption);
    return;
  }
  await openModelMenu(documentRoot);
  await openAdvancedPickerOptions(documentRoot);
  const options: HTMLElement[] = documentRoot.querySelector("[data-testid=composer-intelligence-picker-content]") === null
    ? Array.from(documentRoot.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
    : await openPickerSubmenu(documentRoot, 0);
  const option: HTMLElement | undefined = options.find((element: HTMLElement): boolean => modelIdFromMenuItem(element) === model);
  if (option === undefined) {
    throw new Error("model_not_available");
  }
  option.setAttribute("data-selected", "true");
  clickElement(option);
}

export async function selectReasoningEffort(documentRoot: Document, effort: string): Promise<void> {
  const selector: HTMLElement | null = documentRoot.querySelector("[data-testid=reasoning-selector]");
  const option: HTMLElement | null = selector?.querySelector(`[data-effort="${CSS.escape(effort)}"]`) ?? null;
  if (option !== null && selector !== null) {
    selector.setAttribute("data-selected-effort", effort);
    clickElement(option);
    return;
  }
  await openModelMenu(documentRoot);
  await openAdvancedPickerOptions(documentRoot);
  const options: HTMLElement[] = await openPickerSubmenu(documentRoot, 1);
  const pickerOption: HTMLElement | undefined = options.find((element: HTMLElement): boolean => reasoningEffortFromMenuItem(element) === effort);
  if (pickerOption === undefined) {
    throw new Error("unsupported_reasoning_effort");
  }
  clickElement(pickerOption);
}

async function openModelMenu(documentRoot: Document): Promise<boolean> {
  if (documentRoot.querySelector('[role="menuitemradio"], [data-testid=composer-intelligence-picker-content]') !== null) {
    return false;
  }
  const deadline: number = Date.now() + 3_000;
  while (Date.now() < deadline) {
    if (documentRoot.querySelector('[role="menuitemradio"], [data-testid=composer-intelligence-picker-content]') !== null) {
      return true;
    }
    const button: HTMLElement | null = findModelMenuButton(documentRoot);
    if (button !== null) {
      clickElement(button);
    }
    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 100);
    });
  }
  return false;
}

async function openAdvancedPickerOptions(documentRoot: Document): Promise<void> {
  const toggle: HTMLElement | null = documentRoot.querySelector('[data-testid=composer-intelligence-picker-content] [role="menuitem"][aria-expanded="false"]:not([data-has-submenu])');
  if (toggle === null) {
    return;
  }
  clickElement(toggle);
  const deadline: number = Date.now() + 2_000;
  while (Date.now() < deadline) {
    if (toggle.getAttribute("aria-expanded") === "true") {
      return;
    }
    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 25);
    });
  }
}

function findModelMenuButton(documentRoot: Document): HTMLElement | null {
  const legacyButton: HTMLElement | null = documentRoot.querySelector<HTMLElement>("[data-testid=model-switcher-dropdown-button]");
  if (legacyButton !== null) {
    return legacyButton;
  }
  const sliderButton: HTMLElement | null = documentRoot.querySelector<HTMLElement>("[data-animated-slider-trigger]")?.closest<HTMLElement>("button") ?? null;
  if (sliderButton !== null) {
    return sliderButton;
  }
  const labelButton: HTMLElement | null = documentRoot.querySelector<HTMLElement>('[aria-label="Select ChatGPT model"]');
  if (labelButton !== null) {
    return labelButton.closest<HTMLElement>("button") ?? labelButton;
  }
  const navigationTarget: HTMLElement | null = documentRoot.querySelector<HTMLElement>('[data-composer-navigation-target="reasoning"]');
  return navigationTarget?.closest<HTMLElement>("button") ?? navigationTarget ?? null;
}

async function openPickerSubmenu(documentRoot: Document, index: number): Promise<HTMLElement[]> {
  const submenuItems: HTMLElement[] = Array.from(documentRoot.querySelectorAll<HTMLElement>('[data-testid=composer-intelligence-picker-content] [role="menuitem"][data-has-submenu]'));
  const submenuItem: HTMLElement | undefined = submenuItems[index];
  if (submenuItem === undefined) {
    return [];
  }
  const previousOptions: HTMLElement[] = Array.from(documentRoot.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
  clickElement(submenuItem);
  const deadline: number = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const options: HTMLElement[] = Array.from(documentRoot.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
    if (options.length > 0 && (previousOptions.length === 0 || options[0] !== previousOptions[0])) {
      return options;
    }
    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 25);
    });
  }
  return [];
}

function clickElement(element: HTMLElement): void {
  element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true, button: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }));
  element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true, button: 0 }));
  element.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, composed: true, button: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }));
  element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, composed: true, button: 0 }));
  element.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, button: 0 }));
}

function modelIdFromMenuItem(element: HTMLElement): string {
  const label: string = element.querySelector(".truncate")?.textContent?.trim()
    ?? element.querySelector("span")?.textContent?.trim()
    ?? element.textContent?.trim()
    ?? "";
  return label.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9._-]/g, "");
}

function reasoningEffortFromMenuItem(element: HTMLElement): string {
  const label: string = element.textContent?.trim().toLowerCase() ?? "";
  switch (label) {
    case "fast":
    case "instant":
    case "极速":
      return "fast";
    case "medium":
    case "中":
      return "medium";
    case "high":
    case "高":
      return "high";
    case "xhigh":
    case "very high":
    case "极高":
      return "xhigh";
    case "pro":
      return "pro";
    default:
      return label.replace(/\s+/g, "-").replace(/[^a-z0-9._-]/g, "");
  }
}

export async function uploadImages(documentRoot: Document, images: ImagePayload[]): Promise<void> {
  let input: HTMLInputElement | null = findUploadInput(documentRoot);
  if (input === null) {
    const addContextButton: HTMLElement | null = documentRoot.querySelector<HTMLElement>('[data-composer-navigation-target="add-context"], button[aria-label="Add files and more"]');
    addContextButton?.click();
    const deadline: number = Date.now() + 1_500;
    while (input === null && Date.now() < deadline) {
      await new Promise<void>((resolve): void => {
        setTimeout(resolve, 25);
      });
      input = findUploadInput(documentRoot);
    }
  }
  if (input === null) {
    throw new Error("upload_input_not_found");
  }
  const transfer: DataTransfer = new DataTransfer();
  for (const image of images) {
    const blob: Blob = new Blob([image.bytes.buffer as ArrayBuffer], { type: image.mediaType });
    transfer.items.add(new File([blob], image.name, { type: image.mediaType }));
  }
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function findUploadInput(documentRoot: Document): HTMLInputElement | null {
  const legacyInput: HTMLInputElement | null = documentRoot.querySelector<HTMLInputElement>("input[data-testid=upload-photos-input], input[data-testid=upload-input]");
  if (legacyInput !== null) {
    return legacyInput;
  }
  const candidates: HTMLInputElement[] = Array.from(documentRoot.querySelectorAll<HTMLInputElement>('input[type="file"]'))
    .filter((input: HTMLInputElement): boolean => !input.disabled && acceptsImages(input));
  return candidates.find((input: HTMLInputElement): boolean => input.multiple && input.getAttribute("capture") === null && acceptsOnlyImages(input))
    ?? candidates.find((input: HTMLInputElement): boolean => input.multiple && input.getAttribute("capture") === null)
    ?? candidates.find((input: HTMLInputElement): boolean => input.multiple)
    ?? candidates.find((input: HTMLInputElement): boolean => input.getAttribute("capture") === null)
    ?? candidates[0]
    ?? null;
}

function acceptsImages(input: HTMLInputElement): boolean {
  const accept: string = input.accept.trim().toLowerCase();
  if (accept === "") {
    return true;
  }
  return accept.split(",").some((value: string): boolean => {
    const token: string = value.trim();
    return token === "image/*" || token.startsWith("image/");
  });
}

function acceptsOnlyImages(input: HTMLInputElement): boolean {
  const accept: string = input.accept.trim().toLowerCase();
  return accept.length > 0 && accept.split(",").every((value: string): boolean => {
    const token: string = value.trim();
    return token === "image/*" || token.startsWith("image/");
  });
}

export async function submitPrompt(documentRoot: Document, prompt: string): Promise<void> {
  let preparedComposer: HTMLElement | undefined;
  let lastInsertAt: number = 0;
  const deadline: number = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const composer: HTMLElement | null = findComposer(documentRoot);
    if (composer !== null && composer !== preparedComposer) {
      insertPrompt(composer, prompt);
      preparedComposer = composer;
      lastInsertAt = Date.now();
      await new Promise<void>((resolve): void => {
        setTimeout(resolve, 25);
      });
      continue;
    }
    if (composer === preparedComposer) {
      const sendButton: HTMLButtonElement | null = findEnabledSendButton(documentRoot);
      if (sendButton !== null) {
        sendButton.click();
        return;
      }
      const composerText: string = composer instanceof HTMLTextAreaElement ? composer.value : composer.textContent ?? "";
      if (!composerText.includes(prompt) || Date.now() - lastInsertAt >= 1_000) {
        insertPrompt(composer, prompt);
        lastInsertAt = Date.now();
      }
    }
    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 25);
    });
  }
  throw new Error(preparedComposer === undefined ? "composer_not_found" : "send_button_not_found");
}

function findComposer(documentRoot: Document): HTMLElement | null {
  return documentRoot.querySelector<HTMLElement>('[data-composer-input] [contenteditable="true"][role="textbox"]')
    ?? documentRoot.querySelector<HTMLElement>('[data-composer-input] .ProseMirror[contenteditable="true"]')
    ?? documentRoot.querySelector<HTMLElement>('[data-composer-input] [contenteditable="true"]')
    ?? documentRoot.querySelector<HTMLElement>('[aria-label="Ask ChatGPT"][contenteditable="true"]')
    ?? documentRoot.querySelector<HTMLElement>("#prompt-textarea")
    ?? documentRoot.querySelector<HTMLElement>("textarea[data-testid=composer]");
}

function insertPrompt(composer: HTMLElement, prompt: string): void {
  composer.focus();
  if (composer instanceof HTMLTextAreaElement) {
    composer.value = prompt;
    composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: prompt }));
    composer.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  const ownerDocument: Document = composer.ownerDocument;
  const selection: Selection | null = ownerDocument.getSelection();
  if (selection !== null) {
    const range: Range = ownerDocument.createRange();
    range.selectNodeContents(composer);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  let inserted: boolean = false;
  if (typeof ownerDocument.execCommand === "function") {
    try {
      inserted = ownerDocument.execCommand("insertText", false, prompt);
    } catch {
      inserted = false;
    }
  }
  if (!inserted) {
    composer.textContent = prompt;
    composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: prompt }));
  }
  composer.dispatchEvent(new Event("change", { bubbles: true }));
}

function findEnabledSendButton(documentRoot: Document): HTMLButtonElement | null {
  const legacyButton: HTMLButtonElement | null = documentRoot.querySelector<HTMLButtonElement>("button[data-testid=send-button]");
  if (legacyButton !== null && !legacyButton.disabled && legacyButton.getAttribute("aria-disabled") !== "true") {
    return legacyButton;
  }
  return Array.from(documentRoot.querySelectorAll<HTMLButtonElement>("button[data-composer-primary-action]"))
    .find((button: HTMLButtonElement): boolean => !button.disabled
      && button.getAttribute("aria-disabled") !== "true"
      && !button.hasAttribute("data-composer-voice-start")
      && !isStopPrimaryAction(button)) ?? null;
}

function findStopButton(documentRoot: Document): HTMLElement | null {
  const legacyButton: HTMLElement | null = documentRoot.querySelector<HTMLElement>("button[data-testid=stop-button]");
  if (legacyButton !== null) {
    return legacyButton;
  }
  return Array.from(documentRoot.querySelectorAll<HTMLElement>("button[data-composer-primary-action]"))
    .find(isStopPrimaryAction) ?? null;
}

function isStopPrimaryAction(button: HTMLElement): boolean {
  const label: string = button.getAttribute("aria-label")?.trim().toLowerCase() ?? "";
  return label === "stop" || label.startsWith("stop ");
}

export function cancelGeneration(documentRoot: Document): void {
  findStopButton(documentRoot)?.click();
}

export async function streamAssistantText(documentRoot: Document, previousMessageCount: number, onDelta: (delta: string) => void | Promise<void>): Promise<string> {
  let reader: AssistantTextReader | undefined;
  let assistant: HTMLElement | undefined;
  let textNode: HTMLElement | undefined;
  let stableText: string = "";
  let stableReads: number = 0;
  const deadline: number = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const assistants: HTMLElement[] = getAssistantMessages(documentRoot);
    const currentAssistant: HTMLElement | undefined = assistants[previousMessageCount];
    if (currentAssistant !== undefined && currentAssistant !== assistant) {
      assistant = currentAssistant;
      textNode = undefined;
      reader = undefined;
    }
    const currentTextNode: HTMLElement | undefined = assistant === undefined ? undefined : getAssistantTextNode(assistant);
    if (currentTextNode !== undefined && currentTextNode !== textNode) {
      textNode = currentTextNode;
      reader = new AssistantTextReader(currentTextNode);
    }
    const delta: string = reader?.readDelta() ?? "";
    if (delta.length > 0) {
      await onDelta(delta);
    }
    const currentText: string = textNode?.textContent ?? "";
    if (currentText.length > 0 && currentText === stableText) {
      stableReads += 1;
    } else {
      stableText = currentText;
      stableReads = 0;
    }
    const stopButton: HTMLElement | null = findStopButton(documentRoot);
    if (stableText.length > 0 && stableReads >= 2 && stopButton === null) {
      return stableText;
    }
    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 100);
    });
  }
  throw new Error("assistant_text_timeout");
}

function getAssistantTextNode(assistant: HTMLElement): HTMLElement | undefined {
  const textStyleRoot: HTMLElement | null = assistant.querySelector<HTMLElement>('[data-markdown-text-style="assistant-message"]');
  if (textStyleRoot !== null) {
    return textStyleRoot;
  }
  const markdown: HTMLElement | null = assistant.querySelector<HTMLElement>(".markdown");
  if (markdown !== null) {
    return markdown;
  }
  return assistant.children.length === 0 ? assistant : undefined;
}

function getAssistantMessages(documentRoot: Document): HTMLElement[] {
  const turns: HTMLElement[] = Array.from(documentRoot.querySelectorAll<HTMLElement>("section[data-turn=assistant]"));
  if (turns.length > 0) {
    return turns;
  }
  const legacyTurns: HTMLElement[] = Array.from(documentRoot.querySelectorAll<HTMLElement>("[data-message-author-role=assistant]"));
  if (legacyTurns.length > 0) {
    return legacyTurns;
  }
  return Array.from(documentRoot.querySelectorAll<HTMLElement>('[data-transcript-key^="assistant-message-"]'))
    .filter((element: HTMLElement): boolean => element.closest("[inert]") === null);
}

export async function waitForGeneratedImage(documentRoot: Document, previousMessageCount: number): Promise<Uint8Array> {
  const deadline: number = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const assistant: HTMLElement | undefined = getAssistantMessages(documentRoot)[previousMessageCount];
    const image: HTMLImageElement | null = assistant?.querySelector<HTMLImageElement>("img[src]") ?? null;
    const stopButton: HTMLElement | null = findStopButton(documentRoot);
    if (image !== null && stopButton === null) {
      return await readImage(image);
    }
    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 100);
    });
  }
  throw new Error("generated_image_timeout");
}

async function readImage(image: HTMLImageElement): Promise<Uint8Array> {
  const source: string = image.currentSrc || image.src;
  if (source.startsWith("data:")) {
    return decodeDataUrl(source);
  }
  const response: Response = await fetch(source);
  return new Uint8Array(await response.arrayBuffer());
}

function decodeDataUrl(source: string): Uint8Array {
  const separator: number = source.indexOf(",");
  const metadata: string = source.slice(0, separator);
  const data: string = source.slice(separator + 1);
  if (metadata.endsWith(";base64")) {
    const binary: string = atob(data);
    const bytes: Uint8Array = new Uint8Array(binary.length);
    for (let index: number = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }
  return new TextEncoder().encode(decodeURIComponent(data));
}
