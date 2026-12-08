// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { useState } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createControlAccess, type ControlAccess } from "../../api/controlAccess";
import { createDialogs, type Dialogs } from "../../dialogs/dialogs";
import { statusLogLine } from "../../logging/relayLogLines";
import { createAppApi } from "../../state/appApi";
import type { AppServices } from "../../state/appServices";
import { AppContext, useApp } from "../../ui/appContext";
import { DialogHost, NameDialog } from "../../ui/Dialog";
import { createContextMenu } from "../../ui/menuModel";
import { EMPTY_FIELD, isFlagged, type FieldProblem } from "../../validation/fieldValidation";
import {
  backGesture,
  contextMenuShown,
  copiedBy,
  FakeServer,
  json,
  menuLabels,
  mountWithServices,
  openNotices,
  pageReady,
  resetPage,
  rightClick,
  settle,
  status,
  stubFullscreenApi
} from "./pageHarness";

/** The dialogs in the order the page opened them, so the last one is on top. */
let opened: HTMLDialogElement[] = [];

beforeEach(() => {
  opened = [];
  const showModal = HTMLDialogElement.prototype.showModal;
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) {
    opened.push(this);
    showModal.call(this);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function openDialogs(): HTMLDialogElement[] {
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog.app-dialog"));
}

function top(): HTMLDialogElement {
  const shown = openDialogs();
  return opened.filter((dialog) => shown.includes(dialog)).at(-1)!;
}

function buttonIn(dialog: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent?.trim() === label);
  if (!found) {
    throw new Error(`No ${label} button in the dialog.`);
  }
  return found;
}

/** Presses a button the way a browser does: it takes focus, then it is clicked. */
async function press(button: HTMLElement): Promise<void> {
  button.focus();
  fireEvent.click(button);
  await settle();
}

/** Presses Escape on `target` as the browser sends it. True when the page cancelled it, so the browser stops there. */
function escapeCancelled(target: EventTarget): boolean {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

async function type(field: HTMLElement, text: string): Promise<void> {
  fireEvent.input(field, { target: { value: text } });
  await settle();
}

/** An Edit Tag dialog over a page that opens it, with Delete asking first. "Bob" is another tag's name. */
function EditTagHarness({ saved }: { saved: (name: string) => void }) {
  const { dialogs } = useApp();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("Beach");
  const problem: FieldProblem | null = !name.trim()
    ? EMPTY_FIELD
    : name.trim().toLowerCase() === "bob"
      ? { message: "Use a name no other tag has." }
      : null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Edit tag</button>
      {open ? (
        <NameDialog
          title="Edit Tag"
          label="Tag Name"
          fieldId="edit-name"
          saveId="edit-save"
          value={name}
          problem={problem}
          flagged={isFlagged(problem)}
          onInput={setName}
          onSave={() => {
            saved(name.trim());
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
          onDelete={() => {
            void dialogs.confirm({ message: 'Delete tag "Beach"?', confirmLabel: "Delete", danger: true }).then((yes) => {
              if (yes) {
                setOpen(false);
              }
            });
          }}
        />
      ) : null}
      <DialogHost />
    </>
  );
}

/** Answers the control routes' requests, as "{method} {path}", with the server's answers. */
type ControlReply = (route: string, body: any) => Response;

function renderWithDialogs(
  saved = vi.fn(),
  controlReply: ControlReply = () => status(204)
): { dialogs: Dialogs; saved: typeof saved; controlAccess: ControlAccess; controlRoutes: string[] } {
  const dialogs = createDialogs({ relayStatus: () => {} });
  const controlRoutes: string[] = [];
  // The control routes' 401 never asks for pairing.
  const api = createAppApi("http://server", {
    onUnauthorized: (route) => {
      throw new Error(`${route} asked for pairing.`);
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = `${init?.method ?? "GET"} ${new URL(String(input)).pathname}`;
      controlRoutes.push(route);
      return controlReply(route, typeof init?.body === "string" ? JSON.parse(init.body) : undefined);
    }) as typeof fetch
  });
  const controlAccess = createControlAccess({ api, dialogs });
  render(
    <AppContext.Provider value={{ dialogs, controlAccess, contextMenu: createContextMenu() } as unknown as AppServices}>
      <EditTagHarness saved={saved} />
    </AppContext.Provider>
  );
  return { dialogs, saved, controlAccess, controlRoutes };
}

async function openEditTag(): Promise<HTMLDialogElement> {
  await press(screen.getByRole("button", { name: "Edit tag" }));
  return top();
}

describe("the dialog component", () => {
  it("opens a name dialog with its name focused and selected, and Cancel closes it", async () => {
    renderWithDialogs();
    const edit = await openEditTag();
    const name = edit.querySelector("input") as HTMLInputElement;
    expect(edit.open).toBe(true);
    expect(edit.getAttribute("aria-labelledby")).toBe(edit.querySelector("h3")!.id);
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, "Beach".length]);

    await press(buttonIn(edit, "Cancel"));
    expect(openDialogs()).toEqual([]);
  });

  it("opens a confirmation above the dialog that asked, with Cancel focused", async () => {
    renderWithDialogs();
    const edit = await openEditTag();
    await press(buttonIn(edit, "Delete"));

    const confirm = top();
    expect(confirm).not.toBe(edit);
    expect(opened.indexOf(confirm)).toBeGreaterThan(opened.indexOf(edit));
    expect(confirm.getAttribute("role")).toBe("alertdialog");
    expect(document.getElementById(confirm.getAttribute("aria-labelledby")!)?.textContent).toBe('Delete tag "Beach"?');
    expect(document.activeElement).toBe(buttonIn(confirm, "Cancel"));

    await press(buttonIn(confirm, "Delete"));
    expect(openDialogs()).toEqual([]);
  });

  it("Escape closes no dialog, cancelling the key from inside a dialog or from the page so the browser doesn't close one", async () => {
    renderWithDialogs();
    const edit = await openEditTag();
    const name = edit.querySelector("input") as HTMLInputElement;
    expect(escapeCancelled(name)).toBe(true);
    await settle();
    expect(openDialogs()).toEqual([edit]);

    await press(buttonIn(edit, "Delete"));
    const confirm = top();
    expect([escapeCancelled(buttonIn(confirm, "Cancel")), escapeCancelled(document.body)]).toEqual([true, true]);
    await settle();
    expect(openDialogs()).toEqual([edit, confirm]);

    // Once no dialog is open, Escape is the browser's again.
    await press(buttonIn(confirm, "Cancel"));
    await press(buttonIn(edit, "Cancel"));
    expect(openDialogs()).toEqual([]);
    expect(escapeCancelled(document.body)).toBe(false);
  });

  it("Android's back gesture closes only the top dialog", async () => {
    renderWithDialogs();
    const edit = await openEditTag();
    const name = edit.querySelector("input") as HTMLInputElement;
    await type(name, "Shore");
    await press(buttonIn(edit, "Delete"));

    await backGesture(top());
    expect(openDialogs()).toEqual([edit]);
    expect(name.value).toBe("Shore");

    await backGesture(top());
    expect(openDialogs()).toEqual([]);
  });

  it("a click outside closes only the top dialog, and a press that starts inside it doesn't count", async () => {
    renderWithDialogs();
    const edit = await openEditTag();
    await press(buttonIn(edit, "Delete"));
    const confirm = top();

    fireEvent.pointerDown(confirm.querySelector(".dialog-message")!);
    fireEvent.click(confirm);
    await settle();
    expect(openDialogs()).toEqual([edit, confirm]);

    fireEvent.pointerDown(confirm);
    fireEvent.click(confirm);
    await settle();
    expect(openDialogs()).toEqual([edit]);

    fireEvent.click(edit.querySelector(".dialog-body")!);
    await settle();
    expect(openDialogs()).toEqual([edit]);
    fireEvent.click(edit);
    await settle();
    expect(openDialogs()).toEqual([]);
  });

  it("Enter in the name field saves it, and a name with a problem disables Save and Enter", async () => {
    const { saved } = renderWithDialogs();
    const edit = await openEditTag();
    const name = edit.querySelector("input") as HTMLInputElement;
    const save = buttonIn(edit, "Save");

    await type(name, "  ");
    expect(save.disabled).toBe(true);
    expect(name.closest(".vfield")!.querySelector(".vfield-icon")).toBeNull();
    fireEvent.keyDown(name, { key: "Enter" });
    await settle();

    await type(name, "BOB");
    expect(name.closest(".vfield")!.querySelector(".vfield-icon")).not.toBeNull();
    expect(name.closest(".vfield")!.querySelector(".vfield-tip")?.textContent).toBe("Use a name no other tag has.");
    expect(save.disabled).toBe(true);
    expect(save.classList.contains("shows-problem")).toBe(false);
    fireEvent.keyDown(name, { key: "Enter" });
    await settle();
    expect(saved).not.toHaveBeenCalled();
    expect(openDialogs()).toEqual([edit]);

    await type(name, " Shore ");
    expect(save.disabled).toBe(false);
    fireEvent.keyDown(name, { key: "Enter" });
    await settle();
    expect(saved.mock.calls).toEqual([["Shore"]]);
    expect(openDialogs()).toEqual([]);
  });

  it("a corrected name's red icon fades out, rendered until it has faded, while Save is available at once", async () => {
    renderWithDialogs();
    const edit = await openEditTag();
    const name = edit.querySelector("input") as HTMLInputElement;
    const icon = () => edit.querySelector(".vfield-icon");
    await type(name, "BOB");
    expect(icon()?.classList.contains("is-fading-out")).toBe(false);

    await type(name, "Shore");
    expect(buttonIn(edit, "Save").disabled).toBe(false);
    expect(icon()?.classList.contains("is-fading-out")).toBe(true);
    await waitFor(() => expect(icon()).toBeNull());
  });

  it("a notice shows its message with one OK, which takes focus, and OK or Android's back gesture closes it", async () => {
    const { dialogs } = renderWithDialogs();
    const first = dialogs.notice("Saving presets failed.");
    await settle();
    const notice = top();
    expect(notice.getAttribute("role")).toBe("alertdialog");
    expect(document.getElementById(notice.getAttribute("aria-labelledby")!)?.textContent).toBe("Saving presets failed.");
    expect(Array.from(notice.querySelectorAll("button")).map((button) => button.textContent)).toEqual(["OK"]);
    expect(document.activeElement).toBe(buttonIn(notice, "OK"));
    await press(buttonIn(notice, "OK"));
    await expect(first).resolves.toBeUndefined();

    const second = dialogs.notice("Tag apply failed");
    await settle();
    await backGesture(top());
    await expect(second).resolves.toBeUndefined();
    expect(openDialogs()).toEqual([]);
  });

  it("a choice offers its two answers, each answering with itself, and Android's back gesture answers neither", async () => {
    const { dialogs } = renderWithDialogs();
    const question = { message: 'Which profiles show the new tag "Beach"?', choices: ["Only this profile", "All profiles"] as const };
    const first = dialogs.choose(question);
    await settle();
    const choice = top();
    expect(document.getElementById(choice.getAttribute("aria-labelledby")!)?.textContent).toBe(question.message);
    expect(new Set(Array.from(choice.querySelectorAll("button")).map((button) => button.textContent))).toEqual(new Set(question.choices));
    await press(buttonIn(choice, "Only this profile"));
    await expect(first).resolves.toBe("Only this profile");

    const second = dialogs.choose(question);
    await settle();
    await backGesture(top());
    await expect(second).resolves.toBeNull();
    expect(openDialogs()).toEqual([]);
  });

  it("a confirmation the browser cancels or closes, as Android's back gesture does, answers Cancel", async () => {
    const { dialogs } = renderWithDialogs();
    const cancelled = dialogs.confirm({ message: "Discard changes?", confirmLabel: "Discard", danger: true });
    await settle();
    const event = new Event("cancel", { cancelable: true });
    top().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await expect(cancelled).resolves.toBe(false);

    const closed = dialogs.confirm({ message: "Discard changes?", confirmLabel: "Discard", danger: true });
    await settle();
    top().close();
    await expect(closed).resolves.toBe(false);
    await settle();
    expect(openDialogs()).toEqual([]);
  });
});

