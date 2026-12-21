export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** An extra dialog button; clicking it closes the dialog and returns `value`. */
export interface DialogButton {
  label: string;
  value: string;
}

/**
 * HTML for a dialog with a title, lines of text, any extra buttons, and an OK
 * button on the right. OK is focused; Escape also closes with "ok".
 */
export function messageHtml(title: string, lines: string[], buttons: DialogButton[] = []): string {
  const safeTitle = escapeHtml(title);
  const paragraphs = lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  const button = (label: string, value: string, autofocus = false) =>
    `<button${autofocus ? " autofocus" : ""} data-value="${escapeHtml(value)}">${escapeHtml(label)}</button>`;
  const buttonRow = [...buttons.map((b) => button(b.label, b.value)), button("OK", "ok", true)].join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${safeTitle}</title>
<style>
  body { font: 13px -apple-system, system-ui, sans-serif; margin: 16px; background: #1e1e1e; color: #ddd; }
  h1 { font-size: 14px; margin: 0 0 8px; }
  p { margin: 4px 0; overflow-wrap: anywhere; }
  .buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
  button { padding: 4px 16px; }
</style>
<script>
  function closeDialog(value) {
    const message = { method: "close_and_send", params: [value] };
    if (window.webkit?.messageHandlers?.live) {
      window.webkit.messageHandlers.live.postMessage(message);
    } else if (window.chrome?.webview) {
      window.chrome.webview.postMessage(message);
    }
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDialog("ok");
  });
  document.addEventListener("click", (event) => {
    const value = event.target.closest("button")?.dataset.value;
    if (value) closeDialog(value);
  });
</script>
</head>
<body>
<h1>${safeTitle}</h1>
${paragraphs}
<div class="buttons">${buttonRow}</div>
</body>
</html>`;
}

/** The part of the SDK's Ui that this module needs. */
export interface ModalUi {
  showModalDialog(url: string, width: number, height: number): Promise<string>;
}

/** Shows the dialog and returns the value of the button that closed it ("ok" for OK or Escape). */
export async function showMessage(
  ui: ModalUi,
  title: string,
  lines: string[],
  buttons: DialogButton[] = [],
): Promise<string> {
  return ui.showModalDialog(dialogUrl(messageHtml(title, lines, buttons)), 440, 210);
}

/**
 * A data: URL for the HTML. encodeURIComponent leaves ' ( ) as they are; they are
 * encoded too, so the URL is safe wherever Live puts it.
 */
export function dialogUrl(html: string): string {
  const encoded = encodeURIComponent(html).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `data:text/html,${encoded}`;
}
