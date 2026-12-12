export const MAX_INPUT_CHARS = 10_000;

export type SendDetail = { text: string };

const STYLE = `
  :host { display: block; }
  form { display: flex; gap: 0.5rem; align-items: flex-end; }
  textarea { flex: 1; min-height: 2.5rem; max-height: 10rem; resize: vertical; font: inherit; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  button[aria-disabled="true"] { opacity: 0.6; cursor: not-allowed; }
`;

export class Bae6Composer extends HTMLElement {
  static observedAttributes = ["disabled"];
  #textarea: HTMLTextAreaElement | undefined;
  #button: HTMLButtonElement | undefined;

  connectedCallback(): void {
    if (this.#textarea) return;
    const root = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const form = document.createElement("form");
    const label = document.createElement("label");
    label.className = "visually-hidden";
    label.textContent = "Message";
    const textarea = document.createElement("textarea");
    textarea.maxLength = MAX_INPUT_CHARS;
    textarea.rows = 2;
    textarea.setAttribute("part", "input");
    label.appendChild(textarea);
    const button = document.createElement("button");
    button.type = "submit";
    button.textContent = "Send";
    button.setAttribute("part", "button");
    form.append(label, button);
    root.append(style, form);

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.#send();
    });
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.#send();
      }
    });
    this.#textarea = textarea;
    this.#button = button;
    this.#syncDisabled();
  }

  attributeChangedCallback(): void {
    this.#syncDisabled();
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }

  set disabled(value: boolean) {
    this.toggleAttribute("disabled", value);
  }

  // aria-disabled instead of disabled keeps keyboard focus in the textarea while a reply streams.
  #syncDisabled(): void {
    this.#button?.setAttribute("aria-disabled", String(this.disabled));
  }

  #send(): void {
    const textarea = this.#textarea;
    if (!textarea || this.disabled) return;
    const text = textarea.value.trim();
    if (text === "") return;
    textarea.value = "";
    this.dispatchEvent(
      new CustomEvent<SendDetail>("bae6-send", { detail: { text }, bubbles: true, composed: true }),
    );
  }
}