/** The server's answers to another machine: 401 for the access check, and the pair route's 401 for a wrong token. */
function anotherMachine(route: string, body: any): Response {
  if (route === "GET /control/access") {
    return json({ error: "Unauthorized" }, 401);
  }
  return body?.token === "secret" ? json({ paired: true, message: "Control paired." }) : json({ error: "The control token is wrong." }, 401);
}

describe("the control-token prompt", () => {
  it("doesn't show when the server allows admin actions", async () => {
    const { controlAccess, controlRoutes } = renderWithDialogs();
    await expect(controlAccess.ensure("Delete files failed")).resolves.toBe(true);
    await settle();
    expect([controlRoutes, openDialogs()]).toEqual([["GET /control/access"], []]);
  });

  it("asks for the token in a password field, with Continue disabled quietly while it is empty, and an accepted token allows", async () => {
    const { controlAccess, controlRoutes } = renderWithDialogs(vi.fn(), anotherMachine);
    const allowed = controlAccess.ensure("Delete files failed");
    await settle();
    const prompt = top();
    const field = prompt.querySelector("input") as HTMLInputElement;
    expect(document.getElementById(prompt.getAttribute("aria-labelledby")!)?.textContent).toBe("Control token");
    expect(prompt.querySelector("label")?.textContent).toBe("This is an admin action. Enter the server's control token.");
    expect([field.type, document.activeElement]).toEqual(["password", field]);
    expect([buttonIn(prompt, "Continue").disabled, prompt.querySelector(".vfield-icon")]).toEqual([true, null]);

    await type(field, " secret ");
    expect(buttonIn(prompt, "Continue").disabled).toBe(false);
    fireEvent.keyDown(field, { key: "Enter" });
    await expect(allowed).resolves.toBe(true);
    await settle();
    expect(controlRoutes).toEqual(["GET /control/access", "POST /control/pair"]);
    expect(openDialogs()).toEqual([]);
  });

  it("stays open on a wrong token, with the server's reason in the field until the token changes", async () => {
    const { controlAccess } = renderWithDialogs(vi.fn(), anotherMachine);
    const allowed = controlAccess.ensure("Delete files failed");
    await settle();
    const prompt = top();
    const field = prompt.querySelector("input") as HTMLInputElement;
    await type(field, "wrong");
    await press(buttonIn(prompt, "Continue"));

    expect(openDialogs()).toEqual([prompt]);
    expect(prompt.querySelector(".vfield-tip")?.textContent).toBe("The control token is wrong.");
    expect(buttonIn(prompt, "Continue").disabled).toBe(true);
    await type(field, "wrong again");
    expect(buttonIn(prompt, "Continue").disabled).toBe(false);
    await waitFor(() => expect(prompt.querySelector(".vfield-icon")).toBeNull());

    await press(buttonIn(prompt, "Cancel"));
    await expect(allowed).resolves.toBe(false);
    expect(openDialogs()).toEqual([]);
  });

  it("shows a failed request in the notice, worded with what failed and without its status", async () => {
    const { controlAccess } = renderWithDialogs(vi.fn(), () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(controlAccess.ensure("Delete files failed")).resolves.toBe(false);
    await settle();
    expect(openNotices()).toEqual(["Delete files failed: Couldn't reach the server."]);
  });
});

describe("the dialog in the page", () => {
  function stage(): HTMLElement {
    return document.getElementById("fullscreen-stage") as HTMLElement;
  }

  beforeEach(() => {
    resetPage();
  });

  it("shows inside the stage in fullscreen, and works there", async () => {
    const fullscreen = stubFullscreenApi();
    const services = await mountWithServices(new FakeServer(), { connect: true });
    await press(screen.getByRole("button", { name: "Fullscreen" }));
    expect(document.fullscreenElement).toBe(stage());
    expect(fullscreen.requests).toEqual([stage()]);

    const answer = services.dialogs.confirm({ message: "Discard changes?", confirmLabel: "Discard", danger: true });
    await settle();
    const confirm = top();
    expect(stage().contains(confirm)).toBe(true);
    expect(confirm.open).toBe(true);
    await press(buttonIn(confirm, "Discard"));
    await expect(answer).resolves.toBe(true);
  });

  it("shows inside the stage in pseudo-fullscreen, where Android's back gesture closes the dialog and stays in pseudo-fullscreen", async () => {
    const services = await mountWithServices(new FakeServer(), { connect: true });
    await press(screen.getByRole("button", { name: "Fullscreen" }));
    expect(stage().classList.contains("fullscreen-pseudo")).toBe(true);

    const answer = services.dialogs.confirm({ message: "Discard changes?", confirmLabel: "Discard", danger: true });
    await settle();
    expect(stage().contains(top())).toBe(true);
    await backGesture(top());
    await expect(answer).resolves.toBe(false);
    expect(openDialogs()).toEqual([]);
    expect(stage().classList.contains("fullscreen-pseudo")).toBe(true);
  });

  it("gives a confirmation's, a choice's, and a notice's message a menu in its dialog, stacked or not, whose Copy text copies it, and which a press outside it closes, leaving the dialog open", async () => {
    const { dialogs } = await mountWithServices(new FakeServer(), { connect: true });
    for (const show of [
      () => dialogs.confirm({ message: "Discard changes?", confirmLabel: "Discard" }),
      () => dialogs.choose({ message: "Which profiles?", choices: ["Only this profile", "All profiles"] }),
      () => dialogs.notice("Saving presets failed.")
    ]) {
      void show();
      await settle();
      const message = top().querySelector(".dialog-message")!;
      rightClick(message);
      await settle();
      expect(top().contains(contextMenuShown())).toBe(true);
      expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy text"]));
      fireEvent.pointerDown(message);
      await settle();
      expect([contextMenuShown(), message.isConnected]).toEqual([null, true]);
      rightClick(message);
      await settle();
      expect(await copiedBy("Copy text")).toEqual([message.textContent]);
    }
  });

  it("a notice shows its message, pops nothing up, and is relayed to last.log with the line a popup gets", async () => {
    const server = new FakeServer();
    const services = await mountWithServices(server, { connect: true });
    await pageReady(server);

    void services.dialogs.notice("Saving presets failed.");
    void services.dialogs.notice('Preset "Beach days" could not be saved.', "Preset could not be saved.");
    await settle();
    expect(openDialogs().map((dialog) => dialog.querySelector(".dialog-message")?.textContent)).toEqual([
      "Saving presets failed.",
      'Preset "Beach days" could not be saved.'
    ]);
    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining([
          statusLogLine("Saving presets failed.", null, 0),
          statusLogLine("Preset could not be saved.", null, 0)
        ])
      )
    );
    expect(server.logLines().some((line) => line.includes("Beach days"))).toBe(false);
    expect(services.notifications.popups.value).toEqual([]);
  });
});
